import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { runAgent } from "./agent.ts";
import { removeLeftovers } from "./build.ts";
import { Commands } from "./commands.ts";
import { Dashboard } from "./dashboard.ts";
import { AgentSettings } from "./settings.ts";

const MainLayer = Layer.mergeAll(
  Dashboard.layer.pipe(Layer.provide(FetchHttpClient.layer)),
  Commands.layer.pipe(Layer.provide(NodeServices.layer)),
).pipe(Layer.provideMerge(AgentSettings.layer));

const program = Effect.gen(function* () {
  yield* Effect.logInfo("Agent started");
  yield* removeLeftovers;
  return yield* runAgent;
});

NodeRuntime.runMain(program.pipe(Effect.provide(MainLayer)));
