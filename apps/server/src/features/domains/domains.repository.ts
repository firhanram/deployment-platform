import { AgentDomain, type DomainReport } from "@dp/agent-api";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import type { SavedRecord } from "./dns-records.ts";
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
    readonly listForAgent: Effect.Effect<ReadonlyArray<AgentDomain>>;
    findCustom(id: string): Effect.Effect<Option.Option<DomainRow>>;
    insertCustom(domain: {
      readonly id: string;
      readonly siteId: string;
      readonly name: string;
      readonly hostname: string;
      readonly now: string;
    }): Effect.Effect<Option.Option<DomainRow>>;
    siteExists(siteId: string): Effect.Effect<boolean>;
    markRemoving(id: string): Effect.Effect<Option.Option<DomainRow>>;
    retryCustom(id: string): Effect.Effect<Option.Option<DomainRow>>;
    applyReport(id: string, report: DomainReport): Effect.Effect<void>;
    recordsOfSite(siteId: string): Effect.Effect<ReadonlyArray<SavedRecord>>;
    markRemovalFailed(id: string, reason: string): Effect.Effect<void>;
    saveRecord(
      id: string,
      dnsRecordId: string,
    ): Effect.Effect<Option.Option<DomainRow>>;
    markRecordFailed(
      id: string,
      reason: string,
    ): Effect.Effect<Option.Option<DomainRow>>;
  }
>()("domains/DomainsRepository") {
  static readonly layer = Layer.effect(
    DomainsRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const list = SqlSchema.findAll({
        Request: Schema.Void,
        Result: DomainRow,
        execute: () => sql`SELECT * FROM domains ORDER BY createdAt, rowid`,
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
          INSERT INTO domains (id, siteId, hostname, kind, status, createdAt, updatedAt)
          VALUES (${id}, ${siteId}, ${hostname}, 'address', 'configuring', ${now}, ${now})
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

      // Only custom domains: each site's address is routed with the site.
      const listForAgent = SqlSchema.findAll({
        Request: Schema.Void,
        Result: AgentDomain,
        execute: () => sql`
          SELECT d.id, d.hostname, s.slug AS siteSlug, d.status
          FROM domains AS d JOIN sites AS s ON s.id = d.siteId
          WHERE d.kind = 'custom'
          ORDER BY d.createdAt, d.rowid
        `,
      });

      const findCustom = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: DomainRow,
        execute: (id) => sql`
          SELECT * FROM domains WHERE id = ${id} AND kind = 'custom'
        `,
      });

      // One statement checks that the site exists, that no site uses the name
      // as its address and, through the unique hostname, that no other domain
      // has it, so two requests cannot give one name to two sites.
      const insertCustom = SqlSchema.findOneOption({
        Request: Schema.Struct({
          id: Schema.String,
          siteId: Schema.String,
          name: Schema.String,
          hostname: Schema.String,
          now: Schema.String,
        }),
        Result: DomainRow,
        execute: ({ id, siteId, name, hostname, now }) => sql`
          INSERT INTO domains (id, siteId, hostname, kind, status, createdAt, updatedAt)
          SELECT ${id}, id, ${hostname}, 'custom', 'configuring', ${now}, ${now}
          FROM sites
          WHERE id = ${siteId}
            AND NOT EXISTS (SELECT 1 FROM sites WHERE slug = ${name})
          ON CONFLICT (hostname) DO NOTHING
          RETURNING *
        `,
      });

      const siteExists = (siteId: string) =>
        sql`SELECT 1 FROM sites WHERE id = ${siteId}`.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      const markRemoving = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: DomainRow,
        execute: (id) => sql`
          UPDATE domains SET status = 'removing', failureReason = NULL
          WHERE id = ${id} AND kind = 'custom'
          RETURNING *
        `,
      });

      const retryCustom = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: DomainRow,
        execute: (id) => sql`
          UPDATE domains SET status = 'configuring', failureReason = NULL
          WHERE id = ${id} AND kind = 'custom' AND status = 'failed'
          RETURNING *
        `,
      });

      // A report only moves a domain on from the state the agent acted on, so
      // a late report cannot undo a removal the owner asked for meanwhile.
      const applyReport = (id: string, report: DomainReport) => {
        switch (report.status) {
          case "ready":
            return sql`
              UPDATE domains SET status = 'ready', failureReason = NULL
              WHERE id = ${id} AND kind = 'custom' AND status = 'configuring'
            `;
          case "failed":
            return sql`
              UPDATE domains SET status = 'failed', failureReason = ${report.reason}
              WHERE id = ${id} AND kind = 'custom' AND status = 'configuring'
            `;
          case "removed":
            return sql`
              DELETE FROM domains
              WHERE id = ${id} AND kind = 'custom' AND status = 'removing'
            `;
        }
      };

      const recordsOfSite = SqlSchema.findAll({
        Request: Schema.String,
        Result: Schema.Struct({
          recordId: Schema.String,
          hostname: Schema.String,
        }),
        execute: (siteId) => sql`
          SELECT dnsRecordId AS recordId, hostname FROM domains
          WHERE siteId = ${siteId} AND dnsRecordId IS NOT NULL
          ORDER BY createdAt, rowid
        `,
      });

      const markRemovalFailed = (id: string, reason: string) =>
        sql`
          UPDATE domains SET failureReason = ${reason}
          WHERE id = ${id} AND kind = 'custom' AND status = 'removing'
        `.pipe(Effect.asVoid, Effect.orDie);

      // Saved whatever the status, so a domain removed while its record was
      // being created still has its record deleted.
      const saveRecord = SqlSchema.findOneOption({
        Request: Schema.Struct({
          id: Schema.String,
          dnsRecordId: Schema.String,
        }),
        Result: DomainRow,
        execute: ({ id, dnsRecordId }) => sql`
          UPDATE domains SET dnsRecordId = ${dnsRecordId}
          WHERE id = ${id} AND kind = 'custom'
          RETURNING *
        `,
      });

      const markRecordFailed = SqlSchema.findOneOption({
        Request: Schema.Struct({ id: Schema.String, reason: Schema.String }),
        Result: DomainRow,
        execute: ({ id, reason }) => sql`
          UPDATE domains SET status = 'failed', failureReason = ${reason}
          WHERE id = ${id} AND kind = 'custom' AND status = 'configuring'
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
        listForAgent: listForAgent().pipe(Effect.orDie),
        findCustom: (id) => findCustom(id).pipe(Effect.orDie),
        insertCustom: (domain) => insertCustom(domain).pipe(Effect.orDie),
        siteExists,
        markRemoving: (id) => markRemoving(id).pipe(Effect.orDie),
        retryCustom: (id) => retryCustom(id).pipe(Effect.orDie),
        applyReport: (id, report) =>
          applyReport(id, report).pipe(Effect.asVoid, Effect.orDie),
        recordsOfSite: (siteId) => recordsOfSite(siteId).pipe(Effect.orDie),
        markRemovalFailed,
        saveRecord: (id, dnsRecordId) =>
          saveRecord({ id, dnsRecordId }).pipe(Effect.orDie),
        markRecordFailed: (id, reason) =>
          markRecordFailed({ id, reason }).pipe(Effect.orDie),
      });
    }),
  );
}
