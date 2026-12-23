import { describe, expect, it } from "vitest";
import { isAgentOffline, offlineMessage } from "./agent-status";

const now = new Date("2026-01-01T00:10:00.000Z").getTime();

describe("isAgentOffline", () => {
  it("is online when seen in the last 3 minutes", () => {
    expect(
      isAgentOffline({ lastSeenAt: "2026-01-01T00:07:00.000Z" }, now),
    ).toBe(false);
  });

  it("is offline after 3 minutes", () => {
    expect(
      isAgentOffline({ lastSeenAt: "2026-01-01T00:06:59.000Z" }, now),
    ).toBe(true);
  });

  it("is offline when never seen", () => {
    expect(isAgentOffline({ lastSeenAt: null }, now)).toBe(true);
  });
});

describe("offlineMessage", () => {
  it("says how long the agent has been away", () => {
    expect(
      offlineMessage({ lastSeenAt: "2026-01-01T00:06:00.000Z" }, now),
    ).toBe(
      "The agent has not connected for 4 minutes. New deployments will wait until it is back.",
    );
  });

  it("says when the agent has never connected", () => {
    expect(offlineMessage({ lastSeenAt: null }, now)).toMatch(
      /^The agent has not connected yet\./,
    );
  });
});
