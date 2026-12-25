import {
  LogAck,
  type LogChunk,
  type LogLine,
  logLimits,
  logsPath,
  truncatedNotice,
} from "@dp/agent-api";
import {
  Context,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
  type Scope,
} from "effect";
import { AgentSettings } from "./settings.ts";

export const flushDelay = 100;
const endTimeout = 10_000;
export const reconnectDelays = [1000, 2000, 5000, 10_000];

const encoder = new TextEncoder();
const byteLength = (text: string) => encoder.encode(text).byteLength;

// Every value the agent holds that must never appear in a log, including the
// encoded form git sends the GitHub token in.
export const knownSecrets = (settings: AgentSettings["Service"]) => {
  const values = [
    Redacted.value(settings.accessClientId),
    Redacted.value(settings.accessClientSecret),
  ];
  if (Option.isSome(settings.githubToken)) {
    const token = Redacted.value(settings.githubToken.value);
    values.push(
      token,
      Buffer.from(`x-access-token:${token}`).toString("base64"),
    );
  }
  return values.filter((value) => value.length >= 4);
};

export const maskSecrets = (secrets: ReadonlyArray<string>) => (text: string) =>
  secrets.reduce((masked, secret) => masked.replaceAll(secret, "***"), text);

const escapes =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escapes and control characters are removed from logs
  /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|[\x00-\x08\x0b-\x1f\x7f]/g;

// Shows a line as plain text: terminal colours and control characters go,
// and a long line is shortened.
export const cleanLine = (line: string) => {
  // A carriage return redraws the line, as progress bars do: keep the last.
  const shown = line.slice(line.lastIndexOf("\r") + 1).replace(escapes, "");
  return shown.length > logLimits.lineLength
    ? `${shown.slice(0, logLimits.lineLength - 1)}…`
    : shown;
};

// Turns output into whole lines, without their line endings.
export const makeLineSplitter = () => {
  let partial = "";
  const withoutEnd = (line: string) => line.replace(/\r$/, "");
  return {
    push: (text: string): Array<string> => {
      const parts = (partial + text).split("\n");
      partial = parts.pop() ?? "";
      // A line without an end is not held forever.
      if (partial.length > logLimits.lineLength * 4) {
        parts.push(partial);
        partial = "";
      }
      return parts.map(withoutEnd);
    },
    flush: (): Array<string> => {
      const rest = partial;
      partial = "";
      return rest === "" ? [] : [withoutEnd(rest)];
    },
  };
};

// Turns output into whole log lines. Secrets are masked per line, so one
// split across two reads is still caught.
export const makeLineReader = (mask: (text: string) => string) => {
  const splitter = makeLineSplitter();
  const toLines = (texts: ReadonlyArray<string>, time: number): LogLine[] =>
    texts.map((text) => ({ time, text: cleanLine(mask(text)) }));
  return {
    push: (text: string, time = Date.now()) =>
      toLines(splitter.push(text), time),
    flush: (time = Date.now()) => toLines(splitter.flush(), time),
  };
};

export interface LogSocket {
  send(message: string): void;
  close(): void;
}

export type ConnectLog = (
  path: string,
  handlers: {
    readonly onMessage: (message: string) => void;
    readonly onClose: () => void;
  },
) => LogSocket;

const decodeAck = Schema.decodeUnknownOption(Schema.fromJsonString(LogAck));

export interface BuildLog {
  write(text: string): void;
  line(text: string): void;
}

