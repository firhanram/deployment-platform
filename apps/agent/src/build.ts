import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Commit, DeployJob, StepName } from "@dp/agent-api";
import { Data, Effect, Option, Redacted } from "effect";
import { CurrentBuildLog, writeLog } from "./build-log.ts";
import { type CommandFailed, Commands } from "./commands.ts";
import { detectSite, dockerfileFor, UnsupportedSite } from "./dockerfile.ts";
import { AgentSettings, type BuildLimits } from "./settings.ts";

export class StepFailed extends Data.TaggedError("StepFailed")<{
  readonly step: StepName;
  readonly reason: string;
}> {}

export const cloneTimeout = "5 minutes";
export const buildTimeout = "15 minutes";
const builderPrefix = "dp-build-";
const builderNamePattern =
  /^dp-build-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const reasonLimit = 2000;

const siteKinds = {
  Static: "a static site",
  NodeStatic: "a Node.js site that builds static files",
  NodeServer: "a Node.js server",
} as const;

// What names a deployment's image and container, for deploy and rollback jobs.
export interface DeploymentRef {
  readonly deploymentId: string;
  readonly site: { readonly slug: string };
}

export const imageName = (job: DeploymentRef) =>
  `dp-site-${job.site.slug}:${job.deploymentId}`;

export const builderName = (job: DeployJob) => `${builderPrefix}${job.id}`;

export const workspaceFor = (workDirectory: string, job: DeployJob) => ({
  root: join(workDirectory, "builds", job.id),
  source: join(workDirectory, "builds", job.id, "source"),
  dockerfile: join(workDirectory, "builds", job.id, "Dockerfile"),
});

export const withOutput = (message: string, output: string) => {
  const tail = output.trim().split("\n").slice(-20).join("\n");
  const reason = tail ? `${message}\n${tail}` : message;
  return reason.length > reasonLimit
    ? `${reason.slice(0, reasonLimit - 1)}…`
    : reason;
};

export const failure =
  (step: StepName) =>
  (error: CommandFailed): StepFailed =>
    new StepFailed({ step, reason: withOutput(error.message, error.output) });

const fileSystem = <A>(step: StepName, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) =>
      new StepFailed({
        step,
        reason:
          error instanceof UnsupportedSite
            ? error.message
            : `The agent could not prepare the files: ${error instanceof Error ? error.message : String(error)}`,
      }),
  });

const gitEnvironment = (token: Option.Option<Redacted.Redacted<string>>) => ({
  GIT_TERMINAL_PROMPT: "0",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  // The token goes in the environment of git alone, never in its arguments,
  // where other processes could read it.
  ...Option.match(token, {
    onNone: () => ({}),
    onSome: (secret) => ({
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.https://github.com/.extraHeader",
      GIT_CONFIG_VALUE_0: Redacted.make(
        `Authorization: Basic ${Buffer.from(`x-access-token:${Redacted.value(secret)}`).toString("base64")}`,
      ),
    }),
  }),
});

export const cloneArgs = (job: DeployJob, directory: string) => [
  "-c",
  "protocol.allow=never",
  "-c",
  "protocol.https.allow=always",
  "clone",
  "--depth=1",
  "--single-branch",
  "--no-tags",
  `--branch=${job.branch}`,
  "--",
  `https://github.com/${job.site.repository}.git`,
  directory,
];

export const clone = Effect.fn("clone")(function* (job: DeployJob) {
  const commands = yield* Commands;
  const settings = yield* AgentSettings;
  const workspace = workspaceFor(settings.workDirectory, job);
  const env = gitEnvironment(settings.githubToken);
  const log = yield* CurrentBuildLog;

  yield* writeLog(`Cloning github.com/${job.site.repository} (${job.branch})`);
  yield* fileSystem("clone", async () => {
    await rm(workspace.root, { recursive: true, force: true });
    await mkdir(workspace.root, { recursive: true });
  });
  yield* commands
    .run("git", cloneArgs(job, workspace.source), {
      env,
      timeout: cloneTimeout,
      onOutput: log.write,
    })
    .pipe(Effect.mapError(failure("clone")));
  const lastCommit = yield* commands
    .run("git", ["-C", workspace.source, "log", "-1", "--format=%H%n%B"], {
      env,
      timeout: "30 seconds",
      echo: false,
    })
    .pipe(Effect.mapError(failure("clone")));

  const [sha = "", ...message] = lastCommit.split("\n");
  const commit: Commit = {
    sha: sha.trim(),
    message: message.join("\n").trim().slice(0, 1000),
  };
  yield* writeLog(
    `Checked out ${commit.sha.slice(0, 7)} ${commit.message.split("\n")[0] ?? ""}`.trimEnd(),
  );
  return commit;
});

