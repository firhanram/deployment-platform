import { assert, layer } from "@effect/vitest";
import { Duration, Effect, Layer } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiTest } from "effect/http-api";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { Api } from "../../api.ts";
import { allowEveryCallerLayer } from "../../auth/test-callers.ts";
import { testDatabaseLayer } from "../../database/test-database.ts";
import { SitesHandlers } from "../sites/sites.handlers.ts";
import { SitesRepository } from "../sites/sites.repository.ts";
import { SitesService } from "../sites/sites.service.ts";
import { DomainsHandlers } from "./domains.handlers.ts";
import { FakeDnsRecords, testDomainsLayer } from "./test-dns-records.ts";

const dns = new FakeDnsRecords();

const TestLayer = Layer.mergeAll(
  SitesHandlers.pipe(
    Layer.provide(SitesService.layer),
    Layer.provide(SitesRepository.layer),
  ),
  DomainsHandlers,
).pipe(
  Layer.provide(testDomainsLayer(dns)),
  Layer.provideMerge(testDatabaseLayer),
  Layer.merge(HttpServer.layerServices),
  Layer.provideMerge(allowEveryCallerLayer),
);

const makeClient = HttpApiTest.groups(Api, ["sites", "domains"]);

const createSite = (name: string) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* client.sites.create({
      payload: {
        name,
        repository: "example/garden-journal",
        productionBranch: "main",
      },
    });
  });

const savedRecordIds = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ dnsRecordId: string | null }>`
    SELECT dnsRecordId FROM domains
  `;
});

layer(TestLayer, { buildPerTest: true })("domains", (it) => {
  it.effect("adding a site creates one DNS record and saves its ID", () =>
    Effect.gen(function* () {
      dns.records.clear();
      const client = yield* makeClient;
      const site = yield* createSite("Garden Journal");

      assert.deepStrictEqual(
        [...dns.records],
        [["garden-journal.example.com", "record-1"]],
      );
      assert.deepStrictEqual(yield* savedRecordIds, [
        { dnsRecordId: "record-1" },
      ]);
      const [address] = yield* client.domains.list();
      assert.deepStrictEqual(address && { ...address, id: "", createdAt: "" }, {
        id: "",
        createdAt: "",
        siteId: site.id,
        hostname: "garden-journal.example.com",
        kind: "address",
        status: "ready",
        failureReason: null,
      });
    }),
  );

  it.effect("never overwrites a record that already exists", () =>
    Effect.gen(function* () {
      dns.records.clear();
      dns.records.set("recipes.example.com", "someone-elses");
      const client = yield* makeClient;
      yield* createSite("Recipes");

      assert.deepStrictEqual(
        [...dns.records],
        [["recipes.example.com", "someone-elses"]],
      );
      const [address] = yield* client.domains.list();
      assert.strictEqual(address?.status, "failed");
      assert.strictEqual(
        address?.failureReason,
        "The address could not be created: a record with this name already exists.",
      );
      assert.deepStrictEqual(yield* savedRecordIds, [{ dnsRecordId: null }]);
    }),
  );

  it.effect("retries a failed DNS request", () =>
    Effect.gen(function* () {
      dns.records.clear();
      dns.failures = 1;
      const client = yield* makeClient;
      const site = yield* createSite("Notes");

      const [failed] = yield* client.domains.list();
      assert.strictEqual(failed?.status, "failed");
      assert.strictEqual(dns.records.size, 0);

      const retried = yield* client.domains.createAddress({
        payload: { siteId: site.id },
      });
      assert.strictEqual(retried.id, failed?.id);
      assert.strictEqual(retried.status, "ready");
      assert.strictEqual(retried.failureReason, null);
      assert.strictEqual(dns.records.size, 1);
    }),
  );

  it.effect("returns a ready address without creating another record", () =>
    Effect.gen(function* () {
      dns.records.clear();
      const client = yield* makeClient;
      const site = yield* createSite("Docs");

      const again = yield* client.domains.createAddress({
        payload: { siteId: site.id },
      });
      assert.strictEqual(again.status, "ready");
      assert.strictEqual(dns.records.size, 1);
    }),
  );

  it.effect("creates the address of a site added before DNS records", () =>
    Effect.gen(function* () {
      dns.records.clear();
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO sites (id, name, slug, repository, productionBranch, createdAt)
        VALUES ('old', 'Old', 'old', 'example/old', 'main', '2026-01-01T00:00:00.000Z')
      `;
      const client = yield* makeClient;

      const address = yield* client.domains.createAddress({
        payload: { siteId: "old" },
      });
      assert.strictEqual(address.hostname, "old.example.com");
      assert.strictEqual(address.status, "ready");
    }),
  );

  it.effect("refuses a retry while the record is being created", () =>
    Effect.gen(function* () {
      dns.records.clear();
      dns.failures = 1;
      const client = yield* makeClient;
      const site = yield* createSite("Photos");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE domains SET status = 'configuring'`;
      yield* TestClock.adjust(Duration.minutes(1));

      const error = yield* client.domains
        .createAddress({ payload: { siteId: site.id } })
        .pipe(Effect.flip);
      assert.strictEqual(error._tag, "AddressInProgress");
      assert.strictEqual(dns.records.size, 0);
    }),
  );

  it.effect("takes over a record left configuring by a stopped request", () =>
    Effect.gen(function* () {
      dns.records.clear();
      dns.failures = 1;
      const client = yield* makeClient;
      const site = yield* createSite("Reading list");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE domains SET status = 'configuring'`;
      yield* TestClock.adjust(Duration.minutes(3));

      const address = yield* client.domains.createAddress({
        payload: { siteId: site.id },
      });
      assert.strictEqual(address.status, "ready");
    }),
  );

  it.effect("returns 404 for an unknown site", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const error = yield* client.domains
        .createAddress({ payload: { siteId: "missing" } })
        .pipe(Effect.flip);
      assert.strictEqual(error._tag, "SiteNotFound");
    }),
  );
});
