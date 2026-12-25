import { AgentApi } from "@dp/agent-api";
import { HttpApi } from "effect/http-api";
import { RequireAgent, RequireOwner } from "./auth/require-caller.ts";
import { AgentStatusApi } from "./features/agent-status/agent-status.api.ts";
import { DeploymentsApi } from "./features/deployments/deployments.api.ts";
import { DomainsApi } from "./features/domains/domains.api.ts";
import { PreviewsApi } from "./features/previews/previews.api.ts";
import { RepositoriesApi } from "./features/repositories/repositories.api.ts";
import { SitesApi } from "./features/sites/sites.api.ts";
import { UsageApi } from "./features/usage/usage.api.ts";

export class Api extends HttpApi.make("deployment-platform")
  .add(SitesApi.middleware(RequireOwner))
  .add(DeploymentsApi.middleware(RequireOwner))
  .add(PreviewsApi.middleware(RequireOwner))
  .add(AgentStatusApi.middleware(RequireOwner))
  .add(DomainsApi.middleware(RequireOwner))
  .add(RepositoriesApi.middleware(RequireOwner))
  .add(UsageApi.middleware(RequireOwner))
  .add(AgentApi.middleware(RequireAgent))
  .prefix("/api") {}
