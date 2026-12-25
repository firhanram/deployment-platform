import {
  type AgentSiteLogMessage,
  SiteLogControl,
  type SiteLogLine,
  siteLogLimits,
  siteLogPing,
  siteLogPong,
  siteLogsPath,
} from "@dp/agent-api";
import {
  Context,
  Effect,
  FiberMap,
  Layer,
  Option,
  Schedule,
  Schema,
  Scope,
} from "effect";
import {
  type ConnectLog,
  cleanLine,
  connectWithWebSocket,
  type LogSocket,
  makeLineSplitter,
  reconnectDelays,
} from "./build-log.ts";
import { Commands, type OutputStream } from "./commands.ts";
import { LiveSites } from "./live-sites.ts";
import { AgentSettings } from "./settings.ts";

export const reconcileInterval = "10 seconds";
export const pingInterval = 30_000;
// docker logs ends when its container stops. The same container is followed
// again after this long, as when Docker restarts it.
export const followRetryDelay = "5 seconds";
// A long follow is ended and resumed from its last line now and then, so a
// stuck docker command cannot hold a session forever.
const followTimeout = "1 hour";

const encoder = new TextEncoder();
const byteLength = (text: string) => encoder.encode(text).byteLength;

// docker logs --timestamps starts every line with the time Docker read it,
// in RFC 3339 with nanoseconds.
const timestampPattern =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2}) /;

export const parseDockerLine = (
  line: string,
): {
  readonly time?: number;
  readonly timestamp?: string;
  readonly text: string;
} => {
  const match = timestampPattern.exec(line);
  if (!match) return { text: line };
  const [prefix, seconds = "", fraction = "", zone = ""] = match;
  const time = Date.parse(
    `${seconds}.${fraction.padEnd(3, "0").slice(0, 3)}${zone}`,
  );
  return Number.isFinite(time)
    ? { time, timestamp: prefix.trimEnd(), text: line.slice(prefix.length) }
    : { text: line };
};

// The --since value just after a line's timestamp. Docker includes lines at
// exactly the time given, so one nanosecond is added, which Date cannot
// hold: the result is Unix seconds with nine decimals.
export const sinceAfter = (timestamp: string): string | undefined => {
  const match = timestampPattern.exec(`${timestamp} `);
  if (!match) return undefined;
  const [, seconds = "", fraction = "", zone = ""] = match;
  const whole = Date.parse(`${seconds}${zone}`);
  if (!Number.isFinite(whole)) return undefined;
  const nanos =
    BigInt(whole / 1000) * 1_000_000_000n +
    BigInt(fraction.padEnd(9, "0")) +
    1n;
  const padded = nanos.toString().padStart(10, "0");
  return `${padded.slice(0, -9)}.${padded.slice(-9)}`;
};

// Room is kept in each batch for the note about skipped lines.
const batchLineRoom = siteLogLimits.batchLines - 1;
const batchByteRoom = siteLogLimits.batchBytes - 1024;

export const skippedNotice = (count: number) =>
  `Skipped ${count} line${count === 1 ? "" : "s"} because the site printed them faster than they can be shown.`;

// Groups a site's output into batches, sent at most once every flushDelay.
// What does not fit in a batch is dropped and counted, so a site that prints
// without pause costs a fixed number of messages.
export const makeSiteLogBatcher = (options: {
  readonly send: (lines: ReadonlyArray<SiteLogLine>) => void;
  readonly now?: () => number;
}) => {
  const now = options.now ?? Date.now;
  const splitters = {
    stdout: makeLineSplitter(),
    stderr: makeLineSplitter(),
  };
  let batch: Array<SiteLogLine> = [];
  let bytes = 0;
  let skipped = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastTimestamp: string | undefined;
  let lineCount = 0;

  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (skipped > 0) {
      batch.push({
        time: now(),
        source: "agent",
        text: skippedNotice(skipped),
      });
      skipped = 0;
    }
    if (batch.length === 0) return;
    const sending = batch;
    batch = [];
    bytes = 0;
    options.send(sending);
  };

  const add = (line: SiteLogLine) => {
    const size = byteLength(line.text);
    if (batch.length >= batchLineRoom || bytes + size > batchByteRoom) {
      skipped++;
    } else {
      batch.push(line);
      bytes += size;
    }
    timer ??= setTimeout(flush, siteLogLimits.flushDelay);
  };

  const take = (raw: string, source: OutputStream) => {
    const parsed = parseDockerLine(raw);
    if (parsed.timestamp !== undefined) lastTimestamp = parsed.timestamp;
    lineCount++;
    add({ time: parsed.time ?? now(), source, text: cleanLine(parsed.text) });
  };

  return {
    push: (text: string, source: OutputStream) => {
      for (const raw of splitters[source].push(text)) take(raw, source);
    },
    note: (text: string) => add({ time: now(), source: "agent", text }),
    // Sends the rest of any unfinished line and everything held.
    end: () => {
      for (const source of ["stdout", "stderr"] as const) {
        for (const raw of splitters[source].flush()) take(raw, source);
      }
      flush();
    },
    // Drops everything held, for a session that was stopped.
    discard: () => {
      clearTimeout(timer);
      timer = undefined;
      batch = [];
      bytes = 0;
      skipped = 0;
      splitters.stdout.flush();
      splitters.stderr.flush();
    },
    lastTimestamp: () => lastTimestamp,
    lineCount: () => lineCount,
  };
};

