import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Context, Effect, Layer, Option } from "effect";
import { Base64Url } from "effect/encoding";
import { HttpRouter, HttpServer } from "effect/http";
import { ApiLayer, WebhooksLayer } from "../app.ts";
import { testDatabaseLayer } from "../database/test-database.ts";
import { testSiteLogStreamsLayer } from "../features/site-logs/test-site-log-streams.ts";
import type { AuthConfig } from "./auth.config.ts";
import { Authenticator, AuthMiddleware } from "./auth.middleware.ts";

const teamDomain = "owner.cloudflareaccess.com";
const audience = "dashboard-aud";
const ownerEmail = "owner@example.com";
const agentClientId = "agent.access";

const accessConfig: AuthConfig = {
  _tag: "Access",
  teamDomain,
  audience,
  ownerEmail,
  agentClientId: Option.some(agentClientId),
};

const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;
const makeKeyPair = () =>
  crypto.subtle.generateKey(
    {
      ...algorithm,
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
    },
    true,
    ["sign", "verify"],
  ) as Promise<CryptoKeyPair>;
const signingKeys = await makeKeyPair();
const strangerKeys = await makeKeyPair();

const nowSeconds = () => Math.floor(Date.now() / 1000);

const sign = async (
  claims: Record<string, unknown>,
  privateKey: CryptoKey = signingKeys.privateKey,
) => {
  const encode = (value: unknown) => Base64Url.encode(JSON.stringify(value));
  const unsigned = `${encode({ alg: "RS256", kid: "key-1" })}.${encode({
    iss: `https://${teamDomain}`,
    aud: [audience],
    exp: nowSeconds() + 300,
    ...claims,
  })}`;
  const signature = await crypto.subtle.sign(
    algorithm,
    privateKey,
    new TextEncoder().encode(unsigned),
  );
  return `${unsigned}.${Base64Url.encode(new Uint8Array(signature))}`;
};

const makeHandler = (config: AuthConfig) => {
  const auth = AuthMiddleware.pipe(
    Layer.provide(
      Layer.succeed(
        Authenticator,
        Authenticator.make(config, {
          find: (kid) =>
            kid === "key-1"
              ? Effect.succeed(signingKeys.publicKey)
              : Effect.die("unknown key"),
        }),
      ),
    ),
  );
  return HttpRouter.toWebHandler(
    Layer.mergeAll(ApiLayer, WebhooksLayer, auth).pipe(
      Layer.provide([testDatabaseLayer, testSiteLogStreamsLayer()]),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );
};

const call = (
  config: AuthConfig,
  path: string,
  options: { token?: string; host?: string; method?: string } = {},
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => makeHandler(config)),
    ({ handler }) =>
      Effect.promise(() =>
        handler(
          new Request(`http://${options.host ?? "dash.example.com"}${path}`, {
            method: options.method ?? "GET",
            headers:
              options.token === undefined
                ? {}
                : { "cf-access-jwt-assertion": options.token },
          }),
          Context.make(
            ConfigProvider.ConfigProvider,
            ConfigProvider.fromUnknown({ GITHUB_WEBHOOK_SECRET: "secret" }),
          ),
        ),
      ).pipe(Effect.map((response) => response.status)),
    ({ dispose }) => Effect.promise(dispose),
  );

