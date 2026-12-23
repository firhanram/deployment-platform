import { assert, layer } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiTest } from "effect/http-api";
import { Api } from "../../api.ts";
import { testDatabaseLayer } from "../../database/test-database.ts";
import { SitesHandlers } from "./sites.handlers.ts";
import { SitesRepository } from "./sites.repository.ts";
import { SitesService } from "./sites.service.ts";

const TestLayer = SitesHandlers.pipe(
  Layer.provide(SitesService.layer),
  Layer.provide(SitesRepository.layer),
  Layer.provide(testDatabaseLayer),
  Layer.merge(HttpServer.layerServices),
);

const makeClient = HttpApiTest.groups(Api, ["sites"]);

layer(TestLayer)("sites", (it) => {
  it.effect("creates a site and lists it", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* client.sites.create({
        payload: { name: "My Portfolio" },
      });

      assert.strictEqual(site.slug, "my-portfolio");
      assert.deepStrictEqual(yield* client.sites.list(), [site]);
    }),
  );

  it.effect("rejects a duplicate slug", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      yield* client.sites.create({ payload: { name: "Docs" } });
      const error = yield* client.sites
        .create({ payload: { name: "docs!" } })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "SiteAlreadyExists");
    }),
  );

  it.effect("rejects a name without letters or numbers", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const error = yield* client.sites
        .create({ payload: { name: "!!!" } })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "InvalidSiteName");
    }),
  );
});
