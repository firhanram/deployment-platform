import { describe, expect, it } from "vitest";
import {
  canRollBack,
  type Deployment,
  deploymentDuration,
  deploymentSource,
  failureTitle,
  isInProgress,
  isSiteBusy,
  trackSteps,
} from "./deployment";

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
  steps: [],
  imageRemovedAt: null,
  rollbackStatus: null,
  rollbackFailureReason: null,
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

const at = (seconds: number) =>
  new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();

const now = new Date(at(40)).getTime();

const states = (d: Deployment) =>
  trackSteps(d, now).map((step) => [step.state, step.durationMs]);

describe("trackSteps", () => {
  it("shows every step as pending while queued", () => {
    expect(states(deployment({}))).toEqual([
      ["pending", null],
      ["pending", null],
      ["pending", null],
      ["pending", null],
    ]);
  });

  it("shows finished steps and the current one while building", () => {
    expect(
      states(
        deployment({
          status: "building",
          steps: [
            { name: "clone", startedAt: at(0), finishedAt: at(2) },
            { name: "build", startedAt: at(2), finishedAt: null },
          ],
        }),
      ),
    ).toEqual([
      ["done", 2000],
      ["current", 38000],
      ["pending", null],
      ["pending", null],
    ]);
  });

  it("ends at the failed step and leaves later steps empty", () => {
    expect(
      states(
        deployment({
          status: "failed",
          failedStep: "build",
          finishedAt: at(24),
          steps: [
            { name: "clone", startedAt: at(0), finishedAt: at(2) },
            { name: "build", startedAt: at(2), finishedAt: null },
          ],
        }),
      ),
    ).toEqual([
      ["done", 2000],
      ["failed", 22000],
      ["pending", null],
      ["pending", null],
    ]);
  });

  it("marks the failed step even when it never reported starting", () => {
    expect(
      states(deployment({ status: "failed", failedStep: "clone" }))[0],
    ).toEqual(["failed", null]);
  });
});

describe("deploymentDuration", () => {
  it("runs from the first step to the finish", () => {
    expect(
      deploymentDuration(
        deployment({
          status: "live",
          finishedAt: at(30),
          steps: [{ name: "clone", startedAt: at(3), finishedAt: at(5) }],
        }),
        now,
      ),
    ).toBe(27000);
  });

  it("runs until now while building", () => {
    expect(
      deploymentDuration(
        deployment({
          status: "building",
          steps: [{ name: "clone", startedAt: at(10), finishedAt: null }],
        }),
        now,
      ),
    ).toBe(30000);
  });

  it("is unknown before any step starts", () => {
    expect(deploymentDuration(deployment({}), now)).toBeNull();
  });
});

describe("failureTitle", () => {
  it("names the failed step", () => {
    expect(failureTitle(deployment({ failedStep: "healthCheck" }))).toBe(
      "Health check failed",
    );
  });
});

describe("canRollBack", () => {
  it("allows a superseded deployment whose image is kept", () => {
    expect(canRollBack(deployment({ status: "superseded" }))).toBe(true);
  });

  it("refuses a deployment whose image was removed", () => {
    expect(
      canRollBack(
        deployment({
          status: "superseded",
          imageRemovedAt: "2026-01-02T00:00:00.000Z",
        }),
      ),
    ).toBe(false);
  });

  it.each(["queued", "building", "live", "failed"] as const)(
    "refuses a %s deployment",
    (status) => {
      expect(canRollBack(deployment({ status }))).toBe(false);
    },
  );

  it("refuses while a rollback to it is under way, but not after it failed", () => {
    expect(
      canRollBack(
        deployment({ status: "superseded", rollbackStatus: "running" }),
      ),
    ).toBe(false);
    expect(
      canRollBack(
        deployment({ status: "superseded", rollbackStatus: "failed" }),
      ),
    ).toBe(true);
  });
});

describe("isSiteBusy", () => {
  it("is busy while a deployment builds or a rollback runs", () => {
    expect(isSiteBusy([deployment({ status: "building" })])).toBe(true);
    expect(
      isSiteBusy([
        deployment({ status: "superseded", rollbackStatus: "queued" }),
      ]),
    ).toBe(true);
    expect(
      isSiteBusy([
        deployment({ status: "live" }),
        deployment({ status: "superseded", rollbackStatus: "failed" }),
      ]),
    ).toBe(false);
  });
});
