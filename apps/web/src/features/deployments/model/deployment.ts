import type { PreviewStatus } from "@/features/previews/model/preview";

export type DeploymentStatus =
  "queued" | "building" | "live" | "failed" | "superseded";

export type StepName = "clone" | "build" | "start" | "healthCheck";

export interface DeploymentStep {
  name: StepName;
  startedAt: string;
  finishedAt: string | null;
}
export type RollbackStatus = "queued" | "running" | "failed";

export interface Deployment {
  id: string;
  siteId: string;
  branch: string;
  commit: string;
  commitMessage: string;
  status: DeploymentStatus;
  failedStep: StepName | null;
  failureReason: string | null;
  createdAt: string;
  finishedAt: string | null;
  steps: DeploymentStep[];
  imageRemovedAt: string | null;
  rollbackStatus: RollbackStatus | null;
  rollbackFailureReason: string | null;
  preview: PreviewStatus | null;
}

export const statusLabels: Record<DeploymentStatus, string> = {
  queued: "Queued",
  building: "Building",
  live: "Live",
  failed: "Failed",
  superseded: "Superseded",
};

export const stepNames: StepName[] = ["clone", "build", "start", "healthCheck"];

export const stepLabels: Record<StepName, string> = {
  clone: "Clone",
  build: "Build",
  start: "Start",
  healthCheck: "Health check",
};

export const isInProgress = (deployment: Deployment | undefined) =>
  deployment?.status === "queued" || deployment?.status === "building";

export const isRollingBack = (deployment: Deployment) =>
  deployment.rollbackStatus === "queued" ||
  deployment.rollbackStatus === "running";

// The dashboard runs one deployment or rollback of a site at a time.
export const isSiteBusy = (deployments: readonly Deployment[]) =>
  deployments.some(
    (deployment) => isInProgress(deployment) || isRollingBack(deployment),
  );

// Only images of superseded deployments are kept, and the agent removes the
// oldest of them.
export const canRollBack = (deployment: Deployment) =>
  deployment.status === "superseded" &&
  deployment.imageRemovedAt === null &&
  !isRollingBack(deployment);

// Why Roll back is unavailable, shown on the disabled menu item. Null when it
// is available.
export function rollBackBlocker(
  deployment: Deployment,
  siteBusy: boolean,
): string | null {
  if (deployment.status === "live") return "This version is live";
  if (deployment.status === "failed") return "Never went live";
  if (isInProgress(deployment)) return "Not finished yet";
  if (isRollingBack(deployment)) return "Rolling back now";
  if (deployment.imageRemovedAt !== null) return "Image removed to save space";
  if (siteBusy) return "Another deployment is running";
  return null;
}

export const commitUrl = (repository: string, commit: string) =>
  `https://github.com/${repository}/commit/${commit}`;

export const commitLabel = (deployment: Deployment) =>
  deployment.commit.slice(0, 7) || deployment.branch;

// The commit is known only once the agent has cloned the repository.
export const deploymentSource = (deployment: Deployment) =>
  deployment.commitMessage.split("\n")[0]?.trim() || deployment.branch;

export const shortCommit = (commit: string) => commit.slice(0, 7);

export const failureTitle = (deployment: Deployment) =>
  deployment.failedStep
    ? `${stepLabels[deployment.failedStep]} failed`
    : "Deployment failed";

export function latestBySite(
  deployments: Deployment[],
): Map<string, Deployment> {
  return new Map(
    deployments.map((deployment) => [deployment.siteId, deployment]),
  );
}

export type TrackStepState = "done" | "current" | "failed" | "pending";

export interface TrackStep {
  name: StepName;
  label: string;
  state: TrackStepState;
  durationMs: number | null;
}

const elapsed = (from: string, to: string | number) =>
  Math.max(0, new Date(to).getTime() - new Date(from).getTime());

export function trackSteps(deployment: Deployment, now: number): TrackStep[] {
  let failedReached = false;

  return stepNames.map((name): TrackStep => {
    const step = deployment.steps.find((reported) => reported.name === name);
    const label = stepLabels[name];

    if (failedReached)
      return { name, label, state: "pending", durationMs: null };

    if (deployment.status === "failed" && deployment.failedStep === name) {
      failedReached = true;
      const end = step?.finishedAt ?? deployment.finishedAt;
      return {
        name,
        label,
        state: "failed",
        durationMs: step && end ? elapsed(step.startedAt, end) : null,
      };
    }
    if (step?.finishedAt) {
      return {
        name,
        label,
        state: "done",
        durationMs: elapsed(step.startedAt, step.finishedAt),
      };
    }
    if (step && deployment.status === "building") {
      return {
        name,
        label,
        state: "current",
        durationMs: elapsed(step.startedAt, now),
      };
    }
    return { name, label, state: "pending", durationMs: null };
  });
}

export interface WaterfallBar {
  start: number;
  length: number;
}

// Bars are fractions of an axis that spans the whole deployment. While a step
// runs, the axis also holds the time the rest is expected to take, judged
// from an earlier deployment that finished every step.
export function waterfallBars(
  steps: TrackStep[],
  estimate: TrackStep[] = [],
): (WaterfallBar | null)[] {
  const taken = (step: TrackStep) => step.durationMs ?? 0;
  const expected = (name: StepName) => {
    const step = estimate.find(
      (candidate) => candidate.name === name && candidate.state === "done",
    );
    return step ? taken(step) : 0;
  };
  const current = steps.find((step) => step.state === "current");
  const rest = current
    ? Math.max(0, expected(current.name) - taken(current)) +
      steps
        .filter((step) => step.state === "pending")
        .reduce((sum, step) => sum + expected(step.name), 0)
    : 0;
  const axis =
    steps
      .filter((step) => step.state !== "pending")
      .reduce((sum, step) => sum + taken(step), 0) + rest;

  let elapsed = 0;
  return steps.map((step) => {
    if (step.state === "pending") return null;
    const bar =
      axis === 0
        ? { start: 0, length: 0 }
        : { start: elapsed / axis, length: taken(step) / axis };
    elapsed += taken(step);
    return bar;
  });
}

export function deploymentDuration(
  deployment: Deployment,
  now: number,
): number | null {
  const starts = deployment.steps.map((step) =>
    new Date(step.startedAt).getTime(),
  );
  if (starts.length === 0) return null;
  const end = deployment.finishedAt
    ? new Date(deployment.finishedAt).getTime()
    : isInProgress(deployment)
      ? now
      : Math.max(
          ...deployment.steps.map((step) =>
            new Date(step.finishedAt ?? step.startedAt).getTime(),
          ),
        );
  return Math.max(0, end - Math.min(...starts));
}
