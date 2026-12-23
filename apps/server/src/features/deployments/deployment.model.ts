import { StepName } from "@dp/agent-api";
import { Schema } from "effect";

export const DeploymentStatus = Schema.Literals([
  "queued",
  "building",
  "live",
  "failed",
  "superseded",
]);
export type DeploymentStatus = typeof DeploymentStatus.Type;

export const DeploymentStep = Schema.Struct({
  name: StepName,
  startedAt: Schema.String,
  finishedAt: Schema.NullOr(Schema.String),
});
export type DeploymentStep = typeof DeploymentStep.Type;

export const DeploymentRow = Schema.Struct({
  id: Schema.String,
  siteId: Schema.String,
  branch: Schema.String,
  commit: Schema.String,
  commitMessage: Schema.String,
  status: DeploymentStatus,
  failedStep: Schema.NullOr(StepName),
  failureReason: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  finishedAt: Schema.NullOr(Schema.String),
});
export type DeploymentRow = typeof DeploymentRow.Type;

export const Deployment = Schema.Struct({
  ...DeploymentRow.fields,
  steps: Schema.Array(DeploymentStep),
});
export type Deployment = typeof Deployment.Type;

export const CreateDeploymentInput = Schema.Struct({ siteId: Schema.String });
export type CreateDeploymentInput = typeof CreateDeploymentInput.Type;

export class SiteNotFound extends Schema.TaggedError<SiteNotFound>()(
  "SiteNotFound",
  { message: Schema.String },
) {}

export class DeploymentInProgress extends Schema.TaggedError<DeploymentInProgress>()(
  "DeploymentInProgress",
  { message: Schema.String },
) {}
