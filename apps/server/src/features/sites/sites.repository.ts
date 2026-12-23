import { Context, Effect, Layer, type Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { Site, SiteAlreadyExists } from "./site.model.ts";

export class SitesRepository extends Context.Service<
  SitesRepository,
  {
    readonly list: Effect.Effect<ReadonlyArray<Site>>;
    insert(
      site: Site,
      hostname: string,
    ): Effect.Effect<void, SiteAlreadyExists>;
    find(siteId: string): Effect.Effect<Option.Option<Site>>;
    requestDeletion(request: {
      readonly siteId: string;
      readonly jobId: string;
      readonly createdAt: string;
    }): Effect.Effect<Option.Option<Site>>;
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
      // from the missing returned row instead of from the error. The address
      // must not be another site's custom domain either.
      const insert = Effect.fn("SitesRepository.insert")(function* (
        site: Site,
        hostname: string,
      ) {
        const inserted = yield* sql`
          INSERT INTO sites (id, name, slug, repository, productionBranch, createdAt)
          SELECT ${site.id}, ${site.name}, ${site.slug}, ${site.repository},
            ${site.productionBranch}, ${site.createdAt}
          WHERE NOT EXISTS (SELECT 1 FROM domains WHERE hostname = ${hostname})
          ON CONFLICT (slug) DO NOTHING
          RETURNING id
        `.pipe(Effect.orDie);
        if (inserted.length === 0) {
          return yield* new SiteAlreadyExists({
            message: `${hostname} is already used. Choose another name.`,
          });
        }
      });

      const findById = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: Site,
        execute: (siteId) => sql`SELECT * FROM sites WHERE id = ${siteId}`,
      });

      // Refused while a deployment or rollback is under way, because the agent
      // could put the site back online after removing it. A site whose
      // removal is still queued or running is left as it is.
      const markDeleting = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: Site,
        execute: (siteId) => sql`
          UPDATE sites SET deletion = 'removing', deletionFailure = NULL
          WHERE id = ${siteId}
            AND NOT EXISTS (
              SELECT 1 FROM jobs
              WHERE siteId = ${siteId} AND type = 'remove'
                AND status IN ('queued', 'claimed')
            )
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
      // If it is never inserted, no removal is queued and the owner can
      // delete the site again.
      const requestDeletion = Effect.fn("SitesRepository.requestDeletion")(
        function* (request: {
          readonly siteId: string;
          readonly jobId: string;
          readonly createdAt: string;
        }) {
          const site = yield* markDeleting(request.siteId);
          if (site._tag === "Some") {
            yield* sql`
              INSERT INTO jobs ${sql.insert({
                id: request.jobId,
                siteId: request.siteId,
                type: "remove",
                status: "queued",
                createdAt: request.createdAt,
              })}
            `;
          }
          return site;
        },
        Effect.orDie,
      );

      return SitesRepository.of({
        list: findAll().pipe(Effect.orDie),
        insert,
        find: (siteId) => findById(siteId).pipe(Effect.orDie),
        requestDeletion,
      });
    }),
  );
}
