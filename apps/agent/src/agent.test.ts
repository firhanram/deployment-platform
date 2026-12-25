import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JobResult, StepReport } from "@dp/agent-api";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Option, Redacted } from "effect";
import { TestClock } from "effect/testing";
import { handleNextJob } from "./agent.ts";
import { builderName, imageName } from "./build.ts";
import { BuildLogs, makeLineReader } from "./build-log.ts";
import { Caddy, CaddyError } from "./caddy.ts";
import { CommandFailed, Commands, type RunOptions } from "./commands.ts";
import { Dashboard } from "./dashboard.ts";
import { LiveSites, type LiveState, liveSitesFile } from "./live-sites.ts";
import { containerName, SiteProbe } from "./run.ts";
import { AgentSettings } from "./settings.ts";

const job = {
  type: "deploy",
  id: "0b6f5e3c-8a52-4d0e-9a57-0f5b7a3c2d11",
  deploymentId: "5d3c1f7a-2b4e-4c6d-8e9f-a0b1c2d3e4f5",
  site: {
    id: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
    slug: "garden-journal",
    repository: "example/garden-journal",
  },
  branch: "main",
} as const;

const sha = "9edba12c0ffee0ddba11ad5eed5ca1ab1e5e7a0b";

interface Call {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: Record<string, unknown>;
  readonly onOutput?: RunOptions["onOutput"];
}

type Reply = (call: Call) => Effect.Effect<string, CommandFailed>;

const fail = (message: string) =>
  Effect.fail(new CommandFailed({ message, output: "" }));

interface FakeContainer {
  readonly site: string;
  readonly port: string;
  running: boolean;
}

// Stands in for git and docker. Cloning writes a static site, and containers
// are kept in a map.
// Images map each name to when it was created.
const fakeTools =
  (
    containers: Map<string, FakeContainer>,
    images: Map<string, string>,
  ): Reply =>
  (call) => {
    const target = call.args.at(-1) ?? "";
    if (call.command === "git") {
      if (call.args.includes("clone")) {
        return Effect.promise(async () => {
          await mkdir(join(target, ".git"), { recursive: true });
          await writeFile(join(target, "index.html"), "<h1>Garden</h1>");
          return "";
        });
      }
      if (call.args.includes("log")) {
        return Effect.succeed(`${sha}\nAdd the garden page\n`);
      }
      return Effect.succeed("");
    }
    const [command] = call.args;
    const valuesOf = (flag: string) =>
      call.args.filter((_, index) => call.args[index - 1] === flag);
    if (command === "buildx" && call.args[1] === "build") {
      images.set(valuesOf("--tag")[0] ?? "", "2026-12-23 12:00:00 +0000 UTC");
      return Effect.succeed("");
    }
    if (command === "image" && call.args[1] === "ls") {
      if (call.args[2] === "--quiet") {
        return Effect.succeed(images.has(target) ? "sha256:f00d\n" : "");
      }
      return Effect.succeed(
        [...images]
          .filter(([name]) => name.startsWith(`${target}:`))
          .map(([name, createdAt]) => `${createdAt}\t${name.split(":")[1]}\n`)
          .join(""),
      );
    }
    if (command === "image" && call.args[1] === "rm") {
      images.delete(target);
      return Effect.succeed("");
    }
    switch (command) {
      case "run": {
        const labels = Object.fromEntries(
          valuesOf("--label").map((label) => label.split("=")),
        );
        containers.set(valuesOf("--name")[0] ?? "", {
          site: labels["dp.site"] ?? "",
          port: labels["dp.port"] ?? "",
          running: true,
        });
        return Effect.succeed("f00d\n");
      }
      case "ps":
        return Effect.succeed(
          [...containers]
            .map(
              ([name, c]) =>
                `${name}\t${c.site}\t${c.port}\t${c.running ? "running" : "exited"}\n`,
            )
            .join(""),
        );
      case "rm":
        containers.delete(target);
        return Effect.succeed("");
      case "start": {
        const container = containers.get(target);
        if (container) container.running = true;
        return Effect.succeed("");
      }
      case "inspect":
        return Effect.succeed("running 0 0\n");
      default:
        return Effect.succeed("");
    }
  };