describe("auth", () => {
  it.effect("lets the owner use the API", () =>
    Effect.gen(function* () {
      const token = yield* Effect.promise(() => sign({ email: ownerEmail }));
      assert.strictEqual(
        yield* call(accessConfig, "/api/sites", { token }),
        200,
      );
    }),
  );

  it.effect("matches the owner's email without case", () =>
    Effect.gen(function* () {
      const token = yield* Effect.promise(() =>
        sign({ email: "Owner@Example.com" }),
      );
      assert.strictEqual(
        yield* call(accessConfig, "/api/sites", { token }),
        200,
      );
    }),
  );

  it.effect("rejects a request without a token", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* call(accessConfig, "/api/sites"), 403);
    }),
  );

  const rejected: Array<[string, () => Promise<string>]> = [
    ["a malformed token", async () => "not-a-token"],
    [
      "a token signed with another key",
      () => sign({ email: ownerEmail }, strangerKeys.privateKey),
    ],
    [
      "a token from another issuer",
      () =>
        sign({ email: ownerEmail, iss: "https://other.cloudflareaccess.com" }),
    ],
    [
      "a token for another application",
      () => sign({ email: ownerEmail, aud: ["other-aud"] }),
    ],
    [
      "an expired token",
      () => sign({ email: ownerEmail, exp: nowSeconds() - 1 }),
    ],
    [
      "a token that is not valid yet",
      () => sign({ email: ownerEmail, nbf: nowSeconds() + 60 }),
    ],
    ["an unknown person", () => sign({ email: "someone@example.com" })],
    ["an unknown service token", () => sign({ common_name: "other.access" })],
  ];
  for (const [name, makeToken] of rejected) {
    it.effect(`rejects ${name}`, () =>
      Effect.gen(function* () {
        const token = yield* Effect.promise(makeToken);
        assert.strictEqual(
          yield* call(accessConfig, "/api/sites", { token }),
          403,
        );
      }),
    );
  }

  it.effect("keeps the owner out of agent endpoints", () =>
    Effect.gen(function* () {
      const token = yield* Effect.promise(() => sign({ email: ownerEmail }));
      assert.strictEqual(
        yield* call(accessConfig, "/api/agent/jobs/claim", {
          token,
          method: "POST",
        }),
        403,
      );
    }),
  );

  it.effect("lets the agent reach only agent endpoints", () =>
    Effect.gen(function* () {
      const token = yield* Effect.promise(() =>
        sign({ common_name: agentClientId }),
      );
      assert.strictEqual(
        yield* call(accessConfig, "/api/sites", { token }),
        403,
      );
      assert.strictEqual(
        yield* call(accessConfig, "/api/agent/jobs/claim", {
          token,
          method: "POST",
        }),
        200,
      );
    }),
  );

  it.effect("lets only the owner see a site preview", () =>
    Effect.gen(function* () {
      const owner = yield* Effect.promise(() => sign({ email: ownerEmail }));
      const agent = yield* Effect.promise(() =>
        sign({ common_name: agentClientId }),
      );
      const path = "/api/deployments/missing/preview";
      assert.strictEqual(yield* call(accessConfig, path), 403);
      assert.strictEqual(
        yield* call(accessConfig, path, { token: agent }),
        403,
      );
      assert.strictEqual(
        yield* call(accessConfig, path, { token: owner }),
        404,
      );
    }),
  );

  // The router ignores case, repeated slashes and percent-encoding in paths,
  // so these reach agent and owner routes under spellings the path check
  // does not recognise.
  const agentPathSpellings = [
    "/api/Agent/jobs/claim",
    "/API/agent/jobs/claim",
    "/api//agent/jobs/claim",
    "/api/%61gent/jobs/claim",
  ];
  for (const path of agentPathSpellings) {
    it.effect(`keeps the owner out of ${path}`, () =>
      Effect.gen(function* () {
        const token = yield* Effect.promise(() => sign({ email: ownerEmail }));
        assert.strictEqual(
          yield* call(accessConfig, path, { token, method: "POST" }),
          403,
        );
      }),
    );
  }

  for (const path of [
    "/api/Sites",
    "/API/sites",
    "/api//sites",
    "/api/%73ites",
  ]) {
    it.effect(`keeps the agent out of ${path}`, () =>
      Effect.gen(function* () {
        const token = yield* Effect.promise(() =>
          sign({ common_name: agentClientId }),
        );
        assert.strictEqual(yield* call(accessConfig, path, { token }), 403);
      }),
    );
  }

  it.effect("lets GitHub reach the webhook without a token", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* call(accessConfig, "/api/webhooks/github", { method: "POST" }),
        401,
      );
    }),
  );

  // Access lets GitHub through to these too, so only the exact path may
  // skip the token check.
  for (const path of [
    "/api/webhooks/github/",
    "/api/webhooks/github/extra",
    "/api/Webhooks/github",
    "/api//webhooks/github",
    "/api/%77ebhooks/github",
    "/api/webhooks",
  ]) {
    it.effect(`requires a token on ${path}`, () =>
      Effect.gen(function* () {
        assert.strictEqual(
          yield* call(accessConfig, path, { method: "POST" }),
          403,
        );
      }),
    );
  }

  it.effect("rejects every caller on unknown routes before routing", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* call(accessConfig, "/api/new-endpoint"), 403);
    }),
  );

  describe("local development", () => {
    const localConfig: AuthConfig = {
      _tag: "LocalDevelopment",
      ownerEmail,
    };

    it.effect("treats loopback requests as the owner", () =>
      Effect.gen(function* () {
        assert.strictEqual(
          yield* call(localConfig, "/api/sites", { host: "localhost:3000" }),
          200,
        );
      }),
    );

    it.effect("never applies to other hostnames", () =>
      Effect.gen(function* () {
        assert.strictEqual(
          yield* call(localConfig, "/api/sites", { host: "dash.example.com" }),
          403,
        );
      }),
    );
  });
});
