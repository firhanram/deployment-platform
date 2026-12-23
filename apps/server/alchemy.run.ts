import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";
import { deployment, local } from "./src/access.ts";
import Dashboard from "./src/worker.ts";

const required = {
  DASHBOARD_HOSTNAME: deployment.hostname,
  ACCESS_TEAM_DOMAIN: deployment.teamDomain,
  OWNER_EMAIL: deployment.ownerEmail,
};

// Local mode signs every loopback request in as the owner, so it must never
// reach Cloudflare, and a real deployment must never run without Access.
const checkMode = Effect.gen(function* () {
  const { dev } = yield* Alchemy.AlchemyContext;
  if (local && !dev) {
    return yield* Effect.die(
      "ALCHEMY_STATE=local is only for alchemy dev and tests. Unset it to deploy.",
    );
  }
  if (!local && dev) {
    return yield* Effect.die(
      "alchemy dev needs ALCHEMY_STATE=local. Run pnpm dev:server.",
    );
  }
  if (!local) {
    const missing = Object.entries(required)
      .filter(([, value]) => value === "")
      .map(([name]) => name);
    if (missing.length > 0) {
      return yield* Effect.die(
        `Set ${missing.join(", ")} in apps/server/.env before deploying.`,
      );
    }
  }
});

export default Alchemy.Stack(
  "DeploymentPlatform",
  {
    providers: Cloudflare.providers(),
    state: local ? Alchemy.localState() : Cloudflare.state(),
  },
  Effect.gen(function* () {
    yield* checkMode;
    const dashboard = yield* Dashboard;
    return { url: dashboard.url.as<string>() };
  }),
);
