import { StepName } from "@dp/agent-api";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import type { FailedDeployment } from "./failure-email.ts";

const Claimed = Schema.Struct({ id: Schema.String, attempts: Schema.Number });

const FailedDeploymentRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  slug: Schema.String,
  branch: Schema.String,
  commit: Schema.String,
  commitMessage: Schema.String,
  failedStep: Schema.NullOr(StepName),
  failureReason: Schema.NullOr(Schema.String),
  online: Schema.Literals(["previous", "none", "newer"]),
});

export interface ClaimedEmail {
  readonly deployment: FailedDeployment;
  readonly attempts: number;
}

export type EmailOutcome = "sent" | "pending" | "failed";

export class FailureEmailsRepository extends Context.Service<
  FailureEmailsRepository,
  {
    readonly claimNext: Effect.Effect<Option.Option<ClaimedEmail>>;
    finish(deploymentId: string, outcome: EmailOutcome): Effect.Effect<void>;
    readonly skipPending: Effect.Effect<number>;
  }
>()("notifications/FailureEmailsRepository") {
  static readonly layer = Layer.effect(
    FailureEmailsRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      // A single UPDATE ... RETURNING, so overlapping Cron runs never claim
      // the same email. The attempt is counted before sending.
      const claim = SqlSchema.findOneOption({
        Request: Schema.Void,
        Result: Claimed,
        execute: () => sql`
          UPDATE deployments
          SET failureEmail = 'sending',
            failureEmailAttempts = failureEmailAttempts + 1
          WHERE id = (
            SELECT id FROM deployments
            WHERE failureEmail = 'pending'
            ORDER BY finishedAt, rowid
            LIMIT 1
          ) AND failureEmail = 'pending'
          RETURNING id, failureEmailAttempts AS attempts
        `,
      });

      const findDeployment = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: FailedDeploymentRow,
        execute: (deploymentId) => sql`
          SELECT d.id, s.name, s.slug, d.branch, d."commit", d.commitMessage,
            d.failedStep, d.failureReason,
            CASE
              WHEN l.id IS NULL THEN 'none'
              WHEN (l.createdAt, l.rowid) < (d.createdAt, d.rowid) THEN 'previous'
              ELSE 'newer'
            END AS online
          FROM deployments AS d JOIN sites AS s ON s.id = d.siteId
          LEFT JOIN deployments AS l ON l.siteId = d.siteId AND l.status = 'live'
          WHERE d.id = ${deploymentId}
        `,
      });

      const claimNext = Effect.gen(function* () {
        const claimed = yield* claim();
        if (Option.isNone(claimed)) return Option.none<ClaimedEmail>();
        const { id, attempts } = claimed.value;
        return Option.map(
          yield* findDeployment(id),
          ({ name, slug, ...deployment }): ClaimedEmail => ({
            deployment: { ...deployment, site: { name, slug } },
            attempts,
          }),
        );
      }).pipe(Effect.orDie);

      const finish = (deploymentId: string, outcome: EmailOutcome) =>
        sql`
          UPDATE deployments SET failureEmail = ${outcome}
          WHERE id = ${deploymentId} AND failureEmail = 'sending'
        `.pipe(Effect.asVoid, Effect.orDie);

      const skipPending = sql`
        UPDATE deployments SET failureEmail = 'skipped'
        WHERE failureEmail = 'pending'
        RETURNING id
      `.pipe(
        Effect.map((rows) => rows.length),
        Effect.orDie,
      );

      return FailureEmailsRepository.of({ claimNext, finish, skipPending });
    }),
  );
}
