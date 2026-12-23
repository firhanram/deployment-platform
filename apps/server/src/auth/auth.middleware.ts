import { Context, Effect, Layer, Option } from "effect";
import {
  FetchHttpClient,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { githubWebhookPath } from "../features/webhooks/github-webhook-path.ts";
import {
  type AccessSigningKeys,
  makeAccessSigningKeys,
  verifyAccessToken,
} from "./access-token.ts";
import { type AuthConfig, loadAuthConfig } from "./auth.config.ts";
import { type Caller, identifyCaller, isAllowed } from "./caller.ts";
import { CurrentCaller } from "./require-caller.ts";

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

export class Authenticator extends Context.Service<
  Authenticator,
  {
    authenticate(
      request: HttpServerRequest.HttpServerRequest,
    ): Effect.Effect<Option.Option<Caller>>;
  }
>()("auth/Authenticator") {
  static readonly make = (
    config: AuthConfig,
    keys: AccessSigningKeys,
  ): Authenticator["Service"] => ({
    authenticate: (request) => {
      if (config._tag === "LocalDevelopment") {
        // A deployed Worker is never reached through a loopback hostname, so
        // the bypass cannot apply in production even if its variable were set
        // there. The hostname comes from the runtime's own absolute URL, never
        // from a default, so a request without a host is not treated as local.
        const host =
          request.source instanceof Request
            ? new URL(request.source.url).hostname
            : undefined;
        return Effect.succeed(
          host !== undefined && loopbackHosts.has(host)
            ? Option.some({ _tag: "Owner", email: config.ownerEmail })
            : Option.none(),
        );
      }

      const token = request.headers["cf-access-jwt-assertion"];
      if (token === undefined) return Effect.succeedNone;
      return verifyAccessToken(token, keys, config).pipe(
        Effect.map((claims) => identifyCaller(claims, config)),
        Effect.catchTag("InvalidAccessToken", () => Effect.succeedNone),
      );
    },
  });

  // Built on the first request: the Worker's setup also runs in Node when
  // Alchemy plans a deploy, where the Worker's variables do not exist.
  static readonly layer = Layer.effect(
    Authenticator,
    Effect.gen(function* () {
      const load = yield* Effect.cached(
        Effect.gen(function* () {
          const config = yield* loadAuthConfig;
          const keys: AccessSigningKeys =
            config._tag === "Access"
              ? yield* makeAccessSigningKeys(config.teamDomain)
              : { find: () => Effect.die("Signing keys are not used locally") };
          return Authenticator.make(config, keys);
        }).pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie),
      );
      return Authenticator.of({
        authenticate: (request) =>
          Effect.flatMap(load, (authenticator) =>
            authenticator.authenticate(request),
          ),
      });
    }),
  );
}

const forbidden = HttpServerResponse.jsonUnsafe(
  { message: "Forbidden" },
  { status: 403 },
);

// Installed globally, so every route, including unknown ones, is denied to
// unknown callers. The path check is a first filter only: the router accepts
// spellings it does not recognise, so each API group checks the caller again
// on the matched route (require-caller.ts).
//
// GitHub cannot pass Access, so the webhook relies on its signature instead.
// Only the exact path skips the check: other spellings that the router would
// also send to the webhook still need an Access token.
export const AuthMiddleware = HttpRouter.middleware(
  Effect.gen(function* () {
    const authenticator = yield* Authenticator;

    return (httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const path = new URL(request.url, "http://localhost").pathname;
        if (path === githubWebhookPath) return yield* httpEffect;
        const caller = yield* authenticator.authenticate(request);
        if (Option.isNone(caller)) return forbidden;
        if (!isAllowed(caller.value, path)) return forbidden;
        return yield* httpEffect.pipe(
          Effect.provideService(CurrentCaller, caller),
        );
      });
  }),
  { global: true },
);

export const AuthLayer = AuthMiddleware.pipe(
  Layer.provide(Authenticator.layer),
);
