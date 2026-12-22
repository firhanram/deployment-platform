import { createServer } from "node:http";
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node";
import { Config, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { AppLayer } from "./app.ts";
import { DatabaseLive } from "./database/database.ts";

const ServerLive = HttpRouter.serve(AppLayer).pipe(
  Layer.provide(DatabaseLive),
  Layer.provide(
    NodeHttpServer.layerConfig(createServer, {
      host: Config.String("HOST").pipe(Config.withDefault("127.0.0.1")),
      port: Config.Port("PORT").pipe(Config.withDefault(3000)),
    }),
  ),
);

NodeRuntime.runMain(Layer.launch(ServerLive));
