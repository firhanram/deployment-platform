import { describe, expect, it } from "vitest";
import { elapsedInWords, formatDuration, relativeTime } from "./time";

describe("formatDuration", () => {
  it.each([
    [0, "<1s"],
    [600, "<1s"],
    [2_400, "2s"],
    [57_000, "57s"],
    [64_000, "1m 4s"],
    [120_000, "2m"],
    [3_720_000, "1h 2m"],
  ])("formats %i ms as %j", (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });
});

describe("relativeTime", () => {
  const now = new Date("2026-01-10T12:00:00.000Z").getTime();

  it.each([
    ["2026-01-10T11:59:27.000Z", "33 seconds ago"],
    ["2026-01-10T10:00:00.000Z", "2 hours ago"],
    ["2026-01-09T11:00:00.000Z", "Yesterday"],
    ["2026-01-06T12:00:00.000Z", "4 days ago"],
    ["2025-12-27T12:00:00.000Z", "2 weeks ago"],
  ])("describes %s as %j", (iso, text) => {
    expect(relativeTime(iso, now)).toBe(text);
  });

  it("never describes a time in the future", () => {
    expect(relativeTime("2026-01-10T12:00:05.000Z", now)).toBe("Now");
  });
});

describe("elapsedInWords", () => {
  it.each([
    [4 * 60_000, "4 minutes"],
    [60_000, "1 minute"],
    [3 * 3600_000, "3 hours"],
  ])("describes %i ms as %j", (ms, text) => {
    expect(elapsedInWords(ms)).toBe(text);
  });
});
