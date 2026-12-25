import * as Cloudflare from "@alchemy.run/cloudflare";
import { Config, Effect, Redacted } from "effect";
import { githubWebhookPath } from "./features/webhooks/github-webhook-path.ts";

export const local = process.env.ALCHEMY_STATE === "local";

// Alchemy reads these from apps/server/.env into Config, not process.env.
export const deployment = {
  hostname: Config.String("DASHBOARD_HOSTNAME"),
  teamDomain: Config.String("ACCESS_TEAM_DOMAIN"),
  ownerEmail: Config.String("OWNER_EMAIL"),
  githubWebhookSecret: Config.Redacted("GITHUB_WEBHOOK_SECRET"),
  // Optional, so the dashboard still deploys before the app is set up. The
  // repository list then reports GitHub as unavailable.
  githubAppId: Config.String("GITHUB_APP_ID").pipe(Config.withDefault("")),
  githubAppPrivateKey: Config.Redacted("GITHUB_APP_PRIVATE_KEY").pipe(
    Config.withDefault(Redacted.make("")),
  ),
  // Optional, so the dashboard still deploys before Email Service is set up.
  // No failure emails are sent without it.
  notificationFrom: Config.String("NOTIFICATION_FROM").pipe(
    Config.withDefault(""),
  ),
};

export const localOwnerEmail = "owner@localhost";

export const AgentToken = Cloudflare.Access.ServiceToken("AgentToken", {
  duration: "8760h",
});

export const DashboardAccess = Cloudflare.Access.Application(
  "DashboardAccess",
  Effect.gen(function* () {
    const agentToken = yield* AgentToken;
    const ownerEmail = yield* deployment.ownerEmail;
    return {
      type: "self_hosted" as const,
      domain: yield* deployment.hostname,
      sessionDuration: "24h",
      policies: [
        {
          decision: "allow" as const,
          include: [{ email: ownerEmail }],
        },
        {
          decision: "non_identity" as const,
          include: [{ serviceToken: agentToken.serviceTokenId }],
        },
      ],
    };
  }).pipe(Effect.orDie),
);

// Access matches the most specific path, so this lets GitHub through to the
// webhook, and to paths below it. The Worker requires an Access token on
// every path except exactly the webhook's (auth.middleware.ts).
export const GithubWebhookAccess = Cloudflare.Access.Application(
  "GithubWebhookAccess",
  Effect.gen(function* () {
    return {
      type: "self_hosted" as const,
      domain: `${yield* deployment.hostname}${githubWebhookPath}`,
      policies: [
        { decision: "bypass" as const, include: ["everyone" as const] },
      ],
    };
  }).pipe(Effect.orDie),
);
