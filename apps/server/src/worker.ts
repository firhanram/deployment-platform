import * as Cloudflare from "@alchemy.run/cloudflare";
import * as SQL from "@alchemy.run/cloudflare/D1/SQL";
import { Effect, Layer, Path } from "effect";
import { Etag, HttpPlatform, HttpRouter } from "effect/http";
import { AppLayer } from "./app.ts";
import { Database } from "./database/database.ts";

// HttpPlatform.layer needs a FileSystem, which Workers do not have.
const HttpPlatformStub = Layer.succeed(HttpPlatform.HttpPlatform, {
  platform: "web",
  compression: {
    algorithms: new Set<HttpPlatform.CompressionAlgorithm>(),
    compressResponse: (response) => Effect.succeed(response),
  },
  fileResponse: () => Effect.die("HttpPlatform.fileResponse not supported"),
  fileWebResponse: () =>
    Effect.die("HttpPlatform.fileWebResponse not supported"),
});

export default Cloudflare.Worker(
  "Dashboard",
  {
    main: import.meta.url,
    assets: {
      directory: new URL("../../web/dist", import.meta.url).pathname,
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    dev: { port: Number(process.env.PORT ?? 3000), strictPort: true },
  },
  Effect.gen(function* () {
    const database = yield* Cloudflare.D1.QueryDatabase(Database);

    return {
      fetch: yield* HttpRouter.toHttpEffect(
        AppLayer.pipe(
          Layer.provide(SQL.D1Layer(database)),
          Layer.provide([Etag.layer, HttpPlatformStub, Path.layer]),
        ),
      ),
    };
  }).pipe(Effect.provide(Cloudflare.D1.QueryDatabaseBinding)),
);
