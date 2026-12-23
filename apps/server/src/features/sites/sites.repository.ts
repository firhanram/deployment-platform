import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { Site, SiteAlreadyExists } from "./site.model.ts";

export class SitesRepository extends Context.Service<
  SitesRepository,
  {
    readonly list: Effect.Effect<ReadonlyArray<Site>>;
    insert(site: Site): Effect.Effect<void, SiteAlreadyExists>;
  }
>()("sites/SitesRepository") {
  static readonly layer = Layer.effect(
    SitesRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const findAll = SqlSchema.findAll({
        Request: Schema.Void,
        Result: Site,
        execute: () => sql`SELECT * FROM sites ORDER BY createdAt DESC`,
      });

      // D1 reports every failure as an unknown error, so a conflict is detected
      // from the missing returned row instead of from the error.
      const insert = Effect.fn("SitesRepository.insert")(function* (
        site: Site,
      ) {
        const inserted = yield* sql`
          INSERT INTO sites ${sql.insert(site)}
          ON CONFLICT (slug) DO NOTHING
          RETURNING id
        `.pipe(Effect.orDie);
        if (inserted.length === 0) {
          return yield* new SiteAlreadyExists({
            message: `A site with the slug "${site.slug}" already exists`,
          });
        }
      });

      return SitesRepository.of({ list: findAll().pipe(Effect.orDie), insert });
    }),
  );
}
