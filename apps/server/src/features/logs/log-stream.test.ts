import { type LogChunk, logLimits, truncatedNotice } from "@dp/agent-api";
import { assert, describe, it } from "@effect/vitest";
import {
  greetAgent,
  type LogStore,
  type Peer,
  receiveFromAgent,
  replayTo,
} from "./log-stream.ts";

const memoryStore = () => {
  const chunks: Array<{ chunk: LogChunk; bytes: number }> = [];
  let ended = false;
  const store: LogStore = {
    lastSeq: () => chunks.at(-1)?.chunk.seq ?? 0,
    totalBytes: () => chunks.reduce((total, { bytes }) => total + bytes, 0),
    append: (chunk, bytes) => {
      chunks.push({ chunk, bytes });
    },
    chunksAfter: (seq) =>
      chunks.map(({ chunk }) => chunk).filter((chunk) => chunk.seq > seq),
    isEnded: () => ended,
    markEnded: () => {
      ended = true;
    },
  };
  return store;
};

const fakePeer = () => {
  const received: Array<unknown> = [];
  let closed: { code: number; reason: string } | undefined;
  const peer: Peer = {
    send: (message) => {
      received.push(JSON.parse(message));
    },
    close: (code, reason) => {
      closed = { code, reason };
    },
  };
  return {
    peer,
    received,
    closed: () => closed,
  };
};

const chunk = (seq: number, ...texts: Array<string>) =>
  JSON.stringify({
    type: "chunk",
    chunk: { seq, lines: texts.map((text) => ({ time: seq * 1000, text })) },
  });

const viewerLines = (received: ReadonlyArray<unknown>) =>
  received.flatMap((message) =>
    (message as { type: string }).type === "chunks"
      ? (message as { chunks: Array<LogChunk> }).chunks.flatMap((c) =>
          c.lines.map((line) => line.text),
        )
      : [],
  );

