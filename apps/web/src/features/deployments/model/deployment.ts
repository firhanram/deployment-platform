export type DeploymentStatus =
  "queued" | "building" | "live" | "failed" | "superseded";

export type StepName = "clone" | "build" | "start" | "healthCheck";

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
}

export const statusLabels: Record<DeploymentStatus, string> = {
  queued: "Queued",
  building: "Building",
  live: "Live",
  failed: "Failed",
  superseded: "Superseded",
};

export const isInProgress = (deployment: Deployment | undefined) =>
  deployment?.status === "queued" || deployment?.status === "building";

// The commit is known only once the agent has cloned the repository.
export const deploymentSource = (deployment: Deployment) =>
  deployment.commitMessage.split("\n")[0]?.trim() || deployment.branch;

export function latestBySite(
  deployments: Deployment[],
): Map<string, Deployment> {
  return new Map(
    deployments.map((deployment) => [deployment.siteId, deployment]),
  );
}
