import type { DeployJob, JobResult, StepName } from "@dp/agent-api";
import { Effect, Option, Schedule } from "effect";
import {
  build,
  clone,
  imageName,
  removeWorkspace,
  StepFailed,
} from "./build.ts";
import { removeContainer, removeImage } from "./containers.ts";
import { Dashboard } from "./dashboard.ts";
import { parseJob } from "./job.ts";
import { LiveSites } from "./live-sites.ts";
import { containerName, startSite, waitUntilHealthy } from "./run.ts";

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

// Traffic moves to the new container only after it answers. Until then, and
// whenever a step fails, the previous container keeps serving the site.
const goLive = (job: DeployJob) =>
  Effect.gen(function* () {
    const dashboard = yield* Dashboard;
    const liveSites = yield* LiveSites;
    let live = false;
    yield* Effect.gen(function* () {
      const started = yield* runStep("start", job.id, startSite(job));
      yield* withRetries(
        dashboard.reportStep(job.id, { step: "start", status: "finished" }),
      );
      yield* runStep("healthCheck", job.id, waitUntilHealthy(started));
      const previous = yield* liveSites
        .switchTo(job.site.slug, {
          container: started.container,
          deploymentId: job.deploymentId,
          port: started.port,
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new StepFailed({
                step: "healthCheck",
                reason: `Could not route traffic to the new container: ${error.message}`,
              }),
          ),
        );
      live = true;
      yield* Effect.logInfo(
        `${job.site.slug} is served by ${started.container}`,
      );
      if (
        Option.isSome(previous) &&
        previous.value.container !== started.container
      ) {
        yield* removeContainer(previous.value.container);
      }
      // The site is live now, so a lost report must not fail the deployment.
      yield* withRetries(
        dashboard.reportStep(job.id, {
          step: "healthCheck",
          status: "finished",
        }),
      ).pipe(Effect.catch((error) => Effect.logWarning(error.message)));
    }).pipe(
      Effect.onError(() =>
        live
          ? Effect.void
          : removeContainer(containerName(job)).pipe(
              Effect.andThen(removeImage(imageName(job))),
            ),
      ),
    );
  });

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
    yield* goLive(job);
    return { status: "succeeded" } as const;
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
