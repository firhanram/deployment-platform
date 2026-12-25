import {
  AgentSiteLogMessage,
  type SiteLogControl,
  type SiteLogLine,
  siteLogLimits,
  siteLogPing,
  siteLogPong,
  type ViewerSiteLogMessage,
} from "@dp/agent-api";
import { Option, Schema } from "effect";
import type { Peer } from "../logs/log-stream.ts";

const decodeAgentMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(AgentSiteLogMessage),
);

const encoder = new TextEncoder();
const byteLength = (text: string) => encoder.encode(text).byteLength;

const send = (peer: Peer, message: SiteLogControl | ViewerSiteLogMessage) => {
  try {
    peer.send(JSON.stringify(message));
  } catch {
    // A peer that went away is dropped by the runtime's close event.
  }
};

const broadcast = (
  viewers: ReadonlyArray<Peer>,
  message: ViewerSiteLogMessage,
) => {
  for (const viewer of viewers) send(viewer, message);
};

const clip = (line: SiteLogLine): SiteLogLine => ({
  time: Number.isFinite(line.time) ? line.time : 0,
  source: line.source,
  text:
    line.text.length > siteLogLimits.lineLength
      ? `${line.text.slice(0, siteLogLimits.lineLength - 1)}…`
      : line.text,
});

// The agent trims output too, so this only matters for a misbehaving agent.
const keepWithinBatch = (lines: ReadonlyArray<SiteLogLine>) => {
  const kept: Array<{ line: SiteLogLine; bytes: number }> = [];
  let total = 0;
  for (const line of lines.map(clip)) {
    const bytes = byteLength(line.text);
    if (
      kept.length >= siteLogLimits.batchLines ||
      total + bytes > siteLogLimits.batchBytes
    ) {
      break;
    }
    kept.push({ line, bytes });
    total += bytes;
  }
  return kept;
};

interface Session {
  readonly deploymentId: string;
  readonly lines: Array<{ line: SiteLogLine; bytes: number }>;
  bytes: number;
}

// Relays a site's output from the agent to every open page, and keeps the
// newest lines of the current session in memory for a page that opens later.
// Nothing is stored: Docker keeps the log on the VPS. If the object is evicted
// the session is forgotten, and the next page to open asks the agent for a
// new one, which starts again from the container's newest lines.
export const makeSiteLogRelay = () => {
  let session: Session | undefined;
  // Set once a start is asked for, so a second page opening before the
  // session begins does not restart it.
  let starting = false;

  const forget = () => {
    session = undefined;
    starting = false;
  };

  return {
    agentConnected: (agent: Peer, viewers: ReadonlyArray<Peer>) => {
      forget();
      if (viewers.length > 0) starting = true;
      send(agent, { type: viewers.length > 0 ? "start" : "stop" });
      broadcast(viewers, { type: "agent", connected: true });
    },

    agentLeft: (viewers: ReadonlyArray<Peer>) => {
      forget();
      broadcast(viewers, { type: "agent", connected: false });
    },

    viewerJoined: (viewer: Peer, agent: Peer | undefined) => {
      send(viewer, { type: "agent", connected: agent !== undefined });
      if (session !== undefined) {
        send(viewer, {
          type: "session",
          deploymentId: session.deploymentId,
          lines: session.lines.map(({ line }) => line),
        });
      } else if (agent !== undefined && !starting) {
        starting = true;
        send(agent, { type: "start" });
      }
    },

    viewerLeft: (remaining: number, agent: Peer | undefined) => {
      if (remaining > 0) return;
      forget();
      if (agent !== undefined) send(agent, { type: "stop" });
    },

    receiveFromAgent: (
      raw: string | ArrayBuffer,
      agent: Peer,
      viewers: ReadonlyArray<Peer>,
    ) => {
      if (raw === siteLogPing) {
        agent.send(siteLogPong);
        return;
      }
      const message =
        typeof raw === "string" ? decodeAgentMessage(raw) : Option.none();
      if (Option.isNone(message)) {
        agent.close(1003, "The site log accepts only log messages");
        return;
      }
      // A stop can cross a batch already on its way, or be lost with a
      // connection, so the agent is told again.
      if (viewers.length === 0) {
        forget();
        send(agent, { type: "stop" });
        return;
      }
      if (message.value.type === "session") {
        const { deploymentId } = message.value;
        session = { deploymentId, lines: [], bytes: 0 };
        starting = false;
        broadcast(viewers, { type: "session", deploymentId, lines: [] });
        return;
      }

      const kept = keepWithinBatch(message.value.lines);
      if (kept.length === 0) return;
      if (session !== undefined) {
        const current = session;
        for (const entry of kept) {
          current.lines.push(entry);
          current.bytes += entry.bytes;
        }
        while (
          current.lines.length > siteLogLimits.keptLines ||
          current.bytes > siteLogLimits.keptBytes
        ) {
          current.bytes -= current.lines.shift()?.bytes ?? 0;
        }
      }
      broadcast(viewers, {
        type: "lines",
        lines: kept.map(({ line }) => line),
      });
    },

    forget,
  };
};

export type SiteLogRelay = ReturnType<typeof makeSiteLogRelay>;
