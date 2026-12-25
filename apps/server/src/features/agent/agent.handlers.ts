import { DateTime, Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { Api } from "../../api.ts";
import { DomainsService } from "../domains/domains.service.ts";
import { UsageRepository } from "../usage/usage.repository.ts";
import { AgentService } from "./agent.service.ts";

export const AgentHandlers = HttpApiBuilder.group(
  Api,
  "agent",
  Effect.fn(function* (handlers) {
    const agent = yield* AgentService;
    const domains = yield* DomainsService;
    const usage = yield* UsageRepository;

    return handlers.handleAll({
      claim: () => agent.claim,
      heartbeat: ({ params }) => agent.heartbeat(params.id),
      reportStep: ({ params, payload }) => agent.reportStep(params.id, payload),
      reportResult: ({ params, payload }) =>
        agent.reportResult(params.id, payload),
      domains: () => domains.forAgent,
      reportDomain: ({ params, payload }) => domains.report(params.id, payload),
      reportUsage: ({ payload }) =>
        DateTime.now.pipe(
          Effect.flatMap((now) =>
            usage.replace(payload, DateTime.formatIso(now)),
          ),
        ),
    });
  }),
);
