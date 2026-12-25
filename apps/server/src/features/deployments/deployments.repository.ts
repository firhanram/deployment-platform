import { StepName } from "@dp/agent-api";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { PreviewStatus } from "../previews/preview.model.ts";
import {
  type Deployment,
  DeploymentRow,
  DeploymentStep,
} from "./deployment.model.ts";

const StepRow = Schema.Struct({
  deploymentId: Schema.String,
  ...DeploymentStep.fields,
});

const stepOrder = StepName.literals;

export class DeploymentsRepository extends Context.Service<
  DeploymentsRepository,
  {
    readonly latestPerSite: Effect.Effect<ReadonlyArray<Deployment>>;
    listForSite(siteId: string): Effect.Effect<ReadonlyArray<Deployment>>;
    queue(deployment: {
      readonly id: string;
      readonly jobId: string;
      readonly siteId: string;
      readonly createdAt: string;
    }): Effect.Effect<Option.Option<Deployment>>;
    siteExists(siteId: string): Effect.Effect<boolean>;
    find(id: string): Effect.Effect<Option.Option<Deployment>>;
    queueRollback(rollback: {
      readonly deploymentId: string;
      readonly jobId: string;
      readonly createdAt: string;
    }): Effect.Effect<Option.Option<Deployment>>;
    sitesDeployedFrom(push: {
      readonly repository: string;
      readonly branch: string;
    }): Effect.Effect<ReadonlyArray<string>>;
    queuePush(deployment: {
      readonly id: string;
      readonly jobId: string;
      readonly siteId: string;
      readonly deliveryId: string;
      readonly createdAt: string;
    }): Effect.Effect<Option.Option<Deployment>>;
    isBeingDeleted(siteId: string): Effect.Effect<Option.Option<boolean>>;
  }
