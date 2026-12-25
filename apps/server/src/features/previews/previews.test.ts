import { assert, layer } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiTest } from "effect/http-api";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { Api } from "../../api.ts";
import { allowEveryCallerLayer } from "../../auth/test-callers.ts";
import { testDatabaseLayer } from "../../database/test-database.ts";
import { AgentHandlers } from "../agent/agent.handlers.ts";
import { AgentRepository } from "../agent/agent.repository.ts";
import { AgentService } from "../agent/agent.service.ts";
import { DeploymentsHandlers } from "../deployments/deployments.handlers.ts";
import { DeploymentsRepository } from "../deployments/deployments.repository.ts";
import { DeploymentsService } from "../deployments/deployments.service.ts";
import { testDomainsLayer } from "../domains/test-dns-records.ts";
import { testSiteLogStreamsLayer } from "../site-logs/test-site-log-streams.ts";
import { SitesHandlers } from "../sites/sites.handlers.ts";
import { SitesRepository } from "../sites/sites.repository.ts";
import { SitesService } from "../sites/sites.service.ts";
import { UsageRepository } from "../usage/usage.repository.ts";
import {
  BrowserLimitReached,
  CaptureFailed,
  PreviewBrowser,
} from "./preview-browser.ts";
import { PreviewsHandlers } from "./previews.handlers.ts";
import { PreviewsRepository } from "./previews.repository.ts";
import {
  maxImageBytes,
  PreviewCapture,
  PreviewsService,
} from "./previews.service.ts";

const jpeg = (size = 8) => {
  const image = new Uint8Array(size);
  image.set([0xff, 0xd8, 0xff, 0xe0]);
  return image;
};

type Capture = Effect.Effect<Uint8Array, CaptureFailed | BrowserLimitReached>;

// Answers each capture with the next queued result, or a small JPEG.
class FakeBrowser {
  readonly urls: Array<string> = [];
  readonly results: Array<Capture> = [];

  readonly service = PreviewBrowser.of({
    capture: (url) =>
      Effect.suspend(() => {
        this.urls.push(url);
        return this.results.shift() ?? Effect.succeed(jpeg());
      }),
  });
}

const browser = new FakeBrowser();

const TestLayer = Layer.mergeAll(
  SitesHandlers.pipe(
    Layer.provide(SitesService.layer),
    Layer.provide(SitesRepository.layer),
  ),
  DeploymentsHandlers.pipe(Layer.provide(DeploymentsService.layer)),
  AgentHandlers.pipe(
    Layer.provide(AgentService.layer),
    Layer.provide([AgentRepository.layer, UsageRepository.layer]),
  ),
  PreviewsHandlers.pipe(Layer.provide(PreviewsService.layer)),
  PreviewCapture.layer.pipe(
    Layer.provide(
      Layer.sync(PreviewBrowser, () => {
        browser.urls.length = 0;
        browser.results.length = 0;
        return browser.service;
      }),
    ),
  ),
).pipe(
  Layer.provide([PreviewsRepository.layer, DeploymentsRepository.layer]),
  Layer.provide([testDomainsLayer(), testSiteLogStreamsLayer()]),
  Layer.provideMerge(testDatabaseLayer),
  Layer.merge(HttpServer.layerServices),
  Layer.provideMerge(allowEveryCallerLayer),
);

const makeClient = HttpApiTest.groups(Api, [
  "sites",
  "deployments",
  "agent",
  "previews",
]);

const captureNext = PreviewCapture.use((capture) => capture.captureNext);

const addSite = (name = "Garden Journal") =>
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

const finishJob = Effect.gen(function* () {
  const client = yield* makeClient;
  const { job } = yield* client.agent.claim();
  if (job === null) return assert.fail("Expected a job");
  yield* client.agent.reportResult({
    params: { id: job.id },
    payload: { status: "succeeded" },
  });
});

// Queues a deployment of the site and has the agent report it live.
const deployLive = (siteId: string) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    const deployment = yield* client.deployments.create({
      payload: { siteId },
    });
    yield* finishJob;
    return deployment.id;
  });

