import { Context, Effect, Option, Result } from "effect";
import { HttpRouter, type HttpServerResponse } from "effect/http";
import { SqlClient } from "effect/sql";
import { checkLogRequest, fail } from "../logs/logs.routes.ts";

export type SiteLogSide =
  { readonly _tag: "Agent" } | { readonly _tag: "Viewer" };

// The site log streams, one per site. The Worker provides the Durable Object,
// and tests a fake.
export class SiteLogStreams extends Context.Service<
  SiteLogStreams,
  {
    connect(
      siteId: string,
      side: SiteLogSide,
    ): Effect.Effect<HttpServerResponse.HttpServerResponse>;
    // Disconnects everyone and drops what the stream holds. It never fails,
    // so a stream that cannot be reached does not keep a site from being
    // deleted: it holds nothing that outlives its connections.
    remove(siteId: string): Effect.Effect<void>;
  }
>()("siteLogs/SiteLogStreams") {}

export const siteLogStreamPath = (side: SiteLogSide) =>
  side._tag === "Agent" ? "/agent" : "/viewer";

interface SiteRow {
  readonly id: string;
  readonly deletion: string | null;
}

export const SiteLogRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    const sql = yield* SqlClient.SqlClient;
    const siteLogStreams = yield* SiteLogStreams;

    const findSite = (column: "id" | "slug", value: string) =>
      (column === "id"
        ? sql<SiteRow>`SELECT id, deletion FROM sites WHERE id = ${value}`
        : sql<SiteRow>`SELECT id, deletion FROM sites WHERE slug = ${value}`
      ).pipe(
        Effect.map((rows) => Option.fromNullishOr(rows[0])),
        Effect.orDie,
      );

    // The owner opens a site's log by its ID, as the dashboard knows it.
    const openForOwner = Effect.gen(function* () {
      const checked = yield* checkLogRequest("Owner", "site log");
      if (Result.isFailure(checked)) return checked.failure;
      const { id = "" } = yield* HttpRouter.params;
      const site = yield* findSite("id", id);
      if (Option.isNone(site)) return fail(404, "Site not found");
      return yield* siteLogStreams.connect(site.value.id, { _tag: "Viewer" });
    });

    // The agent knows a live site by its slug, as live-sites.json records it.
    const openForAgent = Effect.gen(function* () {
      const checked = yield* checkLogRequest("Agent", "site log");
      if (Result.isFailure(checked)) return checked.failure;
      const { slug = "" } = yield* HttpRouter.params;
      const site = yield* findSite("slug", slug);
      if (Option.isNone(site)) return fail(404, "Site not found");
      if (site.value.deletion === "removing") {
        return fail(409, "The site is being deleted");
      }
      return yield* siteLogStreams.connect(site.value.id, { _tag: "Agent" });
    });

    yield* router.add("GET", "/api/sites/:id/logs", openForOwner);
    yield* router.add("GET", "/api/agent/sites/:slug/logs", openForAgent);
  }),
);
