import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { DomainRow } from "./domain.model.ts";

export interface AddressClaim {
  readonly id: string;
  readonly siteId: string;
  readonly hostname: string;
  readonly now: string;
  readonly staleBefore: string;
}

export class DomainsRepository extends Context.Service<
  DomainsRepository,
  {
    readonly list: Effect.Effect<ReadonlyArray<DomainRow>>;
    siteSlug(siteId: string): Effect.Effect<Option.Option<string>>;
    findAddress(siteId: string): Effect.Effect<Option.Option<DomainRow>>;
    claimAddress(claim: AddressClaim): Effect.Effect<Option.Option<DomainRow>>;
    markReady(
      id: string,
      dnsRecordId: string,
      now: string,
    ): Effect.Effect<DomainRow>;
    markFailed(
      id: string,
      reason: string,
      now: string,
    ): Effect.Effect<DomainRow>;
  }
>()("domains/DomainsRepository") {
  static readonly layer = Layer.effect(
    DomainsRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const list = SqlSchema.findAll({
        Request: Schema.Void,
        Result: DomainRow,
        execute: () => sql`SELECT * FROM domains ORDER BY hostname`,
      });

      const siteSlug = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: Schema.Struct({ slug: Schema.String }),
        execute: (siteId) => sql`SELECT slug FROM sites WHERE id = ${siteId}`,
      });

      const findAddress = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: DomainRow,
        execute: (siteId) => sql`
          SELECT * FROM domains WHERE siteId = ${siteId} AND kind = 'address'
        `,
      });

      const insertAddress = SqlSchema.findOneOption({
        Request: Schema.Struct({
          id: Schema.String,
          siteId: Schema.String,
          hostname: Schema.String,
          now: Schema.String,
        }),
        Result: DomainRow,
        execute: ({ id, siteId, hostname, now }) => sql`
          INSERT INTO domains (id, siteId, hostname, kind, status, updatedAt)
          VALUES (${id}, ${siteId}, ${hostname}, 'address', 'configuring', ${now})
          ON CONFLICT DO NOTHING
          RETURNING *
        `,
      });

      // A request that stopped before saving its result leaves the row
      // configuring, so after a while it may be claimed again.
      const reclaimAddress = SqlSchema.findOneOption({
        Request: Schema.Struct({
          siteId: Schema.String,
          now: Schema.String,
          staleBefore: Schema.String,
        }),
        Result: DomainRow,
        execute: ({ siteId, now, staleBefore }) => sql`
          UPDATE domains
          SET status = 'configuring', failureReason = NULL, updatedAt = ${now}
          WHERE siteId = ${siteId}
            AND kind = 'address'
            AND dnsRecordId IS NULL
            AND (
              status = 'failed'
              OR (status = 'configuring' AND updatedAt < ${staleBefore})
            )
          RETURNING *
        `,
      });

      const claimAddress = Effect.fn("DomainsRepository.claimAddress")(
        function* (claim: AddressClaim) {
          const inserted = yield* insertAddress(claim);
          if (Option.isSome(inserted)) return inserted;
          return yield* reclaimAddress(claim);
        },
        Effect.orDie,
      );

      const update = SqlSchema.findOne({
        Request: Schema.Struct({
          id: Schema.String,
          status: Schema.Literals(["ready", "failed"]),
          dnsRecordId: Schema.NullOr(Schema.String),
          failureReason: Schema.NullOr(Schema.String),
          now: Schema.String,
        }),
        Result: DomainRow,
        execute: ({ id, status, dnsRecordId, failureReason, now }) => sql`
          UPDATE domains
          SET status = ${status},
              dnsRecordId = ${dnsRecordId},
              failureReason = ${failureReason},
              updatedAt = ${now}
          WHERE id = ${id}
          RETURNING *
        `,
      });

      return DomainsRepository.of({
        list: list().pipe(Effect.orDie),
        siteSlug: (siteId) =>
          siteSlug(siteId).pipe(
            Effect.map(Option.map((site) => site.slug)),
            Effect.orDie,
          ),
        findAddress: (siteId) => findAddress(siteId).pipe(Effect.orDie),
        claimAddress,
        markReady: (id, dnsRecordId, now) =>
          update({
            id,
            status: "ready",
            dnsRecordId,
            failureReason: null,
            now,
          }).pipe(Effect.orDie),
        markFailed: (id, reason, now) =>
          update({
            id,
            status: "failed",
            dnsRecordId: null,
            failureReason: reason,
            now,
          }).pipe(Effect.orDie),
      });
    }),
  );
}
