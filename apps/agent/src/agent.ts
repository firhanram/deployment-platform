import type {
  DeployJob,
  JobResult,
  RemoveJob,
  RollbackJob,
  StepName,
} from "@dp/agent-api";
import { Effect, Option, Schedule } from "effect";
import {
  build,
  clone,
  type DeploymentRef,
  failure,
  imageName,
  removeWorkspace,
  StepFailed,
} from "./build.ts";
import { BuildLogs, CurrentBuildLog, writeLog } from "./build-log.ts";
import { removeContainer, removeImage } from "./containers.ts";
import { Dashboard } from "./dashboard.ts";
import { imageExists, pruneImages } from "./images.ts";
import { parseJob } from "./job.ts";
import { LiveSites } from "./live-sites.ts";
import { removeSite } from "./remove.ts";
import { containerName, startSite, waitUntilHealthy } from "./run.ts";
import { AgentSettings } from "./settings.ts";

const stepLabels: Record<StepName, string> = {
  clone: "clone",
  build: "build",
  start: "start",
  healthCheck: "health check",
};

export const claimInterval = "5 seconds";
export const heartbeatInterval = "30 seconds";

const withRetries = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.retry({ times: 5, schedule: Schedule.exponential("1 second") }),
  );

const catchDefects = <A, E, R>(step: StepName, work: Effect.Effect<A, E, R>) =>
  work.pipe(
    Effect.catchDefect((defect) =>
      Effect.fail(
        new StepFailed({
          step,
          reason: `The agent hit an unexpected error: ${String(defect)}`,
        }),
      ),
    ),
  );

const runStep = <A, R>(
  step: StepName,
  jobId: string,
  work: Effect.Effect<A, StepFailed, R>,
) =>
  catchDefects(
    step,
    Effect.gen(function* () {
      const dashboard = yield* Dashboard;
      yield* withRetries(
        dashboard.reportStep(jobId, { step, status: "started" }),
      );
      return yield* work;
    }),
  );

interface GoLiveOptions {
  readonly jobId: string;
  // A deploy job reports its start and health check steps. A rollback has no
  // steps of its own, because the deployment already went through them.
  readonly reportSteps: boolean;
  // A failed deploy job's image is of no use. A failed rollback keeps it, so
  // the deployment can still be rolled back to.
  readonly removeImageOnFailure: boolean;
}

