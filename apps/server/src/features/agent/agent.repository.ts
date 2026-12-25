import type { Commit, Job, StepName } from "@dp/agent-api";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

const ClaimedJob = Schema.Struct({
  id: Schema.String,
  siteId: Schema.String,
  deploymentId: Schema.NullOr(Schema.String),
  type: Schema.Literals(["deploy", "rollback", "remove"]),
});
export type ClaimedJob = typeof ClaimedJob.Type;

const RemoveJobRow = Schema.Struct({
  siteId: Schema.String,
  slug: Schema.String,
});

const DeployJobRow = Schema.Struct({
  deploymentId: Schema.String,
  branch: Schema.String,
  siteId: Schema.String,
  slug: Schema.String,
  repository: Schema.String,
});

export class AgentRepository extends Context.Service<
  AgentRepository,
  {
    markSeen(now: string, unlessSeenAfter: string): Effect.Effect<void>;
    claimNext(now: string): Effect.Effect<Option.Option<Job>>;
    findClaimed(jobId: string): Effect.Effect<Option.Option<ClaimedJob>>;
    heartbeat(jobId: string, now: string): Effect.Effect<boolean>;
    startStep(
      deploymentId: string,
      step: StepName,
      now: string,
    ): Effect.Effect<void>;
    finishStep(
      deploymentId: string,
      step: StepName,
      now: string,
    ): Effect.Effect<boolean>;
    saveCommit(deploymentId: string, commit: Commit): Effect.Effect<void>;
    markLive(
      job: { readonly siteId: string; readonly deploymentId: string },
      now: string,
    ): Effect.Effect<void>;
    markRolledBack(job: {
      readonly siteId: string;
      readonly deploymentId: string;
    }): Effect.Effect<void>;
    markRollbackFailed(
      deploymentId: string,
      reason: string,
    ): Effect.Effect<void>;
    markImagesRemoved(
      siteId: string,
      deploymentIds: ReadonlyArray<string>,
      now: string,
    ): Effect.Effect<void>;
    markFailed(
      deploymentId: string,
      failure: { readonly step?: StepName; readonly reason: string },
      now: string,
    ): Effect.Effect<void>;
    deleteSite(siteId: string): Effect.Effect<void>;
    markDeletionFailed(siteId: string, reason: string): Effect.Effect<void>;
    finishJob(
      jobId: string,
      status: "succeeded" | "failed",
      now: string,
    ): Effect.Effect<void>;
    failStalled(
      reason: string,
      now: string,
      lastHeartbeatBefore: string,
    ): Effect.Effect<void>;
  }