const rollBack = (deploymentId: string) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    yield* client.deployments.rollBack({ params: { id: deploymentId } });
    yield* finishJob;
  });

const preview = (deploymentId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ status: string; attempts: number }>`
      SELECT status, attempts FROM previews WHERE deploymentId = ${deploymentId}
    `;
    return row;
  });

const previewStatus = (siteId: string, deploymentId: string) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    const deployments = yield* client.deployments.list({ query: { siteId } });
    return deployments.find((deployment) => deployment.id === deploymentId)
      ?.preview;
  });

const failCapture = () =>
  browser.results.push(
    Effect.fail(new CaptureFailed({ message: "net::ERR_NAME_NOT_RESOLVED" })),
  );

layer(TestLayer, { buildPerTest: true })("site previews", (it) => {
  it.effect("adds a pending preview when a deployment goes live", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* addSite();
      const queued = yield* client.deployments.create({
        payload: { siteId: site.id },
      });
      assert.isNull(queued.preview);

      yield* finishJob;

      assert.strictEqual(yield* previewStatus(site.id, queued.id), "pending");
    }),
  );

  it.effect("takes a picture of the site's address and serves it", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const site = yield* addSite();
      const deploymentId = yield* deployLive(site.id);
      const image = jpeg(64);
      browser.results.push(Effect.succeed(image));

      const outcome = yield* captureNext;

      assert.deepStrictEqual(outcome, { _tag: "Captured", deploymentId });
      assert.deepStrictEqual(browser.urls, [
        "https://garden-journal.example.com/",
      ]);
      assert.strictEqual(yield* previewStatus(site.id, deploymentId), "ready");
      const [served, response] = yield* client.previews.image({
        params: { id: deploymentId },
        responseMode: "decoded-and-response",
      });
      assert.deepStrictEqual(served, image);
      assert.strictEqual(response.headers["content-type"], "image/jpeg");
      assert.strictEqual(response.headers["x-content-type-options"], "nosniff");
    }),
  );

  it.effect("does nothing when no preview is pending", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* captureNext, { _tag: "NothingPending" });
      assert.deepStrictEqual(browser.urls, []);
    }),
  );

  it.effect("takes one picture per run, oldest first", () =>
    Effect.gen(function* () {
      const first = yield* deployLive((yield* addSite("Garden Journal")).id);
      const second = yield* deployLive((yield* addSite("Recipes")).id);

      assert.deepStrictEqual(yield* captureNext, {
        _tag: "Captured",
        deploymentId: first,
      });
      assert.deepStrictEqual(browser.urls, [
        "https://garden-journal.example.com/",
      ]);
      assert.deepStrictEqual(yield* captureNext, {
        _tag: "Captured",
        deploymentId: second,
      });
    }),
  );

  it.effect("never gives two simultaneous runs the same preview", () =>
    Effect.gen(function* () {
      yield* deployLive((yield* addSite()).id);
      browser.results.push(Effect.yieldNow.pipe(Effect.as(jpeg())));

      const outcomes = yield* Effect.all([captureNext, captureNext], {
        concurrency: "unbounded",
      });

      assert.sameMembers(
        outcomes.map((outcome) => outcome._tag),
        ["Captured", "NothingPending"],
      );
      assert.lengthOf(browser.urls, 1);
    }),
  );

  it.effect("counts each failed attempt and gives up after three", () =>
    Effect.gen(function* () {
      const site = yield* addSite();
      const deploymentId = yield* deployLive(site.id);
      failCapture();
      failCapture();
      failCapture();

      assert.deepStrictEqual(yield* captureNext, {
        _tag: "Failed",
        deploymentId,
      });
      assert.deepStrictEqual(yield* preview(deploymentId), {
        status: "pending",
        attempts: 1,
      });
      yield* captureNext;
      yield* captureNext;

      assert.deepStrictEqual(yield* preview(deploymentId), {
        status: "failed",
        attempts: 3,
      });
      assert.strictEqual(yield* previewStatus(site.id, deploymentId), "failed");
      assert.deepStrictEqual(yield* captureNext, { _tag: "NothingPending" });
    }),
  );

  it.effect("does not count reaching the browser limit as an attempt", () =>
    Effect.gen(function* () {
      const site = yield* addSite();
      const deploymentId = yield* deployLive(site.id);
      for (let i = 0; i < 4; i++) {
        browser.results.push(
          Effect.fail(new BrowserLimitReached({ message: "429" })),
        );
      }

      for (let i = 0; i < 4; i++) {
        assert.deepStrictEqual(yield* captureNext, {
          _tag: "LimitReached",
          deploymentId,
        });
      }

      assert.deepStrictEqual(yield* preview(deploymentId), {
        status: "pending",
        attempts: 0,
      });
      assert.deepStrictEqual(yield* captureNext, {
        _tag: "Captured",
        deploymentId,
      });
    }),
  );

  it.effect("counts a picture over 1 MB as a failed attempt", () =>
    Effect.gen(function* () {
      const deploymentId = yield* deployLive((yield* addSite()).id);
      browser.results.push(Effect.succeed(jpeg(maxImageBytes + 1)));

      assert.deepStrictEqual(yield* captureNext, {
        _tag: "Failed",
        deploymentId,
      });
      assert.deepStrictEqual(yield* preview(deploymentId), {
        status: "pending",
        attempts: 1,
      });
    }),
  );

  it.effect("counts a picture that is not a JPEG as a failed attempt", () =>
    Effect.gen(function* () {
      const deploymentId = yield* deployLive((yield* addSite()).id);
      browser.results.push(Effect.succeed(new TextEncoder().encode("<svg>")));

      assert.deepStrictEqual(yield* captureNext, {
        _tag: "Failed",
        deploymentId,
      });
    }),
  );

  it.effect("counts a capture over 30 seconds as a failed attempt", () =>
    Effect.gen(function* () {
      const deploymentId = yield* deployLive((yield* addSite()).id);
      browser.results.push(Effect.never);

      const fiber = yield* Effect.forkChild(captureNext);
      yield* TestClock.adjust("30 seconds");

      assert.deepStrictEqual(yield* Fiber.join(fiber), {
        _tag: "Failed",
        deploymentId,
      });
      assert.deepStrictEqual(yield* preview(deploymentId), {
        status: "pending",
        attempts: 1,
      });
    }),
  );

  it.effect("takes up a claim that was abandoned mid-capture", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const deploymentId = yield* deployLive((yield* addSite()).id);
      yield* sql`UPDATE previews SET attempts = 1, claimedAt = ${new Date(0).toISOString()}`;
      yield* TestClock.adjust("3 minutes");

      assert.deepStrictEqual(yield* captureNext, {
        _tag: "Captured",
        deploymentId,
      });
    }),
  );

  it.effect("leaves a fresh claim to the run that holds it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* deployLive((yield* addSite()).id);
      yield* TestClock.adjust("5 minutes");
      yield* sql`UPDATE previews SET claimedAt = ${new Date(4 * 60_000).toISOString()}`;

      assert.deepStrictEqual(yield* captureNext, { _tag: "NothingPending" });
    }),
  );

  it.effect("fails an attempt when the site's address is not ready", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const deploymentId = yield* deployLive((yield* addSite()).id);
      yield* sql`UPDATE domains SET status = 'failed'`;

      assert.deepStrictEqual(yield* captureNext, {
        _tag: "Failed",
        deploymentId,
      });
      assert.deepStrictEqual(browser.urls, []);
    }),
  );

  it.effect("deletes the pending preview of a deployment no longer live", () =>
    Effect.gen(function* () {
      const site = yield* addSite();
      const first = yield* deployLive(site.id);
      const second = yield* deployLive(site.id);

      assert.deepStrictEqual(yield* captureNext, {
        _tag: "Captured",
        deploymentId: second,
      });
      assert.lengthOf(browser.urls, 1);
      assert.isUndefined(yield* preview(first));
      assert.isNull(yield* previewStatus(site.id, first));
    }),
  );

  it.effect(
    "discards a picture when the deployment is replaced meanwhile",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const site = yield* addSite();
        const deploymentId = yield* deployLive(site.id);
        browser.results.push(
          sql`UPDATE deployments SET status = 'superseded'`.pipe(
            Effect.orDie,
            Effect.as(jpeg()),
          ),
        );

        assert.deepStrictEqual(yield* captureNext, {
          _tag: "Discarded",
          deploymentId,
        });
        assert.isUndefined(yield* preview(deploymentId));
      }),
  );

  it.effect("keeps the picture when the deployment is superseded", () =>
    Effect.gen(function* () {
      const site = yield* addSite();
      const first = yield* deployLive(site.id);
      yield* captureNext;
      yield* deployLive(site.id);

      assert.strictEqual(yield* previewStatus(site.id, first), "ready");
    }),
  );

  it.effect("reuses the picture on a rollback", () =>
    Effect.gen(function* () {
      const site = yield* addSite();
      const first = yield* deployLive(site.id);
      yield* captureNext;
      yield* deployLive(site.id);
      yield* captureNext;

      yield* rollBack(first);

      assert.strictEqual(yield* previewStatus(site.id, first), "ready");
      assert.deepStrictEqual(yield* captureNext, { _tag: "NothingPending" });
    }),
  );

  it.effect("adds a pending preview on a rollback that has none", () =>
    Effect.gen(function* () {
      const site = yield* addSite();
      const first = yield* deployLive(site.id);
      yield* deployLive(site.id);
      yield* captureNext;
      assert.isNull(yield* previewStatus(site.id, first));

      yield* rollBack(first);

      assert.strictEqual(yield* previewStatus(site.id, first), "pending");
    }),
  );

  it.effect("tries a failed preview again on a rollback", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const site = yield* addSite();
      const first = yield* deployLive(site.id);
      yield* sql`UPDATE previews SET status = 'failed', attempts = 3`;
      yield* deployLive(site.id);

      yield* rollBack(first);

      assert.deepStrictEqual(yield* preview(first), {
        status: "pending",
        attempts: 0,
      });
    }),
  );

  it.effect(
    "sets a failed preview of the live deployment back to pending",
    () =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        const sql = yield* SqlClient.SqlClient;
        const deploymentId = yield* deployLive((yield* addSite()).id);
        yield* sql`UPDATE previews SET status = 'failed', attempts = 3`;

        const deployment = yield* client.previews.retry({
          params: { id: deploymentId },
        });

        assert.strictEqual(deployment.preview, "pending");
        assert.deepStrictEqual(yield* preview(deploymentId), {
          status: "pending",
          attempts: 0,
        });
        assert.deepStrictEqual(yield* captureNext, {
          _tag: "Captured",
          deploymentId,
        });
      }),
  );

  it.effect("refuses to try again unless the deployment is live", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const sql = yield* SqlClient.SqlClient;
      const site = yield* addSite();
      const first = yield* deployLive(site.id);
      yield* sql`UPDATE previews SET status = 'failed', attempts = 3`;
      yield* deployLive(site.id);

      const error = yield* client.previews
        .retry({ params: { id: first } })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "CannotRetryPreview");
      assert.deepStrictEqual(yield* preview(first), {
        status: "failed",
        attempts: 3,
      });
    }),
  );

  it.effect("refuses to try again when the preview has not failed", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const deploymentId = yield* deployLive((yield* addSite()).id);

      const error = yield* client.previews
        .retry({ params: { id: deploymentId } })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "CannotRetryPreview");
    }),
  );

  it.effect("serves no picture before it is ready", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const deploymentId = yield* deployLive((yield* addSite()).id);

      const error = yield* client.previews
        .image({ params: { id: deploymentId } })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "PreviewNotFound");
    }),
  );

  it.effect("reports a deployment that does not exist", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;

      const image = yield* client.previews
        .image({ params: { id: "missing" } })
        .pipe(Effect.flip);
      const retry = yield* client.previews
        .retry({ params: { id: "missing" } })
        .pipe(Effect.flip);

      assert.strictEqual(image._tag, "DeploymentNotFound");
      assert.strictEqual(retry._tag, "DeploymentNotFound");
    }),
  );
});
