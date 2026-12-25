import { type SiteLogLine, siteLogLimits } from "@dp/agent-api";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Option } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, beforeEach, expect, vi, it as vitest } from "vitest";
import type { ConnectLog } from "./build-log.ts";
import { Commands, type RunOptions } from "./commands.ts";
import { LiveSites, type LiveState } from "./live-sites.ts";
import {
  followSite,
  makeSiteLogBatcher,
  makeSiteLogChannel,
  makeSiteLogs,
  parseDockerLine,
  pingInterval,
  sinceAfter,
  skippedNotice,
} from "./site-logs.ts";

const first = "dp-site-notes-11111111-2222-4333-8444-555555555555";
const second = "dp-site-notes-66666666-7777-4888-8999-000000000000";
const site = (container: string, deploymentId: string): LiveState => ({
  notes: { container, deploymentId, port: 20000 },
});

const at = (seconds: number, nanos = "000000000") =>
  `2026-12-25T10:00:${String(seconds).padStart(2, "0")}.${nanos}Z`;
const timeOf = (seconds: number) => Date.parse(at(seconds, "000"));

describe("parseDockerLine", () => {
  vitest("reads the time Docker gives each line", () => {
    expect(parseDockerLine(`${at(1, "123456789")} listening on 3000`)).toEqual({
      time: Date.parse("2026-12-25T10:00:01.123Z"),
      timestamp: at(1, "123456789"),
      text: "listening on 3000",
    });
  });

  vitest("keeps a line without a time as it is", () => {
    expect(parseDockerLine("no time here")).toEqual({ text: "no time here" });
  });
});

describe("sinceAfter", () => {
  vitest("is one nanosecond after the line, in Unix seconds", () => {
    const seconds = Date.parse("2026-12-25T10:00:01Z") / 1000;
    expect(sinceAfter(at(1, "123456789"))).toBe(`${seconds}.123456790`);
    expect(sinceAfter(at(1, "999999999"))).toBe(`${seconds + 1}.000000000`);
  });
});

describe("makeSiteLogBatcher", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const start = () => {
    const sent: Array<ReadonlyArray<SiteLogLine>> = [];
    const batcher = makeSiteLogBatcher({
      send: (lines) => sent.push(lines),
      now: () => 42,
    });
    return { sent, batcher };
  };

  vitest(
    "sends each stream's whole lines with their times, at most every half second",
    () => {
      const { sent, batcher } = start();
      batcher.push(`${at(1)} GET / 200\n${at(2)} GET /a`, "stdout");
      batcher.push(`${at(2)} \x1b[31mError: boom\x1b[0m\n`, "stderr");
      batcher.push(` 404\n`, "stdout");
      expect(sent).toEqual([]);

      vi.advanceTimersByTime(siteLogLimits.flushDelay);
      expect(sent).toEqual([
        [
          { time: timeOf(1), source: "stdout", text: "GET / 200" },
          { time: timeOf(2), source: "stderr", text: "Error: boom" },
          { time: timeOf(2), source: "stdout", text: "GET /a 404" },
        ],
      ]);
      expect(batcher.lastTimestamp()).toBe(at(2));
    },
  );

  vitest("skips what does not fit in one batch, and says so", () => {
    const { sent, batcher } = start();
    const count = siteLogLimits.batchLines + 10;
    batcher.push(
      Array.from({ length: count }, (_, i) => `${at(1)} line ${i}\n`).join(""),
      "stdout",
    );
    vi.advanceTimersByTime(siteLogLimits.flushDelay);

    const [batch = []] = sent;
    expect(batch).toHaveLength(siteLogLimits.batchLines);
    expect(batch.at(-1)).toEqual({
      time: 42,
      source: "agent",
      text: skippedNotice(11),
    });
  });

  vitest("sends an unfinished line when the output ends", () => {
    const { sent, batcher } = start();
    batcher.push(`${at(1)} no newline`, "stdout");
    batcher.end();
    expect(sent).toEqual([
      [{ time: timeOf(1), source: "stdout", text: "no newline" }],
    ]);
  });

  vitest("drops what it holds when discarded", () => {
    const { sent, batcher } = start();
    batcher.push(`${at(1)} pending\n`, "stdout");
    batcher.discard();
    vi.advanceTimersByTime(siteLogLimits.flushDelay);
    expect(sent).toEqual([]);
  });
});

// A site log stream the test answers by hand.
const fakeStream = () => {
  const connections: Array<{
    path: string;
    handlers: Parameters<ConnectLog>[1];
    sent: Array<string>;
    open: boolean;
  }> = [];
  const connect: ConnectLog = (path, handlers) => {
    const connection = {
      path,
      handlers,
      sent: [] as Array<string>,
      open: true,
    };
    connections.push(connection);
    return {
      send: (message) => {
        if (connection.open) connection.sent.push(message);
      },
      close: () => {
        connection.open = false;
      },
    };
  };
  const current = () => connections.at(-1);
  return {
    connect,
    connections,
    current,
    say: (message: object | string) =>
      current()?.handlers.onMessage(
        typeof message === "string" ? message : JSON.stringify(message),
      ),
    drop: () => {
      const connection = current();
      if (connection === undefined) return;
      connection.open = false;
      connection.handlers.onClose();
    },
  };
};