>()("agent/AgentRepository") {
  static readonly layer = Layer.effect(
    AgentRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      // The WHERE on the update skips the write when the agent was seen in the
      // last minute, which keeps D1 writes to at most one a minute.
      const markSeen = (now: string, unlessSeenAfter: string) =>
        sql`
          INSERT INTO agent_status (id, lastSeenAt) VALUES (1, ${now})
          ON CONFLICT (id) DO UPDATE SET lastSeenAt = excluded.lastSeenAt
          WHERE agent_status.lastSeenAt <= ${unlessSeenAfter}
        `.pipe(Effect.asVoid, Effect.orDie);

      // A single UPDATE ... RETURNING, so two simultaneous claims can never
      // both match the same queued row.
      const claim = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: ClaimedJob,
        execute: (now) => sql`
          UPDATE jobs SET status = 'claimed', heartbeatAt = ${now}
          WHERE id = (
            SELECT id FROM jobs
            WHERE status = 'queued'
            ORDER BY createdAt, rowid
            LIMIT 1
          ) AND status = 'queued'
          RETURNING id, siteId, deploymentId, type
        `,
      });

      const findDeployJob = SqlSchema.findOne({
        Request: Schema.String,
        Result: DeployJobRow,
        execute: (deploymentId) => sql`
          SELECT d.id AS deploymentId, d.branch, s.id AS siteId, s.slug, s.repository
          FROM deployments AS d JOIN sites AS s ON s.id = d.siteId
          WHERE d.id = ${deploymentId}
        `,
      });

      const findRemoveJob = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: RemoveJobRow,
        execute: (siteId) =>
          sql`SELECT id AS siteId, slug FROM sites WHERE id = ${siteId}`,
      });

      const claimNext = Effect.fn("AgentRepository.claimNext")(function* (
        now: string,
      ) {
        const claimed = yield* claim(now);
        if (Option.isNone(claimed)) return Option.none<Job>();
        const job = claimed.value;
        if (job.type === "remove") {
          const row = yield* findRemoveJob(job.siteId);
          // A second removal of a site that is already gone has nothing to do.
          if (Option.isNone(row)) {
            yield* finishJob(job.id, "succeeded", now);
            return Option.none<Job>();
          }
          return Option.some<Job>({
            type: "remove",
            id: job.id,
            site: { id: row.value.siteId, slug: row.value.slug },
          });
        }
        if (job.deploymentId === null) {
          return yield* Effect.die(`Deploy job ${job.id} has no deployment`);
        }
        if (job.type === "rollback") {
          yield* sql`
            UPDATE deployments SET rollbackStatus = 'running'
            WHERE id = ${job.deploymentId} AND rollbackStatus = 'queued'
          `;
          const row = yield* findDeployJob(job.deploymentId);
          return Option.some<Job>({
            type: "rollback",
            id: job.id,
            deploymentId: row.deploymentId,
            site: { id: row.siteId, slug: row.slug },
          });
        }
        yield* sql`
          UPDATE deployments SET status = 'building'
          WHERE id = ${job.deploymentId} AND status = 'queued'
        `;
        const row = yield* findDeployJob(job.deploymentId);
        return Option.some<Job>({
          type: "deploy",
          id: job.id,
          deploymentId: row.deploymentId,
          site: { id: row.siteId, slug: row.slug, repository: row.repository },
          branch: row.branch,
        });
      }, Effect.orDie);

      const findClaimed = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: ClaimedJob,
        execute: (jobId) => sql`
          SELECT id, siteId, deploymentId, type FROM jobs
          WHERE id = ${jobId} AND status = 'claimed'
        `,
      });

      const heartbeat = (jobId: string, now: string) =>
        sql`
          UPDATE jobs SET heartbeatAt = ${now}
          WHERE id = ${jobId} AND status = 'claimed'
          RETURNING id
        `.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      // Repeated reports, such as retries after a lost response, keep the
      // first times.
      const startStep = (deploymentId: string, step: StepName, now: string) =>
        sql`
          INSERT INTO deployment_steps (deploymentId, name, startedAt)
          VALUES (${deploymentId}, ${step}, ${now})
          ON CONFLICT (deploymentId, name) DO NOTHING
        `.pipe(Effect.asVoid, Effect.orDie);

      const finishStep = (deploymentId: string, step: StepName, now: string) =>
        sql`
          UPDATE deployment_steps SET finishedAt = COALESCE(finishedAt, ${now})
          WHERE deploymentId = ${deploymentId} AND name = ${step}
          RETURNING name
        `.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      const saveCommit = (deploymentId: string, commit: Commit) =>
        sql`
          UPDATE deployments
          SET "commit" = ${commit.sha}, commitMessage = ${commit.message}
          WHERE id = ${deploymentId}
        `.pipe(Effect.asVoid, Effect.orDie);

      // The Cron Trigger takes the picture (previews.service.ts). A rollback
      // keeps the picture the deployment already has, and tries again if it
      // failed.
      const addPendingPreview = (deploymentId: string) => sql`
        INSERT INTO previews (deploymentId, status)
        SELECT id, 'pending' FROM deployments
        WHERE id = ${deploymentId} AND status = 'live'
        ON CONFLICT (deploymentId) DO UPDATE
        SET status = 'pending', attempts = 0, claimedAt = NULL
        WHERE previews.status = 'failed'
      `;

      // Marked live before the previous one is superseded, so an interruption
      // between the two never leaves the site without a live deployment.
      const markLive = Effect.fn("AgentRepository.markLive")(function* (
        job: { readonly siteId: string; readonly deploymentId: string },
        now: string,
      ) {
        yield* sql`
          UPDATE deployments SET status = 'live', finishedAt = ${now}
          WHERE id = ${job.deploymentId} AND status = 'building'
        `;
        yield* sql`
          UPDATE deployments SET status = 'superseded'
          WHERE siteId = ${job.siteId} AND status = 'live' AND id != ${job.deploymentId}
        `;
        yield* addPendingPreview(job.deploymentId);
      }, Effect.orDie);

      // Like markLive, the deployment goes live before the current one is
      // superseded.
      const markRolledBack = Effect.fn("AgentRepository.markRolledBack")(
        function* (job: {
          readonly siteId: string;
          readonly deploymentId: string;
        }) {
          yield* sql`
            UPDATE deployments SET status = 'live', rollbackStatus = NULL
            WHERE id = ${job.deploymentId} AND status = 'superseded'
          `;
          yield* sql`
            UPDATE deployments SET status = 'superseded'
            WHERE siteId = ${job.siteId} AND status = 'live' AND id != ${job.deploymentId}
          `;
          yield* addPendingPreview(job.deploymentId);
        },
        Effect.orDie,
      );

      const markRollbackFailed = (deploymentId: string, reason: string) =>
        sql`
          UPDATE deployments
          SET rollbackStatus = 'failed', rollbackFailureReason = ${reason}
          WHERE id = ${deploymentId} AND rollbackStatus IN ('queued', 'running')
        `.pipe(Effect.asVoid, Effect.orDie);

      const markImagesRemoved = (
        siteId: string,
        deploymentIds: ReadonlyArray<string>,
        now: string,
      ) =>
        deploymentIds.length === 0
          ? Effect.void
          : sql`
              UPDATE deployments
              SET imageRemovedAt = COALESCE(imageRemovedAt, ${now})
              WHERE siteId = ${siteId} AND ${sql.in("id", deploymentIds)}
            `.pipe(Effect.asVoid, Effect.orDie);

      // The failure email is queued by the statement that fails the
      // deployment, so a report sent again finds it no longer building and
      // queues no second email.
      const markFailed = (
        deploymentId: string,
        failure: { readonly step?: StepName; readonly reason: string },
        now: string,
      ) =>
        sql`
          UPDATE deployments
          SET status = 'failed', failedStep = ${failure.step ?? null},
            failureReason = ${failure.reason}, finishedAt = ${now},
            failureEmail = 'pending'
          WHERE id = ${deploymentId} AND status = 'building'
        `.pipe(Effect.asVoid, Effect.orDie);

      const finishJob = (
        jobId: string,
        status: "succeeded" | "failed",
        now: string,
      ) =>
        sql`
          UPDATE jobs SET status = ${status}, heartbeatAt = ${now}
          WHERE id = ${jobId} AND status = 'claimed'
        `.pipe(Effect.asVoid, Effect.orDie);

      // The deployments are failed before their jobs, so a check that is
      // interrupted part way finds the same jobs again on its next run. The
      // failed step is the last one the agent reported starting.
      const failStalled = Effect.fn("AgentRepository.failStalled")(function* (
        reason: string,
        now: string,
        lastHeartbeatBefore: string,
      ) {
        yield* sql`
          UPDATE deployments
          SET status = 'failed',
            failedStep = COALESCE((
              SELECT name FROM deployment_steps
              WHERE deploymentId = deployments.id
              ORDER BY startedAt DESC, rowid DESC
              LIMIT 1
            ), 'clone'),
            failureReason = ${reason},
            finishedAt = ${now},
            failureEmail = 'pending'
          WHERE status = 'building' AND id IN (
            SELECT deploymentId FROM jobs
            WHERE status = 'claimed' AND heartbeatAt < ${lastHeartbeatBefore}
          )
        `;
        yield* sql`
          UPDATE deployments
          SET rollbackStatus = 'failed', rollbackFailureReason = ${reason}
          WHERE rollbackStatus = 'running' AND id IN (
            SELECT deploymentId FROM jobs
            WHERE type = 'rollback' AND status = 'claimed'
              AND heartbeatAt < ${lastHeartbeatBefore}
          )
        `;
        yield* sql`
          UPDATE sites SET deletion = 'failed', deletionFailure = ${reason}
          WHERE deletion = 'removing' AND id IN (
            SELECT siteId FROM jobs
            WHERE type = 'remove' AND status = 'claimed'
              AND heartbeatAt < ${lastHeartbeatBefore}
          )
        `;
        yield* sql`
          UPDATE jobs SET status = 'failed'
          WHERE status = 'claimed' AND heartbeatAt < ${lastHeartbeatBefore}
        `;
      }, Effect.orDie);

      // Foreign keys would cascade from the site, but each table is cleared
      // explicitly so nothing is left where they are not enforced. The jobs
      // go last, so a report interrupted part way finds its job and can be
      // sent again.
      const deleteSite = Effect.fn("AgentRepository.deleteSite")(function* (
        siteId: string,
      ) {
        yield* sql`
          DELETE FROM deployment_steps WHERE deploymentId IN (
            SELECT id FROM deployments WHERE siteId = ${siteId}
          )
        `;
        yield* sql`
          DELETE FROM previews WHERE deploymentId IN (
            SELECT id FROM deployments WHERE siteId = ${siteId}
          )
        `;
        yield* sql`DELETE FROM deployments WHERE siteId = ${siteId}`;
        yield* sql`DELETE FROM domains WHERE siteId = ${siteId}`;
        yield* sql`DELETE FROM site_usage WHERE siteId = ${siteId}`;
        yield* sql`DELETE FROM sites WHERE id = ${siteId}`;
        yield* sql`DELETE FROM jobs WHERE siteId = ${siteId}`;
      }, Effect.orDie);

      const markDeletionFailed = (siteId: string, reason: string) =>
        sql`
          UPDATE sites SET deletion = 'failed', deletionFailure = ${reason}
          WHERE id = ${siteId}
        `.pipe(Effect.asVoid, Effect.orDie);

      return AgentRepository.of({
        markSeen,
        claimNext,
        findClaimed: (jobId) => findClaimed(jobId).pipe(Effect.orDie),
        heartbeat,
        startStep,
        finishStep,
        saveCommit,
        markLive,
        markRolledBack,
        markRollbackFailed,
        markImagesRemoved,
        markFailed,
        finishJob,
        failStalled,
        deleteSite,
        markDeletionFailed,
      });
    }),
  );
}
