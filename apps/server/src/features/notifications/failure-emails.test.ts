import { assert, describe, it, layer } from "@effect/vitest";
import { ConfigProvider, Effect, Layer } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiTest } from "effect/http-api";
import { TestClock } from "effect/testing";
import { Api } from "../../api.ts";
import { allowEveryCallerLayer } from "../../auth/test-callers.ts";
import { testDatabaseLayer } from "../../database/test-database.ts";
import { AgentHandlers } from "../agent/agent.handlers.ts";
import { AgentRepository } from "../agent/agent.repository.ts";
import { AgentService, stalledReason } from "../agent/agent.service.ts";
import { DeploymentsHandlers } from "../deployments/deployments.handlers.ts";
import { DeploymentsRepository } from "../deployments/deployments.repository.ts";
import { DeploymentsService } from "../deployments/deployments.service.ts";
import { testDomainsLayer } from "../domains/test-dns-records.ts";
import { testSiteLogStreamsLayer } from "../site-logs/test-site-log-streams.ts";
import { SitesHandlers } from "../sites/sites.handlers.ts";
import { SitesRepository } from "../sites/sites.repository.ts";
import { SitesService } from "../sites/sites.service.ts";
import { UsageRepository } from "../usage/usage.repository.ts";
import { type Email, EmailNotSent, EmailSender } from "./email-sender.ts";
import { type FailedDeployment, failureEmail } from "./failure-email.ts";
import { FailureEmailsRepository } from "./failure-emails.repository.ts";
import { FailureEmails, maxAttempts } from "./failure-emails.service.ts";

class FakeEmailSender {
  readonly sent: Array<Email> = [];
  failures = 0;

  readonly service = EmailSender.of({
    send: (email) =>
      Effect.suspend(() => {
        if (this.failures > 0) {
          this.failures--;
          return Effect.fail(
            new EmailNotSent({
              message: "E_RATE_LIMIT_EXCEEDED: Too many requests",
            }),
          );
        }
        this.sent.push(email);
        return Effect.void;
      }),
  });
}

const sender = new FakeEmailSender();

const TestLayer = Layer.mergeAll(
  SitesHandlers.pipe(
    Layer.provide(SitesService.layer),
    Layer.provide(SitesRepository.layer),
  ),
  DeploymentsHandlers.pipe(
    Layer.provide(DeploymentsService.layer),
    Layer.provide(DeploymentsRepository.layer),
  ),
  AgentHandlers.pipe(
    Layer.provideMerge(AgentService.layer),
    Layer.provide([AgentRepository.layer, UsageRepository.layer]),
  ),
  FailureEmails.layer.pipe(
    Layer.provide(FailureEmailsRepository.layer),
    // Each test builds its layer, so each starts with no sent email.
    Layer.provide(
      Layer.sync(EmailSender, () => {
        sender.sent.length = 0;
        sender.failures = 0;
        return sender.service;
      }),
    ),
  ),
).pipe(
  Layer.provide([testDomainsLayer(), testSiteLogStreamsLayer()]),
  Layer.provideMerge(testDatabaseLayer),
  Layer.merge(HttpServer.layerServices),
  Layer.provideMerge(allowEveryCallerLayer),
);

const makeClient = HttpApiTest.groups(Api, ["sites", "deployments", "agent"]);

const configured = {
  NOTIFICATION_FROM: "deployments@notify.example.com",
  OWNER_EMAIL: "owner@example.com",
  DASHBOARD_HOSTNAME: "dash.example.com",
};

const sendPending = (config: Record<string, string> = configured) =>
  FailureEmails.use((emails) => emails.sendPending).pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(config))),
  );

const sha = "9edba12c0ffee0ddba11ad5eed5ca1ab1e5e7a0b";