const previousSite = {
  container: "dp-site-garden-journal-11111111-2222-4333-8444-555555555555",
  deploymentId: "11111111-2222-4333-8444-555555555555",
  port: 20000,
};

const setup = (options: {
  readonly claimed: unknown;
  readonly reply?: (
    call: Call,
    fallback: Reply,
  ) => Effect.Effect<string, CommandFailed>;
  readonly githubToken?: string;
  readonly live?: LiveState;
  readonly healthy?: boolean;
  readonly caddyRefuses?: boolean | (() => boolean);
  readonly images?: Record<string, string>;
}) =>
  Effect.gen(function* () {
    const workDirectory = yield* Effect.promise(() =>
      mkdtemp(join(tmpdir(), "dp-agent-")),
    );
    yield* Effect.addFinalizer(() =>
      Effect.promise(() => rm(workDirectory, { recursive: true, force: true })),
    );
    const containers = new Map<string, FakeContainer>();
    if (options.live) {
      yield* Effect.promise(() =>
        writeFile(
          join(workDirectory, liveSitesFile),
          JSON.stringify({ sites: options.live }),
        ),
      );
      for (const [slug, site] of Object.entries(options.live)) {
        containers.set(site.container, {
          site: slug,
          port: String(site.port),
          running: true,
        });
      }
    }
    const calls: Array<Call> = [];
    const steps: Array<StepReport> = [];
    const results: Array<{ jobId: string; result: JobResult }> = [];
    const caddy = { config: {} as unknown, loads: 0 };
    const log = {
      lines: [] as Array<string>,
      opened: [] as Array<string>,
      ended: 0,
      endedBeforeResult: [] as Array<boolean>,
    };
    const images = new Map(Object.entries(options.images ?? {}));
    const reply = fakeTools(containers, images);
    const SettingsLayer = Layer.succeed(
      AgentSettings,
      AgentSettings.of({
        dashboardUrl: new URL("https://dash.example.com"),
        siteDomain: "example.com",
        accessClientId: Redacted.make("id"),
        accessClientSecret: Redacted.make("secret"),
        githubToken: Option.fromNullishOr(options.githubToken).pipe(
          Option.map(Redacted.make),
        ),
        workDirectory,
        buildLimits: { cpus: 1, memory: "2g" },
        caddyAdminSocket: join(workDirectory, "caddy.sock"),
        rollbackImages: 2,
      }),
    );
    const CommandsLayer = Layer.succeed(
      Commands,
      Commands.of({
        run: (command, args, runOptions) => {
          const call = {
            command,
            args,
            env: runOptions.env ?? {},
            onOutput: runOptions.onOutput,
          };
          calls.push(call);
          return options.reply ? options.reply(call, reply) : reply(call);
        },
      }),
    );
    const CaddyLayer = Layer.succeed(
      Caddy,
      Caddy.of({
        config: Effect.sync(() => caddy.config),
        load: (config) =>
          (
            typeof options.caddyRefuses === "function"
              ? options.caddyRefuses()
              : options.caddyRefuses
          )
            ? Effect.fail(new CaddyError({ message: "status 400: bad config" }))
            : Effect.sync(() => {
                caddy.config = config;
                caddy.loads++;
              }),
      }),
    );
    const layer = Layer.mergeAll(
      Layer.succeed(
        Dashboard,
        Dashboard.of({
          claim: Effect.succeed(options.claimed),
          heartbeat: () => Effect.void,
          reportStep: (_, report) => Effect.sync(() => void steps.push(report)),
          reportResult: (jobId, result) =>
            Effect.sync(() => {
              log.endedBeforeResult.push(log.ended > 0);
              results.push({ jobId, result });
            }),
          domains: Effect.succeed({ domains: [] }),
          reportDomain: () => Effect.void,
          reportUsage: () => Effect.void,
        }),
      ),
      Layer.succeed(
        SiteProbe,
        SiteProbe.of({
          isHealthy: () => Effect.succeed(options.healthy ?? true),
        }),
      ),
      Layer.succeed(
        BuildLogs,
        BuildLogs.of({
          open: (deploymentId) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                log.opened.push(deploymentId);
                const reader = makeLineReader((text) => text);
                const add = (lines: ReadonlyArray<{ text: string }>) =>
                  log.lines.push(...lines.map((line) => line.text));
                return {
                  write: (text: string) => add(reader.push(text)),
                  line: (text: string) => add(reader.push(`${text}\n`)),
                };
              }),
              () => Effect.sync(() => void log.ended++),
            ),
        }),
      ),
      LiveSites.layer,
    ).pipe(
      Layer.provideMerge(Layer.mergeAll(CommandsLayer, CaddyLayer)),
      Layer.provideMerge(SettingsLayer),
    );
    if (options.live) {
      yield* Effect.gen(function* () {
        const liveSites = yield* LiveSites;
        yield* liveSites.sync;
      }).pipe(Effect.provide(layer));
    }
    const readLive = Effect.promise(async () => {
      const text = await readFile(join(workDirectory, liveSitesFile), "utf8");
      return (JSON.parse(text) as { sites: LiveState }).sites;
    });
    return {
      layer,
      calls,
      steps,
      results,
      workDirectory,
      containers,
      images,
      caddy,
      readLive,
      log,
    };
  });

