import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Effect, Layer, Schedule } from "effect";
import { FetchHttpClient } from "effect/http";
import { runAgent } from "./agent.ts";
import { removeLeftovers } from "./build.ts";
import { BuildLogsLive } from "./build-log.ts";
import { Caddy } from "./caddy.ts";
import { Commands } from "./commands.ts";
import { Dashboard } from "./dashboard.ts";
import { DomainChecks, runDomainSync } from "./domains.ts";
import { LiveSites } from "./live-sites.ts";
import { SiteProbe } from "./run.ts";
import { AgentSettings } from "./settings.ts";
import { runSiteLogs, SiteLogs } from "./site-logs.ts";
import { runUsageReports } from "./usage.ts";

// Caddy loads only its Caddyfile when it restarts or reloads, which drops
// every site's route until the agent sets them again.
const routeCheckInterval = "30 seconds";

const BaseLayer = Layer.mergeAll(
  Commands.layer.pipe(Layer.provide(NodeServices.layer)),
  Caddy.layer,
).pipe(Layer.provideMerge(AgentSettings.layer));

const MainLayer = Layer.mergeAll(
  Dashboard.layer.pipe(Layer.provide(FetchHttpClient.layer)),
  LiveSites.layer,
  SiteProbe.layer,
  BuildLogsLive,
  DomainChecks.layer,
).pipe(Layer.provideMerge(BaseLayer));

const AgentLayer = SiteLogs.layer.pipe(Layer.provideMerge(MainLayer));

const program = Effect.gen(function* () {
  yield* Effect.logInfo("Agent started");
  yield* removeLeftovers;
  const liveSites = yield* LiveSites;
  yield* liveSites.restore.pipe(
    Effect.catch((error) =>
      Effect.logError("Could not restore the sites", error.message),
    ),
  );
  yield* liveSites.sync.pipe(
    Effect.catch((error) =>
      Effect.logWarning("Could not check Caddy's routes", error.message),
    ),
    Effect.repeat(Schedule.spaced(routeCheckInterval)),
    Effect.delay(routeCheckInterval),
    Effect.forkChild,
  );
  yield* runDomainSync.pipe(Effect.forkChild);
  yield* runUsageReports.pipe(Effect.forkChild);
  // Started after the routes are restored, so it follows the right containers.
  yield* runSiteLogs.pipe(Effect.forkChild);
  return yield* runAgent;
});

NodeRuntime.runMain(program.pipe(Effect.provide(AgentLayer)));
