import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JobResult, StepReport } from "@dp/agent-api";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Option, Redacted } from "effect";
import { TestClock } from "effect/testing";
import { handleNextJob } from "./agent.ts";
import { builderName, imageName } from "./build.ts";
import { CommandFailed, Commands } from "./commands.ts";
import { Dashboard } from "./dashboard.ts";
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
}

type Reply = (call: Call) => Effect.Effect<string, CommandFailed>;

const fail = (message: string) =>
  Effect.fail(new CommandFailed({ message, output: "" }));

// Stands in for git and docker. Cloning writes a static site.
const fakeRepository: Reply = (call) => {
  const target = call.args.at(-1) ?? "";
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
};

const setup = (options: {
  readonly claimed: unknown;
  readonly reply?: (
    call: Call,
    fallback: Reply,
  ) => Effect.Effect<string, CommandFailed>;
  readonly githubToken?: string;
}) =>
  Effect.gen(function* () {
    const workDirectory = yield* Effect.promise(() =>
      mkdtemp(join(tmpdir(), "dp-agent-")),
    );
    yield* Effect.addFinalizer(() =>
      Effect.promise(() => rm(workDirectory, { recursive: true, force: true })),
    );
    const calls: Array<Call> = [];
    const steps: Array<StepReport> = [];
    const results: Array<{ jobId: string; result: JobResult }> = [];

    const layer = Layer.mergeAll(
      Layer.succeed(
        AgentSettings,
        AgentSettings.of({
          dashboardUrl: new URL("https://dash.example.com"),
          accessClientId: Redacted.make("id"),
          accessClientSecret: Redacted.make("secret"),
          githubToken: Option.fromNullishOr(options.githubToken).pipe(
            Option.map(Redacted.make),
          ),
          workDirectory,
          buildLimits: { cpus: 1, memory: "2g" },
        }),
      ),
      Layer.succeed(
        Dashboard,
        Dashboard.of({
          claim: Effect.succeed(options.claimed),
          heartbeat: () => Effect.void,
          reportStep: (_, report) => Effect.sync(() => void steps.push(report)),
          reportResult: (jobId, result) =>
            Effect.sync(() => void results.push({ jobId, result })),
        }),
      ),
      Layer.succeed(
        Commands,
        Commands.of({
          run: (command, args, runOptions) => {
            const call = { command, args, env: runOptions.env ?? {} };
            calls.push(call);
            return options.reply
              ? options.reply(call, fakeRepository)
              : fakeRepository(call);
          },
        }),
      ),
    );
    return { layer, calls, steps, results, workDirectory };
  });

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
    "clones and builds a site, then reports that starting is not supported yet",
    () =>
      Effect.gen(function* () {
        const { layer, calls, steps, results, workDirectory } = yield* setup({
          claimed: job,
        });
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
        ]);
        assert.deepStrictEqual(results, [
          {
            jobId: job.id,
            result: {
              status: "failed",
              step: "start",
              reason: "Starting sites is not supported yet",
            },
          },
        ]);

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
        ]);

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
