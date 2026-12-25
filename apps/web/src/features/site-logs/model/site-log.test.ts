import { describe, expect, it } from "vitest";
import {
  applySiteLogMessage,
  emptySiteLog,
  isSiteDeletedClose,
  keptLines,
  parseSiteLogMessage,
  type SiteLogLine,
  type SiteLogState,
  siteLogUrl,
  siteLogView,
} from "./site-log";

const line = (text: string, source: SiteLogLine["source"] = "stdout") => ({
  time: 0,
  source,
  text,
});

const texts = (state: SiteLogState) => state.lines.map((each) => each.text);

describe("applySiteLogMessage", () => {
  it("replaces every line when a session starts", () => {
    let state = applySiteLogMessage(emptySiteLog, {
      type: "session",
      deploymentId: "d1",
      lines: [line("a"), line("b")],
    });
    state = applySiteLogMessage(state, {
      type: "session",
      deploymentId: "d2",
      lines: [line("c")],
    });
    expect(texts(state)).toEqual(["c"]);
    expect(state.deploymentId).toBe("d2");
  });

  it("adds lines after the session's", () => {
    let state = applySiteLogMessage(emptySiteLog, {
      type: "session",
      deploymentId: "d1",
      lines: [line("a")],
    });
    state = applySiteLogMessage(state, {
      type: "lines",
      lines: [line("b"), line("c", "stderr")],
    });
    expect(texts(state)).toEqual(["a", "b", "c"]);
  });

  it("keeps only the newest lines", () => {
    const many = Array.from({ length: keptLines + 5 }, (_, index) =>
      line(String(index)),
    );
    const state = applySiteLogMessage(emptySiteLog, {
      type: "lines",
      lines: many,
    });
    expect(state.lines).toHaveLength(keptLines);
    expect(state.lines[0]?.text).toBe("5");
  });

  it("records whether the agent is connected, keeping the lines", () => {
    let state = applySiteLogMessage(emptySiteLog, {
      type: "lines",
      lines: [line("a")],
    });
    state = applySiteLogMessage(state, { type: "agent", connected: false });
    expect(state.agent).toBe("disconnected");
    expect(texts(state)).toEqual(["a"]);
  });
});

describe("parseSiteLogMessage", () => {
  it("accepts the stream's messages", () => {
    expect(parseSiteLogMessage('{"type":"agent","connected":true}')).toEqual({
      type: "agent",
      connected: true,
    });
    expect(
      parseSiteLogMessage(
        JSON.stringify({
          type: "session",
          deploymentId: "d1",
          lines: [line("a", "agent")],
        }),
      ),
    ).toEqual({
      type: "session",
      deploymentId: "d1",
      lines: [line("a", "agent")],
    });
  });

  it("ignores anything else", () => {
    expect(parseSiteLogMessage("<b>hi</b>")).toBeUndefined();
    expect(parseSiteLogMessage("null")).toBeUndefined();
    expect(parseSiteLogMessage('{"type":"other"}')).toBeUndefined();
    expect(parseSiteLogMessage(new ArrayBuffer(2))).toBeUndefined();
    expect(
      parseSiteLogMessage(
        JSON.stringify({
          type: "lines",
          lines: [{ ...line("a"), source: "x" }],
        }),
      ),
    ).toBeUndefined();
  });
});

describe("siteLogUrl", () => {
  it("opens the site's log by its ID", () => {
    expect(
      siteLogUrl({ protocol: "https:", host: "dash.example.com" }, "s1"),
    ).toBe("wss://dash.example.com/api/sites/s1/logs");
    expect(
      siteLogUrl({ protocol: "http:", host: "localhost:3000" }, "s1"),
    ).toBe("ws://localhost:3000/api/sites/s1/logs");
  });
});

describe("isSiteDeletedClose", () => {
  it("stops only when the site was deleted", () => {
    expect(
      isSiteDeletedClose({ code: 1000, reason: "The site was deleted" }),
    ).toBe(true);
    expect(isSiteDeletedClose({ code: 1006, reason: "" })).toBe(false);
  });
});

describe("siteLogView", () => {
  const session = applySiteLogMessage(emptySiteLog, {
    type: "session",
    deploymentId: "d1",
    lines: [],
  });

  it("waits for the deployments before choosing", () => {
    expect(siteLogView(emptySiteLog, "connecting", undefined)).toEqual({
      kind: "loading",
    });
  });

  it("says when no deployment is live, rather than that the agent is offline", () => {
    const state = applySiteLogMessage(emptySiteLog, {
      type: "agent",
      connected: false,
    });
    expect(siteLogView(state, "open", false)).toEqual({ kind: "not-live" });
  });

  it("loads, then waits for output once a session starts", () => {
    expect(siteLogView(emptySiteLog, "connecting", true)).toMatchObject({
      kind: "log",
      empty: "loading",
      notice: undefined,
    });
    expect(siteLogView(session, "open", true)).toMatchObject({
      empty: "waiting",
    });
  });

  it("says the agent is offline", () => {
    const state = applySiteLogMessage(emptySiteLog, {
      type: "agent",
      connected: false,
    });
    expect(siteLogView(state, "open", true)).toMatchObject({
      notice: "agent-offline",
      empty: "agent-offline",
    });
  });

  it("says the connection was lost, above that the agent is offline", () => {
    const state = applySiteLogMessage(session, {
      type: "agent",
      connected: false,
    });
    expect(siteLogView(state, "reconnecting", true)).toMatchObject({
      notice: "reconnecting",
    });
  });

  it("stops once the site is deleted", () => {
    expect(siteLogView(session, "deleted", true)).toEqual({ kind: "deleted" });
  });
});
