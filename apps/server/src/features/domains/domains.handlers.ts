import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { Api } from "../../api.ts";
import { DomainsService } from "./domains.service.ts";

export const DomainsHandlers = HttpApiBuilder.group(
  Api,
  "domains",
  Effect.fn(function* (handlers) {
    const domains = yield* DomainsService;

    return handlers.handleAll({
      list: () => domains.list,
      createAddress: ({ payload }) => domains.createAddress(payload.siteId),
      create: ({ payload }) => domains.create(payload),
      remove: ({ params }) => domains.remove(params.id),
      retry: ({ params }) => domains.retry(params.id),
    });
  }),
);