const decodeControl = Schema.decodeUnknownOption(
  Schema.fromJsonString(SiteLogControl),
);

export interface SiteLogChannel {
  send(message: AgentSiteLogMessage): void;
  close(): void;
}

// Holds the agent's connection to one site's log stream, which says when a
// page is open. The connection idles until then: pings are answered by the
// stream without waking it, and a ping left unanswered means the connection
// died without closing, so it is opened again.
export const makeSiteLogChannel = (options: {
  readonly slug: string;
  readonly connect: ConnectLog;
  // Called with start when a page opens, and with stop when the last one
  // closes or the connection is lost, since nobody can then see the output.
  readonly onControl: (type: "start" | "stop") => void;
  readonly onProblem?: (message: string) => void;
}): SiteLogChannel => {
  let socket: LogSocket | undefined;
  let closed = false;
  let failures = 0;
  let awaitingPong = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

  const send = (message: string) => {
    try {
      socket?.send(message);
    } catch {
      // The close handler reconnects.
    }
  };

  const pingTimer = setInterval(() => {
    if (socket === undefined) return;
    if (awaitingPong) {
      options.onProblem?.("The site log stream stopped answering");
      const dead = socket;
      socket = undefined;
      dead.close();
      dropped();
      return;
    }
    awaitingPong = true;
    send(siteLogPing);
  }, pingInterval);
  pingTimer.unref?.();

  const dropped = () => {
    options.onControl("stop");
    if (closed) return;
    const delay =
      reconnectDelays[Math.min(failures, reconnectDelays.length - 1)];
    failures++;
    reconnectTimer = setTimeout(connect, delay);
  };

  const connect = () => {
    if (closed) return;
    awaitingPong = false;
    let ended = false;
    const current = options.connect(siteLogsPath(options.slug), {
      onMessage: (message) => {
        if (socket !== current) return;
        failures = 0;
        if (message === siteLogPong) {
          awaitingPong = false;
          return;
        }
        const control = decodeControl(message);
        if (Option.isSome(control)) options.onControl(control.value.type);
      },
      onClose: () => {
        if (ended || socket !== current) return;
        ended = true;
        socket = undefined;
        if (failures === 0) {
          options.onProblem?.("The connection to the site log stream closed");
        }
        dropped();
      },
    });
    socket = current;
  };

  connect();

  return {
    send: (message) => send(JSON.stringify(message)),
    close: () => {
      if (closed) return;
      closed = true;
      clearInterval(pingTimer);
      clearTimeout(reconnectTimer);
      const open = socket;
      socket = undefined;
      open?.close();
      options.onControl("stop");
    },
  };
};

const isRunning = (container: string) =>
  Effect.gen(function* () {
    const commands = yield* Commands;
    const state = yield* commands.run(
      "docker",
      ["inspect", "--format", "{{.State.Running}}", container],
      { timeout: "30 seconds", echo: false },
    );
    return state.trim() === "true";
  }).pipe(Effect.orElseSucceed(() => false));

export const followArgs = (container: string, since: string | undefined) => [
  "logs",
  "--follow",
  "--timestamps",
  ...(since === undefined
    ? ["--tail", String(siteLogLimits.tailLines)]
    : ["--since", since]),
  container,
];

