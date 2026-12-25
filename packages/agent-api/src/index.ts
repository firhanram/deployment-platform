import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

export const StepName = Schema.Literals([
  "clone",
  "build",
  "start",
  "healthCheck",
]);
export type StepName = typeof StepName.Type;

export const DeployJob = Schema.Struct({
  type: Schema.Literal("deploy"),
  id: Schema.String,
  deploymentId: Schema.String,
  site: Schema.Struct({
    id: Schema.String,
    slug: Schema.String,
    repository: Schema.String,
  }),
  branch: Schema.String,
});
export type DeployJob = typeof DeployJob.Type;

export const RollbackJob = Schema.Struct({
  type: Schema.Literal("rollback"),
  id: Schema.String,
  deploymentId: Schema.String,
  site: Schema.Struct({
    id: Schema.String,
    slug: Schema.String,
  }),
});
export type RollbackJob = typeof RollbackJob.Type;

// Takes a site offline and removes its containers and images. The dashboard
// deletes the site's records once the agent reports success.
export const RemoveJob = Schema.Struct({
  type: Schema.Literal("remove"),
  id: Schema.String,
  site: Schema.Struct({
    id: Schema.String,
    slug: Schema.String,
  }),
});
export type RemoveJob = typeof RemoveJob.Type;

export const Job = Schema.Union([DeployJob, RollbackJob, RemoveJob]);
export type Job = typeof Job.Type;

export const ClaimResult = Schema.Struct({ job: Schema.NullOr(Job) });
export type ClaimResult = typeof ClaimResult.Type;

export const Commit = Schema.Struct({
  sha: Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)),
  message: Schema.String.check(Schema.isMaxLength(1000)),
});
export type Commit = typeof Commit.Type;

// The commit is known only once the repository is cloned, so it comes with
// the clone step's finish and with no other report.
export const StepReport = Schema.Union([
  Schema.Struct({ step: StepName, status: Schema.Literal("started") }),
  Schema.Struct({
    step: Schema.Literal("clone"),
    status: Schema.Literal("finished"),
    commit: Commit,
  }),
  Schema.Struct({
    step: Schema.Literals(["build", "start", "healthCheck"]),
    status: Schema.Literal("finished"),
  }),
]);
export type StepReport = typeof StepReport.Type;

// The deployments of the job's site whose images the agent removed, so the
// dashboard stops offering to roll back to them.
const removedImages = Schema.optionalKey(
  Schema.Array(Schema.String).check(Schema.isMaxLength(100)),
);

// A remove job has no steps, so its failure names none.
export const JobResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("succeeded"), removedImages }),
  Schema.Struct({
    status: Schema.Literal("failed"),
    removedImages,
    step: Schema.optionalKey(StepName),
    reason: Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(2000),
    ),
  }),
]);
export type JobResult = typeof JobResult.Type;

export class JobNotFound extends Schema.TaggedError<JobNotFound>()(
  "JobNotFound",
  { message: Schema.String },
) {}

export class StepNotStarted extends Schema.TaggedError<StepNotStarted>()(
  "StepNotStarted",
  { message: Schema.String },
) {}

export const DomainStatus = Schema.Literals([
  "configuring",
  "ready",
  "failed",
  "removing",
]);
export type DomainStatus = typeof DomainStatus.Type;

export const AgentDomain = Schema.Struct({
  id: Schema.String,
  hostname: Schema.String,
  siteSlug: Schema.String,
  status: DomainStatus,
});
export type AgentDomain = typeof AgentDomain.Type;

export const AgentDomains = Schema.Struct({
  domains: Schema.Array(AgentDomain),
});
export type AgentDomains = typeof AgentDomains.Type;

export const DomainReport = Schema.Union([
  Schema.Struct({ status: Schema.Literal("ready") }),
  Schema.Struct({
    status: Schema.Literal("failed"),
    reason: Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(2000),
    ),
  }),
  Schema.Struct({ status: Schema.Literal("removed") }),
]);
export type DomainReport = typeof DomainReport.Type;

export class DomainNotFound extends Schema.TaggedError<DomainNotFound>()(
  "DomainNotFound",
  { message: Schema.String },
) {}

const byteCount = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

// The memory each live site's container uses now, and how much it may use.
// A container without its own limit may use all of the VPS's memory.
export const SiteUsage = Schema.Struct({
  slug: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(63)),
  memoryBytes: byteCount,
  memoryLimitBytes: byteCount,
});
export type SiteUsage = typeof SiteUsage.Type;

// Every live site at once, so a site missing from the report is no longer
// measured.
export const UsageReport = Schema.Struct({
  sites: Schema.Array(SiteUsage).check(Schema.isMaxLength(1000)),
});
export type UsageReport = typeof UsageReport.Type;

const jobParams = { id: Schema.String };

export class AgentApi extends HttpApiGroup.make("agent")
  .add(
    HttpApiEndpoint.post("claim", "/jobs/claim", {
      success: ClaimResult,
    }),
    HttpApiEndpoint.post("heartbeat", "/jobs/:id/heartbeat", {
      params: jobParams,
      error: JobNotFound.pipe(HttpApiSchema.status(404)),
    }),
    HttpApiEndpoint.post("reportStep", "/jobs/:id/steps", {
      params: jobParams,
      payload: StepReport,
      error: [
        JobNotFound.pipe(HttpApiSchema.status(404)),
        StepNotStarted.pipe(HttpApiSchema.status(409)),
      ],
    }),
    HttpApiEndpoint.post("reportResult", "/jobs/:id/result", {
      params: jobParams,
      payload: JobResult,
      error: JobNotFound.pipe(HttpApiSchema.status(404)),
    }),
    HttpApiEndpoint.get("domains", "/domains", {
      success: AgentDomains,
    }),
    HttpApiEndpoint.post("reportDomain", "/domains/:id/status", {
      params: { id: Schema.String },
      payload: DomainReport,
      error: DomainNotFound.pipe(HttpApiSchema.status(404)),
    }),
    HttpApiEndpoint.post("reportUsage", "/usage", {
      payload: UsageReport,
    }),
  )
  .prefix("/agent") {}
export * from "./logs.ts";
export * from "./site-logs.ts";
