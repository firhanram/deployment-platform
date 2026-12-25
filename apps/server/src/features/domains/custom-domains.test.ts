import { assert, layer } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiTest } from "effect/http-api";
import { SqlClient } from "effect/sql";
import { Api } from "../../api.ts";
import { allowEveryCallerLayer } from "../../auth/test-callers.ts";
import { testDatabaseLayer } from "../../database/test-database.ts";
import { AgentHandlers } from "../agent/agent.handlers.ts";
import { AgentRepository } from "../agent/agent.repository.ts";
import { AgentService } from "../agent/agent.service.ts";
import { testSiteLogStreamsLayer } from "../site-logs/test-site-log-streams.ts";
import { SitesHandlers } from "../sites/sites.handlers.ts";
import { SitesRepository } from "../sites/sites.repository.ts";
import { SitesService } from "../sites/sites.service.ts";
import { UsageRepository } from "../usage/usage.repository.ts";
import { DomainsHandlers } from "./domains.handlers.ts";
import { FakeDnsRecords, testDomainsLayer } from "./test-dns-records.ts";

const dns = new FakeDnsRecords();

const TestLayer = Layer.mergeAll(
  SitesHandlers.pipe(
    Layer.provide(SitesService.layer),
    Layer.provide(SitesRepository.layer),
  ),
  DomainsHandlers,
  AgentHandlers.pipe(
    Layer.provide(AgentService.layer),
    Layer.provide([AgentRepository.layer, UsageRepository.layer]),
  ),
).pipe(
  Layer.provide([testDomainsLayer(dns), testSiteLogStreamsLayer()]),
  Layer.provideMerge(testDatabaseLayer),
  Layer.merge(HttpServer.layerServices),
  Layer.provideMerge(allowEveryCallerLayer),
);

const makeClient = HttpApiTest.groups(Api, ["sites", "domains", "agent"]);

const createSite = (name: string) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* client.sites.create({
      payload: {
        name,
        repository: "example/my-portfolio",
        productionBranch: "main",
      },
    });
  });

const savedRecordId = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ dnsRecordId: string | null }>`
      SELECT dnsRecordId FROM domains WHERE id = ${id}
    `;
    return row?.dnsRecordId ?? null;
  });

const customDomains = Effect.gen(function* () {
  const client = yield* makeClient;
  const all = yield* client.domains.list();
  return all.filter((domain) => domain.kind === "custom");
});

const addDomain = (siteId: string, name: string) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* client.domains.create({ payload: { siteId, name } });
  });

const addDomainError = (siteId: string, name: string) =>
  addDomain(siteId, name).pipe(Effect.flip);

const addMainDomain = (siteId: string) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* client.domains.create({ payload: { siteId, main: true } });
  });

