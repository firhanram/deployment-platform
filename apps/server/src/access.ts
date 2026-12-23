import * as Cloudflare from "@alchemy.run/cloudflare";
import { Effect } from "effect";

export const local = process.env.ALCHEMY_STATE === "local";

// Read in Node when the Stack is planned. alchemy.run.ts checks they are set
// before deploying; inside the Worker they are empty and unused.
export const deployment = {
  hostname: process.env.DASHBOARD_HOSTNAME ?? "",
  teamDomain: process.env.ACCESS_TEAM_DOMAIN ?? "",
  ownerEmail: process.env.OWNER_EMAIL ?? "",
};

export const localOwnerEmail = "owner@localhost";

export const AgentToken = Cloudflare.Access.ServiceToken("AgentToken", {
  duration: "8760h",
});

export const DashboardAccess = Cloudflare.Access.Application(
  "DashboardAccess",
  Effect.gen(function* () {
    const agentToken = yield* AgentToken;
    return {
      type: "self_hosted" as const,
      domain: deployment.hostname,
      sessionDuration: "24h",
      policies: [
        {
          decision: "allow" as const,
          include: [{ email: deployment.ownerEmail }],
        },
        {
          decision: "non_identity" as const,
          include: [{ serviceToken: agentToken.serviceTokenId }],
        },
      ],
    };
  }),
);