// Sends a site's output until it is interrupted or the site is no longer
// live. Each container gets its own session, which starts from its newest
// lines; when docker logs ends but the container is still live, as when
// Docker restarts it, the session goes on from the last line sent.
export const followSite = Effect.fn("followSite")(function* (
  slug: string,
  channel: Pick<SiteLogChannel, "send">,
) {
  const commands = yield* Commands;
  const liveSites = yield* LiveSites;
  const batcher = makeSiteLogBatcher({
    send: (lines) => channel.send({ type: "lines", lines }),
  });
  let container: string | undefined;
  let since: string | undefined;
  let noted = false;

  yield* Effect.gen(function* () {
    while (true) {
      const live = yield* liveSites.current.pipe(
        Effect.map((sites) => Option.fromNullishOr(sites[slug])),
        Effect.orElseSucceed(() => Option.none()),
      );
      if (Option.isNone(live)) return;
      if (live.value.container !== container) {
        container = live.value.container;
        since = undefined;
        noted = false;
        channel.send({
          type: "session",
          deploymentId: live.value.deploymentId,
        });
      }

      const seen = batcher.lineCount();
      yield* commands
        .run("docker", followArgs(container, since), {
          timeout: followTimeout,
          echo: false,
          onOutput: batcher.push,
        })
        .pipe(Effect.ignore);
      batcher.end();
      const last = batcher.lastTimestamp();
      if (last !== undefined) since = sinceAfter(last) ?? since;
      if (batcher.lineCount() > seen) noted = false;

      const now = yield* liveSites.current.pipe(
        Effect.map((sites) => sites[slug]?.container),
        Effect.orElseSucceed(() => undefined),
      );
      if (now !== container) continue;
      if (!noted && !(yield* isRunning(container))) {
        noted = true;
        batcher.note(
          "The container is not running. Waiting for it to start again.",
        );
        batcher.end();
      }
      yield* Effect.sleep(followRetryDelay);
    }
  }).pipe(Effect.ensuring(Effect.sync(batcher.discard)));
});

export class SiteLogs extends Context.Service<
  SiteLogs,
  {
    // Opens a connection for each live site and closes those of sites that
    // are no longer live.
    readonly reconcile: Effect.Effect<void>;
  }
>()("agent/SiteLogs") {
  static readonly layer = Layer.effect(
    SiteLogs,
    Effect.gen(function* () {
      const settings = yield* AgentSettings;
      return yield* makeSiteLogs(connectWithWebSocket(settings));
    }),
  );
}

export const makeSiteLogs = (connect: ConnectLog) =>
  Effect.gen(function* () {
    const liveSites = yield* LiveSites;
    const follows = yield* FiberMap.make<string>();
    const runFollow = yield* FiberMap.runtime(follows)<Commands | LiveSites>();
    const channels = new Map<string, SiteLogChannel>();
    const scope = yield* Effect.scope;

    yield* Scope.addFinalizer(
      scope,
      Effect.sync(() => {
        for (const channel of channels.values()) channel.close();
        channels.clear();
      }),
    );

    const open = (slug: string) => {
      const channel: SiteLogChannel = makeSiteLogChannel({
        slug,
        connect,
        onControl: (type) => {
          if (type === "start") {
            runFollow(
              slug,
              followSite(slug, channel).pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning(`Site log of ${slug} stopped`, cause),
                ),
              ),
            );
          } else {
            Effect.runFork(FiberMap.remove(follows, slug));
          }
        },
        onProblem: (message) =>
          Effect.runFork(Effect.logWarning(`Site log of ${slug}: ${message}`)),
      });
      channels.set(slug, channel);
    };

    const reconcile = Effect.gen(function* () {
      const live = yield* liveSites.current;
      for (const slug of Object.keys(live)) {
        if (!channels.has(slug)) open(slug);
      }
      for (const [slug, channel] of channels) {
        if (slug in live) continue;
        channels.delete(slug);
        channel.close();
        yield* FiberMap.remove(follows, slug);
      }
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not check the site logs", error.message),
      ),
    );

    return SiteLogs.of({ reconcile });
  });

export const runSiteLogs = SiteLogs.use((siteLogs) =>
  siteLogs.reconcile.pipe(Effect.repeat(Schedule.spaced(reconcileInterval))),
);
