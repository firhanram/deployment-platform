import {
  type ClaimResult,
  JobNotFound,
  type JobResult,
  StepNotStarted,
  type StepReport,
} from "@dp/agent-api";
import { Context, DateTime, Duration, Effect, Layer, Option } from "effect";
import { DomainsService } from "../domains/domains.service.ts";
import { SiteLogStreams } from "../site-logs/site-logs.routes.ts";
import { AgentRepository } from "./agent.repository.ts";

const seenInterval = Duration.minutes(1);

// The agent sends a heartbeat every 30 seconds, so this allows for several
// lost requests before a job counts as abandoned.
const stalledAfter = Duration.minutes(3);

export const stalledReason =
  "The agent stopped responding. Deploy again once it is back.";

const jobNotFound = (jobId: string) =>
  new JobNotFound({ message: `No claimed job has the id "${jobId}"` });

export class AgentService extends Context.Service<
  AgentService,
  {
    readonly claim: Effect.Effect<ClaimResult>;
    heartbeat(jobId: string): Effect.Effect<void, JobNotFound>;
    reportStep(
      jobId: string,
      report: StepReport,
    ): Effect.Effect<void, JobNotFound | StepNotStarted>;
    reportResult(
      jobId: string,
      result: JobResult,
    ): Effect.Effect<void, JobNotFound>;
    readonly failStalledJobs: Effect.Effect<void>;
  }
>()("agent/AgentService") {
  static readonly layer = Layer.effect(
    AgentService,
    Effect.gen(function* () {
      const agent = yield* AgentRepository;
      const domains = yield* DomainsService;
      const siteLogs = yield* SiteLogStreams;

      const now = Effect.map(DateTime.now, DateTime.formatIso);

      const markSeen = Effect.gen(function* () {
        const current = yield* DateTime.now;
        yield* agent.markSeen(
          DateTime.formatIso(current),
          DateTime.formatIso(DateTime.subtractDuration(current, seenInterval)),
        );
      });

      const claim = Effect.gen(function* () {
        yield* markSeen;
        const job = yield* agent.claimNext(yield* now);
        return { job: Option.getOrNull(job) };
      }).pipe(Effect.withSpan("AgentService.claim"));

      const heartbeat = Effect.fn("AgentService.heartbeat")(function* (
        jobId: string,
      ) {
        yield* markSeen;
        if (!(yield* agent.heartbeat(jobId, yield* now))) {
          return yield* jobNotFound(jobId);
        }
      });

      const reportStep = Effect.fn("AgentService.reportStep")(function* (
        jobId: string,
        report: StepReport,
      ) {
        const job = yield* agent.findClaimed(jobId);
        if (
          Option.isNone(job) ||
          job.value.type !== "deploy" ||
          job.value.deploymentId === null
        ) {
          return yield* jobNotFound(jobId);
        }
        const { deploymentId } = job.value;
        const at = yield* now;

        if (report.status === "started") {
          yield* agent.startStep(deploymentId, report.step, at);
        } else {
          if (!(yield* agent.finishStep(deploymentId, report.step, at))) {
            return yield* new StepNotStarted({
              message: `The ${report.step} step was never reported as started`,
            });
          }
          if ("commit" in report) {
            yield* agent.saveCommit(deploymentId, report.commit);
          }
        }
        yield* agent.heartbeat(jobId, at);
      });

      // The job is finished last, so a report that is interrupted part way
      // can be sent again.
      const reportResult = Effect.fn("AgentService.reportResult")(function* (
        jobId: string,
        result: JobResult,
      ) {
        const job = yield* agent.findClaimed(jobId);
        if (Option.isNone(job)) return yield* jobNotFound(jobId);
        const { siteId, deploymentId, type } = job.value;
        const at = yield* now;

        if (type === "remove") {
          // The agent has taken the site offline, so its DNS records go next.
          // The rows hold the record IDs, so they are deleted last.
          if (result.status === "succeeded") {
            return yield* domains.deleteRecordsOfSite(siteId).pipe(
              Effect.matchEffect({
                onSuccess: () =>
                  siteLogs
                    .remove(siteId)
                    .pipe(Effect.andThen(agent.deleteSite(siteId))),
                onFailure: (error) =>
                  agent
                    .markDeletionFailed(siteId, error.message)
                    .pipe(Effect.andThen(agent.finishJob(jobId, "failed", at))),
              }),
            );
          }
          yield* agent.markDeletionFailed(siteId, result.reason);
        } else if (deploymentId !== null) {
          yield* agent.markImagesRemoved(
            siteId,
            result.removedImages ?? [],
            at,
          );
          if (type === "rollback") {
            if (result.status === "succeeded") {
              yield* agent.markRolledBack({ siteId, deploymentId });
            } else {
              yield* agent.markRollbackFailed(deploymentId, result.reason);
            }
          } else if (result.status === "succeeded") {
            yield* agent.markLive({ siteId, deploymentId }, at);
          } else {
            yield* agent.markFailed(deploymentId, result, at);
          }
        }
        yield* agent.finishJob(jobId, result.status, at);
      });

      const failStalledJobs = Effect.gen(function* () {
        const current = yield* DateTime.now;
        yield* agent.failStalled(
          stalledReason,
          DateTime.formatIso(current),
          DateTime.formatIso(DateTime.subtractDuration(current, stalledAfter)),
        );
      }).pipe(Effect.withSpan("AgentService.failStalledJobs"));

      return AgentService.of({
        claim,
        heartbeat,
        reportStep,
        reportResult,
        failStalledJobs,
      });
    }),
  );
}
