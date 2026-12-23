import { assert, layer } from "@effect/vitest";
import { ConfigProvider, Context, Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApiTest } from "effect/http-api";
import { SqlClient } from "effect/sql";
import { Api } from "../../api.ts";
import { WebhooksLayer } from "../../app.ts";
import { allowEveryCallerLayer } from "../../auth/test-callers.ts";
import { testDatabaseLayer } from "../../database/test-database.ts";
import { DeploymentsHandlers } from "../deployments/deployments.handlers.ts";
import { DeploymentsRepository } from "../deployments/deployments.repository.ts";
import { DeploymentsService } from "../deployments/deployments.service.ts";
import { testDomainsLayer } from "../domains/test-dns-records.ts";
import { SitesHandlers } from "../sites/sites.handlers.ts";
import { SitesRepository } from "../sites/sites.repository.ts";
import { SitesService } from "../sites/sites.service.ts";

const secret = "It's a Secret to Everybody";

const hmac = async (key: string, body: string) => {
  const imported = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    imported,
    new TextEncoder().encode(body),
  );
  return `sha256=${Buffer.from(signature).toString("hex")}`;
};

const TestLayer = Layer.mergeAll(
  SitesHandlers.pipe(
    Layer.provide(SitesService.layer),
    Layer.provide([SitesRepository.layer, testDomainsLayer()]),
  ),
  DeploymentsHandlers.pipe(
    Layer.provide(DeploymentsService.layer),
    Layer.provide(DeploymentsRepository.layer),
  ),
).pipe(
  Layer.provideMerge(testDatabaseLayer),
  Layer.merge(HttpServer.layerServices),
  Layer.provideMerge(allowEveryCallerLayer),
);

const makeClient = HttpApiTest.groups(Api, ["sites", "deployments"]);

const createSite = (
  name: string,
  repository = "example/garden-journal",
  productionBranch = "main",
) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* client.sites.create({
      payload: { name, repository, productionBranch },
    });
  });

const pushBody = (
  overrides: { ref?: string; repository?: string; deleted?: boolean } = {},
) =>
  JSON.stringify(
    {
      ref: overrides.ref ?? "refs/heads/main",
      deleted: overrides.deleted ?? false,
      after: "9edba12c0ffee0ddba11ad5eed5ca1ab1e5e7a0b",
      repository: {
        full_name: overrides.repository ?? "example/garden-journal",
      },
    },
    null,
    2,
  );

interface Delivery {
  readonly body?: string;
  readonly event?: string;
  readonly deliveryId?: string;
  readonly signature?: string | null;
  readonly secret?: string | undefined;
}

let deliveryCount = 0;

const deliver = (delivery: Delivery = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const body = delivery.body ?? pushBody();
    const signature =
      delivery.signature === undefined
        ? yield* Effect.promise(() => hmac(secret, body))
        : delivery.signature;
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "x-github-event": delivery.event ?? "push",
      "x-github-delivery": delivery.deliveryId ?? `delivery-${++deliveryCount}`,
    };
    if (signature !== null) headers["x-hub-signature-256"] = signature;

    const configured = "secret" in delivery ? delivery.secret : secret;
    const { handler, dispose } = HttpRouter.toWebHandler(
      WebhooksLayer.pipe(
        Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
        Layer.provide(HttpServer.layerServices),
      ),
      { disableLogger: true },
    );
    const response = yield* Effect.promise(() =>
      handler(
        new Request("http://dash.example.com/api/webhooks/github", {
          method: "POST",
          headers,
          body,
        }),
        Context.make(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromUnknown(
            configured === undefined
              ? {}
              : { GITHUB_WEBHOOK_SECRET: configured },
          ),
        ),
      ),
    );
    const json = (yield* Effect.promise(() => response.json())) as {
      message: string;
      deployments?: Array<string>;
    };
    yield* Effect.promise(dispose);
    return { status: response.status, ...json };
  });

const countDeployments = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    count: number;
  }>`SELECT COUNT(*) AS count FROM deployments`;
  return rows[0]?.count ?? 0;
});

