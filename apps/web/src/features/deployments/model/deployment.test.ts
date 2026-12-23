import { describe, expect, it } from "vitest";
import { type Deployment, deploymentSource, isInProgress } from "./deployment";

const deployment = (overrides: Partial<Deployment>): Deployment => ({
  id: "d1",
  siteId: "s1",
  branch: "main",
  commit: "",
  commitMessage: "",
  status: "queued",
  failedStep: null,
  failureReason: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  finishedAt: null,
  ...overrides,
});

describe("deploymentSource", () => {
  it("shows the branch until the commit is known", () => {
    expect(deploymentSource(deployment({}))).toBe("main");
  });

  it("shows the first line of the commit message", () => {
    expect(
      deploymentSource(
        deployment({
          commit: "9edba12",
          commitMessage: "Listen on localhost by default\n\nDetails",
        }),
      ),
    ).toBe("Listen on localhost by default");
  });
});

describe("isInProgress", () => {
  it.each([
    ["queued", true],
    ["building", true],
    ["live", false],
    ["failed", false],
    ["superseded", false],
  ] as const)("%s is in progress: %s", (status, expected) => {
    expect(isInProgress(deployment({ status }))).toBe(expected);
  });

  it("is false without a deployment", () => {
    expect(isInProgress(undefined)).toBe(false);
  });
});
