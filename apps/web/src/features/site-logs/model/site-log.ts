export type SiteLogSource = "stdout" | "stderr" | "agent";

export interface SiteLogLine {
  time: number;
  source: SiteLogSource;
  text: string;
}

export type SiteLogMessage =
  | { type: "session"; deploymentId: string; lines: SiteLogLine[] }
  | { type: "lines"; lines: SiteLogLine[] }
  | { type: "agent"; connected: boolean };

export interface SiteLogState {
  // Unknown until the stream says, right after the page connects.
  agent: "unknown" | "connected" | "disconnected";
  // The live deployment whose container the lines come from, once a session
  // has started.
  deploymentId: string | undefined;
  lines: SiteLogLine[];
}

export const emptySiteLog: SiteLogState = {
  agent: "unknown",
  deploymentId: undefined,
  lines: [],
};

// A page left open on a busy site would otherwise grow without end.
export const keptLines = 5000;

const sources = new Set<unknown>(["stdout", "stderr", "agent"]);

const isLine = (value: unknown): value is SiteLogLine => {
  if (typeof value !== "object" || value === null) return false;
  const line = value as Record<string, unknown>;
  return (
    typeof line.time === "number" &&
    typeof line.text === "string" &&
    sources.has(line.source)
  );
};

const isLines = (value: unknown): value is SiteLogLine[] =>
  Array.isArray(value) && value.every(isLine);

export function parseSiteLogMessage(data: unknown): SiteLogMessage | undefined {
  if (typeof data !== "string") return undefined;
  let message: Record<string, unknown>;
  try {
    message = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (typeof message !== "object" || message === null) return undefined;
  if (message.type === "agent" && typeof message.connected === "boolean") {
    return { type: "agent", connected: message.connected };
  }
  if (message.type === "lines" && isLines(message.lines)) {
    return { type: "lines", lines: message.lines };
  }
  if (
    message.type === "session" &&
    typeof message.deploymentId === "string" &&
    isLines(message.lines)
  ) {
    return {
      type: "session",
      deploymentId: message.deploymentId,
      lines: message.lines,
    };
  }
  return undefined;
}

const keepNewest = (lines: SiteLogLine[]) =>
  lines.length > keptLines ? lines.slice(-keptLines) : lines;

// A session replaces every line shown: it starts from the container's newest
// lines, which may repeat some already shown.
export function applySiteLogMessage(
  state: SiteLogState,
  message: SiteLogMessage,
): SiteLogState {
  switch (message.type) {
    case "agent": {
      const agent = message.connected ? "connected" : "disconnected";
      return state.agent === agent ? state : { ...state, agent };
    }
    case "session":
      return {
        ...state,
        deploymentId: message.deploymentId,
        lines: keepNewest(message.lines),
      };
    case "lines":
      if (message.lines.length === 0) return state;
      return {
        ...state,
        lines: keepNewest([...state.lines, ...message.lines]),
      };
  }
}

export const siteLogUrl = (
  location: { protocol: string; host: string },
  siteId: string,
) =>
  `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/api/sites/${encodeURIComponent(siteId)}/logs`;

// The reason the server gives when it disconnects pages because the site was
// deleted. Any other close is retried.
export const siteDeletedReason = "The site was deleted";

export const isSiteDeletedClose = (event: { code: number; reason: string }) =>
  event.code === 1000 && event.reason === siteDeletedReason;

export type SiteLogConnection =
  "connecting" | "open" | "reconnecting" | "deleted";

export type SiteLogView =
  | { kind: "loading" }
  | { kind: "not-live" }
  | { kind: "deleted" }
  | {
      kind: "log";
      notice: "reconnecting" | "agent-offline" | undefined;
      empty: "loading" | "waiting" | "agent-offline";
    };

// What the page shows, from the stream and whether the site has a live
// deployment. Without one, no container runs, so the agent never connects to
// the stream and "agent offline" would mislead.
export function siteLogView(
  state: SiteLogState,
  connection: SiteLogConnection,
  hasLive: boolean | undefined,
): SiteLogView {
  if (connection === "deleted") return { kind: "deleted" };
  if (hasLive === undefined) return { kind: "loading" };
  if (!hasLive && state.lines.length === 0) return { kind: "not-live" };
  return {
    kind: "log",
    notice:
      connection === "reconnecting"
        ? "reconnecting"
        : state.agent === "disconnected"
          ? "agent-offline"
          : undefined,
    empty:
      state.deploymentId !== undefined
        ? "waiting"
        : state.agent === "disconnected"
          ? "agent-offline"
          : "loading",
  };
}
