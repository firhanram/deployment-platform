import { StepName } from "@dp/agent-api";
import { Schema } from "effect";
import { PreviewStatus } from "../previews/preview.model.ts";

export const DeploymentStatus = Schema.Literals([
  "queued",
  "building",
  "live",
  "failed",
  "superseded",
]);
export type DeploymentStatus = typeof DeploymentStatus.Type;

// A rollback leaves the deployment superseded until it is live again, so its
// progress is kept apart from the status.
export const RollbackStatus = Schema.Literals(["queued", "running", "failed"]);
export type RollbackStatus = typeof RollbackStatus.Type;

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
  imageRemovedAt: Schema.NullOr(Schema.String),
  rollbackStatus: Schema.NullOr(RollbackStatus),
  rollbackFailureReason: Schema.NullOr(Schema.String),
});
export type DeploymentRow = typeof DeploymentRow.Type;

export const Deployment = Schema.Struct({
  ...DeploymentRow.fields,
  steps: Schema.Array(DeploymentStep),
  // Empty until the deployment goes live.
  preview: Schema.NullOr(PreviewStatus),
});
export type Deployment = typeof Deployment.Type;

export const CreateDeploymentInput = Schema.Struct({ siteId: Schema.String });
export type CreateDeploymentInput = typeof CreateDeploymentInput.Type;

export class SiteNotFound extends Schema.TaggedError<SiteNotFound>()(
  "SiteNotFound",
  { message: Schema.String },
) {}

export class SiteBeingDeleted extends Schema.TaggedError<SiteBeingDeleted>()(
  "SiteBeingDeleted",
  { message: Schema.String },
) {}

export class DeploymentInProgress extends Schema.TaggedError<DeploymentInProgress>()(
  "DeploymentInProgress",
  { message: Schema.String },
) {}

export class DeploymentNotFound extends Schema.TaggedError<DeploymentNotFound>()(
  "DeploymentNotFound",
  { message: Schema.String },
) {}

export class CannotRollBack extends Schema.TaggedError<CannotRollBack>()(
  "CannotRollBack",
  { message: Schema.String },
) {}