const startDeployment = Effect.gen(function* () {
  const client = yield* makeClient;
  const site = yield* client.sites.create({
    payload: {
      name: "Garden Journal",
      repository: "example/garden-journal",
      productionBranch: "main",
    },
  });
  const deployment = yield* client.deployments.create({
    payload: { siteId: site.id },
  });
  const { job } = yield* client.agent.claim();
  if (job === null) return assert.fail("Expected a job");
  return { site, deployment, job };
});

// Starts a deployment and reports that its build failed after cloning.
const failBuild = Effect.gen(function* () {
  const client = yield* makeClient;
  const started = yield* startDeployment;
  const params = { id: started.job.id };
  yield* client.agent.reportStep({
    params,
    payload: { step: "clone", status: "started" },
  });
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
  yield* client.agent.reportResult({
    params,
    payload: {
      status: "failed",
      step: "build",
      reason: "npm run build exited with code 1.",
    },
  });
  return started;
});

const latestDeployment = Effect.gen(function* () {
  const client = yield* makeClient;
  const [deployment] = yield* client.deployments.latest();
  if (deployment === undefined) return assert.fail("Expected a deployment");
  return deployment;
});

layer(TestLayer, { buildPerTest: true })("failure emails", (it) => {
  it.effect("emails the owner when a deployment fails", () =>
    Effect.gen(function* () {
      const { deployment } = yield* failBuild;

      yield* sendPending();

      const url = `https://dash.example.com/sites/garden-journal/deployments/${deployment.id}`;
      const [email] = sender.sent;
      assert.strictEqual(sender.sent.length, 1);
      assert.deepStrictEqual(
        { ...email, html: undefined },
        {
          from: "deployments@notify.example.com",
          to: "owner@example.com",
          subject: "Build failed: Garden Journal",
          text: [
            "Garden Journal was not deployed. Build failed.",
            "",
            "npm run build exited with code 1.",
            "The site is not online yet.",
            "",
            "Branch: main",
            "Commit: 9edba12 Listen on localhost by default",
            "",
            "Read the log on the deployment's page:",
            url,
            "",
          ].join("\n"),
          html: undefined,
        },
      );
      assert.include(email?.html, "<h1");
      assert.include(email?.html, "Build failed</h1>");
      assert.include(email?.html, "npm run build exited with code 1.");
      assert.include(email?.html, "Listen on localhost by default");
      assert.include(email?.html, `<a href="${url}"`);
    }),
  );

  it.effect("sends one email however often the failure is reported", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { job } = yield* failBuild;

      const repeated = yield* client.agent
        .reportResult({
          params: { id: job.id },
          payload: { status: "failed", step: "build", reason: "Again." },
        })
        .pipe(Effect.flip);
      assert.strictEqual(repeated._tag, "JobNotFound");
      yield* sendPending();
      yield* sendPending();

      assert.strictEqual(sender.sent.length, 1);
    }),
  );

  it.effect("emails a deployment whose agent stopped responding", () =>
    Effect.gen(function* () {
      yield* startDeployment;

      yield* TestClock.adjust("4 minutes");
      yield* AgentService.use((agent) => agent.failStalledJobs);
      yield* sendPending();

      assert.strictEqual(sender.sent.length, 1);
      assert.strictEqual(
        sender.sent[0]?.subject,
        "Clone failed: Garden Journal",
      );
      assert.include(sender.sent[0]?.text, stalledReason);
    }),
  );

  it.effect("sends nothing when a deployment goes live", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { job } = yield* startDeployment;
      yield* client.agent.reportResult({
        params: { id: job.id },
        payload: { status: "succeeded" },
      });

      yield* sendPending();

      assert.deepStrictEqual(sender.sent, []);
    }),
  );

  it.effect("says the previous version is still online", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { site, job } = yield* startDeployment;
      yield* client.agent.reportResult({
        params: { id: job.id },
        payload: { status: "succeeded" },
      });
      yield* client.deployments.create({ payload: { siteId: site.id } });
      const { job: second } = yield* client.agent.claim();
      if (second === null) return assert.fail("Expected a job");
      yield* client.agent.reportResult({
        params: { id: second.id },
        payload: { status: "failed", step: "clone", reason: "No access." },
      });

      yield* sendPending();

      assert.include(
        sender.sent[0]?.text,
        "No access.\nThe previous version is still online.",
      );
    }),
  );

  it.effect("tries again on the next run when sending fails", () =>
    Effect.gen(function* () {
      yield* failBuild;
      sender.failures = 1;

      yield* sendPending();
      assert.deepStrictEqual(sender.sent, []);
      const failed = yield* latestDeployment;
      assert.strictEqual(failed.status, "failed");
      assert.strictEqual(
        failed.failureReason,
        "npm run build exited with code 1.",
      );

      yield* sendPending();
      assert.strictEqual(sender.sent.length, 1);
    }),
  );

  it.effect(`gives up after ${maxAttempts} attempts`, () =>
    Effect.gen(function* () {
      yield* failBuild;
      sender.failures = maxAttempts;

      for (let run = 0; run < maxAttempts + 1; run++) yield* sendPending();

      assert.deepStrictEqual(sender.sent, []);
      assert.strictEqual((yield* latestDeployment).status, "failed");
    }),
  );

  it.effect("sends nothing, now or later, without a sender address", () =>
    Effect.gen(function* () {
      yield* failBuild;

      yield* sendPending({ ...configured, NOTIFICATION_FROM: "" });
      yield* sendPending();

      assert.deepStrictEqual(sender.sent, []);
      assert.strictEqual((yield* latestDeployment).status, "failed");
    }),
  );
});

