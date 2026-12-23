import { Context, Effect, Layer, Option, Schema } from "effect";
import { HttpApiMiddleware, HttpApiSchema } from "effect/http-api";
import type { Caller } from "./caller.ts";

// Set by AuthMiddleware once the Access token is verified.
export const CurrentCaller = Context.Reference<Option.Option<Caller>>(
  "auth/CurrentCaller",
  { defaultValue: () => Option.none() },
);

export class Forbidden extends Schema.TaggedError<Forbidden>()("Forbidden", {
  message: Schema.String,
}) {}

const forbidden = Forbidden.pipe(HttpApiSchema.status(403));

const allowOnly =
  (tag: Caller["_tag"]) =>
  <A, E, R>(httpEffect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const caller = yield* CurrentCaller;
      if (Option.isNone(caller) || caller.value._tag !== tag) {
        return yield* new Forbidden({ message: "Forbidden" });
      }
      return yield* httpEffect;
    });

// Checked on the matched route, so no spelling of a path that the router
// accepts, such as /api/Agent or /api//agent, can skip it.
export class RequireOwner extends HttpApiMiddleware.Service<RequireOwner>()(
  "auth/RequireOwner",
  { error: forbidden },
) {
  static readonly layer = Layer.succeed(RequireOwner, allowOnly("Owner"));
}

export class RequireAgent extends HttpApiMiddleware.Service<RequireAgent>()(
  "auth/RequireAgent",
  { error: forbidden },
) {
  static readonly layer = Layer.succeed(RequireAgent, allowOnly("Agent"));
}
