import { Schema } from "effect";

// Limits shared by the agent, which trims output before sending it, and the
// log stream, which enforces them again before storing anything.
export const logLimits = {
  lineLength: 2000,
  // Keeps each WebSocket message well under Cloudflare's 1 MiB limit.
  chunkBytes: 128 * 1024,
  totalBytes: 2 * 1024 * 1024,
} as const;

export const truncatedNotice = `The log is longer than ${logLimits.totalBytes / 1024 / 1024} MB, so the rest was not kept.`;

export const LogLine = Schema.Struct({
  time: Schema.Number,
  text: Schema.String,
});
export type LogLine = typeof LogLine.Type;

export const LogChunk = Schema.Struct({
  seq: Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0)),
  lines: Schema.Array(LogLine),
});
export type LogChunk = typeof LogChunk.Type;

// Agent to log stream. Chunks are numbered from 1 with no gaps, and the agent
// keeps each one until the stream confirms it.
export const AgentLogMessage = Schema.Union([
  Schema.Struct({ type: Schema.Literal("chunk"), chunk: LogChunk }),
  Schema.Struct({ type: Schema.Literal("end") }),
]);
export type AgentLogMessage = typeof AgentLogMessage.Type;

// Log stream to agent: every chunk up to `seq` is stored. Sent on connect too,
// so a reconnecting agent knows where to resume.
export const LogAck = Schema.Struct({
  type: Schema.Literal("ack"),
  seq: Schema.Number,
});
export type LogAck = typeof LogAck.Type;

// Log stream to browser.
export type ViewerLogMessage =
  | { readonly type: "chunks"; readonly chunks: ReadonlyArray<LogChunk> }
  | { readonly type: "end" };

export const logsPath = (deploymentId: string) =>
  `/api/agent/deployments/${deploymentId}/logs`;
