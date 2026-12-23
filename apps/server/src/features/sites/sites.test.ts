import { assert, layer } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiTest } from "effect/http-api";
import { Api } from "../../api.ts";
import { allowEveryCallerLayer } from "../../auth/test-callers.ts";
import { testDatabaseLayer } from "../../database/test-database.ts";
import { testDomainsLayer } from "../domains/test-dns-records.ts";
import type { CreateSiteInput } from "./site.model.ts";
import { SitesHandlers } from "./sites.handlers.ts";
import { SitesRepository } from "./sites.repository.ts";
import { SitesService } from "./sites.service.ts";

const TestLayer = SitesHandlers.pipe(
  Layer.provide(SitesService.layer),
  Layer.provide([SitesRepository.layer, testDomainsLayer()]),
  Layer.provide(testDatabaseLayer),
  Layer.merge(HttpServer.layerServices),
  Layer.provideMerge(allowEveryCallerLayer),
);

const makeClient = HttpApiTest.groups(Api, ["sites"]);

const input = (overrides: Partial<CreateSiteInput>): CreateSiteInput => ({
  name: "Garden Journal",
  repository: "example/garden-journal",
  productionBranch: "main",
  ...overrides,
});

const createError = (overrides: Partial<CreateSiteInput>) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* client.sites
      .create({ payload: input(overrides) })
      .pipe(Effect.flip);
  });

layer(TestLayer)("sites", (it) => {
  it.effect("creates a site with its repository and lists it", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* client.sites.create({
        payload: input({
          name: " My Portfolio ",
          repository: " example/portfolio ",
          productionBranch: " release/v1 ",
        }),
      });

      assert.strictEqual(site.name, "My Portfolio");
      assert.strictEqual(site.slug, "my-portfolio");
      assert.strictEqual(site.repository, "example/portfolio");
      assert.strictEqual(site.productionBranch, "release/v1");
      assert.deepStrictEqual(yield* client.sites.list(), [site]);
    }),
  );

  it.effect("rejects a duplicate slug", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      yield* client.sites.create({ payload: input({ name: "Docs" }) });
      const error = yield* createError({ name: "docs!" });

      assert.strictEqual(error._tag, "SiteAlreadyExists");
    }),
  );

  it.effect("rejects a name without letters or numbers", () =>
    Effect.gen(function* () {
      const error = yield* createError({ name: "!!!" });

      assert.strictEqual(error._tag, "InvalidSiteName");
    }),
  );

  it.effect("rejects a name whose address is longer than a DNS label", () =>
    Effect.gen(function* () {
      const error = yield* createError({ name: "a".repeat(64) });

      assert.strictEqual(error._tag, "InvalidSiteName");
    }),
  );

  it.effect("refuses to delete a site that does not exist", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const error = yield* client.sites
        .delete({ params: { id: "missing" } })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "SiteNotFound");
    }),
  );

  for (const name of ["dash", "WWW", "api!"]) {
    it.effect(`rejects the reserved name ${JSON.stringify(name)}`, () =>
      Effect.gen(function* () {
        const error = yield* createError({ name });

        assert.strictEqual(error._tag, "InvalidSiteName");
        assert.include(error.message, "reserved");
      }),
    );
  }

  for (const repository of [
    "",
    "garden-journal",
    "https://github.com/example/garden-journal",
    "example/garden/journal",
    "-example/garden-journal",
    "example/..",
    "example/garden journal",
  ]) {
    it.effect(`rejects the repository ${JSON.stringify(repository)}`, () =>
      Effect.gen(function* () {
        const error = yield* createError({ repository });

        assert.strictEqual(error._tag, "InvalidRepository");
      }),
    );
  }

  for (const productionBranch of [
    "",
    "my branch",
    "feature..x",
    "-main",
    "/main",
    "main/",
    "main.lock",
    "feature/.hidden",
    "a@{1}",
    "@",
    "what?",
  ]) {
    it.effect(`rejects the branch ${JSON.stringify(productionBranch)}`, () =>
      Effect.gen(function* () {
        const error = yield* createError({ productionBranch });

        assert.strictEqual(error._tag, "InvalidBranch");
      }),
    );
  }
});
