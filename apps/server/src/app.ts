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
import { DnsRecords } from "./features/domains/dns-records.ts";
import { DomainsHandlers } from "./features/domains/domains.handlers.ts";
import { DomainsRepository } from "./features/domains/domains.repository.ts";
import { DomainsService } from "./features/domains/domains.service.ts";
import { LogRoutes } from "./features/logs/logs.routes.ts";
import { FailureEmailsRepository } from "./features/notifications/failure-emails.repository.ts";
import { FailureEmails } from "./features/notifications/failure-emails.service.ts";
import { PreviewsHandlers } from "./features/previews/previews.handlers.ts";
import { PreviewsRepository } from "./features/previews/previews.repository.ts";
import {
  PreviewCapture,
  PreviewsService,
} from "./features/previews/previews.service.ts";
import { GithubRepositories } from "./features/repositories/github-repositories.ts";
import { RepositoriesHandlers } from "./features/repositories/repositories.handlers.ts";
import { SiteLogRoutes } from "./features/site-logs/site-logs.routes.ts";
import { SitesHandlers } from "./features/sites/sites.handlers.ts";
import { SitesRepository } from "./features/sites/sites.repository.ts";
import { SitesService } from "./features/sites/sites.service.ts";
import { UsageHandlers } from "./features/usage/usage.handlers.ts";
import { UsageRepository } from "./features/usage/usage.repository.ts";
import { GithubWebhookRoute } from "./features/webhooks/github-webhook.ts";

const DomainsServiceLayer = DomainsService.layer.pipe(
  Layer.provide([DomainsRepository.layer, DnsRecords.layer]),
);

const DomainsLayer = DomainsHandlers.pipe(Layer.provide(DomainsServiceLayer));

const SitesLayer = SitesHandlers.pipe(
  Layer.provide(SitesService.layer),
  Layer.provide([SitesRepository.layer, DomainsServiceLayer]),
);

const DeploymentsLayer = DeploymentsHandlers.pipe(
  Layer.provide(DeploymentsService.layer),
  Layer.provide(DeploymentsRepository.layer),
);

const PreviewsLayer = PreviewsHandlers.pipe(
  Layer.provide(PreviewsService.layer),
  Layer.provide([PreviewsRepository.layer, DeploymentsRepository.layer]),
);

const AgentLayer = AgentHandlers.pipe(
  Layer.provide(AgentService.layer),
  Layer.provide([
    AgentRepository.layer,
    DomainsServiceLayer,
    UsageRepository.layer,
  ]),
);

export const FeaturesLayer = Layer.mergeAll(
  SitesLayer,
  DomainsLayer,
  DeploymentsLayer,
  PreviewsLayer,
  AgentLayer,
  AgentStatusHandlers,
  RepositoriesHandlers.pipe(Layer.provide(GithubRepositories.layer)),
  UsageHandlers.pipe(Layer.provide(UsageRepository.layer)),
);

export const failStalledJobs = AgentService.use(
  (agent) => agent.failStalledJobs,
).pipe(
  Effect.provide(AgentService.layer),
  Effect.provide([AgentRepository.layer, DomainsServiceLayer]),
);

export const captureNextPreview = PreviewCapture.use(
  (capture) => capture.captureNext,
).pipe(
  Effect.provide(PreviewCapture.layer),
  Effect.provide(PreviewsRepository.layer),
);

export const sendFailureEmails = FailureEmails.use(
  (emails) => emails.sendPending,
).pipe(
  Effect.provide(FailureEmails.layer),
  Effect.provide(FailureEmailsRepository.layer),
);

export const ApiLayer = HttpApiBuilder.layer(Api).pipe(
  Layer.provide(FeaturesLayer),
  Layer.provide([RequireOwner.layer, RequireAgent.layer]),
);

export const WebhooksLayer = GithubWebhookRoute.pipe(
  Layer.provide(DeploymentsService.layer),
  Layer.provide(DeploymentsRepository.layer),
);

export const AppLayer = Layer.mergeAll(
  ApiLayer,
  LogRoutes,
  SiteLogRoutes,
  WebhooksLayer,
  AuthLayer,
);
