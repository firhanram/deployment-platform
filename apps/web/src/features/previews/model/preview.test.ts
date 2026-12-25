import { describe, expect, it } from "vitest";
import type { Deployment } from "@/features/deployments/model/deployment";
import { isCapturing, previewMessage, previewSituation } from "./preview";

const deployment = (overrides: Partial<Deployment>): Deployment => ({
  id: "d1",
  siteId: "s1",
  branch: "main",
  commit: "",
  commitMessage: "",
  status: "live",
  failedStep: null,
  failureReason: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  finishedAt: null,
  steps: [],
  imageRemovedAt: null,
  rollbackStatus: null,
  rollbackFailureReason: null,
  preview: null,
  ...overrides,
});

const situationOf = (overrides: Partial<Deployment>) =>
  previewSituation(deployment(overrides));

const messageOf = (overrides: Partial<Deployment>) =>
  previewMessage(situationOf(overrides));

describe("previewSituation", () => {
  it("waits while queued or building", () => {
    expect(situationOf({ status: "queued" })).toEqual({ kind: "waiting" });
    expect(situationOf({ status: "building" })).toEqual({ kind: "waiting" });
    expect(messageOf({ status: "building" })).toBe(
      "The preview appears once this is live.",
    );
  });

  it("takes a picture once live", () => {
    expect(situationOf({ preview: "pending" })).toEqual({ kind: "capturing" });
    expect(messageOf({ preview: "pending" })).toBe(
      "Taking a picture of the site…",
    );
  });

  it("treats a live deployment without a row as still being captured", () => {
    expect(situationOf({ preview: null })).toEqual({ kind: "capturing" });
  });

  it("shows the picture of a live deployment", () => {
    expect(situationOf({ preview: "ready" })).toEqual({ kind: "ready" });
    expect(messageOf({ preview: "ready" })).toBeNull();
  });

  it("offers to try again after the capture failed", () => {
    expect(situationOf({ preview: "failed" })).toEqual({
      kind: "captureFailed",
    });
    expect(messageOf({ preview: "failed" })).toBe(
      "The preview could not be captured.",
    );
  });

  it("keeps the picture of a superseded deployment", () => {
    expect(situationOf({ status: "superseded", preview: "ready" })).toEqual({
      kind: "kept",
    });
  });

  it("says no picture was taken for a superseded deployment without one", () => {
    for (const preview of [null, "pending", "failed"] as const) {
      expect(situationOf({ status: "superseded", preview })).toEqual({
        kind: "none",
      });
    }
    expect(messageOf({ status: "superseded" })).toBe(
      "No picture was taken while this was live.",
    );
  });

  it("names the step a failed deployment stopped at", () => {
    expect(situationOf({ status: "failed", failedStep: "build" })).toEqual({
      kind: "deploymentFailed",
      step: "build",
    });
    expect(messageOf({ status: "failed", failedStep: "clone" })).toBe(
      "No preview. The clone did not finish.",
    );
    expect(messageOf({ status: "failed", failedStep: "build" })).toBe(
      "No preview. The build did not finish.",
    );
    expect(messageOf({ status: "failed", failedStep: "start" })).toBe(
      "No preview. The site did not start.",
    );
    expect(messageOf({ status: "failed", failedStep: "healthCheck" })).toBe(
      "No preview. The health check did not pass.",
    );
  });

  it("falls back when the failed step is unknown", () => {
    expect(messageOf({ status: "failed" })).toBe(
      "No preview. The deployment did not finish.",
    );
  });
});

describe("isCapturing", () => {
  it("is true only for a live deployment with a pending picture", () => {
    expect(isCapturing(deployment({ preview: "pending" }))).toBe(true);
    expect(isCapturing(deployment({ preview: "ready" }))).toBe(false);
    expect(isCapturing(deployment({ preview: "failed" }))).toBe(false);
    expect(
      isCapturing(deployment({ status: "superseded", preview: "pending" })),
    ).toBe(false);
  });
});
