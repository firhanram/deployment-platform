import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { Api } from "../../api.ts";
import { SitesService } from "./sites.service.ts";

export const SitesHandlers = HttpApiBuilder.group(
  Api,
  "sites",
  Effect.fn(function* (handlers) {
    const sites = yield* SitesService;

    return handlers.handleAll({
      list: () => sites.list,
      create: ({ payload }) => sites.create(payload),
      delete: ({ params }) => sites.requestDeletion(params.id),
    });
  }),
);
