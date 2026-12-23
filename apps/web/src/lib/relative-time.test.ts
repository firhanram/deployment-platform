import { describe, expect, it } from "vitest";
import { relativeTime } from "./relative-time";

const now = new Date("2026-12-23T12:00:00.000Z");

describe("relativeTime", () => {
  it.each([
    ["2026-12-23T11:59:30.000Z", "Just now"],
    ["2026-12-23T11:55:00.000Z", "5 minutes ago"],
    ["2026-12-23T10:00:00.000Z", "2 hours ago"],
    ["2026-12-22T11:00:00.000Z", "Yesterday"],
    ["2026-12-19T12:00:00.000Z", "4 days ago"],
    ["2026-12-09T12:00:00.000Z", "2 weeks ago"],
  ])("shows %s as %s", (iso, expected) => {
    expect(relativeTime(iso, now)).toBe(expected);
  });
});
