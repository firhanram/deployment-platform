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

      const insert = Effect.fn("SitesRepository.insert")(function* (
        site: Site,
      ) {
        yield* sql`INSERT INTO sites ${sql.insert(site)}`.pipe(
          Effect.catchTag("SqlError", (error) =>
            error.reason._tag === "UniqueViolation"
              ? Effect.fail(
                  new SiteAlreadyExists({
                    message: `A site with the slug "${site.slug}" already exists`,
                  }),
                )
              : Effect.die(error),
          ),
        );
      });

      return SitesRepository.of({ list: findAll().pipe(Effect.orDie), insert });
    }),
  );
}
