import * as Cloudflare from "@alchemy.run/cloudflare";
import * as SQL from "@alchemy.run/cloudflare/D1/SQL";
import { Effect, Layer, Path } from "effect";
import { Etag, HttpPlatform, HttpRouter } from "effect/http";
import {
  AgentToken,
  DashboardAccess,
  deployment,
  local,
  localOwnerEmail,
} from "./access.ts";
import { AppLayer, failStalledJobs } from "./app.ts";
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
    ...(local
      ? { env: { ACCESS_DEV_EMAIL: localOwnerEmail } }
      : {
          domain: deployment.hostname,
          workersDev: { enabled: false, previewsEnabled: false },
          env: {
            ACCESS_TEAM_DOMAIN: deployment.teamDomain,
            ACCESS_AUD: DashboardAccess.pipe(Effect.map((app) => app.aud)),
            OWNER_EMAIL: deployment.ownerEmail,
            AGENT_CLIENT_ID: AgentToken.pipe(
              Effect.map((token) => token.clientId),
            ),
          },
        }),
  },
  Effect.gen(function* () {
    const database = yield* Cloudflare.D1.QueryDatabase(Database);

    yield* Cloudflare.Workers.cron("* * * * *", () =>
      failStalledJobs.pipe(
        Effect.provide(SQL.D1Layer(database)),
        Effect.tapCause(Effect.logError),
      ),
    );

    return {
      fetch: yield* HttpRouter.toHttpEffect(
        AppLayer.pipe(
          Layer.provide(SQL.D1Layer(database)),
          Layer.provide([Etag.layer, HttpPlatformStub, Path.layer]),
        ),
      ),
    };
  }).pipe(
    Effect.provide([
      Cloudflare.D1.QueryDatabaseBinding,
      Cloudflare.Workers.CronEventSourceLive,
    ]),
  ),
);