describe("makeSiteLogChannel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const start = () => {
    const stream = fakeStream();
    const controls: Array<string> = [];
    const channel = makeSiteLogChannel({
      slug: "notes",
      connect: stream.connect,
      onControl: (type) => controls.push(type),
    });
    return { stream, controls, channel };
  };

  vitest("connects to the site's log and passes on start and stop", () => {
    const { stream, controls, channel } = start();
    stream.say({ type: "start" });
    stream.say({ type: "stop" });
    stream.say({ type: "something else" });

    expect(stream.connections.map((c) => c.path)).toEqual([
      "/api/agent/sites/notes/logs",
    ]);
    expect(controls).toEqual(["start", "stop"]);
    channel.close();
  });

  vitest("stops and reconnects when the connection closes", () => {
    const { stream, controls, channel } = start();
    stream.say({ type: "start" });
    stream.drop();
    expect(controls).toEqual(["start", "stop"]);

    vi.advanceTimersByTime(1000);
    expect(stream.connections).toHaveLength(2);
    channel.close();
  });

  vitest("reconnects when a ping goes unanswered", () => {
    const { stream, controls, channel } = start();
    stream.say({ type: "start" });

    vi.advanceTimersByTime(pingInterval);
    expect(stream.current()?.sent).toEqual(["ping"]);
    stream.say("pong");
    vi.advanceTimersByTime(pingInterval);
    expect(stream.connections).toHaveLength(1);

    vi.advanceTimersByTime(pingInterval);
    expect(stream.connections[0]?.open).toBe(false);
    expect(controls).toEqual(["start", "stop"]);
    vi.advanceTimersByTime(1000);
    expect(stream.connections).toHaveLength(2);
    channel.close();
  });

  vitest("stays closed once closed", () => {
    const { stream, controls, channel } = start();
    channel.close();
    expect(stream.current()?.open).toBe(false);
    expect(controls).toEqual(["stop"]);
    vi.advanceTimersByTime(60_000);
    expect(stream.connections).toHaveLength(1);
  });
});

interface Call {
  readonly args: ReadonlyArray<string>;
  readonly onOutput?: RunOptions["onOutput"];
}

const setup = (options: {
  // What live-sites.json says on each read; the last one repeats.
  readonly states: ReadonlyArray<LiveState>;
  readonly logs?: (call: Call) => Effect.Effect<void>;
  readonly running?: boolean;
}) => {
  const calls: Array<ReadonlyArray<string>> = [];
  let reads = 0;
  const layer = Layer.mergeAll(
    Layer.succeed(
      Commands,
      Commands.of({
        run: (_command, args, runOptions) =>
          Effect.suspend(() => {
            calls.push(args);
            if (args[0] === "inspect") {
              return Effect.succeed(options.running ? "true\n" : "false\n");
            }
            return (
              options.logs?.({ args, onOutput: runOptions.onOutput }) ??
              Effect.void
            ).pipe(Effect.as(""));
          }),
      }),
    ),
    Layer.succeed(
      LiveSites,
      LiveSites.of({
        current: Effect.sync(
          () =>
            options.states[Math.min(reads++, options.states.length - 1)] ?? {},
        ),
        switchTo: () => Effect.succeed(Option.none()),
        remove: () => Effect.void,
        domains: Effect.succeed({}),
        setDomains: () => Effect.void,
        sync: Effect.void,
        restore: Effect.void,
      }),
    ),
  );
  const sent: Array<unknown> = [];
  const channel = { send: (message: unknown) => void sent.push(message) };
  return { layer, calls, sent, channel };
};

const linesOf = (sent: ReadonlyArray<unknown>) =>
  sent.flatMap((message) => {
    const { type, lines } = message as {
      type: string;
      lines?: Array<SiteLogLine>;
    };
    return type === "lines"
      ? (lines ?? []).map((l) => `${l.source}: ${l.text}`)
      : [];
  });

