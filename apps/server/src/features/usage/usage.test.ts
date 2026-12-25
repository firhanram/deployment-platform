import { assert, layer } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiTest } from "effect/http-api";
import { TestClock } from "effect/testing";
import { Api } from "../../api.ts";
import { allowEveryCallerLayer } from "../../auth/test-callers.ts";
import { testDatabaseLayer } from "../../database/test-database.ts";
import { AgentHandlers } from "../agent/agent.handlers.ts";
import { AgentRepository } from "../agent/agent.repository.ts";
import { AgentService } from "../agent/agent.service.ts";
import {
  FakeDnsRecords,
  testDomainsLayer,
} from "../domains/test-dns-records.ts";
import { testSiteLogStreamsLayer } from "../site-logs/test-site-log-streams.ts";
import { SitesHandlers } from "../sites/sites.handlers.ts";
import { SitesRepository } from "../sites/sites.repository.ts";
import { SitesService } from "../sites/sites.service.ts";
import { UsageHandlers } from "./usage.handlers.ts";
import { UsageRepository } from "./usage.repository.ts";

const dns = new FakeDnsRecords();

const TestLayer = Layer.mergeAll(
  SitesHandlers.pipe(
    Layer.provide(SitesService.layer),
    Layer.provide(SitesRepository.layer),
  ),
  AgentHandlers.pipe(
    Layer.provide(AgentService.layer),
    Layer.provide(AgentRepository.layer),
  ),
  UsageHandlers,
).pipe(
  Layer.provide(UsageRepository.layer),
  Layer.provide([testDomainsLayer(dns), testSiteLogStreamsLayer()]),
  Layer.provideMerge(testDatabaseLayer),
  Layer.merge(HttpServer.layerServices),
  Layer.provideMerge(allowEveryCallerLayer),
);

const makeClient = HttpApiTest.groups(Api, ["sites", "agent", "usage"]);

const addSite = (name: string) =>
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

const mb = 1_000_000;

layer(TestLayer, { buildPerTest: true })("usage", (it) => {
  it.effect("lists nothing before the agent reports", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      assert.deepStrictEqual(yield* client.usage.list(), []);
    }),
  );

  it.effect("keeps each reported site's memory with the time", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* addSite("Garden Journal");
      yield* TestClock.adjust("1 minute");

      yield* client.agent.reportUsage({
        payload: {
          sites: [
            {
              slug: "garden-journal",
              memoryBytes: 48 * mb,
              memoryLimitBytes: 4000 * mb,
            },
            { slug: "unknown", memoryBytes: mb, memoryLimitBytes: mb },
          ],
        },
      });

      assert.deepStrictEqual(yield* client.usage.list(), [
        {
          siteId: site.id,
          memoryBytes: 48 * mb,
          memoryLimitBytes: 4000 * mb,
          measuredAt: "1970-01-01T00:01:00.000Z",
        },
      ]);
    }),
  );

  it.effect("replaces the previous report", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const garden = yield* addSite("Garden Journal");
      yield* addSite("Notes");
      yield* client.agent.reportUsage({
        payload: {
          sites: [
            { slug: "garden-journal", memoryBytes: mb, memoryLimitBytes: mb },
            { slug: "notes", memoryBytes: mb, memoryLimitBytes: mb },
          ],
        },
      });
      yield* TestClock.adjust("1 minute");

      yield* client.agent.reportUsage({
        payload: {
          sites: [
            {
              slug: "garden-journal",
              memoryBytes: 2 * mb,
              memoryLimitBytes: 3 * mb,
            },
          ],
        },
      });

      assert.deepStrictEqual(yield* client.usage.list(), [
        {
          siteId: garden.id,
          memoryBytes: 2 * mb,
          memoryLimitBytes: 3 * mb,
          measuredAt: "1970-01-01T00:01:00.000Z",
        },
      ]);
    }),
  );

  it.effect("forgets every site when none is live", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      yield* addSite("Garden Journal");
      yield* client.agent.reportUsage({
        payload: {
          sites: [
            { slug: "garden-journal", memoryBytes: mb, memoryLimitBytes: mb },
          ],
        },
      });
      yield* TestClock.adjust("1 minute");

      yield* client.agent.reportUsage({ payload: { sites: [] } });

      assert.deepStrictEqual(yield* client.usage.list(), []);
    }),
  );

  it.effect("refuses a negative or fractional size", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      for (const memoryBytes of [-1, 1.5]) {
        const error = yield* client.agent
          .reportUsage({
            payload: {
              sites: [{ slug: "notes", memoryBytes, memoryLimitBytes: mb }],
            },
          })
          .pipe(Effect.flip);
        assert.isDefined(error);
      }
    }),
  );
});