// Groups output for about 100 ms into numbered chunks and keeps each one until
// the log stream confirms it. After a disconnect it reconnects, and the stream
// says which chunk it has up to, so nothing is lost or sent twice.
export const makeLogSender = (options: {
  readonly deploymentId: string;
  readonly connect: ConnectLog;
  readonly mask: (text: string) => string;
  readonly onProblem?: (message: string) => void;
}) => {
  const reader = makeLineReader(options.mask);
  const pending: Array<LogChunk> = [];
  let buffered: Array<LogLine> = [];
  let bufferedBytes = 0;
  let totalBytes = 0;
  let truncated = false;
  let nextSeq = 1;
  let socket: LogSocket | undefined;
  let ready = false;
  let ending = false;
  let finished = false;
  let failures = 0;
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let resolveDone: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const send = (message: object) => {
    try {
      socket?.send(JSON.stringify(message));
    } catch {
      // The close handler reconnects and resends.
    }
  };

  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(flushTimer);
    clearTimeout(reconnectTimer);
    const open = socket;
    socket = undefined;
    open?.close();
    resolveDone();
  };

  const sendEndIfDone = () => {
    if (ending && ready && pending.length === 0 && buffered.length === 0) {
      send({ type: "end" });
      finish();
    }
  };

  const flush = () => {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    if (buffered.length === 0) return;
    const chunk: LogChunk = { seq: nextSeq++, lines: buffered };
    buffered = [];
    bufferedBytes = 0;
    pending.push(chunk);
    if (ready) send({ type: "chunk", chunk });
  };

  const add = (lines: ReadonlyArray<LogLine>) => {
    for (const line of lines) {
      if (truncated) return;
      const size = byteLength(line.text);
      if (totalBytes + size > logLimits.totalBytes) {
        truncated = true;
        buffered.push({ time: line.time, text: truncatedNotice });
        break;
      }
      if (bufferedBytes + size > logLimits.chunkBytes) flush();
      buffered.push(line);
      bufferedBytes += size;
      totalBytes += size;
    }
    if (truncated) flush();
    else if (buffered.length > 0 && flushTimer === undefined) {
      flushTimer = setTimeout(flush, flushDelay);
    }
  };

  const onMessage = (message: string) => {
    const ack = decodeAck(message);
    if (Option.isNone(ack)) return;
    while (pending[0] !== undefined && pending[0].seq <= ack.value.seq) {
      pending.shift();
    }
    if (!ready) {
      ready = true;
      failures = 0;
      for (const chunk of pending) send({ type: "chunk", chunk });
    }
    sendEndIfDone();
  };

  const connect = () => {
    if (finished) return;
    ready = false;
    let closed = false;
    const current = options.connect(logsPath(options.deploymentId), {
      onMessage: (message) => {
        if (socket === current) onMessage(message);
      },
      onClose: () => {
        if (closed || socket !== current) return;
        closed = true;
        ready = false;
        if (failures === 0) {
          options.onProblem?.("The connection to the log stream closed");
        }
        const delay =
          reconnectDelays[Math.min(failures, reconnectDelays.length - 1)];
        failures++;
        reconnectTimer = setTimeout(connect, delay);
      },
    });
    socket = current;
  };

  connect();

  return {
    write: (text: string) => add(reader.push(text)),
    line: (text: string) =>
      add([...reader.flush(), ...reader.push(`${text}\n`)]),
    // Waits until the stream has every chunk, or gives up after a while so a
    // lost connection cannot hold up the next job.
    end: () => {
      if (!ending) {
        add(reader.flush());
        flush();
        ending = true;
        sendEndIfDone();
        setTimeout(() => {
          if (!finished) {
            options.onProblem?.(
              `${pending.length} log chunks were not confirmed before the deployment ended`,
            );
          }
          finish();
        }, endTimeout).unref?.();
      }
      return done;
    },
  };
};

export const noBuildLog: BuildLog = { write: () => {}, line: () => {} };

// The log of the deployment being worked on. Steps write to it when there is
// one, so they also run on their own in tests.
export const CurrentBuildLog = Context.Reference<BuildLog>(
  "agent/CurrentBuildLog",
  { defaultValue: () => noBuildLog },
);

export const writeLog = (text: string) =>
  Effect.gen(function* () {
    const log = yield* CurrentBuildLog;
    log.line(text);
  });

// Opens a deployment's log for as long as the scope lasts. Closing the scope
// ends the log once the stream has every line.
export class BuildLogs extends Context.Service<
  BuildLogs,
  { open(deploymentId: string): Effect.Effect<BuildLog, never, Scope.Scope> }
>()("agent/BuildLogs") {}

export const connectWithWebSocket =
  (settings: AgentSettings["Service"]): ConnectLog =>
  (path, handlers) => {
    const url = new URL(path, settings.dashboardUrl);
    url.protocol = "wss:";
    // Node's WebSocket accepts headers, which Access needs for the service token.
    const ws = new WebSocket(url, {
      headers: {
        "CF-Access-Client-Id": Redacted.value(settings.accessClientId),
        "CF-Access-Client-Secret": Redacted.value(settings.accessClientSecret),
      },
    } as unknown as string[]);
    ws.addEventListener("message", (event) => {
      if (typeof event.data === "string") handlers.onMessage(event.data);
    });
    ws.addEventListener("close", () => handlers.onClose());
    ws.addEventListener("error", () => {});
    return {
      send: (message) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(message);
      },
      close: () => ws.close(1000),
    };
  };

export const makeBuildLogs = (
  connect: ConnectLog,
  mask: (text: string) => string,
) =>
  BuildLogs.of({
    open: (deploymentId) =>
      Effect.acquireRelease(
        Effect.sync(() =>
          makeLogSender({
            deploymentId,
            connect,
            mask,
            onProblem: (message) =>
              Effect.runFork(Effect.logWarning(`Build log: ${message}`)),
          }),
        ),
        (sender) => Effect.promise(() => sender.end()),
      ),
  });

export const BuildLogsLive = Layer.effect(
  BuildLogs,
  Effect.gen(function* () {
    const settings = yield* AgentSettings;
    return makeBuildLogs(
      connectWithWebSocket(settings),
      maskSecrets(knownSecrets(settings)),
    );
  }),
);
