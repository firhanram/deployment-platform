import * as Cloudflare from "@alchemy.run/cloudflare";
import * as SQL from "@alchemy.run/cloudflare/D1/SQL";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Config, Effect, Layer, Option, Path } from "effect";
import {
  Etag,
  HttpPlatform,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import {
  AgentToken,
  DashboardAccess,
  deployment,
  local,
  localOwnerEmail,
} from "./access.ts";
import {
  AppLayer,
  captureNextPreview,
  failStalledJobs,
  sendFailureEmails,
} from "./app.ts";
import { Database } from "./database/database.ts";
import { addressDomain, DnsToken, DnsZone, vpsIpv4 } from "./dns.ts";
import { LogStream } from "./features/logs/log-stream.object.ts";
import { LogStreams, logStreamPath } from "./features/logs/logs.routes.ts";
import {
  EmailNotSent,
  EmailSender,
} from "./features/notifications/email-sender.ts";
import { PreviewBrowser } from "./features/previews/preview-browser.ts";
import { SiteLogStream } from "./features/site-logs/site-log-stream.object.ts";
import {
  SiteLogStreams,
  siteLogStreamPath,
} from "./features/site-logs/site-logs.routes.ts";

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
            DASHBOARD_HOSTNAME: deployment.hostname,
            NOTIFICATION_FROM: deployment.notificationFrom,
            GITHUB_WEBHOOK_SECRET: deployment.githubWebhookSecret,
            GITHUB_APP_ID: deployment.githubAppId,
            GITHUB_APP_PRIVATE_KEY: deployment.githubAppPrivateKey,
            AGENT_CLIENT_ID: AgentToken.pipe(
              Effect.map((token) => token.clientId),
            ),
            ADDRESS_DOMAIN: addressDomain,
            VPS_IPV4: vpsIpv4,
            DNS_ZONE_ID: DnsZone.pipe(Effect.map((zone) => zone.zoneId)),
            DNS_API_TOKEN: DnsToken.pipe(Effect.map((token) => token.value)),
          },
        }),
  },
  Effect.gen(function* () {
    const database = yield* Cloudflare.D1.QueryDatabase(Database);
    const logStreams = yield* LogStream;
    // Restricted to the owner, so the Worker can never email anyone else.
    // OWNER_EMAIL is read while deploying, when it is always set.
    const ownerEmail = local
      ? Option.none<string>()
      : yield* Config.option(deployment.ownerEmail).pipe(Effect.orDie);
    const failureEmail = yield* Cloudflare.Email.Send(
      yield* Cloudflare.Email.SendEmail("FailureEmail", {
        destinationAddress: Option.getOrUndefined(ownerEmail),
      }),
    );
    const EmailSenderLayer = Layer.effect(
      EmailSender,
      Effect.gen(function* () {
        const runtime = yield* RuntimeContext;
        return EmailSender.of({
          send: (email) =>
            failureEmail.send(email).pipe(
              Effect.provideService(RuntimeContext, runtime),
              Effect.asVoid,
              Effect.mapError((error) => {
                const code = (error.cause as { code?: unknown } | undefined)
                  ?.code;
                return new EmailNotSent({
                  message:
                    typeof code === "string"
                      ? `${code}: ${error.message}`
                      : error.message,
                });
              }),
            ),
        });
      }),
    );
    const LogStreamsLayer = Layer.succeed(
      LogStreams,
      LogStreams.of({
        connect: (deploymentId, side) =>
          logStreams
            .getByName(deploymentId)
            .fetch(
              HttpServerRequest.fromWeb(
                new Request(`https://log-stream${logStreamPath(side)}`, {
                  headers: { upgrade: "websocket" },
                }),
              ),
            )
            .pipe(
              Effect.catch((error) =>
                Effect.as(
                  Effect.logError("Could not open a log stream", error),
                  HttpServerResponse.jsonUnsafe(
                    { message: "The log is not available right now" },
                    { status: 502 },
                  ),
                ),
              ),
            ),
      }),
    );

    const siteLogStreams = yield* SiteLogStream;
    const SiteLogStreamsLayer = Layer.succeed(
      SiteLogStreams,
      SiteLogStreams.of({
        connect: (siteId, side) =>
          siteLogStreams
            .getByName(siteId)
            .fetch(
              HttpServerRequest.fromWeb(
                new Request(
                  `https://site-log-stream${siteLogStreamPath(side)}`,
                  {
                    headers: { upgrade: "websocket" },
                  },
                ),
              ),
            )
            .pipe(
              Effect.catch((error) =>
                Effect.as(
                  Effect.logError("Could not open a site log stream", error),
                  HttpServerResponse.jsonUnsafe(
                    { message: "The site log is not available right now" },
                    { status: 502 },
                  ),
                ),
              ),
            ),
        remove: (siteId) =>
          siteLogStreams
            .getByName(siteId)
            .remove()
            .pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Could not clear a site log stream", cause),
              ),
            ),
      }),
    );

    const browser = yield* Cloudflare.Browser("BROWSER");

    // Run apart, so a failure of one never stops the others. Failure emails
    // go after stalled jobs, so a deployment failed by this run is emailed in
    // it too.
    yield* Cloudflare.Workers.cron("* * * * *", () =>
      Effect.all(
        [
          failStalledJobs.pipe(
            Effect.provide(SiteLogStreamsLayer),
            Effect.tapCause(Effect.logError),
            Effect.exit,
            Effect.andThen(sendFailureEmails),
            Effect.provide(EmailSenderLayer),
          ),
          browser.raw.pipe(
            Effect.flatMap((binding) =>
              captureNextPreview.pipe(
                Effect.provide(PreviewBrowser.fromBinding(binding)),
              ),
            ),
          ),
        ].map((task) =>
          task.pipe(
            Effect.provide(SQL.D1Layer(database)),
            Effect.tapCause(Effect.logError),
            Effect.exit,
          ),
        ),
        { concurrency: "unbounded", discard: true },
      ),
    );

    return {
      fetch: yield* HttpRouter.toHttpEffect(
        AppLayer.pipe(
          Layer.provide(SQL.D1Layer(database)),
          Layer.provide([LogStreamsLayer, SiteLogStreamsLayer]),
          Layer.provide([Etag.layer, HttpPlatformStub, Path.layer]),
        ),
      ),
    };
  }).pipe(
    Effect.provide([
      Cloudflare.D1.QueryDatabaseBinding,
      Cloudflare.Workers.BrowserBinding,
      Cloudflare.Email.SendBinding,
      Cloudflare.Workers.CronEventSourceLive,
    ]),
  ),
);
