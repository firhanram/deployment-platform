import { assert, describe, layer } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiTest } from "effect/http-api";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { Api } from "../../api.ts";
import { allowEveryCallerLayer } from "../../auth/test-callers.ts";
import { testDatabaseLayer } from "../../database/test-database.ts";
import { AgentStatusHandlers } from "../agent-status/agent-status.handlers.ts";
import { DeploymentsHandlers } from "../deployments/deployments.handlers.ts";
import { DeploymentsRepository } from "../deployments/deployments.repository.ts";
import { DeploymentsService } from "../deployments/deployments.service.ts";
import {
  FakeDnsRecords,
  testDomainsLayer,
} from "../domains/test-dns-records.ts";
import {
  FakeSiteLogStreams,
  testSiteLogStreamsLayer,
} from "../site-logs/test-site-log-streams.ts";
import { SitesHandlers } from "../sites/sites.handlers.ts";
import { SitesRepository } from "../sites/sites.repository.ts";
import { SitesService } from "../sites/sites.service.ts";
import { UsageHandlers } from "../usage/usage.handlers.ts";
import { UsageRepository } from "../usage/usage.repository.ts";
import { AgentHandlers } from "./agent.handlers.ts";
import { AgentRepository } from "./agent.repository.ts";
import { AgentService, stalledReason } from "./agent.service.ts";

const dns = new FakeDnsRecords();
const siteLogs = new FakeSiteLogStreams();

const TestLayer = Layer.mergeAll(
  SitesHandlers.pipe(
    Layer.provide(SitesService.layer),
    Layer.provide([SitesRepository.layer, testDomainsLayer(dns)]),
  ),
  DeploymentsHandlers.pipe(
    Layer.provide(DeploymentsService.layer),
    Layer.provide(DeploymentsRepository.layer),
  ),
  AgentHandlers.pipe(
    Layer.provideMerge(AgentService.layer),
    Layer.provide(AgentRepository.layer),
  ),
  AgentStatusHandlers,
  UsageHandlers,
).pipe(
  Layer.provide(UsageRepository.layer),
  Layer.provide([testDomainsLayer(dns), testSiteLogStreamsLayer(siteLogs)]),
  Layer.provideMerge(testDatabaseLayer),
  Layer.merge(HttpServer.layerServices),
  Layer.provideMerge(allowEveryCallerLayer),
);

const makeClient = HttpApiTest.groups(Api, [
  "sites",
  "deployments",
  "agent",
  "agentStatus",
  "usage",
]);

const failStalledJobs = AgentService.use((agent) => agent.failStalledJobs);

const sha = "9edba12c0ffee0ddba11ad5eed5ca1ab1e5e7a0b";

const queueDeployment = (name = "Garden Journal") =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    const site = yield* client.sites.create({
      payload: {
        name,
        repository: "example/garden-journal",
        productionBranch: "main",
      },
    });
    const deployment = yield* client.deployments.create({
      payload: { siteId: site.id },
    });
    return { site, deployment };
  });

const claimJob = Effect.gen(function* () {
  const client = yield* makeClient;
  const { job } = yield* client.agent.claim();
  if (job === null || job.type === "remove") {
    return assert.fail("Expected a deploy or rollback job");
  }
  return job;
});

const claimRemoveJob = Effect.gen(function* () {
  const client = yield* makeClient;
  const { job } = yield* client.agent.claim();
  if (job?.type !== "remove") return assert.fail("Expected a remove job");
  return job;
});

const rowCounts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [counts] = yield* sql<{
    sites: number;
    deployments: number;
    steps: number;
    jobs: number;
    domains: number;
    usage: number;
    previews: number;
  }>`
    SELECT
      (SELECT COUNT(*) FROM sites) AS sites,
      (SELECT COUNT(*) FROM deployments) AS deployments,
      (SELECT COUNT(*) FROM deployment_steps) AS steps,
      (SELECT COUNT(*) FROM jobs) AS jobs,
      (SELECT COUNT(*) FROM domains) AS domains,
      (SELECT COUNT(*) FROM site_usage) AS usage,
      (SELECT COUNT(*) FROM previews) AS previews
  `;
  return counts;
});

