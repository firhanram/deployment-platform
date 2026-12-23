import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";
import Dashboard from "./src/worker.ts";

export default Alchemy.Stack(
  "DeploymentPlatform",
  {
    providers: Cloudflare.providers(),
    state:
      process.env.ALCHEMY_STATE === "local"
        ? Alchemy.localState()
        : Cloudflare.state(),
  },
  Effect.gen(function* () {
    const dashboard = yield* Dashboard;
    return { url: dashboard.url.as<string>() };
  }),
);
