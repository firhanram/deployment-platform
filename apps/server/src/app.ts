import { Effect, Layer } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { Api } from "./api.ts";
import { AuthLayer } from "./auth/auth.middleware.ts";
import { RequireAgent, RequireOwner } from "./auth/require-caller.ts";
import { AgentHandlers } from "./features/agent/agent.handlers.ts";
import { AgentRepository } from "./features/agent/agent.repository.ts";
import { AgentService } from "./features/agent/agent.service.ts";
import { AgentStatusHandlers } from "./features/agent-status/agent-status.handlers.ts";
import { DeploymentsHandlers } from "./features/deployments/deployments.handlers.ts";
import { DeploymentsRepository } from "./features/deployments/deployments.repository.ts";
import { DeploymentsService } from "./features/deployments/deployments.service.ts";
import { LogRoutes } from "./features/logs/logs.routes.ts";
import { SitesHandlers } from "./features/sites/sites.handlers.ts";
import { SitesRepository } from "./features/sites/sites.repository.ts";
import { SitesService } from "./features/sites/sites.service.ts";

const SitesLayer = SitesHandlers.pipe(
  Layer.provide(SitesService.layer),
  Layer.provide(SitesRepository.layer),
);

const DeploymentsLayer = DeploymentsHandlers.pipe(
  Layer.provide(DeploymentsService.layer),
  Layer.provide(DeploymentsRepository.layer),
);

const AgentLayer = AgentHandlers.pipe(
  Layer.provide(AgentService.layer),
  Layer.provide(AgentRepository.layer),
);

export const FeaturesLayer = Layer.mergeAll(
  SitesLayer,
  DeploymentsLayer,
  AgentLayer,
  AgentStatusHandlers,
);

export const failStalledJobs = AgentService.use(
  (agent) => agent.failStalledJobs,
).pipe(
  Effect.provide(AgentService.layer),
  Effect.provide(AgentRepository.layer),
);

export const ApiLayer = HttpApiBuilder.layer(Api).pipe(
  Layer.provide(FeaturesLayer),
  Layer.provide([RequireOwner.layer, RequireAgent.layer]),
);

export const AppLayer = Layer.mergeAll(ApiLayer, LogRoutes, AuthLayer);
