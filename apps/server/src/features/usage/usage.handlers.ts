import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { Api } from "../../api.ts";
import { UsageRepository } from "./usage.repository.ts";

export const UsageHandlers = HttpApiBuilder.group(
  Api,
  "usage",
  Effect.fn(function* (handlers) {
    const usage = yield* UsageRepository;
    return handlers.handleAll({ list: () => usage.list });
  }),
);
