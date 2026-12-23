import { type LogChunk, logLimits, truncatedNotice } from "@dp/agent-api";
import { Option, Redacted } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ConnectLog,
  flushDelay,
  knownSecrets,
  makeLineReader,
  makeLogSender,
  maskSecrets,
} from "./build-log.ts";
import type { AgentSettings } from "./settings.ts";

const deploymentId = "5d3c1f7a-2b4e-4c6d-8e9f-a0b1c2d3e4f5";

// A log stream that stores chunks the way the Durable Object does: in order,
// once each, confirming how far it has.
const fakeStream = () => {
  const stored: Array<LogChunk> = [];
  const paths: Array<string> = [];
  let ended = false;
  let current:
    | {
        handlers: Parameters<ConnectLog>[1];
        open: boolean;
        sent: Array<unknown>;
      }
    | undefined;

  const lastSeq = () => stored.at(-1)?.seq ?? 0;
  const connect: ConnectLog = (path, handlers) => {
    paths.push(path);
    const connection = { handlers, open: true, sent: [] as Array<unknown> };
    current = connection;
    return {
      send: (message) => {
        if (!connection.open) return;
        const parsed = JSON.parse(message);
        connection.sent.push(parsed);
        if (parsed.type === "end") ended = true;
        if (parsed.type === "chunk" && parsed.chunk.seq === lastSeq() + 1) {
          stored.push(parsed.chunk);
        }
      },
      close: () => {
        connection.open = false;
      },
    };
  };

  return {
    connect,
    paths,
    stored,
    lines: () => stored.flatMap((chunk) => chunk.lines.map((l) => l.text)),
    ended: () => ended,
    current: () => current,
    greet: () =>
      current?.handlers.onMessage(
        JSON.stringify({ type: "ack", seq: lastSeq() }),
      ),
    ack: () =>
      current?.handlers.onMessage(
        JSON.stringify({ type: "ack", seq: lastSeq() }),
      ),
    drop: () => {
      if (current) current.open = false;
      current?.handlers.onClose();
    },
  };
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("makeLineReader", () => {
  it("joins output split across reads into whole lines", () => {
    const reader = makeLineReader((text) => text);
    expect(reader.push("$ npm ", 1).map((l) => l.text)).toEqual([]);
    expect(reader.push("ci\nadded 1", 2)).toEqual([
      { time: 2, text: "$ npm ci" },
    ]);
    expect(reader.flush(3)).toEqual([{ time: 3, text: "added 1" }]);
  });

  it("masks a secret split across two reads", () => {
    const reader = makeLineReader(maskSecrets(["ghp_secret"]));
    reader.push("token ghp_se");
    expect(reader.push("cret used\n").map((l) => l.text)).toEqual([
      "token *** used",
    ]);
  });

  it("removes terminal colours and keeps the last redraw of a line", () => {
    const reader = makeLineReader((text) => text);
    const lines = reader.push(
      "\x1b[32mdone\x1b[0m\r\nprogress 10%\rprogress 100%\n",
    );
    expect(lines.map((l) => l.text)).toEqual(["done", "progress 100%"]);
  });

  it("shortens long lines", () => {
    const reader = makeLineReader((text) => text);
    const [line] = reader.push(`${"x".repeat(10_000)}\n`);
    expect(line?.text).toHaveLength(logLimits.lineLength);
  });
});

describe("knownSecrets", () => {
  it("includes the GitHub token as git sends it", () => {
    const secrets = knownSecrets({
      accessClientId: Redacted.make("client.access"),
      accessClientSecret: Redacted.make("client-secret"),
      githubToken: Option.some(Redacted.make("ghp_token")),
    } as AgentSettings["Service"]);
    expect(secrets).toEqual([
      "client.access",
      "client-secret",
      "ghp_token",
      Buffer.from("x-access-token:ghp_token").toString("base64"),
    ]);
  });
});

describe("makeLogSender", () => {
  const start = () => {
    const stream = fakeStream();
    const sender = makeLogSender({
      deploymentId,
      connect: stream.connect,
      mask: maskSecrets(["ghp_token"]),
    });
    return { stream, sender };
  };

  it("connects to the deployment's log and sends output in numbered groups", () => {
    const { stream, sender } = start();
    stream.greet();

    sender.write("one\ntwo\n");
    sender.line("three");
    expect(stream.stored).toEqual([]);
    vi.advanceTimersByTime(flushDelay);
    sender.write("four\n");
    vi.advanceTimersByTime(flushDelay);

    expect(stream.paths).toEqual([
      `/api/agent/deployments/${deploymentId}/logs`,
    ]);
    expect(stream.stored.map((chunk) => chunk.seq)).toEqual([1, 2]);
    expect(stream.lines()).toEqual(["one", "two", "three", "four"]);
  });

  it("masks secrets before sending", () => {
    const { stream, sender } = start();
    stream.greet();
    sender.write("Authorization: ghp_token\n");
    vi.advanceTimersByTime(flushDelay);
    expect(stream.lines()).toEqual(["Authorization: ***"]);
  });

  it("resends what was not confirmed after a reconnect, without repeats", () => {
    const { stream, sender } = start();
    stream.greet();
    sender.write("one\n");
    vi.advanceTimersByTime(flushDelay);
    stream.ack();

    stream.drop();
    sender.write("two\n");
    vi.advanceTimersByTime(flushDelay);
    sender.write("three\n");
    vi.advanceTimersByTime(flushDelay);
    expect(stream.lines()).toEqual(["one"]);

    vi.advanceTimersByTime(1000);
    stream.greet();

    expect(stream.paths).toHaveLength(2);
    expect(stream.lines()).toEqual(["one", "two", "three"]);
    expect(stream.current()?.sent).toEqual([
      { type: "chunk", chunk: expect.objectContaining({ seq: 2 }) },
      { type: "chunk", chunk: expect.objectContaining({ seq: 3 }) },
    ]);
  });

  it("holds output until the stream answers", () => {
    const { stream, sender } = start();
    sender.write("early\n");
    vi.advanceTimersByTime(flushDelay);
    expect(stream.lines()).toEqual([]);

    stream.greet();
    expect(stream.lines()).toEqual(["early"]);
  });

  it("ends the log once every line is confirmed", async () => {
    const { stream, sender } = start();
    stream.greet();
    sender.write("last line without an end");

    const done = sender.end();
    expect(stream.ended()).toBe(false);
    stream.ack();
    await done;

    expect(stream.lines()).toEqual(["last line without an end"]);
    expect(stream.ended()).toBe(true);
    expect(stream.current()?.open).toBe(false);
  });

  it("gives up waiting when the stream never answers", async () => {
    const { stream, sender } = start();
    sender.write("lost\n");
    const done = sender.end();
    vi.advanceTimersByTime(10_000);
    await done;
    expect(stream.ended()).toBe(false);
    expect(stream.current()?.open).toBe(false);
  });

  it("stops sending past the size limit and says so", () => {
    const { stream, sender } = start();
    stream.greet();
    const line = "z".repeat(1000);
    for (let i = 0; i < (logLimits.totalBytes / 1000) * 1.5; i++) {
      sender.write(`${line}\n`);
      if (i % 100 === 0) stream.ack();
    }
    vi.advanceTimersByTime(flushDelay);
    stream.ack();

    const lines = stream.lines();
    expect(lines.at(-1)).toBe(truncatedNotice);
    expect(lines.filter((l) => l === truncatedNotice)).toHaveLength(1);
    for (const chunk of stream.stored) {
      const bytes = chunk.lines.reduce((total, l) => total + l.text.length, 0);
      expect(bytes).toBeLessThanOrEqual(logLimits.chunkBytes);
    }
  });
});
