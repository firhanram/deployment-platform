import {
  AgentLogMessage,
  type LogAck,
  type LogChunk,
  type LogLine,
  logLimits,
  truncatedNotice,
  type ViewerLogMessage,
} from "@dp/agent-api";
import { Option, Schema } from "effect";

export interface LogStore {
  lastSeq(): number;
  totalBytes(): number;
  append(chunk: LogChunk, bytes: number): void;
  chunksAfter(seq: number): ReadonlyArray<LogChunk>;
  isEnded(): boolean;
  markEnded(): void;
}

export interface Peer {
  send(message: string): void;
  close(code: number, reason: string): void;
}

const decodeAgentMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(AgentLogMessage),
);

const encoder = new TextEncoder();
const byteLength = (text: string) => encoder.encode(text).byteLength;

const send = (peer: Peer, message: LogAck | ViewerLogMessage) => {
  try {
    peer.send(JSON.stringify(message));
  } catch {
    // A browser that went away is dropped by the runtime's close event.
  }
};

const ack = (store: LogStore): LogAck => ({
  type: "ack",
  seq: store.lastSeq(),
});

const clip = (line: LogLine): LogLine => ({
  time: Number.isFinite(line.time) ? line.time : 0,
  text:
    line.text.length > logLimits.lineLength
      ? `${line.text.slice(0, logLimits.lineLength - 1)}…`
      : line.text,
});

// The agent trims output too, so this only matters for a misbehaving agent.
// What does not fit is dropped, and the log says so once.
const keepWithinLimits = (lines: ReadonlyArray<LogLine>, used: number) => {
  const kept: Array<LogLine> = [];
  let bytes = 0;
  for (const line of lines.map(clip)) {
    const size = byteLength(line.text);
    if (bytes + size > logLimits.chunkBytes) break;
    if (used + bytes + size > logLimits.totalBytes) {
      kept.push({ time: line.time, text: truncatedNotice });
      return { lines: kept, bytes: logLimits.totalBytes - used };
    }
    kept.push(line);
    bytes += size;
  }
  return { lines: kept, bytes };
};

export const greetAgent = (store: LogStore, agent: Peer) =>
  send(agent, ack(store));

export const receiveFromAgent = (
  store: LogStore,
  raw: string | ArrayBuffer,
  agent: Peer,
  viewers: ReadonlyArray<Peer>,
) => {
  const message =
    typeof raw === "string" ? decodeAgentMessage(raw) : Option.none();
  if (Option.isNone(message)) {
    agent.close(1003, "The log stream accepts only log messages");
    return;
  }
  if (message.value.type === "end") {
    if (!store.isEnded()) {
      store.markEnded();
      for (const viewer of viewers) send(viewer, { type: "end" });
    }
    return;
  }

  const { chunk } = message.value;
  // A repeated chunk is confirmed again but not stored, and a chunk after a
  // gap waits until the agent resends the missing ones.
  if (chunk.seq !== store.lastSeq() + 1 || store.isEnded()) {
    send(agent, ack(store));
    return;
  }

  const used = store.totalBytes();
  const isFull = used >= logLimits.totalBytes;
  const { lines, bytes } = isFull
    ? { lines: [], bytes: 0 }
    : keepWithinLimits(chunk.lines, used);
  // An emptied chunk is still stored, so the numbering keeps no gaps.
  const stored: LogChunk = { seq: chunk.seq, lines };
  store.append(stored, bytes);
  if (lines.length > 0) {
    for (const viewer of viewers) {
      send(viewer, { type: "chunks", chunks: [stored] });
    }
  }
  send(agent, ack(store));
};

// Replays what the browser has not seen, in messages small enough for one
// WebSocket frame. Nothing else runs between the replay and later broadcasts,
// so no chunk is missed, and the browser skips any it already has.
export const replayTo = (store: LogStore, viewer: Peer, after: number) => {
  let batch: Array<LogChunk> = [];
  let bytes = 0;
  for (const chunk of store.chunksAfter(after)) {
    if (chunk.lines.length === 0) continue;
    const size = chunk.lines.reduce(
      (total, line) => total + byteLength(line.text),
      0,
    );
    if (batch.length > 0 && bytes + size > logLimits.chunkBytes * 2) {
      send(viewer, { type: "chunks", chunks: batch });
      batch = [];
      bytes = 0;
    }
    batch.push(chunk);
    bytes += size;
  }
  if (batch.length > 0) send(viewer, { type: "chunks", chunks: batch });
  if (store.isEnded()) send(viewer, { type: "end" });
};

export const parseAfter = (value: string | null) => {
  const after = Number(value ?? "0");
  return Number.isSafeInteger(after) && after >= 0 ? after : 0;
};