describe("followSite", () => {
  it.effect("sends the live container's newest lines, then follows it", () =>
    Effect.gen(function* () {
      const { layer, calls, sent, channel } = setup({
        states: [site(first, "d1"), {}],
        logs: ({ onOutput }) =>
          Effect.sync(() => {
            onOutput?.(`${at(1)} listening on 3000\n`, "stdout");
            onOutput?.(`${at(2)} warning\n`, "stderr");
          }),
      });
      yield* followSite("notes", channel).pipe(Effect.provide(layer));

      assert.deepStrictEqual(calls, [
        ["logs", "--follow", "--timestamps", "--tail", "100", first],
      ]);
      assert.deepStrictEqual(sent[0], { type: "session", deploymentId: "d1" });
      assert.deepStrictEqual(linesOf(sent), [
        "stdout: listening on 3000",
        "stderr: warning",
      ]);
    }),
  );

  it.effect(
    "starts a new session when a deployment replaces the container",
    () =>
      Effect.gen(function* () {
        const { layer, calls, sent, channel } = setup({
          states: [
            site(first, "d1"),
            site(second, "d2"),
            site(second, "d2"),
            {},
          ],
          logs: ({ args, onOutput }) =>
            Effect.sync(() =>
              onOutput?.(`${at(1)} from ${args.at(-1)}\n`, "stdout"),
            ),
        });
        yield* followSite("notes", channel).pipe(Effect.provide(layer));

        assert.deepStrictEqual(
          calls.map((args) => args.join(" ")),
          [
            `logs --follow --timestamps --tail 100 ${first}`,
            `logs --follow --timestamps --tail 100 ${second}`,
          ],
        );
        assert.deepStrictEqual(
          sent.map((message) => (message as { type: string }).type),
          ["session", "lines", "session", "lines"],
        );
        assert.deepStrictEqual(sent[2], {
          type: "session",
          deploymentId: "d2",
        });
      }),
  );

  it.effect(
    "goes on from the last line when the same container starts again",
    () =>
      Effect.gen(function* () {
        const { layer, calls, sent, channel } = setup({
          states: [site(first, "d1"), site(first, "d1"), site(first, "d1"), {}],
          logs: ({ args, onOutput }) =>
            Effect.sync(() => {
              if (args.includes("--tail")) {
                onOutput?.(`${at(1, "123456789")} crashed\n`, "stderr");
              }
            }),
        });
        const fiber = yield* followSite("notes", channel).pipe(
          Effect.provide(layer),
          Effect.forkChild,
        );
        yield* TestClock.adjust("5 seconds");
        yield* Fiber.join(fiber);

        const seconds = Date.parse("2026-12-25T10:00:01Z") / 1000;
        assert.deepStrictEqual(
          calls.map((args) => args.join(" ")),
          [
            `logs --follow --timestamps --tail 100 ${first}`,
            `inspect --format {{.State.Running}} ${first}`,
            `logs --follow --timestamps --since ${seconds}.123456790 ${first}`,
          ],
        );
        assert.deepStrictEqual(linesOf(sent), [
          "stderr: crashed",
          "agent: The container is not running. Waiting for it to start again.",
        ]);
        assert.strictEqual(
          sent.filter((m) => (m as { type: string }).type === "session").length,
          1,
        );
      }),
  );

  it.effect("sends nothing for a site that is not live", () =>
    Effect.gen(function* () {
      const { layer, calls, sent, channel } = setup({ states: [{}] });
      yield* followSite("notes", channel).pipe(Effect.provide(layer));
      assert.deepStrictEqual(calls, []);
      assert.deepStrictEqual(sent, []);
    }),
  );
});

describe("makeSiteLogs", () => {
  it.live(
    "follows a site only while its stream asks, and lets go of sites no longer live",
    () =>
      Effect.gen(function* () {
        const stream = fakeStream();
        let interrupted = 0;
        let live: LiveState = site(first, "d1");
        const { layer, calls } = setup({
          states: [],
          logs: () =>
            Effect.never.pipe(
              Effect.onInterrupt(() => Effect.sync(() => void interrupted++)),
            ),
        });
        const liveSites = Layer.succeed(
          LiveSites,
          LiveSites.of({
            current: Effect.sync(() => live),
            switchTo: () => Effect.succeed(Option.none()),
            remove: () => Effect.void,
            domains: Effect.succeed({}),
            setDomains: () => Effect.void,
            sync: Effect.void,
            restore: Effect.void,
          }),
        );

        yield* Effect.gen(function* () {
          const siteLogs = yield* makeSiteLogs(stream.connect);
          yield* siteLogs.reconcile;
          yield* siteLogs.reconcile;
          assert.deepStrictEqual(
            stream.connections.map((c) => c.path),
            ["/api/agent/sites/notes/logs"],
          );
          assert.deepStrictEqual(calls, []);

          stream.say({ type: "start" });
          yield* Effect.sleep("20 millis");
          assert.deepStrictEqual(calls, [
            ["logs", "--follow", "--timestamps", "--tail", "100", first],
          ]);

          stream.say({ type: "stop" });
          yield* Effect.sleep("20 millis");
          assert.strictEqual(interrupted, 1);

          live = {};
          yield* siteLogs.reconcile;
          assert.strictEqual(stream.current()?.open, false);
        }).pipe(Effect.scoped, Effect.provide(Layer.merge(layer, liveSites)));
      }),
  );
});
