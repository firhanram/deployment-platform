export interface LogLine {
  time: number;
  text: string;
}

export interface LogChunk {
  seq: number;
  lines: LogLine[];
}

export type LogMessage =
  { type: "chunks"; chunks: LogChunk[] } | { type: "end" };

export interface BuildLogState {
  lines: LogLine[];
  lastSeq: number;
  ended: boolean;
}

export const emptyBuildLog: BuildLogState = {
  lines: [],
  lastSeq: 0,
  ended: false,
};

export function parseLogMessage(data: unknown): LogMessage | undefined {
  if (typeof data !== "string") return undefined;
  try {
    const message = JSON.parse(data) as LogMessage;
    if (message.type === "end") return message;
    if (message.type === "chunks" && Array.isArray(message.chunks)) {
      return message;
    }
  } catch {
    // Ignored: the stream only sends JSON.
  }
  return undefined;
}

// Chunks are numbered, so a chunk already shown, such as one replayed after a
// reconnect, is skipped instead of repeated.
export function applyLogMessage(
  state: BuildLogState,
  message: LogMessage,
): BuildLogState {
  if (message.type === "end") {
    return state.ended ? state : { ...state, ended: true };
  }
  const fresh = message.chunks
    .filter((chunk) => chunk.seq > state.lastSeq)
    .sort((a, b) => a.seq - b.seq);
  if (fresh.length === 0) return state;
  return {
    ...state,
    lines: [...state.lines, ...fresh.flatMap((chunk) => chunk.lines)],
    lastSeq: fresh.at(-1)?.seq ?? state.lastSeq,
  };
}

export const logUrl = (
  location: { protocol: string; host: string },
  deploymentId: string,
  after: number,
) =>
  `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/api/deployments/${encodeURIComponent(deploymentId)}/logs?after=${after}`;

const twoDigits = (value: number) => String(value).padStart(2, "0");

export const formatLogTime = (time: number) => {
  const date = new Date(time);
  return `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}:${twoDigits(date.getSeconds())}`;
};

export const lineCount = (shown: number, total: number) => {
  const noun = (count: number) => (count === 1 ? "line" : "lines");
  return shown === total
    ? `${total} ${noun(total)}`
    : `${shown} of ${total} ${noun(total)}`;
};

export const findInLog = <Line extends LogLine>(
  lines: Line[],
  query: string,
) => {
  const needle = query.trim().toLowerCase();
  return needle === ""
    ? lines
    : lines.filter((line) => line.text.toLowerCase().includes(needle));
};

export const logAsText = (lines: LogLine[]) =>
  lines.map((line) => `${formatLogTime(line.time)}  ${line.text}`).join("\n");

// Waits longer after each failed attempt, up to 10 seconds.
export const reconnectDelay = (attempt: number) =>
  Math.min(1000 * 2 ** attempt, 10_000);

export const formatDuration = (milliseconds: number) => {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
};
