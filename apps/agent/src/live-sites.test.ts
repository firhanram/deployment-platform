import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option, Redacted } from "effect";
import { Caddy } from "./caddy.ts";
import { Commands } from "./commands.ts";
import { LiveSites, type LiveState, liveSitesFile } from "./live-sites.ts";
import { AgentSettings } from "./settings.ts";

const garden = {
  container: "dp-site-garden-11111111-2222-4333-8444-555555555555",
  deploymentId: "11111111-2222-4333-8444-555555555555",
  port: 20000,
};
const notes = {
  container: "dp-site-notes-66666666-7777-4888-8999-aaaaaaaaaaaa",
  deploymentId: "66666666-7777-4888-8999-aaaaaaaaaaaa",
  port: 20001,
};

const adminOnly = { admin: { listen: "unix//run/caddy/admin.sock|0660" } };

const setup = (options: {
  readonly live?: LiveState;
  // Lines of `docker ps`: name, site, port, state.
  readonly containers: ReadonlyArray<string>;
}) =>
  Effect.gen(function* () {
    const workDirectory = yield* Effect.promise(() =>
      mkdtemp(join(tmpdir(), "dp-agent-live-")),
    );
    yield* Effect.addFinalizer(() =>
      Effect.promise(() => rm(workDirectory, { recursive: true, force: true })),
    );
    if (options.live) {
      yield* Effect.promise(() =>
        writeFile(
          join(workDirectory, liveSitesFile),
          JSON.stringify({ sites: options.live }),
        ),
      );
    }
    const docker: Array<string> = [];
    const caddy = { config: adminOnly as unknown, loads: 0 };
    const layer = LiveSites.layer.pipe(
      Layer.provide([
        Layer.succeed(
          AgentSettings,
          AgentSettings.of({
            dashboardUrl: new URL("https://dash.example.com"),
            siteDomain: "example.com",
            accessClientId: Redacted.make("id"),
            accessClientSecret: Redacted.make("secret"),
            githubToken: Option.none(),
            workDirectory,
            buildLimits: { cpus: 1, memory: "2g" },
            caddyAdminSocket: "",
            rollbackImages: 2,
          }),
        ),
        Layer.succeed(
          Commands,
          Commands.of({
            run: (_, args) => {
              docker.push(args.join(" "));
              return Effect.succeed(
                args[0] === "ps"
                  ? options.containers.map((line) => `${line}\n`).join("")
                  : "",
              );
            },
          }),
        ),
        Layer.succeed(
          Caddy,
          Caddy.of({
            config: Effect.sync(() => caddy.config),
            load: (config) =>
              Effect.sync(() => {
                caddy.config = config;
                caddy.loads++;
              }),
          }),
        ),
      ]),
    );
    const readLive = Effect.promise(async () => {
      const text = await readFile(join(workDirectory, liveSitesFile), "utf8");
      return (JSON.parse(text) as { sites: LiveState }).sites;
    });
    return { layer, docker, caddy, readLive };
  });

const run = <A, E>(
  layer: Layer.Layer<LiveSites>,
  use: (liveSites: LiveSites["Service"]) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    return yield* use(yield* LiveSites);
  }).pipe(Effect.provide(layer));

