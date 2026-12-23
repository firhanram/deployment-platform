import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { Deployment } from "./deployment.model.ts";

export class DeploymentsRepository extends Context.Service<
  DeploymentsRepository,
  {
    readonly latestPerSite: Effect.Effect<ReadonlyArray<Deployment>>;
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

      const latestPerSite = SqlSchema.findAll({
        Request: Schema.Void,
        Result: Deployment,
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

      // One statement both checks that nothing is queued or building for the
      // site and inserts, so two clicks cannot queue two deployments.
      const insertDeployment = SqlSchema.findOneOption({
        Request: Schema.Struct({
          id: Schema.String,
          siteId: Schema.String,
          createdAt: Schema.String,
        }),
        Result: Deployment,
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
        return deployment;
      }, Effect.orDie);

      const siteExists = (siteId: string) =>
        sql`SELECT 1 FROM sites WHERE id = ${siteId}`.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      return DeploymentsRepository.of({
        latestPerSite: latestPerSite().pipe(Effect.orDie),
        queue,
        siteExists,
      });
    }),
  );
}