const setStatus = (status: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE deployments SET status = ${status}`;
  });

layer(TestLayer, { buildPerTest: true })("GitHub webhook", (it) => {
  it.effect("queues a deployment for a push to the production branch", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* createSite("Garden Journal");

      const result = yield* deliver();

      assert.strictEqual(result.status, 202);
      const [deployment] = yield* client.deployments.latest();
      assert.isDefined(deployment);
      assert.deepStrictEqual(result.deployments, [deployment?.id]);
      assert.strictEqual(deployment?.siteId, site.id);
      assert.strictEqual(deployment?.status, "queued");
      assert.strictEqual(deployment?.branch, "main");

      const sql = yield* SqlClient.SqlClient;
      const jobs = yield* sql<{
        type: string;
        status: string;
      }>`SELECT type, status FROM jobs WHERE deploymentId = ${deployment?.id ?? ""}`;
      assert.deepStrictEqual(
        jobs.map((job) => ({ ...job })),
        [{ type: "deploy", status: "queued" }],
      );
    }),
  );

  it.effect("matches the repository regardless of case", () =>
    Effect.gen(function* () {
      yield* createSite("Garden Journal");
      const result = yield* deliver({
        body: pushBody({ repository: "Example/Garden-Journal" }),
      });
      assert.strictEqual(result.status, 202);
    }),
  );

  it.effect("queues a deployment for each site of the branch", () =>
    Effect.gen(function* () {
      yield* createSite("Garden Journal");
      yield* createSite("Garden Journal Mirror");
      const result = yield* deliver();
      assert.lengthOf(result.deployments ?? [], 2);
    }),
  );

  for (const [name, signature] of [
    ["no signature", null],
    ["a signature made with another secret", "other"],
    ["a malformed signature", "sha256=not-hex"],
    ["a signature without the sha256 prefix", "plain"],
  ] as const) {
    it.effect(`rejects ${name}`, () =>
      Effect.gen(function* () {
        yield* createSite("Garden Journal");
        const body = pushBody();
        const result = yield* deliver({
          body,
          signature:
            signature === "other"
              ? yield* Effect.promise(() => hmac("another secret", body))
              : signature === "plain"
                ? (yield* Effect.promise(() => hmac(secret, body))).slice(7)
                : signature,
        });
        assert.strictEqual(result.status, 401);
        assert.strictEqual(yield* countDeployments, 0);
      }),
    );
  }

  it.effect("verifies the signature against the raw body", () =>
    Effect.gen(function* () {
      yield* createSite("Garden Journal");
      const body = pushBody();
      const reserialized = JSON.stringify(JSON.parse(body));
      assert.notStrictEqual(body, reserialized);

      const signedRaw = yield* deliver({ body });
      assert.strictEqual(signedRaw.status, 202);

      yield* setStatus("live");
      const signedParsed = yield* deliver({
        body,
        signature: yield* Effect.promise(() => hmac(secret, reserialized)),
      });
      assert.strictEqual(signedParsed.status, 401);
    }),
  );

  it.effect("refuses every delivery while no secret is configured", () =>
    Effect.gen(function* () {
      yield* createSite("Garden Journal");
      for (const configured of [undefined, ""]) {
        const result = yield* deliver({ secret: configured });
        assert.strictEqual(result.status, 503);
      }
      assert.strictEqual(yield* countDeployments, 0);
    }),
  );

  const ignoredPushes: Array<[string, () => string]> = [
    ["an unknown repository", () => pushBody({ repository: "example/other" })],
    ["another branch", () => pushBody({ ref: "refs/heads/feature" })],
    ["a tag", () => pushBody({ ref: "refs/tags/main" })],
    ["a deleted branch", () => pushBody({ deleted: true })],
  ];
  for (const [name, body] of ignoredPushes) {
    it.effect(`ignores a push to ${name}`, () =>
      Effect.gen(function* () {
        yield* createSite("Garden Journal");
        const result = yield* deliver({ body: body() });
        assert.strictEqual(result.status, 200);
        assert.match(result.message, /^Ignored/);
        assert.strictEqual(yield* countDeployments, 0);
      }),
    );
  }

  it.effect("ignores a delivery it has handled before", () =>
    Effect.gen(function* () {
      yield* createSite("Garden Journal");
      assert.strictEqual(
        (yield* deliver({ deliveryId: "repeated" })).status,
        202,
      );
      yield* setStatus("live");

      const repeated = yield* deliver({ deliveryId: "repeated" });

      assert.strictEqual(repeated.status, 200);
      assert.strictEqual(yield* countDeployments, 1);
      assert.strictEqual((yield* deliver()).status, 202);
    }),
  );

  it.effect("adds nothing while a deployment of the site is queued", () =>
    Effect.gen(function* () {
      yield* createSite("Garden Journal");
      yield* deliver();
      const second = yield* deliver();
      assert.strictEqual(second.status, 200);
      assert.strictEqual(yield* countDeployments, 1);
    }),
  );

  it.effect("queues a push that arrives while a deployment is building", () =>
    Effect.gen(function* () {
      yield* createSite("Garden Journal");
      yield* deliver();
      yield* setStatus("building");
      const second = yield* deliver();
      assert.strictEqual(second.status, 202);
      assert.strictEqual(yield* countDeployments, 2);
    }),
  );

  it.effect("answers GitHub's ping", () =>
    Effect.gen(function* () {
      const result = yield* deliver({ event: "ping", body: "{}" });
      assert.strictEqual(result.status, 200);
    }),
  );

  it.effect("ignores events other than pushes", () =>
    Effect.gen(function* () {
      yield* createSite("Garden Journal");
      const result = yield* deliver({ event: "issues" });
      assert.strictEqual(result.status, 200);
      assert.strictEqual(yield* countDeployments, 0);
    }),
  );

  it.effect(
    "refuses a push without a delivery ID or with a malformed body",
    () =>
      Effect.gen(function* () {
        yield* createSite("Garden Journal");
        assert.strictEqual((yield* deliver({ deliveryId: "" })).status, 400);
        assert.strictEqual((yield* deliver({ body: "not json" })).status, 400);
        assert.strictEqual(yield* countDeployments, 0);
      }),
  );
});
