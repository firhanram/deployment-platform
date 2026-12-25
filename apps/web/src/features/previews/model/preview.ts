import type {
  Deployment,
  StepName,
} from "@/features/deployments/model/deployment";

export type PreviewStatus = "pending" | "ready" | "failed";

export type PreviewSituation =
  | { kind: "waiting" }
  | { kind: "capturing" }
  | { kind: "ready" }
  | { kind: "kept" }
  | { kind: "none" }
  | { kind: "captureFailed" }
  | { kind: "deploymentFailed"; step: StepName | null };

export function previewSituation(deployment: Deployment): PreviewSituation {
  switch (deployment.status) {
    case "queued":
    case "building":
      return { kind: "waiting" };
    case "failed":
      return { kind: "deploymentFailed", step: deployment.failedStep };
    case "superseded":
      return deployment.preview === "ready"
        ? { kind: "kept" }
        : { kind: "none" };
    case "live":
      if (deployment.preview === "ready") return { kind: "ready" };
      if (deployment.preview === "failed") return { kind: "captureFailed" };
      return { kind: "capturing" };
  }
}

// The Worker takes a pending picture about a minute after going live.
export const isCapturing = (deployment: Deployment) =>
  deployment.status === "live" && deployment.preview === "pending";

const unfinishedStep: Record<StepName, string> = {
  clone: "The clone did not finish.",
  build: "The build did not finish.",
  start: "The site did not start.",
  healthCheck: "The health check did not pass.",
};

export function previewMessage(situation: PreviewSituation): string | null {
  switch (situation.kind) {
    case "waiting":
      return "The preview appears once this is live.";
    case "capturing":
      return "Taking a picture of the site…";
    case "none":
      return "No picture was taken while this was live.";
    case "captureFailed":
      return "The preview could not be captured.";
    case "deploymentFailed":
      return `No preview. ${
        situation.step
          ? unfinishedStep[situation.step]
          : "The deployment did not finish."
      }`;
    case "ready":
    case "kept":
      return null;
  }
}
