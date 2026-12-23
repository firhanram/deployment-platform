import type { DeployJob } from "@dp/agent-api";
import { Context, Effect, Layer, Option } from "effect";
import { failure, imageName, StepFailed, withOutput } from "./build.ts";
import { Commands } from "./commands.ts";
import { listSiteContainers, siteLabel } from "./containers.ts";
import { sitePort } from "./dockerfile.ts";
import { LiveSites } from "./live-sites.ts";

export const healthCheckTimeout = "60 seconds";

// Each site container gets its own fixed port, so a container that Docker
// restarts keeps the port Caddy forwards to.
export const firstHostPort = 20000;
export const lastHostPort = 29999;

export const containerName = (job: DeployJob) =>
  `dp-site-${job.site.slug}-${job.deploymentId}`;

export const runArgs = (job: DeployJob, port: number) => [
  "run",
  "--detach",
  "--name",
  containerName(job),
  "--label",
  `${siteLabel}=${job.site.slug}`,
  "--label",
  `dp.deployment=${job.deploymentId}`,
  "--label",
  `dp.port=${port}`,
  // Docker can bypass the host firewall, so the port is reachable only from
  // the VPS itself, where Caddy forwards to it.
  "--publish",
  `127.0.0.1:${port}:${sitePort}`,
  "--restart",
  "unless-stopped",
  "--cap-drop",
  "ALL",
  "--security-opt",
  "no-new-privileges",
  "--log-opt",
  "max-size=10m",
  "--log-opt",
  "max-file=3",
  imageName(job),
];

export const pickPort = (used: ReadonlySet<number>) => {
  for (let port = firstHostPort; port <= lastHostPort; port++) {
    if (!used.has(port)) return Option.some(port);
  }
  return Option.none<number>();
};

export interface StartedSite {
  readonly container: string;
  readonly port: number;
}

export const startSite = Effect.fn("startSite")(function* (job: DeployJob) {
  const commands = yield* Commands;
  const liveSites = yield* LiveSites;
  const live = yield* liveSites.current.pipe(
    Effect.mapError(
      (error) => new StepFailed({ step: "start", reason: error.message }),
    ),
  );
  const containers = yield* listSiteContainers.pipe(
    Effect.mapError(failure("start")),
  );
  const used = new Set([
    ...Object.values(live).map((site) => site.port),
    ...containers.flatMap((container) => Option.toArray(container.port)),
  ]);
  const port = yield* Option.match(pickPort(used), {
    onNone: () =>
      Effect.fail(
        new StepFailed({
          step: "start",
          reason: `Every port from ${firstHostPort} to ${lastHostPort} is in use`,
        }),
      ),
    onSome: Effect.succeed,
  });
  yield* commands
    .run("docker", runArgs(job, port), { timeout: "2 minutes", echo: false })
    .pipe(Effect.mapError(failure("start")));
  yield* Effect.logInfo(`Started ${containerName(job)} on 127.0.0.1:${port}`);
  const started: StartedSite = { container: containerName(job), port };
  return started;
});

// Asks the site for its home page. Any answer below 500 counts, because a
// site may redirect or have no page at /.
export class SiteProbe extends Context.Service<
  SiteProbe,
  { isHealthy(port: number): Effect.Effect<boolean> }
>()("agent/SiteProbe") {
  static readonly layer = Layer.succeed(
    SiteProbe,
    SiteProbe.of({
      isHealthy: (port) =>
        Effect.promise((signal) =>
          fetch(`http://127.0.0.1:${port}/`, {
            redirect: "manual",
            signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
          }).then(
            async (response) => {
              await response.body?.cancel();
              return response.status < 500;
            },
            () => false,
          ),
        ),
    }),
  );
}

export const waitUntilHealthy = Effect.fn("waitUntilHealthy")(
  function* (site: StartedSite) {
    const commands = yield* Commands;
    const probe = yield* SiteProbe;
    const check = Effect.gen(function* () {
      const status = yield* commands
        .run(
          "docker",
          [
            "inspect",
            "--format",
            "{{.State.Status}} {{.State.ExitCode}} {{.RestartCount}}",
            site.container,
          ],
          { timeout: "30 seconds", echo: false },
        )
        .pipe(Effect.mapError(failure("start")));
      const [state, exitCode, restarts] = status.trim().split(" ");
      if (state !== "running" || restarts !== "0") {
        const logs = yield* commands
          .run("docker", ["logs", "--tail", "20", site.container], {
            timeout: "30 seconds",
            echo: false,
          })
          .pipe(Effect.orElseSucceed(() => ""));
        return yield* new StepFailed({
          step: "start",
          reason: withOutput(
            `The container stopped with exit code ${exitCode}`,
            logs,
          ),
        });
      }
      return yield* probe.isHealthy(site.port);
    });
    while (!(yield* check)) yield* Effect.sleep("1 second");
  },
  Effect.timeoutOrElse({
    duration: healthCheckTimeout,
    orElse: () =>
      Effect.fail(
        new StepFailed({
          step: "healthCheck",
          reason: `The site did not answer on port ${sitePort} within 60 seconds`,
        }),
      ),
  }),
);
