import type { DeployJob, JobResult, StepName } from "@dp/agent-api";
import { Effect, Option, Schedule } from "effect";
import { build, clone, removeWorkspace, StepFailed } from "./build.ts";
import { Dashboard } from "./dashboard.ts";
import { parseJob } from "./job.ts";

export const claimInterval = "5 seconds";
export const heartbeatInterval = "30 seconds";

const withRetries = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.retry({ times: 5, schedule: Schedule.exponential("1 second") }),
  );

const runStep = <A, R>(
  step: StepName,
  jobId: string,
  work: Effect.Effect<A, StepFailed, R>,
) =>
  Effect.gen(function* () {
    const dashboard = yield* Dashboard;
    yield* withRetries(
      dashboard.reportStep(jobId, { step, status: "started" }),
    );
    return yield* work;
  }).pipe(
    Effect.catchDefect((defect) =>
      Effect.fail(
        new StepFailed({
          step,
          reason: `The agent hit an unexpected error: ${String(defect)}`,
        }),
      ),
    ),
  );

export const runDeployJob = Effect.fn("runDeployJob")(function* (
  job: DeployJob,
) {
  const dashboard = yield* Dashboard;
  yield* Effect.logInfo(
    `Deploying ${job.site.repository}@${job.branch} for ${job.site.slug}`,
  );

  yield* dashboard.heartbeat(job.id).pipe(
    Effect.catch((error) => Effect.logWarning(error.message)),
    Effect.repeat(Schedule.spaced(heartbeatInterval)),
    Effect.forkScoped,
  );

  const result: JobResult = yield* Effect.gen(function* () {
    const commit = yield* runStep("clone", job.id, clone(job));
    yield* withRetries(
      dashboard.reportStep(job.id, {
        step: "clone",
        status: "finished",
        commit,
      }),
    );
    yield* runStep("build", job.id, build(job));
    yield* withRetries(
      dashboard.reportStep(job.id, { step: "build", status: "finished" }),
    );
    // Running the built image is not supported yet, so a deployment never
    // goes live while nothing serves it.
    return {
      status: "failed",
      step: "start",
      reason: "Starting sites is not supported yet",
    } as const;
  }).pipe(
    Effect.catchTag("StepFailed", ({ step, reason }) =>
      Effect.succeed({ status: "failed", step, reason } as const),
    ),
    Effect.catchTag("DashboardError", (error) =>
      Effect.succeed({
        status: "failed",
        step: "clone",
        reason: error.message.slice(0, 2000),
      } as const),
    ),
    Effect.ensuring(removeWorkspace(job)),
  );

  yield* Effect.logInfo(
    result.status === "failed"
      ? `Deployment failed at ${result.step}: ${result.reason}`
      : "Deployment succeeded",
  );
  yield* withRetries(dashboard.reportResult(job.id, result));
}, Effect.scoped);

// Claims one job and carries it out. Returns whether there was a job.
export const handleNextJob = Effect.gen(function* () {
  const dashboard = yield* Dashboard;
  const raw = yield* dashboard.claim;
  if (raw === null) return false;

  const parsed = parseJob(raw);
  if (parsed._tag === "Accepted") {
    yield* runDeployJob(parsed.job);
    return true;
  }

  yield* Effect.logWarning(`Rejected a job: ${parsed.reason}`);
  if (Option.isSome(parsed.jobId)) {
    yield* withRetries(
      dashboard.reportResult(parsed.jobId.value, {
        status: "failed",
        step: "clone",
        reason: `The agent rejected the job: ${parsed.reason}`,
      }),
    );
  }
  return true;
});

export const runAgent = Effect.gen(function* () {
  const handled = yield* handleNextJob.pipe(
    Effect.catch((error) => Effect.as(Effect.logError(error.message), false)),
  );
  if (!handled) yield* Effect.sleep(claimInterval);
}).pipe(Effect.forever);