>()("deployments/DeploymentsRepository") {
  static readonly layer = Layer.effect(
    DeploymentsRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const findSteps = SqlSchema.findAll({
        Request: Schema.Array(Schema.String),
        Result: StepRow,
        execute: (ids) => sql`
          SELECT deploymentId, name, startedAt, finishedAt
          FROM deployment_steps
          WHERE ${sql.in("deploymentId", ids)}
        `,
      });

      // Reads the status only: listing deployments never reads images.
      const findPreviews = SqlSchema.findAll({
        Request: Schema.Array(Schema.String),
        Result: Schema.Struct({
          deploymentId: Schema.String,
          status: PreviewStatus,
        }),
        execute: (ids) => sql`
          SELECT deploymentId, status FROM previews
          WHERE ${sql.in("deploymentId", ids)}
        `,
      });

      const withSteps = Effect.fn("DeploymentsRepository.withSteps")(function* (
        rows: ReadonlyArray<DeploymentRow>,
      ) {
        if (rows.length === 0) return [];
        const ids = rows.map((row) => row.id);
        const steps = yield* findSteps(ids);
        const previews = new Map(
          (yield* findPreviews(ids)).map((preview) => [
            preview.deploymentId,
            preview.status,
          ]),
        );
        return rows.map(
          (row): Deployment => ({
            ...row,
            preview: previews.get(row.id) ?? null,
            steps: steps
              .filter((step) => step.deploymentId === row.id)
              .sort(
                (a, b) => stepOrder.indexOf(a.name) - stepOrder.indexOf(b.name),
              )
              .map(({ name, startedAt, finishedAt }) => ({
                name,
                startedAt,
                finishedAt,
              })),
          }),
        );
      });

      const withStepsOne = (row: Option.Option<DeploymentRow>) =>
        Option.match(row, {
          onNone: () => Effect.succeed(Option.none<Deployment>()),
          onSome: (found) =>
            withSteps([found]).pipe(
              Effect.map((rows) => Option.fromNullishOr(rows[0])),
            ),
        });

      const findLatestPerSite = SqlSchema.findAll({
        Request: Schema.Void,
        Result: DeploymentRow,
        execute: () => sql`
          SELECT * FROM deployments AS d
          WHERE d.rowid = (
            SELECT rowid FROM deployments
            WHERE siteId = d.siteId
            ORDER BY createdAt DESC, rowid DESC
            LIMIT 1
          )
        `,
      });

      const findForSite = SqlSchema.findAll({
        Request: Schema.String,
        Result: DeploymentRow,
        execute: (siteId) => sql`
          SELECT * FROM deployments
          WHERE siteId = ${siteId}
          ORDER BY createdAt DESC, rowid DESC
        `,
      });

      // One statement both checks that nothing is queued, building or rolling
      // back for the site and inserts, so two clicks cannot queue two
      // deployments.
      const insertDeployment = SqlSchema.findOneOption({
        Request: Schema.Struct({
          id: Schema.String,
          siteId: Schema.String,
          createdAt: Schema.String,
        }),
        Result: DeploymentRow,
        execute: ({ id, siteId, createdAt }) => sql`
          INSERT INTO deployments (id, siteId, branch, status, createdAt)
          SELECT ${id}, id, productionBranch, 'queued', ${createdAt}
          FROM sites
          WHERE id = ${siteId}
            AND deletion IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM deployments
              WHERE siteId = ${siteId}
                AND (status IN ('queued', 'building')
                  OR rollbackStatus IN ('queued', 'running'))
            )
          RETURNING *
        `,
      });

      // D1 has no interactive transactions, so the job is a second statement.
      const queue = Effect.fn("DeploymentsRepository.queue")(function* (input: {
        readonly id: string;
        readonly jobId: string;
        readonly siteId: string;
        readonly createdAt: string;
      }) {
        const deployment = yield* insertDeployment(input);
        if (Option.isSome(deployment)) yield* insertJob(input);
        return Option.map(
          deployment,
          (row): Deployment => ({ ...row, steps: [], preview: null }),
        );
      }, Effect.orDie);

      // A push while a deployment is building is queued after it, so the
      // newest commit still goes out. A queued one clones the branch when it
      // starts, so it already includes the push. The unique index on
      // (siteId, deliveryId) drops a delivery GitHub sends again.
      const insertPushDeployment = SqlSchema.findOneOption({
        Request: Schema.Struct({
          id: Schema.String,
          siteId: Schema.String,
          deliveryId: Schema.String,
          createdAt: Schema.String,
        }),
        Result: DeploymentRow,
        execute: ({ id, siteId, deliveryId, createdAt }) => sql`
          INSERT INTO deployments (id, siteId, branch, status, createdAt, deliveryId)
          SELECT ${id}, id, productionBranch, 'queued', ${createdAt}, ${deliveryId}
          FROM sites
          WHERE id = ${siteId}
            AND deletion IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM deployments
              WHERE siteId = ${siteId} AND status = 'queued'
            )
          ON CONFLICT DO NOTHING
          RETURNING *
        `,
      });

      const insertJob = (input: {
        readonly id: string;
        readonly jobId: string;
        readonly siteId: string;
        readonly createdAt: string;
      }) => sql`
        INSERT INTO jobs ${sql.insert({
          id: input.jobId,
          siteId: input.siteId,
          deploymentId: input.id,
          type: "deploy",
          status: "queued",
          createdAt: input.createdAt,
        })}
      `;

      const queuePush = Effect.fn("DeploymentsRepository.queuePush")(
        function* (input: {
          readonly id: string;
          readonly jobId: string;
          readonly siteId: string;
          readonly deliveryId: string;
          readonly createdAt: string;
        }) {
          const deployment = yield* insertPushDeployment(input);
          if (Option.isSome(deployment)) yield* insertJob(input);
          return Option.map(
            deployment,
            (row): Deployment => ({ ...row, steps: [], preview: null }),
          );
        },
        Effect.orDie,
      );

      // GitHub treats owner and repository names case-insensitively.
      const sitesDeployedFrom = (push: {
        readonly repository: string;
        readonly branch: string;
      }) =>
        sql<{ readonly id: string }>`
          SELECT id FROM sites
          WHERE repository = ${push.repository} COLLATE NOCASE
            AND productionBranch = ${push.branch}
          ORDER BY createdAt, rowid
        `.pipe(
          Effect.map((rows) => rows.map((row) => row.id)),
          Effect.orDie,
        );

      const siteExists = (siteId: string) =>
        sql`SELECT 1 FROM sites WHERE id = ${siteId}`.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      const findDeletion = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: Schema.Struct({ deletion: Schema.NullOr(Schema.String) }),
        execute: (siteId) =>
          sql`SELECT deletion FROM sites WHERE id = ${siteId}`,
      });

      const isBeingDeleted = (siteId: string) =>
        findDeletion(siteId).pipe(
          Effect.map(Option.map(({ deletion }) => deletion !== null)),
          Effect.orDie,
        );

      const find = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: DeploymentRow,
        execute: (id) => sql`SELECT * FROM deployments WHERE id = ${id}`,
      });

      // Like queueing a deployment, one statement checks that the site is idle
      // and marks the rollback as queued.
      const markRollbackQueued = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: DeploymentRow,
        execute: (id) => sql`
          UPDATE deployments
          SET rollbackStatus = 'queued', rollbackFailureReason = NULL
          WHERE id = ${id}
            AND status = 'superseded'
            AND imageRemovedAt IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM sites
              WHERE id = deployments.siteId AND deletion IS NOT NULL
            )
            AND NOT EXISTS (
              SELECT 1 FROM deployments AS other
              WHERE other.siteId = deployments.siteId
                AND (other.status IN ('queued', 'building')
                  OR other.rollbackStatus IN ('queued', 'running'))
            )
          RETURNING *
        `,
      });

      const queueRollback = Effect.fn("DeploymentsRepository.queueRollback")(
        function* (input: {
          readonly deploymentId: string;
          readonly jobId: string;
          readonly createdAt: string;
        }) {
          const deployment = yield* markRollbackQueued(input.deploymentId);
          if (Option.isSome(deployment)) {
            yield* sql`
              INSERT INTO jobs ${sql.insert({
                id: input.jobId,
                siteId: deployment.value.siteId,
                deploymentId: input.deploymentId,
                type: "rollback",
                status: "queued",
                createdAt: input.createdAt,
              })}
            `;
          }
          return yield* withStepsOne(deployment);
        },
        Effect.orDie,
      );

      return DeploymentsRepository.of({
        latestPerSite: findLatestPerSite().pipe(
          Effect.flatMap(withSteps),
          Effect.orDie,
        ),
        listForSite: (siteId) =>
          findForSite(siteId).pipe(Effect.flatMap(withSteps), Effect.orDie),
        queue,
        siteExists,
        find: (id) => find(id).pipe(Effect.flatMap(withStepsOne), Effect.orDie),
        queueRollback,
        sitesDeployedFrom,
        queuePush,
        isBeingDeleted,
      });
    }),
  );
}