describe("log stream", () => {
  it("stores chunks, confirms them and forwards them to every browser", () => {
    const store = memoryStore();
    const agent = fakePeer();
    const first = fakePeer();
    const second = fakePeer();

    greetAgent(store, agent.peer);
    receiveFromAgent(store, chunk(1, "$ npm ci"), agent.peer, [
      first.peer,
      second.peer,
    ]);
    receiveFromAgent(store, chunk(2, "added 214 packages"), agent.peer, [
      first.peer,
    ]);

    assert.deepStrictEqual(agent.received, [
      { type: "ack", seq: 0 },
      { type: "ack", seq: 1 },
      { type: "ack", seq: 2 },
    ]);
    assert.deepStrictEqual(viewerLines(first.received), [
      "$ npm ci",
      "added 214 packages",
    ]);
    assert.deepStrictEqual(viewerLines(second.received), ["$ npm ci"]);
  });

  it("stores a resent chunk once", () => {
    const store = memoryStore();
    const agent = fakePeer();
    const viewer = fakePeer();

    receiveFromAgent(store, chunk(1, "one"), agent.peer, [viewer.peer]);
    receiveFromAgent(store, chunk(1, "one"), agent.peer, [viewer.peer]);
    receiveFromAgent(store, chunk(2, "two"), agent.peer, [viewer.peer]);

    assert.deepStrictEqual(viewerLines(viewer.received), ["one", "two"]);
    assert.strictEqual(store.lastSeq(), 2);
    assert.deepStrictEqual(agent.received.at(1), { type: "ack", seq: 1 });
  });

  it("waits for the missing chunk after a gap", () => {
    const store = memoryStore();
    const agent = fakePeer();

    receiveFromAgent(store, chunk(1, "one"), agent.peer, []);
    receiveFromAgent(store, chunk(3, "three"), agent.peer, []);

    assert.strictEqual(store.lastSeq(), 1);
    assert.deepStrictEqual(agent.received.at(-1), { type: "ack", seq: 1 });
  });

  it("tells a reconnecting agent where to resume", () => {
    const store = memoryStore();
    receiveFromAgent(store, chunk(1, "one"), fakePeer().peer, []);
    receiveFromAgent(store, chunk(2, "two"), fakePeer().peer, []);

    const agent = fakePeer();
    greetAgent(store, agent.peer);

    assert.deepStrictEqual(agent.received, [{ type: "ack", seq: 2 }]);
  });

  it("replays earlier lines in order to a browser that opens mid-build", () => {
    const store = memoryStore();
    const agent = fakePeer();
    for (let seq = 1; seq <= 3; seq++) {
      receiveFromAgent(store, chunk(seq, `line ${seq}`), agent.peer, []);
    }

    const viewer = fakePeer();
    replayTo(store, viewer.peer, 0);
    receiveFromAgent(store, chunk(4, "line 4"), agent.peer, [viewer.peer]);

    assert.deepStrictEqual(viewerLines(viewer.received), [
      "line 1",
      "line 2",
      "line 3",
      "line 4",
    ]);
  });

  it("replays only what a reconnecting browser missed", () => {
    const store = memoryStore();
    const agent = fakePeer();
    for (let seq = 1; seq <= 3; seq++) {
      receiveFromAgent(store, chunk(seq, `line ${seq}`), agent.peer, []);
    }

    const viewer = fakePeer();
    replayTo(store, viewer.peer, 2);

    assert.deepStrictEqual(viewerLines(viewer.received), ["line 3"]);
  });

  it("tells browsers when the log is complete", () => {
    const store = memoryStore();
    const agent = fakePeer();
    const live = fakePeer();
    receiveFromAgent(store, chunk(1, "done"), agent.peer, []);
    receiveFromAgent(store, JSON.stringify({ type: "end" }), agent.peer, [
      live.peer,
    ]);

    const later = fakePeer();
    replayTo(store, later.peer, 0);

    assert.deepStrictEqual(live.received, [{ type: "end" }]);
    assert.deepStrictEqual(later.received.at(-1), { type: "end" });
    assert.deepStrictEqual(viewerLines(later.received), ["done"]);
  });

  it("shortens long lines", () => {
    const store = memoryStore();
    const viewer = fakePeer();

    receiveFromAgent(store, chunk(1, "x".repeat(10_000)), fakePeer().peer, [
      viewer.peer,
    ]);

    const [line] = viewerLines(viewer.received);
    assert.strictEqual(line?.length, logLimits.lineLength);
    assert.isTrue(line?.endsWith("…"));
  });

  it("stops keeping lines past the size limit and says so once", () => {
    const store = memoryStore();
    const agent = fakePeer();
    const viewer = fakePeer();
    const line = "y".repeat(logLimits.lineLength - 1);
    const linesPerChunk = Math.floor(logLimits.chunkBytes / line.length);
    const chunksToFill =
      Math.ceil(logLimits.totalBytes / (linesPerChunk * line.length)) + 2;

    for (let seq = 1; seq <= chunksToFill; seq++) {
      receiveFromAgent(
        store,
        chunk(seq, ...Array.from({ length: linesPerChunk }, () => line)),
        agent.peer,
        [viewer.peer],
      );
    }

    const lines = viewerLines(viewer.received);
    assert.strictEqual(lines.filter((l) => l === truncatedNotice).length, 1);
    assert.strictEqual(lines.at(-1), truncatedNotice);
    assert.isAtMost(
      lines.reduce((total, l) => total + l.length, 0),
      logLimits.totalBytes + truncatedNotice.length,
    );
    assert.deepStrictEqual(agent.received.at(-1), {
      type: "ack",
      seq: chunksToFill,
    });
  });

  it("closes an agent connection that sends something else", () => {
    const store = memoryStore();
    const agent = fakePeer();

    receiveFromAgent(store, "<script>", agent.peer, []);

    assert.strictEqual(agent.closed()?.code, 1003);
    assert.strictEqual(store.lastSeq(), 0);
  });
});
