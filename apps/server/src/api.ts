import { AgentApi } from "@dp/agent-api";
import { HttpApi } from "effect/http-api";
import { DeploymentsApi } from "./features/deployments/deployments.api.ts";
import { SitesApi } from "./features/sites/sites.api.ts";

export class Api extends HttpApi.make("deployment-platform")
  .add(SitesApi)
  .add(DeploymentsApi)
  .add(AgentApi)
  .prefix("/api") {}
