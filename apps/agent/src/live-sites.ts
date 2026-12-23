import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  Context,
  Data,
  Effect,
  Layer,
  Option,
  Schema,
  Semaphore,
} from "effect";
import {
  Caddy,
  hasSiteRoutes,
  type SiteRoute,
  withSiteRoutes,
} from "./caddy.ts";
import type { Commands } from "./commands.ts";
import {
  listSiteContainers,
  removeContainer,
  startContainer,
} from "./containers.ts";
import { AgentSettings } from "./settings.ts";

export class RoutingFailed extends Data.TaggedError("RoutingFailed")<{
  readonly message: string;
}> {}

export const LiveSite = Schema.Struct({
  container: Schema.String,
  deploymentId: Schema.String,
  port: Schema.Int,
});
export type LiveSite = typeof LiveSite.Type;

// The container serving each site, by slug.
export type LiveState = Readonly<Record<string, LiveSite>>;

const LiveSitesFile = Schema.Struct({
  sites: Schema.Record(Schema.String, LiveSite),
});

export const liveSitesFile = "live-sites.json";

// The file is the record of which container is live for each site. Caddy's
// routes are made to match it, because Caddy forgets them when it restarts.
export class LiveSites extends Context.Service<
  LiveSites,
  {
    readonly current: Effect.Effect<LiveState, RoutingFailed>;
    // Routes the site to its new container and returns the one it replaced.
    switchTo(
      slug: string,
      site: LiveSite,
    ): Effect.Effect<Option.Option<LiveSite>, RoutingFailed>;
    // Stops routing the site, if it is routed.
    remove(slug: string): Effect.Effect<void, RoutingFailed>;
    // Sets Caddy's routes again if they no longer match the file.
    readonly sync: Effect.Effect<void, RoutingFailed>;
    // Run when the agent starts: removes containers left by deployments that
    // never went live, starts stopped live ones and restores the routes.
    readonly restore: Effect.Effect<void, RoutingFailed>;
  }
