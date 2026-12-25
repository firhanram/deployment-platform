import { describe, expect, it } from "vitest";
import {
  currentUsage,
  formatBytes,
  memoryShare,
  type SiteUsage,
} from "./usage";

const reading = (overrides: Partial<SiteUsage> = {}): SiteUsage => ({
  siteId: "s1",
  memoryBytes: 48_000_000,
  memoryLimitBytes: 4_000_000_000,
  measuredAt: "2026-01-01T00:08:00.000Z",
  ...overrides,
});

const now = new Date("2026-01-01T00:10:00.000Z").getTime();

describe("formatBytes", () => {
  it("uses the largest unit below 1000", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(48_200_000)).toBe("48 MB");
    expect(formatBytes(512_400_000)).toBe("512 MB");
    expect(formatBytes(3_840_000_000)).toBe("3.8 GB");
    expect(formatBytes(2_000_000_000)).toBe("2 GB");
  });
});

describe("memoryShare", () => {
  it("rounds to a whole percent", () => {
    expect(memoryShare(reading({ memoryBytes: 1_000_000_000 }))).toBe("25%");
  });

  it("shows a small share as under 1%", () => {
    expect(memoryShare(reading({ memoryBytes: 4_000_000 }))).toBe("<1%");
  });

  it("is empty without a limit", () => {
    expect(memoryShare(reading({ memoryLimitBytes: 0 }))).toBe("");
  });
});

describe("currentUsage", () => {
  it("finds the site's reading from the last 3 minutes", () => {
    expect(currentUsage([reading()], "s1", now)).toEqual(reading());
    expect(currentUsage([reading()], "s2", now)).toBeUndefined();
  });

  it("ignores an older reading", () => {
    expect(
      currentUsage(
        [reading({ measuredAt: "2026-01-01T00:06:59.000Z" })],
        "s1",
        now,
      ),
    ).toBeUndefined();
  });
});