describe("LiveSites.restore", () => {
  it.effect(
    "routes every live site, starts stopped ones and removes the rest",
    () =>
      Effect.gen(function* () {
        const { layer, docker, caddy } = yield* setup({
          live: { garden, notes },
          containers: [
            `${garden.container}\tgarden\t20000\trunning`,
            `${notes.container}\tnotes\t20001\texited`,
            "dp-site-garden-unfinished\tgarden\t20002\trunning",
          ],
        });
        yield* run(layer, (liveSites) => liveSites.restore);

        assert.deepStrictEqual(caddy.config, {
          ...adminOnly,
          apps: {
            http: {
              servers: {
                dp: {
                  listen: [":443"],
                  routes: [
                    {
                      match: [{ host: ["garden.example.com"] }],
                      handle: [
                        {
                          handler: "reverse_proxy",
                          upstreams: [{ dial: "127.0.0.1:20000" }],
                        },
                      ],
                      terminal: true,
                    },
                    {
                      match: [{ host: ["notes.example.com"] }],
                      handle: [
                        {
                          handler: "reverse_proxy",
                          upstreams: [{ dial: "127.0.0.1:20001" }],
                        },
                      ],
                      terminal: true,
                    },
                  ],
                },
              },
            },
          },
        });
        assert.includeMembers(docker, [
          `start ${notes.container}`,
          "rm --force dp-site-garden-unfinished",
        ]);
        assert.notInclude(docker, `rm --force ${garden.container}`);
      }).pipe(Effect.scoped),
  );

  it.effect("drops a live site whose container is gone", () =>
    Effect.gen(function* () {
      const { layer, caddy, readLive } = yield* setup({
        live: { garden, notes },
        containers: [`${garden.container}\tgarden\t20000\trunning`],
      });
      yield* run(layer, (liveSites) => liveSites.restore);

      assert.deepStrictEqual(Object.keys(yield* readLive), ["garden"]);
      assert.include(JSON.stringify(caddy.config), "garden.example.com");
      assert.notInclude(JSON.stringify(caddy.config), "notes.example.com");
    }).pipe(Effect.scoped),
  );

  it.effect("removes no container when the file of live sites is missing", () =>
    Effect.gen(function* () {
      const { layer, docker } = yield* setup({
        containers: [`${garden.container}\tgarden\t20000\trunning`],
      });
      yield* run(layer, (liveSites) => liveSites.restore);

      assert.isFalse(docker.some((call) => call.startsWith("rm")));
    }).pipe(Effect.scoped),
  );
});

describe("LiveSites.sync", () => {
  it.effect("sets the routes again after Caddy restarts", () =>
    Effect.gen(function* () {
      const { layer, caddy } = yield* setup({
        live: { garden },
        containers: [],
      });
      yield* run(layer, (liveSites) => liveSites.sync);
      assert.strictEqual(caddy.loads, 1);

      yield* run(layer, (liveSites) => liveSites.sync);
      assert.strictEqual(caddy.loads, 1);

      caddy.config = adminOnly;
      yield* run(layer, (liveSites) => liveSites.sync);
      assert.strictEqual(caddy.loads, 2);
      assert.include(JSON.stringify(caddy.config), "127.0.0.1:20000");
    }).pipe(Effect.scoped),
  );

  it.effect("leaves Caddy alone when no site is live", () =>
    Effect.gen(function* () {
      const { layer, caddy } = yield* setup({ containers: [] });
      yield* run(layer, (liveSites) => liveSites.sync);
      assert.strictEqual(caddy.loads, 0);
    }).pipe(Effect.scoped),
  );
});

describe("LiveSites.setDomains", () => {
  it.effect("serves custom domains from their site's container", () =>
    Effect.gen(function* () {
      const { layer, caddy } = yield* setup({
        live: { garden, notes },
        containers: [],
      });
      yield* run(layer, (liveSites) =>
        liveSites.setDomains({
          "journal.example.com": "garden",
          "allotment.example.com": "garden",
          "orphan.example.com": "recipes",
        }),
      );

      const routes = (
        caddy.config as {
          apps: {
            http: {
              servers: {
                dp: { routes: Array<{ match: [{ host: Array<string> }] }> };
              };
            };
          };
        }
      ).apps.http.servers.dp.routes.map((route) => route.match[0].host);
      assert.deepStrictEqual(routes, [
        ["garden.example.com", "allotment.example.com", "journal.example.com"],
        ["notes.example.com"],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps custom domains when a site switches containers", () =>
    Effect.gen(function* () {
      const { layer, caddy } = yield* setup({
        live: { garden },
        containers: [],
      });
      yield* run(layer, (liveSites) =>
        liveSites
          .setDomains({ "journal.example.com": "garden" })
          .pipe(
            Effect.andThen(
              liveSites.switchTo("garden", { ...garden, port: 20005 }),
            ),
          ),
      );

      const config = JSON.stringify(caddy.config);
      assert.include(config, "journal.example.com");
      assert.include(config, "127.0.0.1:20005");
      assert.deepStrictEqual(
        yield* run(layer, (liveSites) => liveSites.domains),
        { "journal.example.com": "garden" },
      );
    }).pipe(Effect.scoped),
  );
});
