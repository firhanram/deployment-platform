import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { Api } from "../../api.ts";
import { DeploymentsService } from "./deployments.service.ts";

export const DeploymentsHandlers = HttpApiBuilder.group(
  Api,
  "deployments",
  Effect.fn(function* (handlers) {
    const deployments = yield* DeploymentsService;

    return handlers.handleAll({
      latest: () => deployments.latestPerSite,
      list: ({ query }) => deployments.listForSite(query.siteId),
      rollBack: ({ params }) => deployments.rollBack(params.id),
      create: ({ payload }) => deployments.create(payload),
    });
  }),
);