// Traffic moves to the new container only after it answers. Until then, and
// whenever a step fails, the previous container keeps serving the site.
const goLive = (deployment: DeploymentRef, options: GoLiveOptions) =>
  Effect.gen(function* () {
    const dashboard = yield* Dashboard;
    const liveSites = yield* LiveSites;
    const step = <A, R>(
      name: StepName,
      work: Effect.Effect<A, StepFailed, R>,
    ) =>
      options.reportSteps
        ? runStep(name, options.jobId, work)
        : catchDefects(name, work);
    const finished = (name: "start" | "healthCheck") =>
      options.reportSteps
        ? withRetries(
            dashboard.reportStep(options.jobId, {
              step: name,
              status: "finished",
            }),
          )
        : Effect.void;
    let live = false;
    yield* Effect.gen(function* () {
      yield* writeLog("Starting the site");
      const started = yield* step("start", startSite(deployment));
      yield* finished("start");
      yield* writeLog("Waiting for the site to answer");
      yield* step("healthCheck", waitUntilHealthy(started));
      const previous = yield* liveSites
        .switchTo(deployment.site.slug, {
          container: started.container,
          deploymentId: deployment.deploymentId,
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
      yield* writeLog("The site is live");
      yield* Effect.logInfo(
        `${deployment.site.slug} is served by ${started.container}`,
      );
      if (
        Option.isSome(previous) &&
        previous.value.container !== started.container
      ) {
        yield* removeContainer(previous.value.container);
      }
      // The site is live now, so a lost report must not fail the deployment.
      yield* finished("healthCheck").pipe(
        Effect.catch((error) => Effect.logWarning(error.message)),
      );
    }).pipe(
      Effect.onError(() =>
        live
          ? Effect.void
          : removeContainer(containerName(deployment)).pipe(
              Effect.andThen(
                options.removeImageOnFailure
                  ? removeImage(imageName(deployment))
                  : Effect.void,
              ),
            ),
      ),
    );
  });

// Removing old images never fails the job, because the site is already live.
const pruneAfterLive = (deployment: DeploymentRef) =>
  Effect.gen(function* () {
    const settings = yield* AgentSettings;
    return yield* pruneImages(deployment, settings.rollbackImages);
  }).pipe(
    Effect.catch((error) =>
      Effect.as(
        Effect.logWarning("Could not remove old images", error.message),
        [],
      ),
    ),
  );

const succeeded = (removedImages: ReadonlyArray<string>): JobResult =>
  removedImages.length > 0
    ? { status: "succeeded", removedImages }
    : { status: "succeeded" };

const keepAlive = (jobId: string) =>
  Effect.gen(function* () {
    const dashboard = yield* Dashboard;
    yield* dashboard.heartbeat(jobId).pipe(
      Effect.catch((error) => Effect.logWarning(error.message)),
      Effect.repeat(Schedule.spaced(heartbeatInterval)),
      Effect.forkScoped,
    );
  });

export const runDeployJob = Effect.fn("runDeployJob")(function* (
  job: DeployJob,
) {
  const dashboard = yield* Dashboard;
  const buildLogs = yield* BuildLogs;
  yield* Effect.logInfo(
    `Deploying ${job.site.repository}@${job.branch} for ${job.site.slug}`,
  );

  yield* keepAlive(job.id);

  const work = Effect.gen(function* () {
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
    yield* goLive(job, {
      jobId: job.id,
      reportSteps: true,
      removeImageOnFailure: true,
    });
    return succeeded(yield* pruneAfterLive(job));
  }).pipe(
    Effect.catchTag("StepFailed", ({ step, reason }) =>
      Effect.succeed<JobResult>({ status: "failed", step, reason }),
    ),
    Effect.catchTag("DashboardError", (error) =>
      Effect.succeed<JobResult>({
        status: "failed",
        step: "clone",
        reason: error.message.slice(0, 2000),
      }),
    ),
    Effect.ensuring(removeWorkspace(job)),
  );

  // The log ends before the result is reported, so a page that sees the
  // result already has every line.
  const result = yield* Effect.scoped(
    Effect.gen(function* () {
      const log = yield* buildLogs.open(job.deploymentId);
      const result = yield* work.pipe(
        Effect.provideService(CurrentBuildLog, log),
      );
      if (result.status === "failed") {
        const where = result.step ? ` at ${stepLabels[result.step]}` : "";
        log.line(`Failed${where}: ${result.reason.split("\n")[0]}`);
      }
      return result;
    }),
  );

  yield* Effect.logInfo(
    result.status === "failed"
      ? `Deployment failed at ${result.step}: ${result.reason}`
      : "Deployment succeeded",
  );
  yield* withRetries(dashboard.reportResult(job.id, result));
}, Effect.scoped);

export const runRollbackJob = Effect.fn("runRollbackJob")(function* (
  job: RollbackJob,
) {
  const dashboard = yield* Dashboard;
  const liveSites = yield* LiveSites;
  yield* Effect.logInfo(
    `Rolling back ${job.site.slug} to deployment ${job.deploymentId}`,
  );
  yield* keepAlive(job.id);

  const result: JobResult = yield* Effect.gen(function* () {
    const live = yield* liveSites.current.pipe(
      Effect.mapError(
        (error) => new StepFailed({ step: "start", reason: error.message }),
      ),
    );
    // A retried job may find the deployment already live.
    if (live[job.site.slug]?.deploymentId === job.deploymentId) {
      return succeeded([]);
    }
    if (!(yield* imageExists(job).pipe(Effect.mapError(failure("start"))))) {
      return {
        status: "failed",
        step: "start",
        reason:
          "The image of this deployment was removed, so it cannot go live again. Deploy the site instead.",
        removedImages: [job.deploymentId],
      } as const;
    }
    yield* goLive(job, {
      jobId: job.id,
      reportSteps: false,
      removeImageOnFailure: false,
    });
    return succeeded(yield* pruneAfterLive(job));
  }).pipe(
    Effect.catchTag("StepFailed", ({ step, reason }) =>
      Effect.succeed({ status: "failed", step, reason } as const),
    ),
  );

  yield* Effect.logInfo(
    result.status === "failed"
      ? `Rollback failed at ${result.step}: ${result.reason}`
      : "Rollback succeeded",
  );
  yield* withRetries(dashboard.reportResult(job.id, result));
}, Effect.scoped);

export const runRemoveJob = Effect.fn("runRemoveJob")(function* (
  job: RemoveJob,
) {
  const dashboard = yield* Dashboard;
  yield* Effect.logInfo(`Removing ${job.site.slug}`);
  yield* keepAlive(job.id);

  const result: JobResult = yield* removeSite(job).pipe(
    Effect.as({ status: "succeeded" } as const),
    Effect.catchTag("RemoveFailed", ({ reason }) =>
      Effect.succeed({ status: "failed", reason } as const),
    ),
    Effect.catchDefect((defect) =>
      Effect.succeed({
        status: "failed",
        reason: `The agent hit an unexpected error: ${String(defect)}`.slice(
          0,
          2000,
        ),
      } as const),
    ),
  );

  yield* Effect.logInfo(
    result.status === "failed"
      ? `Removing ${job.site.slug} failed: ${result.reason}`
      : `Removed ${job.site.slug}`,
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
    const { job } = parsed;
    yield* job.type === "deploy"
      ? runDeployJob(job)
      : job.type === "rollback"
        ? runRollbackJob(job)
        : runRemoveJob(job);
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