layer(TestLayer, { buildPerTest: true })("custom domains", (it) => {
  it.effect("adds a custom domain under the sites' zone and lists it", () =>
    Effect.gen(function* () {
      const site = yield* createSite("My Portfolio");

      const domain = yield* addDomain(site.id, " Portfolio ");

      assert.strictEqual(domain.siteId, site.id);
      assert.strictEqual(domain.hostname, "portfolio.example.com");
      assert.strictEqual(domain.status, "configuring");
      assert.isNull(domain.failureReason);
      assert.deepStrictEqual(yield* customDomains, [domain]);
    }),
  );

  for (const name of ["", "-portfolio", "port_folio", "a.b", "a".repeat(64)]) {
    it.effect(`rejects the name ${JSON.stringify(name)}`, () =>
      Effect.gen(function* () {
        const site = yield* createSite("My Portfolio");
        const error = yield* addDomainError(site.id, name);

        assert.strictEqual(error._tag, "InvalidDomainName");
      }),
    );
  }

  it.effect("creates the domain's DNS record and saves its ID", () =>
    Effect.gen(function* () {
      const site = yield* createSite("My Portfolio");

      const domain = yield* addDomain(site.id, "portfolio");

      const recordId = dns.records.get("portfolio.example.com");
      assert.isDefined(recordId);
      assert.deepStrictEqual(yield* savedRecordId(domain.id), recordId);
      assert.strictEqual(domain.status, "configuring");
    }),
  );

  it.effect("keeps a domain whose record fails, and creates it on retry", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* createSite("My Portfolio");

      dns.failures = 1;
      const failed = yield* addDomain(site.id, "portfolio");
      const retried = yield* client.domains.retry({
        params: { id: failed.id },
      });

      assert.strictEqual(failed.status, "failed");
      assert.strictEqual(
        failed.failureReason,
        "The DNS record of portfolio.example.com could not be created: Cloudflare did not answer.",
      );
      assert.strictEqual(retried.status, "configuring");
      assert.isNull(retried.failureReason);
      assert.isTrue(dns.records.has("portfolio.example.com"));
      assert.isNotNull(yield* savedRecordId(failed.id));
    }),
  );

  it.effect("never overwrites a record that already exists", () =>
    Effect.gen(function* () {
      const site = yield* createSite("My Portfolio");
      dns.records.set("portfolio.example.com", "someone-elses");

      const domain = yield* addDomain(site.id, "portfolio");

      assert.strictEqual(domain.status, "failed");
      assert.strictEqual(
        domain.failureReason,
        "The DNS record of portfolio.example.com could not be created: a record with this name already exists.",
      );
      assert.strictEqual(
        dns.records.get("portfolio.example.com"),
        "someone-elses",
      );
      assert.isNull(yield* savedRecordId(domain.id));
    }),
  );

  it.effect("gives a site the sites' zone itself as its main domain", () =>
    Effect.gen(function* () {
      const site = yield* createSite("My Portfolio");

      const domain = yield* addMainDomain(site.id);

      assert.strictEqual(domain.hostname, "example.com");
      assert.strictEqual(domain.kind, "custom");
      assert.strictEqual(domain.status, "configuring");
      assert.deepStrictEqual(
        yield* savedRecordId(domain.id),
        dns.records.get("example.com"),
      );
    }),
  );

  it.effect("gives the main domain to only one site", () =>
    Effect.gen(function* () {
      const first = yield* createSite("My Portfolio");
      const second = yield* createSite("Notes");
      yield* addMainDomain(first.id);

      const error = yield* addMainDomain(second.id).pipe(Effect.flip);

      assert.strictEqual(error._tag, "DomainAlreadyUsed");
      assert.strictEqual(
        error.message,
        "example.com is already used by a site. Remove it there first.",
      );
    }),
  );

  it.effect("rejects a reserved name", () =>
    Effect.gen(function* () {
      const site = yield* createSite("My Portfolio");
      const error = yield* addDomainError(site.id, "dash");

      assert.strictEqual(error._tag, "InvalidDomainName");
      assert.strictEqual(
        error.message,
        "dash.example.com is reserved. Choose another name.",
      );
    }),
  );

  it.effect("refuses a site that does not exist", () =>
    Effect.gen(function* () {
      const error = yield* addDomainError("missing", "portfolio");

      assert.strictEqual(error._tag, "SiteNotFound");
    }),
  );

  it.effect("gives a domain to only one site", () =>
    Effect.gen(function* () {
      const first = yield* createSite("My Portfolio");
      const second = yield* createSite("Recipes");
      yield* addDomain(first.id, "portfolio");

      const again = yield* addDomainError(first.id, "portfolio");
      const other = yield* addDomainError(second.id, "portfolio");

      assert.strictEqual(again._tag, "DomainAlreadyUsed");
      assert.strictEqual(other._tag, "DomainAlreadyUsed");
      assert.strictEqual(
        other.message,
        "portfolio.example.com is already used. Choose another name.",
      );
    }),
  );

  it.effect("refuses the address of another site", () =>
    Effect.gen(function* () {
      const site = yield* createSite("My Portfolio");
      yield* createSite("Recipes");

      const error = yield* addDomainError(site.id, "recipes");

      assert.strictEqual(error._tag, "DomainAlreadyUsed");
    }),
  );

  it.effect("refuses a site whose address is a custom domain", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* createSite("My Portfolio");
      yield* addDomain(site.id, "recipes");

      const error = yield* client.sites
        .create({
          payload: {
            name: "Recipes",
            repository: "example/recipes",
            productionBranch: "main",
          },
        })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "SiteAlreadyExists");
      assert.strictEqual(
        error.message,
        "recipes.example.com is already used. Choose another name.",
      );
    }),
  );

  it.effect("adds only one of two simultaneous requests for a name", () =>
    Effect.gen(function* () {
      const first = yield* createSite("My Portfolio");
      const second = yield* createSite("Recipes");

      const results = yield* Effect.all(
        [first, second].map((site) =>
          addDomain(site.id, "shared").pipe(Effect.result),
        ),
        { concurrency: "unbounded" },
      );

      assert.strictEqual(
        results.filter((result) => result._tag === "Success").length,
        1,
      );
    }),
  );

  it.effect("tells the agent about each custom domain and its site", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* createSite("My Portfolio");
      const domain = yield* addDomain(site.id, "portfolio");

      assert.deepStrictEqual(yield* client.agent.domains(), {
        domains: [
          {
            id: domain.id,
            hostname: "portfolio.example.com",
            siteSlug: "my-portfolio",
            status: "configuring",
          },
        ],
      });
    }),
  );

  it.effect("marks a domain ready when the agent reports it", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* createSite("My Portfolio");
      const domain = yield* addDomain(site.id, "portfolio");

      yield* client.agent.reportDomain({
        params: { id: domain.id },
        payload: { status: "ready" },
      });

      const [listed] = yield* customDomains;
      assert.strictEqual(listed?.status, "ready");
    }),
  );

  it.effect("keeps the reason a domain failed and lets it be retried", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* createSite("My Portfolio");
      const domain = yield* addDomain(site.id, "portfolio");

      yield* client.agent.reportDomain({
        params: { id: domain.id },
        payload: { status: "failed", reason: "Caddy refused the route" },
      });
      const [failed] = yield* customDomains;
      const retried = yield* client.domains.retry({
        params: { id: domain.id },
      });
      const again = yield* client.domains
        .retry({ params: { id: domain.id } })
        .pipe(Effect.flip);

      assert.strictEqual(failed?.status, "failed");
      assert.strictEqual(failed?.failureReason, "Caddy refused the route");
      assert.strictEqual(dns.records.size, 2);
      assert.strictEqual(retried.status, "configuring");
      assert.isNull(retried.failureReason);
      assert.strictEqual(again._tag, "DomainCannotRetry");
    }),
  );

  it.effect("deletes a domain only once the agent has removed it", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* createSite("My Portfolio");
      const domain = yield* addDomain(site.id, "portfolio");

      const removing = yield* client.domains.remove({
        params: { id: domain.id },
      });
      const reused = yield* addDomainError(site.id, "portfolio");
      yield* client.agent.reportDomain({
        params: { id: domain.id },
        payload: { status: "ready" },
      });
      const stillRemoving = yield* customDomains;
      yield* client.agent.reportDomain({
        params: { id: domain.id },
        payload: { status: "removed" },
      });
      yield* client.agent.reportDomain({
        params: { id: domain.id },
        payload: { status: "removed" },
      });

      assert.strictEqual(removing.status, "removing");
      assert.strictEqual(reused._tag, "DomainAlreadyUsed");
      assert.strictEqual(stillRemoving[0]?.status, "removing");
      assert.deepStrictEqual(yield* customDomains, []);
      yield* addDomain(site.id, "portfolio");
    }),
  );

  it.effect("deletes a removed domain's DNS record before its row", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* createSite("My Portfolio");
      const domain = yield* addDomain(site.id, "portfolio");
      yield* client.domains.remove({ params: { id: domain.id } });

      dns.failures = 1;
      yield* client.agent.reportDomain({
        params: { id: domain.id },
        payload: { status: "removed" },
      });
      const [kept] = yield* customDomains;
      yield* client.agent.reportDomain({
        params: { id: domain.id },
        payload: { status: "removed" },
      });

      assert.strictEqual(kept?.status, "removing");
      assert.strictEqual(
        kept?.failureReason,
        "The DNS record of portfolio.example.com could not be deleted: Cloudflare did not answer.",
      );
      assert.isFalse(dns.records.has("portfolio.example.com"));
      assert.deepStrictEqual(yield* customDomains, []);
    }),
  );

  it.effect("reports an unknown domain as not found", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const removeError = yield* client.domains
        .remove({ params: { id: "missing" } })
        .pipe(Effect.flip);
      const reportError = yield* client.agent
        .reportDomain({
          params: { id: "missing" },
          payload: { status: "ready" },
        })
        .pipe(Effect.flip);

      assert.strictEqual(removeError._tag, "DomainNotFound");
      assert.strictEqual(reportError._tag, "DomainNotFound");
    }),
  );
});
