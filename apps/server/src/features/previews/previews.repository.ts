import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { DeploymentStatus } from "../deployments/deployment.model.ts";

const ClaimedPreview = Schema.Struct({
  deploymentId: Schema.String,
  attempts: Schema.Number,
});
export type ClaimedPreview = typeof ClaimedPreview.Type;

const CaptureTarget = Schema.Struct({
  status: DeploymentStatus,
  hostname: Schema.NullOr(Schema.String),
});

// D1 returns a BLOB as an array of bytes or an ArrayBuffer, SQLite in tests
// as a Buffer.
const toBytes = (image: unknown): Option.Option<Uint8Array> => {
  if (image instanceof Uint8Array) return Option.some(new Uint8Array(image));
  if (image instanceof ArrayBuffer) return Option.some(new Uint8Array(image));
  if (Array.isArray(image)) return Option.some(Uint8Array.from(image));
  return Option.none();
};

export class PreviewsRepository extends Context.Service<
  PreviewsRepository,
  {
    claimNext(
      now: string,
      claimedBefore: string,
    ): Effect.Effect<Option.Option<ClaimedPreview>>;
    captureTarget(
      deploymentId: string,
    ): Effect.Effect<Option.Option<typeof CaptureTarget.Type>>;
    release(deploymentId: string): Effect.Effect<void>;
    recordFailure(
      deploymentId: string,
      maxAttempts: number,
    ): Effect.Effect<void>;
    saveIfLive(
      deploymentId: string,
      image: Uint8Array,
      now: string,
    ): Effect.Effect<boolean>;
    deleteUnlessLive(deploymentId: string): Effect.Effect<void>;
    findImage(deploymentId: string): Effect.Effect<Option.Option<Uint8Array>>;
    retryIfLive(deploymentId: string): Effect.Effect<boolean>;
  }
>()("previews/PreviewsRepository") {
  static readonly layer = Layer.effect(
    PreviewsRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      // One UPDATE ... RETURNING both claims the preview and counts the
      // attempt, so two runs cannot take the same one. A claim older than
      // claimedBefore was abandoned, such as by a Worker that was stopped
      // mid-capture, and its attempt stays counted.
      const claim = SqlSchema.findOneOption({
        Request: Schema.Struct({
          now: Schema.String,
          claimedBefore: Schema.String,
        }),
        Result: ClaimedPreview,
        execute: ({ now, claimedBefore }) => sql`
          UPDATE previews SET attempts = attempts + 1, claimedAt = ${now}
          WHERE deploymentId = (
            SELECT deploymentId FROM previews
            WHERE status = 'pending'
              AND (claimedAt IS NULL OR claimedAt < ${claimedBefore})
            ORDER BY rowid
            LIMIT 1
          )
            AND status = 'pending'
            AND (claimedAt IS NULL OR claimedAt < ${claimedBefore})
          RETURNING deploymentId, attempts
        `,
      });

      // The URL comes only from the site's address, never from a request.
      const captureTarget = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: CaptureTarget,
        execute: (deploymentId) => sql`
          SELECT d.status, a.hostname
          FROM deployments AS d
          LEFT JOIN domains AS a
            ON a.siteId = d.siteId AND a.kind = 'address' AND a.status = 'ready'
          WHERE d.id = ${deploymentId}
        `,
      });

      const release = (deploymentId: string) =>
        sql`
          UPDATE previews SET attempts = MAX(attempts - 1, 0), claimedAt = NULL
          WHERE deploymentId = ${deploymentId} AND status = 'pending'
        `.pipe(Effect.asVoid, Effect.orDie);

      const recordFailure = (deploymentId: string, maxAttempts: number) =>
        sql`
          UPDATE previews
          SET status = CASE WHEN attempts >= ${maxAttempts} THEN 'failed' ELSE 'pending' END,
            claimedAt = NULL
          WHERE deploymentId = ${deploymentId} AND status = 'pending'
        `.pipe(Effect.asVoid, Effect.orDie);

      const saveIfLive = (
        deploymentId: string,
        image: Uint8Array,
        now: string,
      ) =>
        sql`
          UPDATE previews
          SET status = 'ready', image = ${image}, capturedAt = ${now}, claimedAt = NULL
          WHERE deploymentId = ${deploymentId}
            AND status = 'pending'
            AND EXISTS (
              SELECT 1 FROM deployments
              WHERE id = ${deploymentId} AND status = 'live'
            )
          RETURNING deploymentId
        `.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      // The address now serves another version, so a picture taken now would
      // not show this deployment.
      const deleteUnlessLive = (deploymentId: string) =>
        sql`
          DELETE FROM previews
          WHERE deploymentId = ${deploymentId}
            AND status = 'pending'
            AND NOT EXISTS (
              SELECT 1 FROM deployments
              WHERE id = ${deploymentId} AND status = 'live'
            )
        `.pipe(Effect.asVoid, Effect.orDie);

      const findImage = (deploymentId: string) =>
        sql<{ readonly image: unknown }>`
          SELECT image FROM previews
          WHERE deploymentId = ${deploymentId} AND status = 'ready'
        `.pipe(
          Effect.map((rows) =>
            Option.flatMap(Option.fromNullishOr(rows[0]), (row) =>
              toBytes(row.image),
            ),
          ),
          Effect.orDie,
        );

      const retryIfLive = (deploymentId: string) =>
        sql`
          UPDATE previews SET status = 'pending', attempts = 0, claimedAt = NULL
          WHERE deploymentId = ${deploymentId}
            AND status = 'failed'
            AND EXISTS (
              SELECT 1 FROM deployments
              WHERE id = ${deploymentId} AND status = 'live'
            )
          RETURNING deploymentId
        `.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      return PreviewsRepository.of({
        claimNext: (now, claimedBefore) =>
          claim({ now, claimedBefore }).pipe(Effect.orDie),
        captureTarget: (deploymentId) =>
          captureTarget(deploymentId).pipe(Effect.orDie),
        release,
        recordFailure,
        saveIfLive,
        deleteUnlessLive,
        findImage,
        retryIfLive,
      });
    }),
  );
}