// The upstream each hostname is routed to in Caddy's config.
const upstreams = (config: unknown) => {
  const routes =
    (
      config as {
        apps?: {
          http?: {
            servers?: Record<
              string,
              {
                routes: Array<{
                  match: Array<{ host: Array<string> }>;
                  handle: Array<{ upstreams: Array<{ dial: string }> }>;
                }>;
              }
            >;
          };
        };
      }
    ).apps?.http?.servers?.dp?.routes ?? [];
  return Object.fromEntries(
    routes.map((route) => [
      route.match[0]?.host[0],
      route.handle[0]?.upstreams[0]?.dial,
    ]),
  );
};

const dockerCalls = (calls: ReadonlyArray<Call>) =>
  calls
    .filter((call) => call.command === "docker")
    .map((call) => call.args.slice(0, 2).join(" "));

const exists = (path: string) =>
  Effect.promise(() =>
    access(path).then(
      () => true,
      () => false,
    ),
  );

describe("handleNextJob", () => {
  it.effect("does nothing when no job is queued", () =>
    Effect.gen(function* () {
      const { layer, calls, results } = yield* setup({ claimed: null });
      const handled = yield* handleNextJob.pipe(Effect.provide(layer));
      assert.isFalse(handled);
      assert.lengthOf(calls, 0);
      assert.lengthOf(results, 0);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "clones, builds and starts a site, then routes its address to it",
    () =>
      Effect.gen(function* () {
        const {
          layer,
          calls,
          steps,
          results,
          workDirectory,
          caddy,
          readLive,
          log,
        } = yield* setup({ claimed: job });
        yield* handleNextJob.pipe(Effect.provide(layer));

        assert.deepStrictEqual(steps, [
          { step: "clone", status: "started" },
          {
            step: "clone",
            status: "finished",
            commit: { sha, message: "Add the garden page" },
          },
          { step: "build", status: "started" },
          { step: "build", status: "finished" },
          { step: "start", status: "started" },
          { step: "start", status: "finished" },
          { step: "healthCheck", status: "started" },
          { step: "healthCheck", status: "finished" },
        ]);
        assert.deepStrictEqual(results, [
          { jobId: job.id, result: { status: "succeeded" } },
        ]);
        assert.deepStrictEqual(log.opened, [job.deploymentId]);
        assert.deepStrictEqual(log.lines, [
          "Cloning github.com/example/garden-journal (main)",
          "Checked out 9edba12 Add the garden page",
          "Building the image for a static site",
          "Starting the site",
          "Waiting for the site to answer",
          "The site is live",
        ]);
        assert.deepStrictEqual(log.endedBeforeResult, [true]);

        const [cloneCall] = calls;
        assert.deepStrictEqual(cloneCall?.args.slice(4), [
          "clone",
          "--depth=1",
          "--single-branch",
          "--no-tags",
          "--branch=main",
          "--",
          "https://github.com/example/garden-journal.git",
          join(workDirectory, "builds", job.id, "source"),
        ]);
        assert.deepStrictEqual(dockerCalls(calls), [
          "buildx create",
          "buildx build",
          "buildx rm",
          "ps --all",
          "run --detach",
          "inspect --format",
          "image ls",
        ]);

        const run = calls.find((call) => call.args[0] === "run");
        assert.includeMembers(
          [...(run?.args ?? [])],
          [
            "127.0.0.1:20000:3000",
            "unless-stopped",
            "no-new-privileges",
            imageName(job),
          ],
        );
        assert.isFalse(run?.args.some((arg) => arg.includes("docker.sock")));
        assert.deepStrictEqual(upstreams(caddy.config), {
          "garden-journal.example.com": "127.0.0.1:20000",
        });
        assert.deepStrictEqual(yield* readLive, {
          "garden-journal": {
            container: containerName(job),
            deploymentId: job.deploymentId,
            port: 20000,
          },
        });

        const create = calls.find((call) => call.args[1] === "create");
        assert.includeMembers(
          [...(create?.args ?? [])],
          [
            "docker-container",
            "memory=2g",
            "memory-swap=2g",
            "cpu-quota=100000",
          ],
        );
        const build = calls.find((call) => call.args[1] === "build");
        assert.includeMembers(
          [...(build?.args ?? [])],
          [builderName(job), imageName(job)],
        );
        assert.isFalse(build?.args.some((arg) => arg.includes("docker.sock")));
        assert.isFalse(yield* exists(join(workDirectory, "builds", job.id)));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives git a private repository token only through its environment",
    () =>
      Effect.gen(function* () {
        const { layer, calls } = yield* setup({
          claimed: job,
          githubToken: "ghp_token",
        });
        yield* handleNextJob.pipe(Effect.provide(layer));

        const git = calls.filter((call) => call.command === "git");
        for (const call of git) {
          assert.isFalse(call.args.some((arg) => arg.includes("ghp_token")));
          const header = call.env.GIT_CONFIG_VALUE_0;
          assert.isTrue(Redacted.isRedacted(header));
        }
        for (const call of calls.filter((call) => call.command === "docker")) {
          assert.deepStrictEqual(call.env, {});
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "moves traffic to the new container, then removes the previous one",
    () =>
      Effect.gen(function* () {
        const { layer, calls, results, caddy, containers, readLive } =
          yield* setup({
            claimed: job,
            live: { "garden-journal": previousSite },
          });
        assert.deepStrictEqual(upstreams(caddy.config), {
          "garden-journal.example.com": "127.0.0.1:20000",
        });

        yield* handleNextJob.pipe(Effect.provide(layer));

        assert.deepStrictEqual(results[0]?.result, { status: "succeeded" });
        assert.deepStrictEqual(upstreams(caddy.config), {
          "garden-journal.example.com": "127.0.0.1:20001",
        });
        assert.deepStrictEqual(
          (yield* readLive)["garden-journal"]?.port,
          20001,
        );
        assert.deepStrictEqual([...containers.keys()], [containerName(job)]);
        const order = calls.map((call) => call.args.slice(0, 2).join(" "));
        assert.isBelow(
          order.indexOf("inspect --format"),
          order.indexOf("rm --force"),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the previous version online when the site never answers",
    () =>
      Effect.gen(function* () {
        const { layer, calls, results, caddy, containers, readLive } =
          yield* setup({
            claimed: job,
            live: { "garden-journal": previousSite },
            healthy: false,
          });
        const fiber = yield* handleNextJob.pipe(
          Effect.provide(layer),
          Effect.forkChild,
        );
        yield* Effect.promise(
          () => new Promise((resolve) => setTimeout(resolve, 50)),
        );
        yield* TestClock.adjust("60 seconds");
        yield* Fiber.join(fiber);

        assert.deepStrictEqual(results[0]?.result, {
          status: "failed",
          step: "healthCheck",
          reason: "The site did not answer on port 3000 within 60 seconds",
        });
        assert.deepStrictEqual(upstreams(caddy.config), {
          "garden-journal.example.com": "127.0.0.1:20000",
        });
        assert.deepStrictEqual(yield* readLive, {
          "garden-journal": previousSite,
        });
        assert.deepStrictEqual(
          [...containers.keys()],
          [previousSite.container],
        );
        assert.includeMembers(
          calls.map((call) => call.args.join(" ")),
          [`image rm ${imageName(job)}`],
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails the start step with the logs of a container that stops",
    () =>
      Effect.gen(function* () {
        const { layer, results, containers, caddy } = yield* setup({
          claimed: job,
          reply: (call, fallback) => {
            if (call.args[0] === "inspect")
              return Effect.succeed("exited 1 0\n");
            if (call.args[0] === "logs") {
              return Effect.succeed("Error: Cannot find module 'server.js'\n");
            }
            return fallback(call);
          },
        });
        yield* handleNextJob.pipe(Effect.provide(layer));

        assert.deepStrictEqual(results[0]?.result, {
          status: "failed",
          step: "start",
          reason:
            "The container stopped with exit code 1\nError: Cannot find module 'server.js'",
        });
        assert.strictEqual(containers.size, 0);
        assert.strictEqual(caddy.loads, 0);
      }).pipe(Effect.scoped),
  );

  it.effect("fails the start step when the container keeps restarting", () =>
    Effect.gen(function* () {
      const { layer, results } = yield* setup({
        claimed: job,
        reply: (call, fallback) =>
          call.args[0] === "inspect"
            ? Effect.succeed("restarting 137 2\n")
            : fallback(call),
      });
      yield* handleNextJob.pipe(Effect.provide(layer));

      assert.deepStrictEqual(results[0]?.result, {
        status: "failed",
        step: "start",
        reason: "The container stopped with exit code 137",
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the previous version online when Caddy refuses the new routes",
    () =>
      Effect.gen(function* () {
        const { layer, results, containers, readLive } = yield* setup({
          claimed: job,
          caddyRefuses: true,
        });
        yield* handleNextJob.pipe(Effect.provide(layer));

        assert.deepStrictEqual(results[0]?.result, {
          status: "failed",
          step: "healthCheck",
          reason:
            "Could not route traffic to the new container: status 400: bad config",
        });
        assert.deepStrictEqual(yield* readLive, {});
        assert.strictEqual(containers.size, 0);
      }).pipe(Effect.scoped),
  );

  it.effect("removes the new container when docker run fails", () =>
    Effect.gen(function* () {
      const { layer, calls, results } = yield* setup({
        claimed: job,
        reply: (call, fallback) =>
          call.args[0] === "run"
            ? fail("docker run --detach exited with code 125")
            : fallback(call),
      });
      yield* handleNextJob.pipe(Effect.provide(layer));

      assert.deepStrictEqual(results[0]?.result, {
        status: "failed",
        step: "start",
        reason: "docker run --detach exited with code 125",
      });
      assert.includeMembers(
        calls.map((call) => call.args.join(" ")),
        [`rm --force ${containerName(job)}`],
      );
    }).pipe(Effect.scoped),
  );

  it.effect("reports a failed clone with git's message", () =>
    Effect.gen(function* () {
      const { layer, calls, results } = yield* setup({
        claimed: job,
        reply: (call, fallback) =>
          call.args.includes("clone")
            ? Effect.fail(
                new CommandFailed({
                  message: "git -c protocol.allow=never exited with code 128",
                  output: "fatal: Remote branch main not found",
                }),
              )
            : fallback(call),
      });
      yield* handleNextJob.pipe(Effect.provide(layer));

      assert.deepStrictEqual(results[0]?.result, {
        status: "failed",
        step: "clone",
        reason:
          "git -c protocol.allow=never exited with code 128\nfatal: Remote branch main not found",
      });
      assert.deepStrictEqual(dockerCalls(calls), []);
    }).pipe(Effect.scoped),
  );

  it.effect("fails the build when the repository has nothing to build", () =>
    Effect.gen(function* () {
      const { layer, results, calls } = yield* setup({
        claimed: job,
        reply: (call, fallback) =>
          call.args.includes("clone")
            ? Effect.promise(() =>
                mkdir(call.args.at(-1) ?? "", { recursive: true }),
              ).pipe(Effect.as(""))
            : fallback(call),
      });
      yield* handleNextJob.pipe(Effect.provide(layer));

      assert.deepStrictEqual(results[0]?.result, {
        status: "failed",
        step: "build",
        reason:
          "The repository has neither a package.json nor an index.html at its root",
      });
      assert.deepStrictEqual(dockerCalls(calls), []);
    }).pipe(Effect.scoped),
  );

  it.effect("removes the build container when the build fails", () =>
    Effect.gen(function* () {
      const { layer, calls, results } = yield* setup({
        claimed: job,
        reply: (call, fallback) =>
          call.args[1] === "build"
            ? fail("docker buildx build exited with code 1")
            : fallback(call),
      });
      yield* handleNextJob.pipe(Effect.provide(layer));

      assert.deepStrictEqual(results[0]?.result, {
        status: "failed",
        step: "build",
        reason: "docker buildx build exited with code 1",
      });
      assert.deepStrictEqual(dockerCalls(calls), [
        "buildx create",
        "buildx build",
        "buildx rm",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("streams the build's output and the failure to the log", () =>
    Effect.gen(function* () {
      const { layer, log } = yield* setup({
        claimed: job,
        reply: (call, fallback) => {
          if (call.args[1] !== "build") return fallback(call);
          call.onOutput?.(
            "#5 [build 3/4] RUN npm run build\n#5 0.4 > vi",
            "stderr",
          );
          call.onOutput?.("te build\n", "stderr");
          return fail("docker buildx build exited with code 1");
        },
      });
      yield* handleNextJob.pipe(Effect.provide(layer));

      assert.deepStrictEqual(log.lines.slice(2), [
        "Building the image for a static site",
        "#5 [build 3/4] RUN npm run build",
        "#5 0.4 > vite build",
        "Failed at build: docker buildx build exited with code 1",
      ]);
      assert.deepStrictEqual(log.endedBeforeResult, [true]);
    }).pipe(Effect.scoped),
  );

  it.effect("stops a build after 15 minutes and removes its container", () =>
    Effect.gen(function* () {
      const { layer, calls, results } = yield* setup({
        claimed: job,
        reply: (call, fallback) =>
          call.args[1] === "build" ? Effect.never : fallback(call),
      });
      const fiber = yield* handleNextJob.pipe(
        Effect.provide(layer),
        Effect.forkChild,
      );
      yield* Effect.promise(
        () => new Promise((resolve) => setTimeout(resolve, 50)),
      );
      yield* TestClock.adjust("15 minutes");
      yield* Fiber.join(fiber);

      assert.deepStrictEqual(results[0]?.result, {
        status: "failed",
        step: "build",
        reason: "The build took longer than 15 minutes",
      });
      assert.deepStrictEqual(dockerCalls(calls).at(-1), "buildx rm");
    }).pipe(Effect.scoped),
  );

  describe("remove jobs", () => {
    const removeJob = {
      type: "remove",
      id: "3c2b1a09-8f7e-4d6c-9b5a-493827161504",
      site: { id: job.site.id, slug: job.site.slug },
    } as const;
    const otherSite = {
      container: "dp-site-recipes-22222222-3333-4444-8555-666666666666",
      deploymentId: "22222222-3333-4444-8555-666666666666",
      port: 20001,
    };
    const images = [
      `dp-site-garden-journal:${previousSite.deploymentId}`,
      `dp-site-garden-journal:${job.deploymentId}`,
      "dp-site-garden-journal:<none>",
    ];
    const withImages =
      (failRemoval: () => boolean) => (call: Call, fallback: Reply) => {
        if (call.args[0] === "image" && call.args[1] === "ls") {
          return Effect.succeed(`${images.join("\n")}\n`);
        }
        if (call.args[0] === "rm" && failRemoval()) {
          return fail("docker rm exited with code 1");
        }
        return fallback(call);
      };

    it.effect(
      "takes the site out of Caddy and removes its containers and images",
      () =>
        Effect.gen(function* () {
          const { layer, calls, results, containers, caddy, readLive } =
            yield* setup({
              claimed: removeJob,
              live: { "garden-journal": previousSite, recipes: otherSite },
              reply: withImages(() => false),
            });
          containers.set(containerName(job), {
            site: "garden-journal",
            port: "20002",
            running: false,
          });

          yield* handleNextJob.pipe(Effect.provide(layer));

          assert.deepStrictEqual(yield* readLive, { recipes: otherSite });
          assert.deepStrictEqual(upstreams(caddy.config), {
            "recipes.example.com": "127.0.0.1:20001",
          });
          assert.deepStrictEqual([...containers.keys()], [otherSite.container]);
          assert.deepStrictEqual(
            calls
              .filter(
                (call) => call.args[0] === "image" && call.args[1] === "rm",
              )
              .map((call) => call.args[2]),
            images.slice(0, 2),
          );
          assert.deepStrictEqual(results, [
            { jobId: removeJob.id, result: { status: "succeeded" } },
          ]);
        }).pipe(Effect.scoped),
    );

    it.effect("reports a failed removal and finishes it when run again", () =>
      Effect.gen(function* () {
        let failRemoval = true;
        const { layer, results, containers, readLive } = yield* setup({
          claimed: removeJob,
          live: { "garden-journal": previousSite },
          reply: withImages(() => failRemoval),
        });

        yield* handleNextJob.pipe(Effect.provide(layer));
        assert.deepStrictEqual(results[0]?.result, {
          status: "failed",
          reason: "docker rm exited with code 1",
        });
        assert.deepStrictEqual(yield* readLive, {});

        failRemoval = false;
        yield* handleNextJob.pipe(Effect.provide(layer));
        assert.deepStrictEqual(results[1]?.result, { status: "succeeded" });
        assert.strictEqual(containers.size, 0);
      }).pipe(Effect.scoped),
    );

    it.effect("keeps the site routed when Caddy refuses the new routes", () =>
      Effect.gen(function* () {
        let caddyRefuses = false;
        const { layer, calls, results, readLive } = yield* setup({
          claimed: removeJob,
          live: { "garden-journal": previousSite },
          caddyRefuses: () => caddyRefuses,
        });
        caddyRefuses = true;

        yield* handleNextJob.pipe(Effect.provide(layer));

        assert.deepStrictEqual(yield* readLive, {
          "garden-journal": previousSite,
        });
        assert.notInclude(dockerCalls(calls), `rm --force`);
        assert.strictEqual(results[0]?.result.status, "failed");
      }).pipe(Effect.scoped),
    );
  });

  it.effect("rejects a job of an unknown type without running anything", () =>
    Effect.gen(function* () {
      const { layer, calls, results } = yield* setup({
        claimed: { ...job, type: "runCommand", command: "rm -rf /" },
      });
      const handled = yield* handleNextJob.pipe(Effect.provide(layer));

      assert.isTrue(handled);
      assert.lengthOf(calls, 0);
      assert.deepStrictEqual(results, [
        {
          jobId: job.id,
          result: {
            status: "failed",
            step: "clone",
            reason:
              'The agent rejected the job: The agent does not know the job type "runCommand"',
          },
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "rejects a job with an invalid branch without running anything",
    () =>
      Effect.gen(function* () {
        const { layer, calls, results } = yield* setup({
          claimed: { ...job, branch: "--upload-pack=touch /tmp/pwned" },
        });
        yield* handleNextJob.pipe(Effect.provide(layer));

        assert.lengthOf(calls, 0);
        assert.deepStrictEqual(results[0]?.result, {
          status: "failed",
          step: "clone",
          reason:
            "The agent rejected the job: The branch is not a valid git branch name",
        });
      }).pipe(Effect.scoped),
  );
});

const rollback = {
  type: "rollback",
  id: "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
  deploymentId: "22222222-3333-4444-8555-666666666666",
  site: { id: job.site.id, slug: job.site.slug },
} as const;

const imageOf = (deploymentId: string) =>
  `dp-site-garden-journal:${deploymentId}`;

describe("rollback", () => {
  it.effect(
    "starts the earlier image and moves traffic to it without a build",
    () =>
      Effect.gen(function* () {
        const { layer, calls, steps, results, caddy, containers, readLive } =
          yield* setup({
            claimed: rollback,
            live: { "garden-journal": previousSite },
            images: {
              [imageOf(previousSite.deploymentId)]:
                "2026-12-22 12:00:00 +0000 UTC",
              [imageOf(rollback.deploymentId)]: "2026-12-21 12:00:00 +0000 UTC",
            },
          });
        yield* handleNextJob.pipe(Effect.provide(layer));

        assert.deepStrictEqual(results, [
          { jobId: rollback.id, result: { status: "succeeded" } },
        ]);
        assert.lengthOf(steps, 0);
        assert.isFalse(calls.some((call) => call.command === "git"));
        assert.isFalse(calls.some((call) => call.args[0] === "buildx"));
        const run = calls.find((call) => call.args[0] === "run");
        assert.strictEqual(run?.args.at(-1), imageOf(rollback.deploymentId));
        assert.deepStrictEqual(upstreams(caddy.config), {
          "garden-journal.example.com": "127.0.0.1:20001",
        });
        assert.deepStrictEqual(yield* readLive, {
          "garden-journal": {
            container: containerName(rollback),
            deploymentId: rollback.deploymentId,
            port: 20001,
          },
        });
        assert.deepStrictEqual(
          [...containers.keys()],
          [containerName(rollback)],
        );
      }).pipe(Effect.scoped),
  );

  it.effect("fails without starting anything when the image is gone", () =>
    Effect.gen(function* () {
      const { layer, calls, results, readLive } = yield* setup({
        claimed: rollback,
        live: { "garden-journal": previousSite },
      });
      yield* handleNextJob.pipe(Effect.provide(layer));

      assert.deepStrictEqual(results[0]?.result, {
        status: "failed",
        step: "start",
        reason:
          "The image of this deployment was removed, so it cannot go live again. Deploy the site instead.",
        removedImages: [rollback.deploymentId],
      });
      assert.isFalse(calls.some((call) => call.args[0] === "run"));
      assert.deepStrictEqual(yield* readLive, {
        "garden-journal": previousSite,
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the current version and the earlier image when the health check fails",
    () =>
      Effect.gen(function* () {
        const { layer, results, caddy, containers, images, readLive } =
          yield* setup({
            claimed: rollback,
            live: { "garden-journal": previousSite },
            images: {
              [imageOf(rollback.deploymentId)]: "2026-12-21 12:00:00 +0000 UTC",
            },
            healthy: false,
          });
        const fiber = yield* handleNextJob.pipe(
          Effect.provide(layer),
          Effect.forkChild,
        );
        yield* Effect.promise(
          () => new Promise((resolve) => setTimeout(resolve, 50)),
        );
        yield* TestClock.adjust("60 seconds");
        yield* Fiber.join(fiber);

        assert.deepStrictEqual(results[0]?.result, {
          status: "failed",
          step: "healthCheck",
          reason: "The site did not answer on port 3000 within 60 seconds",
        });
        assert.deepStrictEqual(upstreams(caddy.config), {
          "garden-journal.example.com": "127.0.0.1:20000",
        });
        assert.deepStrictEqual(yield* readLive, {
          "garden-journal": previousSite,
        });
        assert.deepStrictEqual(
          [...containers.keys()],
          [previousSite.container],
        );
        assert.isTrue(images.has(imageOf(rollback.deploymentId)));
      }).pipe(Effect.scoped),
  );

  it.effect("does nothing when the deployment is already live", () =>
    Effect.gen(function* () {
      const { layer, calls, results } = yield* setup({
        claimed: rollback,
        live: {
          "garden-journal": {
            container: containerName(rollback),
            deploymentId: rollback.deploymentId,
            port: 20000,
          },
        },
      });
      yield* handleNextJob.pipe(Effect.provide(layer));

      assert.deepStrictEqual(results[0]?.result, { status: "succeeded" });
      assert.deepStrictEqual(dockerCalls(calls), []);
    }).pipe(Effect.scoped),
  );
});

describe("old images", () => {
  it.effect(
    "keeps the live image and the newest earlier ones, and reports the rest",
    () =>
      Effect.gen(function* () {
        const oldest = "33333333-4444-4555-8666-777777777777";
        const { layer, results, images } = yield* setup({
          claimed: job,
          live: { "garden-journal": previousSite },
          images: {
            [imageOf(previousSite.deploymentId)]:
              "2026-12-22 12:00:00 +0000 UTC",
            [imageOf(rollback.deploymentId)]: "2026-12-21 12:00:00 +0000 UTC",
            [imageOf(oldest)]: "2026-12-20 12:00:00 +0000 UTC",
            "dp-site-garden-journal:<none>": "2026-12-19 12:00:00 +0000 UTC",
          },
        });
        yield* handleNextJob.pipe(Effect.provide(layer));

        assert.deepStrictEqual(results[0]?.result, {
          status: "succeeded",
          removedImages: [oldest],
        });
        assert.sameMembers(
          [...images.keys()],
          [
            imageName(job),
            imageOf(previousSite.deploymentId),
            imageOf(rollback.deploymentId),
            "dp-site-garden-journal:<none>",
          ],
        );
      }).pipe(Effect.scoped),
  );
});
