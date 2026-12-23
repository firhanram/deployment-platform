import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Config, Effect } from "effect";
import { GithubWebhookAccess, local } from "./src/access.ts";
import Dashboard from "./src/worker.ts";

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
    const missing: Array<string> = [];
    for (const name of [
      "DASHBOARD_HOSTNAME",
      "ACCESS_TEAM_DOMAIN",
      "OWNER_EMAIL",
      "VPS_IPV4",
      "GITHUB_WEBHOOK_SECRET",
    ]) {
      const value = yield* Config.option(Config.String(name)).pipe(
        Effect.orDie,
      );
      if (value._tag === "None" || value.value.trim() === "")
        missing.push(name);
    }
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
    if (!local) yield* GithubWebhookAccess;
    return { url: dashboard.url.as<string>() };
  }),
);
