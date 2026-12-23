import { assert, layer } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiTest } from "effect/http-api";
import { Api } from "../../api.ts";
import { allowEveryCallerLayer } from "../../auth/test-callers.ts";
import { testDatabaseLayer } from "../../database/test-database.ts";
import { testDomainsLayer } from "../domains/test-dns-records.ts";
import { SitesHandlers } from "../sites/sites.handlers.ts";
import { SitesRepository } from "../sites/sites.repository.ts";
import { SitesService } from "../sites/sites.service.ts";
import { DeploymentsHandlers } from "./deployments.handlers.ts";
import { DeploymentsRepository } from "./deployments.repository.ts";
import { DeploymentsService } from "./deployments.service.ts";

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
  Layer.provide(testDatabaseLayer),
  Layer.merge(HttpServer.layerServices),
  Layer.provideMerge(allowEveryCallerLayer),
);

const makeClient = HttpApiTest.groups(Api, ["sites", "deployments"]);

const createSite = (name: string) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* client.sites.create({
      payload: {
        name,
        repository: "example/garden-journal",
        productionBranch: "release/v1",
      },
    });
  });

layer(TestLayer, { buildPerTest: true })("deployments", (it) => {
  it.effect("queues a deployment of the site's production branch", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* createSite("Garden Journal");

      const deployment = yield* client.deployments.create({
        payload: { siteId: site.id },
      });

      assert.strictEqual(deployment.siteId, site.id);
      assert.strictEqual(deployment.status, "queued");
      assert.strictEqual(deployment.branch, "release/v1");
      assert.strictEqual(deployment.commit, "");
      assert.strictEqual(deployment.commitMessage, "");
      assert.deepStrictEqual(deployment.steps, []);
      assert.deepStrictEqual(yield* client.deployments.latest(), [deployment]);
    }),
  );

  it.effect("refuses a second deployment while one is queued", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* createSite("Garden Journal");
      yield* client.deployments.create({ payload: { siteId: site.id } });

      const error = yield* client.deployments
        .create({ payload: { siteId: site.id } })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "DeploymentInProgress");
      assert.lengthOf(yield* client.deployments.latest(), 1);
    }),
  );

  it.effect("queues only one of two simultaneous deployments", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* createSite("Garden Journal");

      const results = yield* Effect.all(
        [1, 2].map(() =>
          client.deployments
            .create({ payload: { siteId: site.id } })
            .pipe(Effect.result),
        ),
        { concurrency: "unbounded" },
      );

      assert.strictEqual(
        results.filter((result) => result._tag === "Success").length,
        1,
      );
    }),
  );

  it.effect("refuses a site that does not exist", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;

      const error = yield* client.deployments
        .create({ payload: { siteId: "missing" } })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "SiteNotFound");
    }),
  );

  it.effect("lists only the latest deployment of each site", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const first = yield* createSite("Garden Journal");
      const second = yield* createSite("Recipes");

      const a = yield* client.deployments.create({
        payload: { siteId: first.id },
      });
      const b = yield* client.deployments.create({
        payload: { siteId: second.id },
      });

      const latest = yield* client.deployments.latest();
      assert.sameDeepMembers([...latest], [a, b]);
    }),
  );

  it.effect("refuses to list the deployments of a missing site", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;

      const error = yield* client.deployments
        .list({ query: { siteId: "missing" } })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "SiteNotFound");
    }),
  );
});