>()("agent/LiveSites") {
  static readonly layer: Layer.Layer<
    LiveSites,
    never,
    AgentSettings | Caddy | Commands
  > = Layer.effect(
    LiveSites,
    Effect.gen(function* () {
      const settings = yield* AgentSettings;
      const caddy = yield* Caddy;
      const services = yield* Effect.context<Commands>();
      const lock = yield* Semaphore.make(1);
      const path = join(settings.workDirectory, liveSitesFile);

      const read = Effect.tryPromise({
        try: () => readFile(path, "utf8"),
        catch: (error) => error,
      }).pipe(
        Effect.map(Option.some),
        Effect.catch((error) =>
          (error as { code?: unknown }).code === "ENOENT"
            ? Effect.succeed(Option.none<string>())
            : Effect.fail(
                new RoutingFailed({
                  message: `Could not read ${path}: ${String(error)}`,
                }),
              ),
        ),
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.succeed(Option.none<LiveState>()),
            onSome: (text) =>
              Effect.try({
                try: () => JSON.parse(text) as unknown,
                catch: () => undefined,
              }).pipe(
                Effect.flatMap(Schema.decodeUnknownEffect(LiveSitesFile)),
                Effect.map(({ sites }) => Option.some<LiveState>(sites)),
                Effect.mapError(
                  () =>
                    new RoutingFailed({
                      message: `${path} is not a valid list of live sites`,
                    }),
                ),
              ),
          }),
        ),
      );

      const write = (state: LiveState) =>
        Effect.tryPromise({
          try: async () => {
            await writeFile(
              `${path}.tmp`,
              `${JSON.stringify({ sites: state }, null, 2)}\n`,
            );
            await rename(`${path}.tmp`, path);
          },
          catch: (error) =>
            new RoutingFailed({
              message: `Could not write ${path}: ${String(error)}`,
            }),
        });

      const current = read.pipe(
        Effect.map(Option.getOrElse((): LiveState => ({}))),
      );

      const routesFor = (state: LiveState): ReadonlyArray<SiteRoute> =>
        Object.keys(state)
          .sort()
          .flatMap((slug) => {
            const site = state[slug];
            return site
              ? [
                  {
                    hostnames: [`${slug}.${settings.siteDomain}`],
                    port: site.port,
                  },
                ]
              : [];
          });

      const syncWith = (state: LiveState) =>
        Effect.gen(function* () {
          const routes = routesFor(state);
          const config = yield* caddy.config;
          if (hasSiteRoutes(config, routes)) return;
          yield* caddy.load(withSiteRoutes(config, routes));
          yield* Effect.logInfo(
            `Set Caddy's routes for ${routes.length} site(s)`,
          );
        }).pipe(
          Effect.mapError(
            (error) => new RoutingFailed({ message: error.message }),
          ),
        );

      const replace = (previous: LiveState, next: LiveState) =>
        Effect.gen(function* () {
          yield* write(next);
          yield* syncWith(next).pipe(
            Effect.tapError(() =>
              write(previous).pipe(
                Effect.andThen(syncWith(previous)),
                Effect.catch((error) =>
                  Effect.logError(
                    "Could not put back the previous routes",
                    error.message,
                  ),
                ),
              ),
            ),
          );
        });

      const switchTo = (slug: string, site: LiveSite) =>
        Effect.gen(function* () {
          const previous = yield* current;
          yield* replace(previous, { ...previous, [slug]: site });
          return Option.fromNullishOr(previous[slug]);
        }).pipe(lock.withPermits(1));

      // Caddy is synced even when the file no longer lists the site, so a
      // retry after a refused config still takes the route out.
      const remove = (slug: string) =>
        Effect.gen(function* () {
          const previous = yield* current;
          const { [slug]: _, ...next } = previous;
          yield* replace(previous, next);
        }).pipe(lock.withPermits(1));

      const restore = Effect.gen(function* () {
        const saved = yield* read;
        let state = Option.getOrElse(saved, (): LiveState => ({}));
        const listed = yield* listSiteContainers.pipe(
          Effect.map(Option.some),
          Effect.catch((error) =>
            Effect.as(
              Effect.logWarning(
                "Could not list the site containers",
                error.message,
              ),
              Option.none(),
            ),
          ),
        );
        if (Option.isSome(listed)) {
          const containers = listed.value;
          const kept: Record<string, LiveSite> = {};
          for (const [slug, site] of Object.entries(state)) {
            const container = containers.find(
              (candidate) => candidate.name === site.container,
            );
            if (container === undefined) {
              yield* Effect.logWarning(
                `The live container of ${slug}, ${site.container}, no longer exists. Deploy the site again.`,
              );
              continue;
            }
            kept[slug] = site;
            if (!container.running) {
              yield* startContainer(container.name).pipe(
                Effect.catch((error) =>
                  Effect.logWarning(
                    `Could not start ${container.name}`,
                    error.message,
                  ),
                ),
              );
            }
          }
          if (Object.keys(kept).length !== Object.keys(state).length) {
            state = kept;
            yield* write(state);
          }
          // Without the file nothing says which containers were live, so
          // none are removed.
          if (Option.isSome(saved)) {
            const live = new Set(Object.values(state).map((s) => s.container));
            for (const container of containers) {
              if (!live.has(container.name)) {
                yield* removeContainer(container.name);
              }
            }
          } else if (containers.length > 0) {
            yield* Effect.logWarning(
              `${path} is missing, so ${containers.length} site container(s) were left alone and no site is routed`,
            );
          }
        }
        yield* syncWith(state);
      }).pipe(lock.withPermits(1), Effect.provideContext(services));

      return LiveSites.of({
        current,
        switchTo,
        remove,
        sync: current.pipe(Effect.flatMap(syncWith), lock.withPermits(1)),
        restore,
      });
    }),
  );
}
