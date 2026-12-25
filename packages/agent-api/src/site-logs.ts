import { Schema } from "effect";
import { logLimits } from "./logs.ts";

// A site log is the output of the container serving a site. Docker keeps it
// on the VPS, so the dashboard holds only what an open page needs.
export const siteLogLimits = {
  lineLength: logLimits.lineLength,
  // How many of the container's newest lines a session starts with.
  tailLines: 100,
  // The agent sends at most one batch every flushDelay milliseconds, of at
  // most batchLines and batchBytes, so a site that prints a lot cannot run up
  // requests, and a batch of short lines still fits in one WebSocket message.
  flushDelay: 500,
  batchLines: 1000,
  batchBytes: 128 * 1024,
  // What the log stream keeps in memory for a page that opens mid-session.
  keptLines: 1000,
  keptBytes: 256 * 1024,
} as const;

// `agent` marks a line the agent wrote, such as a note that lines were
// skipped, rather than one the site printed.
export const SiteLogSource = Schema.Literals(["stdout", "stderr", "agent"]);
export type SiteLogSource = typeof SiteLogSource.Type;

export const SiteLogLine = Schema.Struct({
  time: Schema.Number,
  source: SiteLogSource,
  text: Schema.String,
});
export type SiteLogLine = typeof SiteLogLine.Type;

// Agent to site log stream. A session is one run of `docker logs`: it starts
// with the newest lines of the deployment's container, and every line after
// it belongs to that container.
export const AgentSiteLogMessage = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("session"),
    deploymentId: Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(64),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("lines"),
    lines: Schema.Array(SiteLogLine).check(
      Schema.isMaxLength(siteLogLimits.batchLines),
    ),
  }),
]);
export type AgentSiteLogMessage = typeof AgentSiteLogMessage.Type;

// Site log stream to agent: start a new session, or stop, because a page
// opened or the last one closed.
export const SiteLogControl = Schema.Struct({
  type: Schema.Literals(["start", "stop"]),
});
export type SiteLogControl = typeof SiteLogControl.Type;

// Answered by the stream without waking it, so an idle connection costs
// nothing and the agent notices one that silently died.
export const siteLogPing = "ping";
export const siteLogPong = "pong";

// Site log stream to browser. `session` replaces every line shown, `lines`
// adds to them, and `agent` says whether the agent is connected.
export type ViewerSiteLogMessage =
  | {
      readonly type: "session";
      readonly deploymentId: string;
      readonly lines: ReadonlyArray<SiteLogLine>;
    }
  | { readonly type: "lines"; readonly lines: ReadonlyArray<SiteLogLine> }
  | { readonly type: "agent"; readonly connected: boolean };

export const siteLogsPath = (slug: string) => `/api/agent/sites/${slug}/logs`;
