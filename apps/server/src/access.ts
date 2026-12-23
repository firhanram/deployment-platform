import * as Cloudflare from "@alchemy.run/cloudflare";
import { Config, Effect } from "effect";
import { githubWebhookPath } from "./features/webhooks/github-webhook-path.ts";

export const local = process.env.ALCHEMY_STATE === "local";

// Alchemy reads these from apps/server/.env into Config, not process.env.
export const deployment = {
  hostname: Config.String("DASHBOARD_HOSTNAME"),
  teamDomain: Config.String("ACCESS_TEAM_DOMAIN"),
  ownerEmail: Config.String("OWNER_EMAIL"),
  githubWebhookSecret: Config.Redacted("GITHUB_WEBHOOK_SECRET"),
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