// Claims the queued deployment and reports it live, with one step recorded.
const deployLive = Effect.gen(function* () {
  const client = yield* makeClient;
  const job = yield* claimJob;
  yield* client.agent.reportStep({
    params: { id: job.id },
    payload: { step: "build", status: "started" },
  });
  yield* client.agent.reportResult({
    params: { id: job.id },
    payload: { status: "succeeded" },
  });
});

const latestDeployment = Effect.gen(function* () {
  const client = yield* makeClient;
  const [deployment] = yield* client.deployments.latest();
  if (deployment === undefined) return assert.fail("Expected a deployment");
  return deployment;
});

const steps = (deploymentId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql<{
      name: string;
      startedAt: string;
      finishedAt: string | null;
    }>`
      SELECT name, startedAt, finishedAt FROM deployment_steps
      WHERE deploymentId = ${deploymentId} ORDER BY startedAt, name
    `;
  });

const lastSeenAt = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    lastSeenAt: string;
  }>`SELECT lastSeenAt FROM agent_status`;
  return rows[0]?.lastSeenAt;
});

layer(TestLayer, { buildPerTest: true })("agent", (it) => {
  it.effect("gets nothing when no job is queued", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      assert.deepStrictEqual(yield* client.agent.claim(), { job: null });
    }),
  );

  it.effect("claims a deploy job and marks its deployment building", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { site, deployment } = yield* queueDeployment();

      const job = yield* claimJob;

      assert.deepStrictEqual(job, {
        type: "deploy",
        id: job.id,
        deploymentId: deployment.id,
        site: {
          id: site.id,
          slug: "garden-journal",
          repository: "example/garden-journal",
        },
        branch: "main",
      });
      assert.strictEqual((yield* latestDeployment).status, "building");
      assert.deepStrictEqual(yield* client.agent.claim(), { job: null });
    }),
  );

  it.effect("hands out jobs oldest first", () =>
    Effect.gen(function* () {
      const first = yield* queueDeployment("First");
      yield* TestClock.adjust("1 second");
      const second = yield* queueDeployment("Second");

      assert.strictEqual((yield* claimJob).deploymentId, first.deployment.id);
      assert.strictEqual((yield* claimJob).deploymentId, second.deployment.id);
    }),
  );

  it.effect("never gives two simultaneous claims the same job", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      yield* queueDeployment("First");
      yield* queueDeployment("Second");

      const claims = yield* Effect.all(
        [1, 2, 3, 4].map(() => client.agent.claim()),
        { concurrency: "unbounded" },
      );

      const ids = claims.flatMap(({ job }) => (job ? [job.id] : []));
      assert.lengthOf(ids, 2);
      assert.strictEqual(new Set(ids).size, 2);
    }),
  );

  it.effect("accepts heartbeats only for claimed jobs", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      yield* queueDeployment();
      const job = yield* claimJob;

      yield* client.agent.heartbeat({ params: { id: job.id } });
      const error = yield* client.agent
        .heartbeat({ params: { id: "unknown" } })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "JobNotFound");
    }),
  );

  it.effect("records when each step starts and finishes", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { deployment } = yield* queueDeployment();
      const job = yield* claimJob;
      const params = { id: job.id };

      yield* client.agent.reportStep({
        params,
        payload: { step: "clone", status: "started" },
      });
      yield* TestClock.adjust("2 seconds");
      yield* client.agent.reportStep({
        params,
        payload: {
          step: "clone",
          status: "finished",
          commit: { sha, message: "Listen on localhost by default" },
        },
      });
      yield* client.agent.reportStep({
        params,
        payload: { step: "build", status: "started" },
      });

      assert.deepStrictEqual(
        [...(yield* steps(deployment.id))],
        [
          {
            name: "clone",
            startedAt: "1970-01-01T00:00:00.000Z",
            finishedAt: "1970-01-01T00:00:02.000Z",
          },
          {
            name: "build",
            startedAt: "1970-01-01T00:00:02.000Z",
            finishedAt: null,
          },
        ],
      );
      const saved = yield* latestDeployment;
      assert.strictEqual(saved.commit, sha);
      assert.strictEqual(saved.commitMessage, "Listen on localhost by default");
    }),
  );

  it.effect("keeps the first times when a report is sent twice", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { deployment } = yield* queueDeployment();
      const job = yield* claimJob;
      const report = (status: "started" | "finished") =>
        client.agent.reportStep({
          params: { id: job.id },
          payload: { step: "build", status },
        });

      yield* report("started");
      yield* TestClock.adjust("1 second");
      yield* report("started");
      yield* report("finished");
      yield* TestClock.adjust("1 second");
      yield* report("finished");

      const [build] = yield* steps(deployment.id);
      assert.strictEqual(build?.startedAt, "1970-01-01T00:00:00.000Z");
      assert.strictEqual(build?.finishedAt, "1970-01-01T00:00:01.000Z");
    }),
  );

  it.effect("refuses a finished step that never started", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      yield* queueDeployment();
      const job = yield* claimJob;

      const error = yield* client.agent
        .reportStep({
          params: { id: job.id },
          payload: { step: "build", status: "finished" },
        })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "StepNotStarted");
    }),
  );

  it.effect("requires the commit when cloning finishes", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      yield* queueDeployment();
      const job = yield* claimJob;

      const error = yield* client.agent
        .reportStep({
          params: { id: job.id },
          // biome-ignore lint/suspicious/noExplicitAny: sends what an outdated agent might
          payload: { step: "clone", status: "finished" } as any,
        })
        .pipe(Effect.flip);

      assert.notStrictEqual(error._tag, "JobNotFound");
    }),
  );

  it.effect("marks a deployment live and supersedes the previous one", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { site } = yield* queueDeployment();
      const first = yield* claimJob;
      yield* client.agent.reportResult({
        params: { id: first.id },
        payload: { status: "succeeded" },
      });
      assert.strictEqual((yield* latestDeployment).status, "live");

      yield* TestClock.adjust("1 minute");
      yield* client.deployments.create({ payload: { siteId: site.id } });
      const second = yield* claimJob;
      yield* client.agent.reportResult({
        params: { id: second.id },
        payload: { status: "succeeded" },
      });

      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ id: string; status: string }>`
        SELECT id, status FROM deployments ORDER BY createdAt
      `;
      assert.deepStrictEqual(
        rows.map((row) => row.status),
        ["superseded", "live"],
      );
      const live = yield* latestDeployment;
      assert.strictEqual(live.finishedAt, "1970-01-01T00:01:00.000Z");
    }),
  );

  it.effect("saves the failed step and reason", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      yield* queueDeployment();
      const job = yield* claimJob;

      yield* client.agent.reportResult({
        params: { id: job.id },
        payload: {
          status: "failed",
          step: "build",
          reason: "npm run build exited with code 1.",
        },
      });

      const failed = yield* latestDeployment;
      assert.strictEqual(failed.status, "failed");
      assert.strictEqual(failed.failedStep, "build");
      assert.strictEqual(
        failed.failureReason,
        "npm run build exited with code 1.",
      );
      assert.isNotNull(failed.finishedAt);

      const error = yield* client.agent
        .heartbeat({ params: { id: job.id } })
        .pipe(Effect.flip);
      assert.strictEqual(error._tag, "JobNotFound");
    }),
  );

  it.effect("lets the owner deploy again once a deployment finishes", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { site } = yield* queueDeployment();
      const job = yield* claimJob;
      yield* client.agent.reportResult({
        params: { id: job.id },
        payload: {
          status: "failed",
          step: "clone",
          reason: "Git exited with code 128.",
        },
      });

      const again = yield* client.deployments.create({
        payload: { siteId: site.id },
      });

      assert.strictEqual(again.status, "queued");
    }),
  );

  it.effect("saves when the agent was last seen, at most once a minute", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      assert.isUndefined(yield* lastSeenAt);

      yield* client.agent.claim();
      assert.strictEqual(yield* lastSeenAt, "1970-01-01T00:00:00.000Z");

      yield* TestClock.adjust("30 seconds");
      yield* client.agent.claim();
      assert.strictEqual(yield* lastSeenAt, "1970-01-01T00:00:00.000Z");

      yield* TestClock.adjust("30 seconds");
      yield* client.agent.claim();
      assert.strictEqual(yield* lastSeenAt, "1970-01-01T00:01:00.000Z");
    }),
  );

  it.effect("counts a heartbeat as the agent being seen", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      yield* queueDeployment();
      const job = yield* claimJob;

      yield* TestClock.adjust("2 minutes");
      yield* client.agent.heartbeat({ params: { id: job.id } });

      assert.strictEqual(yield* lastSeenAt, "1970-01-01T00:02:00.000Z");
    }),
  );

  it.effect("lists a site's deployments newest first, with their steps", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { site, deployment: first } = yield* queueDeployment();
      const job = yield* claimJob;
      yield* client.agent.reportStep({
        params: { id: job.id },
        payload: { step: "build", status: "started" },
      });
      yield* client.agent.reportStep({
        params: { id: job.id },
        payload: { step: "clone", status: "started" },
      });
      yield* client.agent.reportResult({
        params: { id: job.id },
        payload: { status: "failed", step: "build", reason: "Exited." },
      });
      yield* TestClock.adjust("1 second");
      const second = yield* client.deployments.create({
        payload: { siteId: site.id },
      });

      const listed = yield* client.deployments.list({
        query: { siteId: site.id },
      });

      assert.deepStrictEqual(
        listed.map((deployment) => deployment.id),
        [second.id, first.id],
      );
      assert.deepStrictEqual(listed[0]?.steps, []);
      assert.deepStrictEqual(
        listed[1]?.steps.map((step) => step.name),
        ["clone", "build"],
      );
    }),
  );

  it.effect("includes the steps in the latest deployment of each site", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      yield* queueDeployment();
      const job = yield* claimJob;
      yield* client.agent.reportStep({
        params: { id: job.id },
        payload: { step: "clone", status: "started" },
      });

      assert.deepStrictEqual((yield* latestDeployment).steps, [
        {
          name: "clone",
          startedAt: "1970-01-01T00:00:00.000Z",
          finishedAt: null,
        },
      ]);
    }),
  );

  it.effect("fails a deployment whose agent stops sending heartbeats", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      yield* queueDeployment();
      const job = yield* claimJob;
      yield* client.agent.reportStep({
        params: { id: job.id },
        payload: { step: "clone", status: "started" },
      });
      yield* TestClock.adjust("1 second");
      yield* client.agent.reportStep({
        params: { id: job.id },
        payload: {
          step: "clone",
          status: "finished",
          commit: { sha, message: "Listen on localhost by default" },
        },
      });
      yield* client.agent.reportStep({
        params: { id: job.id },
        payload: { step: "build", status: "started" },
      });

      yield* TestClock.adjust("3 minutes");
      yield* failStalledJobs;
      assert.strictEqual((yield* latestDeployment).status, "building");

      yield* TestClock.adjust("1 second");
      yield* failStalledJobs;

      const failed = yield* latestDeployment;
      assert.strictEqual(failed.status, "failed");
      assert.strictEqual(failed.failedStep, "build");
      assert.strictEqual(failed.failureReason, stalledReason);
      assert.strictEqual(failed.finishedAt, "1970-01-01T00:03:02.000Z");
      const error = yield* client.agent
        .heartbeat({ params: { id: job.id } })
        .pipe(Effect.flip);
      assert.strictEqual(error._tag, "JobNotFound");
    }),
  );

  it.effect("names cloning as the failed step when no step started", () =>
    Effect.gen(function* () {
      yield* queueDeployment();
      yield* claimJob;

      yield* TestClock.adjust("4 minutes");
      yield* failStalledJobs;

      assert.strictEqual((yield* latestDeployment).failedStep, "clone");
    }),
  );

  it.effect("keeps a deployment building while heartbeats arrive", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      yield* queueDeployment();
      const job = yield* claimJob;

      for (let minute = 0; minute < 5; minute++) {
        yield* TestClock.adjust("1 minute");
        yield* client.agent.heartbeat({ params: { id: job.id } });
        yield* failStalledJobs;
      }

      assert.strictEqual((yield* latestDeployment).status, "building");
    }),
  );

  it.effect("leaves queued deployments waiting for the agent", () =>
    Effect.gen(function* () {
      yield* queueDeployment();

      yield* TestClock.adjust("10 minutes");
      yield* failStalledJobs;

      assert.strictEqual((yield* latestDeployment).status, "queued");
    }),
  );

  it.effect("tells the owner when the agent was last seen", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      assert.deepStrictEqual(yield* client.agentStatus.get(), {
        lastSeenAt: null,
      });

      yield* TestClock.adjust("1 minute");
      yield* client.agent.claim();

      assert.deepStrictEqual(yield* client.agentStatus.get(), {
        lastSeenAt: "1970-01-01T00:01:00.000Z",
      });
    }),
  );

  const deployTwice = Effect.gen(function* () {
    const client = yield* makeClient;
    const { site, deployment: first } = yield* queueDeployment();
    yield* client.agent.reportResult({
      params: { id: (yield* claimJob).id },
      payload: { status: "succeeded" },
    });
    yield* TestClock.adjust("1 minute");
    const second = yield* client.deployments.create({
      payload: { siteId: site.id },
    });
    yield* client.agent.reportResult({
      params: { id: (yield* claimJob).id },
      payload: { status: "succeeded" },
    });
    return { site, first, second };
  });

  const statusOf = (deploymentId: string) =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const sql = yield* SqlClient.SqlClient;
      const [row] = yield* sql<{ siteId: string }>`
        SELECT siteId FROM deployments WHERE id = ${deploymentId}
      `;
      const all = yield* client.deployments.list({
        query: { siteId: row?.siteId ?? "" },
      });
      const found = all.find((deployment) => deployment.id === deploymentId);
      if (found === undefined) return assert.fail("Expected the deployment");
      return found;
    });

  it.effect(
    "marks a rollback failed when its agent stops sending heartbeats",
    () =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        const { first } = yield* deployTwice;
        yield* client.deployments.rollBack({ params: { id: first.id } });
        yield* claimJob;

        yield* TestClock.adjust("4 minutes");
        yield* failStalledJobs;

        const failed = yield* statusOf(first.id);
        assert.strictEqual(failed.status, "superseded");
        assert.strictEqual(failed.rollbackStatus, "failed");
        assert.strictEqual(failed.rollbackFailureReason, stalledReason);
      }),
  );

  it.effect("rolls back to a superseded deployment without a build", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { site, first, second } = yield* deployTwice;

      const queued = yield* client.deployments.rollBack({
        params: { id: first.id },
      });
      assert.strictEqual(queued.status, "superseded");
      assert.strictEqual(queued.rollbackStatus, "queued");

      const job = yield* claimJob;
      assert.deepStrictEqual(job, {
        type: "rollback",
        id: job.id,
        deploymentId: first.id,
        site: { id: site.id, slug: "garden-journal" },
      });
      assert.strictEqual((yield* statusOf(first.id)).rollbackStatus, "running");

      yield* client.agent.reportResult({
        params: { id: job.id },
        payload: { status: "succeeded" },
      });

      const rolledBack = yield* statusOf(first.id);
      assert.strictEqual(rolledBack.status, "live");
      assert.isNull(rolledBack.rollbackStatus);
      assert.strictEqual((yield* statusOf(second.id)).status, "superseded");
    }),
  );

  it.effect("keeps the current version when a rollback fails", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { first, second } = yield* deployTwice;
      yield* client.deployments.rollBack({ params: { id: first.id } });
      const job = yield* claimJob;

      yield* client.agent.reportResult({
        params: { id: job.id },
        payload: {
          status: "failed",
          step: "healthCheck",
          reason: "The site did not answer on port 3000 within 60 seconds",
        },
      });

      const failed = yield* statusOf(first.id);
      assert.strictEqual(failed.status, "superseded");
      assert.strictEqual(failed.rollbackStatus, "failed");
      assert.strictEqual(
        failed.rollbackFailureReason,
        "The site did not answer on port 3000 within 60 seconds",
      );
      assert.isNull(failed.failureReason);
      assert.strictEqual((yield* statusOf(second.id)).status, "live");

      const again = yield* client.deployments.rollBack({
        params: { id: first.id },
      });
      assert.strictEqual(again.rollbackStatus, "queued");
      assert.isNull(again.rollbackFailureReason);
    }),
  );

  it.effect("refuses rollbacks to deployments whose image was removed", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { site, first } = yield* deployTwice;
      yield* TestClock.adjust("1 minute");
      yield* client.deployments.create({ payload: { siteId: site.id } });
      yield* client.agent.reportResult({
        params: { id: (yield* claimJob).id },
        payload: { status: "succeeded", removedImages: [first.id] },
      });

      assert.strictEqual(
        (yield* statusOf(first.id)).imageRemovedAt,
        "1970-01-01T00:02:00.000Z",
      );
      const error = yield* client.deployments
        .rollBack({ params: { id: first.id } })
        .pipe(Effect.flip);
      assert.strictEqual(error._tag, "CannotRollBack");
    }),
  );

  it.effect("marks the image removed when a rollback finds it gone", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { first } = yield* deployTwice;
      yield* client.deployments.rollBack({ params: { id: first.id } });
      yield* client.agent.reportResult({
        params: { id: (yield* claimJob).id },
        payload: {
          status: "failed",
          step: "start",
          reason: "The image of this deployment was removed.",
          removedImages: [first.id],
        },
      });

      const gone = yield* statusOf(first.id);
      assert.isNotNull(gone.imageRemovedAt);
      assert.strictEqual(gone.rollbackStatus, "failed");
    }),
  );

  it.effect("ignores removed images reported for another site", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { first } = yield* deployTwice;
      const other = yield* queueDeployment("Other site");
      yield* client.agent.reportResult({
        params: { id: (yield* claimJob).id },
        payload: { status: "succeeded", removedImages: [first.id] },
      });

      assert.isNull((yield* statusOf(first.id)).imageRemovedAt);
      assert.strictEqual(other.deployment.status, "queued");
    }),
  );

  it.effect("refuses to roll back to a deployment that is not superseded", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { second } = yield* deployTwice;

      const live = yield* client.deployments
        .rollBack({ params: { id: second.id } })
        .pipe(Effect.flip);
      const missing = yield* client.deployments
        .rollBack({ params: { id: "missing" } })
        .pipe(Effect.flip);

      assert.strictEqual(live._tag, "CannotRollBack");
      assert.strictEqual(missing._tag, "DeploymentNotFound");
    }),
  );

  it.effect("allows one deployment or rollback of a site at a time", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { site, first } = yield* deployTwice;
      yield* client.deployments.rollBack({ params: { id: first.id } });

      const deploy = yield* client.deployments
        .create({ payload: { siteId: site.id } })
        .pipe(Effect.flip);
      const rollBackAgain = yield* client.deployments
        .rollBack({ params: { id: first.id } })
        .pipe(Effect.flip);

      assert.strictEqual(deploy._tag, "DeploymentInProgress");
      assert.strictEqual(rollBackAgain._tag, "DeploymentInProgress");
    }),
  );

  it.effect("refuses a rollback while a deployment is building", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { site, first } = yield* deployTwice;
      yield* client.deployments.create({ payload: { siteId: site.id } });
      yield* claimJob;

      const error = yield* client.deployments
        .rollBack({ params: { id: first.id } })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "DeploymentInProgress");
    }),
  );

  it.effect("does not take step reports for a rollback job", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { first } = yield* deployTwice;
      yield* client.deployments.rollBack({ params: { id: first.id } });
      const job = yield* claimJob;

      const error = yield* client.agent
        .reportStep({
          params: { id: job.id },
          payload: { step: "start", status: "started" },
        })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "JobNotFound");
    }),
  );

  describe("deleting a site", () => {
    it.effect(
      "marks a removal failed when its agent stops sending heartbeats",
      () =>
        Effect.gen(function* () {
          const client = yield* makeClient;
          const { site } = yield* queueDeployment();
          yield* deployLive;
          yield* client.sites.delete({ params: { id: site.id } });
          yield* claimRemoveJob;

          yield* TestClock.adjust("4 minutes");
          yield* failStalledJobs;

          const [listed] = yield* client.sites.list();
          assert.strictEqual(listed?.deletion, "failed");
          assert.strictEqual(listed?.deletionFailure, stalledReason);
        }),
    );

    it.effect("queues a remove job and deletes the site once it succeeds", () =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        const { site } = yield* queueDeployment();
        yield* deployLive;
        yield* client.agent.reportUsage({
          payload: {
            sites: [
              {
                slug: "garden-journal",
                memoryBytes: 1,
                memoryLimitBytes: 2,
              },
            ],
          },
        });

        const deleting = yield* client.sites.delete({
          params: { id: site.id },
        });
        assert.strictEqual(deleting.deletion, "removing");

        const job = yield* claimRemoveJob;
        assert.deepStrictEqual(job, {
          type: "remove",
          id: job.id,
          site: { id: site.id, slug: "garden-journal" },
        });

        yield* client.agent.reportResult({
          params: { id: job.id },
          payload: { status: "succeeded" },
        });

        assert.include(siteLogs.removed, site.id);
        assert.deepStrictEqual(yield* client.sites.list(), []);
        assert.deepStrictEqual(yield* rowCounts, {
          sites: 0,
          deployments: 0,
          steps: 0,
          jobs: 0,
          domains: 0,
          usage: 0,
          previews: 0,
        });
      }),
    );

    it.effect("deletes the site's DNS records before its rows", () =>
      Effect.gen(function* () {
        dns.records.clear();
        dns.failures = 0;
        const client = yield* makeClient;
        const { site } = yield* queueDeployment();
        yield* deployLive;
        assert.deepStrictEqual(
          [...dns.records.keys()],
          ["garden-journal.example.com"],
        );

        yield* client.sites.delete({ params: { id: site.id } });
        const job = yield* claimRemoveJob;
        yield* client.agent.reportResult({
          params: { id: job.id },
          payload: { status: "succeeded" },
        });

        assert.strictEqual(dns.records.size, 0);
        assert.deepStrictEqual(yield* client.sites.list(), []);
      }),
    );

    it.effect(
      "keeps the site when a DNS record cannot be deleted, until deleted again",
      () =>
        Effect.gen(function* () {
          dns.records.clear();
          dns.failures = 0;
          const client = yield* makeClient;
          const { site } = yield* queueDeployment();
          yield* deployLive;
          yield* client.sites.delete({ params: { id: site.id } });
          const first = yield* claimRemoveJob;

          dns.failures = 1;
          yield* client.agent.reportResult({
            params: { id: first.id },
            payload: { status: "succeeded" },
          });

          const [failed] = yield* client.sites.list();
          assert.strictEqual(failed?.deletion, "failed");
          assert.strictEqual(
            failed?.deletionFailure,
            "The DNS record of garden-journal.example.com could not be deleted: Cloudflare did not answer.",
          );
          assert.deepStrictEqual(yield* client.agent.claim(), { job: null });

          yield* client.sites.delete({ params: { id: site.id } });
          const second = yield* claimRemoveJob;
          yield* client.agent.reportResult({
            params: { id: second.id },
            payload: { status: "succeeded" },
          });

          assert.strictEqual(dns.records.size, 0);
          assert.deepStrictEqual(yield* client.sites.list(), []);
        }),
    );

    it.effect("keeps the site and the reason when removal fails", () =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        const { site } = yield* queueDeployment();
        yield* deployLive;
        yield* client.sites.delete({ params: { id: site.id } });
        const job = yield* claimRemoveJob;

        yield* client.agent.reportResult({
          params: { id: job.id },
          payload: { status: "failed", reason: "docker rm exited with code 1" },
        });

        assert.notInclude(siteLogs.removed, site.id);
        const [failed] = yield* client.sites.list();
        assert.strictEqual(failed?.deletion, "failed");
        assert.strictEqual(
          failed?.deletionFailure,
          "docker rm exited with code 1",
        );
      }),
    );

    it.effect(
      "queues the removal again when a failed deletion is retried",
      () =>
        Effect.gen(function* () {
          const client = yield* makeClient;
          const { site } = yield* queueDeployment();
          yield* deployLive;
          yield* client.sites.delete({ params: { id: site.id } });
          const first = yield* claimRemoveJob;
          yield* client.agent.reportResult({
            params: { id: first.id },
            payload: { status: "failed", reason: "Caddy refused the routes" },
          });

          const retried = yield* client.sites.delete({
            params: { id: site.id },
          });
          assert.strictEqual(retried.deletion, "removing");
          assert.isNull(retried.deletionFailure);

          const second = yield* claimRemoveJob;
          assert.notStrictEqual(second.id, first.id);
          yield* client.agent.reportResult({
            params: { id: second.id },
            payload: { status: "succeeded" },
          });
          assert.deepStrictEqual(yield* client.sites.list(), []);
        }),
    );

    it.effect("queues one removal when the owner deletes twice", () =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        const { site } = yield* queueDeployment();
        yield* deployLive;

        yield* client.sites.delete({ params: { id: site.id } });
        const again = yield* client.sites.delete({ params: { id: site.id } });

        assert.strictEqual(again.deletion, "removing");
        yield* claimRemoveJob;
        assert.deepStrictEqual(yield* client.agent.claim(), { job: null });
      }),
    );

    it.effect("refuses while a deployment is queued", () =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        const { site } = yield* queueDeployment();

        const error = yield* client.sites
          .delete({ params: { id: site.id } })
          .pipe(Effect.flip);

        assert.strictEqual(error._tag, "DeploymentInProgress");
        const [unchanged] = yield* client.sites.list();
        assert.isNull(unchanged?.deletion);
      }),
    );

    it.effect("refuses to deploy a site that is being deleted", () =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        const { site } = yield* queueDeployment();
        yield* deployLive;
        yield* client.sites.delete({ params: { id: site.id } });

        const error = yield* client.deployments
          .create({ payload: { siteId: site.id } })
          .pipe(Effect.flip);

        assert.strictEqual(error._tag, "SiteBeingDeleted");
      }),
    );

    it.effect("accepts no step reports for a remove job", () =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        const { site } = yield* queueDeployment();
        yield* deployLive;
        yield* client.sites.delete({ params: { id: site.id } });
        const job = yield* claimRemoveJob;

        const error = yield* client.agent
          .reportStep({
            params: { id: job.id },
            payload: { step: "clone", status: "started" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(error._tag, "JobNotFound");
      }),
    );
  });
});
