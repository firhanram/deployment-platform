import { StepName } from "@dp/agent-api";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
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

      const withSteps = Effect.fn("DeploymentsRepository.withSteps")(function* (
        rows: ReadonlyArray<DeploymentRow>,
      ) {
        if (rows.length === 0) return [];
        const steps = yield* findSteps(rows.map((row) => row.id));
        return rows.map(
          (row): Deployment => ({
            ...row,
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

      // One statement both checks that nothing is queued or building for the
      // site and inserts, so two clicks cannot queue two deployments.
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
            AND NOT EXISTS (
              SELECT 1 FROM deployments
              WHERE siteId = ${siteId} AND status IN ('queued', 'building')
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
        if (Option.isSome(deployment)) {
          yield* sql`
            INSERT INTO jobs ${sql.insert({
              id: input.jobId,
              siteId: input.siteId,
              deploymentId: input.id,
              type: "deploy",
              status: "queued",
              createdAt: input.createdAt,
            })}
          `;
        }
        return Option.map(
          deployment,
          (row): Deployment => ({ ...row, steps: [] }),
        );
      }, Effect.orDie);

      const siteExists = (siteId: string) =>
        sql`SELECT 1 FROM sites WHERE id = ${siteId}`.pipe(
          Effect.map((rows) => rows.length > 0),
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
      });
    }),
  );
}