describe("failureEmail", () => {
  const deployment: FailedDeployment = {
    id: "dep-1",
    site: { name: "Garden Journal", slug: "garden-journal" },
    branch: "main",
    commit: "",
    commitMessage: "",
    failedStep: "clone",
    failureReason: "Git exited with code 128.",
    online: "none",
  };

  it("leaves out the commit before the repository is cloned", () => {
    const email = failureEmail(deployment, "dash.example.com");
    assert.notInclude(email.text, "Commit:");
    assert.include(email.text, "Branch: main");
  });

  it("says the deployment failed when no step is known", () => {
    const email = failureEmail(
      { ...deployment, failedStep: null },
      "dash.example.com",
    );
    assert.strictEqual(email.subject, "Deployment failed: Garden Journal");
  });

  it("escapes the site's name and the reason in HTML", () => {
    const email = failureEmail(
      {
        ...deployment,
        site: { name: "Tom & Jerry", slug: "tom-jerry" },
        failureReason: "<script>alert(1)</script>",
      },
      "dash.example.com",
    );
    assert.include(email.html, "Tom &amp; Jerry");
    assert.include(email.html, "&lt;script&gt;alert(1)&lt;/script&gt;");
    assert.notInclude(email.html, "<script>");
  });

  it("says whether visitors still see the previous version", () => {
    const previous = failureEmail(
      { ...deployment, online: "previous" },
      "dash.example.com",
    );
    assert.include(previous.text, "The previous version is still online.");
    assert.include(previous.html, "The previous version is still online.");

    const newer = failureEmail(
      { ...deployment, online: "newer" },
      "dash.example.com",
    );
    assert.notInclude(newer.text, "online");
  });

  it("names the step that failed", () => {
    const email = failureEmail(
      { ...deployment, failedStep: "healthCheck" },
      "dash.example.com",
    );
    assert.match(
      email.html,
      />Step<\/td>\n<td[^>]*><span[^>]*>Health check<\/span>/,
    );
  });

  it("keeps the subject on one line", () => {
    const email = failureEmail(
      { ...deployment, site: { name: "Garden\r\nBcc: x", slug: "garden" } },
      "dash.example.com",
    );
    assert.strictEqual(email.subject, "Clone failed: Garden Bcc: x");
  });
});
