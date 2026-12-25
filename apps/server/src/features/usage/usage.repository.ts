import type { UsageReport } from "@dp/agent-api";
import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { SiteUsage } from "./usage.model.ts";

export class UsageRepository extends Context.Service<
  UsageRepository,
  {
    readonly list: Effect.Effect<ReadonlyArray<SiteUsage>>;
    replace(report: UsageReport, now: string): Effect.Effect<void>;
  }
>()("usage/UsageRepository") {
  static readonly layer = Layer.effect(
    UsageRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const list = SqlSchema.findAll({
        Request: Schema.Void,
        Result: SiteUsage,
        execute: () => sql`
          SELECT siteId, memoryBytes, memoryLimitBytes, measuredAt
          FROM site_usage
        `,
      })().pipe(Effect.orDie);

      // One statement writes every site in the report, which keeps a report
      // to two D1 queries however many sites are live. The report lists
      // every live site, so the rows it did not write are of sites no longer
      // live. "WHERE true" lets SQLite tell the upsert from a join.
      const replace = Effect.fn("UsageRepository.replace")(function* (
        report: UsageReport,
        now: string,
      ) {
        yield* sql`
          INSERT INTO site_usage (siteId, memoryBytes, memoryLimitBytes, measuredAt)
          SELECT s.id, r.memoryBytes, r.memoryLimitBytes, ${now}
          FROM (
            SELECT
              json_extract(value, '$.slug') AS slug,
              json_extract(value, '$.memoryBytes') AS memoryBytes,
              json_extract(value, '$.memoryLimitBytes') AS memoryLimitBytes
            FROM json_each(${JSON.stringify(report.sites)})
          ) AS r
          JOIN sites AS s ON s.slug = r.slug
          WHERE true
          ON CONFLICT (siteId) DO UPDATE SET
            memoryBytes = excluded.memoryBytes,
            memoryLimitBytes = excluded.memoryLimitBytes,
            measuredAt = excluded.measuredAt
        `;
        yield* sql`DELETE FROM site_usage WHERE measuredAt <> ${now}`;
      }, Effect.orDie);

      return UsageRepository.of({ list, replace });
    }),
  );
}