export const createBuilderArgs = (name: string, limits: BuildLimits) => [
  "buildx",
  "create",
  "--name",
  name,
  "--driver",
  "docker-container",
  "--driver-opt",
  `memory=${limits.memory}`,
  "--driver-opt",
  `memory-swap=${limits.memory}`,
  "--driver-opt",
  "cpu-period=100000",
  "--driver-opt",
  `cpu-quota=${Math.round(limits.cpus * 100000)}`,
  "--driver-opt",
  "restart-policy=no",
  "--bootstrap",
];

export const buildArgs = (
  job: DeployJob,
  dockerfile: string,
  source: string,
) => [
  "buildx",
  "build",
  "--builder",
  builderName(job),
  "--file",
  dockerfile,
  "--tag",
  imageName(job),
  "--load",
  "--progress",
  "plain",
  source,
];

export const removeBuilderArgs = (name: string) => [
  "buildx",
  "rm",
  "--force",
  name,
];

// Each build runs in its own BuildKit container, created with CPU and memory
// limits and removed afterwards. It is given no Docker socket, no volumes and
// none of the agent's credentials.
export const build = Effect.fn("build")(function* (job: DeployJob) {
  const commands = yield* Commands;
  const settings = yield* AgentSettings;
  const workspace = workspaceFor(settings.workDirectory, job);
  const name = builderName(job);
  const log = yield* CurrentBuildLog;

  const site = yield* fileSystem("build", async () => {
    // The commit is already known, and the image should not contain the history.
    await rm(join(workspace.source, ".git"), { recursive: true, force: true });
    const site = await detectSite(workspace.source);
    await writeFile(workspace.dockerfile, dockerfileFor(site));
    return site;
  });
  yield* Effect.logInfo(`Building ${imageName(job)} as ${site._tag}`);
  yield* writeLog(`Building the image for ${siteKinds[site._tag]}`);

  yield* Effect.gen(function* () {
    yield* commands.run(
      "docker",
      createBuilderArgs(name, settings.buildLimits),
      {
        timeout: "5 minutes",
      },
    );
    yield* commands.run(
      "docker",
      buildArgs(job, workspace.dockerfile, workspace.source),
      { timeout: buildTimeout, onOutput: log.write },
    );
  }).pipe(
    Effect.mapError(failure("build")),
    Effect.timeoutOrElse({
      duration: buildTimeout,
      orElse: () =>
        Effect.fail(
          new StepFailed({
            step: "build",
            reason: "The build took longer than 15 minutes",
          }),
        ),
    }),
    Effect.ensuring(removeBuilder(name)),
  );
});

const removeBuilder = (name: string) =>
  Effect.gen(function* () {
    const commands = yield* Commands;
    yield* commands
      .run("docker", removeBuilderArgs(name), { timeout: "2 minutes" })
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning(
            `Could not remove the builder ${name}`,
            error.message,
          ),
        ),
      );
  });

// Builders and files left by a build the agent was stopped in the middle of.
export const removeLeftovers = Effect.gen(function* () {
  const commands = yield* Commands;
  const settings = yield* AgentSettings;
  yield* Effect.promise(() =>
    rm(join(settings.workDirectory, "builds"), {
      recursive: true,
      force: true,
    }),
  );
  const names = yield* commands
    .run("docker", ["buildx", "ls", "--format", "{{.Name}}"], {
      timeout: "1 minute",
      echo: false,
    })
    .pipe(Effect.orElseSucceed(() => ""));
  // The listing names each builder's nodes too, which end in a number.
  const leftover = new Set(
    names
      .split("\n")
      .map((line) => line.trim())
      .filter((name) => builderNamePattern.test(name)),
  );
  for (const name of leftover) yield* removeBuilder(name);
});

export const removeWorkspace = (job: DeployJob) =>
  Effect.gen(function* () {
    const settings = yield* AgentSettings;
    yield* Effect.promise(() =>
      rm(workspaceFor(settings.workDirectory, job).root, {
        recursive: true,
        force: true,
      }),
    );
  });
