import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Alchemy from "alchemy";
import { Effect } from "effect";
import { HttpBody, HttpClient } from "effect/http";
import Stack from "../alchemy.run.ts";

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  state: Alchemy.localState(),
  stage: "test",
  dev: true,
});

const stack = beforeAll(deploy(Stack), { timeout: 300_000 });
afterAll(destroy(Stack));

const createSite = (url: string, name: string) =>
  HttpClient.post(`${url}/api/sites`, {
    body: HttpBody.jsonUnsafe({
      name,
      repository: "example/garden-journal",
      productionBranch: "main",
    }),
  });

test(
  "creates a site in D1 and lists it",
  Effect.gen(function* () {
    const { url } = yield* stack;

    const created = yield* createSite(url, "Garden Journal");
    expect(created.status).toBe(201);
    const site = yield* created.json;

    const listed = yield* HttpClient.get(`${url}/api/sites`);
    expect(yield* listed.json).toContainEqual(site);
  }),
);

test(
  "creates the site's address with its DNS record",
  Effect.gen(function* () {
    const { url } = yield* stack;

    const site = (yield* (yield* createSite(url, "Address book")).json) as {
      id: string;
    };

    const domains = yield* HttpClient.get(`${url}/api/domains`);
    expect(yield* domains.json).toContainEqual(
      expect.objectContaining({
        siteId: site.id,
        hostname: "address-book.localhost",
        kind: "address",
        status: "ready",
      }),
    );
  }),
);

test(
  "returns 409 for a duplicate slug",
  Effect.gen(function* () {
    const { url } = yield* stack;

    yield* createSite(url, "Recipes");
    const duplicate = yield* createSite(url, "recipes!");

    expect(duplicate.status).toBe(409);
  }),
);

test(
  "returns 400 for a reserved name",
  Effect.gen(function* () {
    const { url } = yield* stack;

    const reserved = yield* createSite(url, "dash");

    expect(reserved.status).toBe(400);
  }),
);

test(
  "queues a deployment in D1 and refuses a second one",
  Effect.gen(function* () {
    const { url } = yield* stack;

    const site = (yield* (yield* createSite(url, "Deploy me")).json) as {
      id: string;
    };
    const deploy = () =>
      HttpClient.post(`${url}/api/deployments`, {
        body: HttpBody.jsonUnsafe({ siteId: site.id }),
      });

    const queued = yield* deploy();
    expect(queued.status).toBe(201);
    const deployment = yield* queued.json;
    expect(deployment).toMatchObject({ status: "queued", branch: "main" });

    expect((yield* deploy()).status).toBe(409);

    const latest = yield* HttpClient.get(`${url}/api/deployments/latest`);
    expect(yield* latest.json).toContainEqual(deployment);
  }),
);

test(
  "serves the web app from the same origin",
  Effect.gen(function* () {
    const { url } = yield* stack;

    for (const path of ["/", "/sites/new"]) {
      const response = yield* HttpClient.get(`${url}${path}`);
      expect(response.status).toBe(200);
      expect(yield* response.text).toContain('<div id="root">');
    }
  }),
);

test(
  "opens a site's log stream for the owner",
  Effect.gen(function* () {
    const { url } = yield* stack;

    const site = (yield* (yield* createSite(url, "Log reader")).json) as {
      id: string;
    };
    const logUrl = new URL(`/api/sites/${site.id}/logs`, url);
    logUrl.protocol = logUrl.protocol === "https:" ? "wss:" : "ws:";

    const first = yield* Effect.promise(
      () =>
        new Promise<unknown>((resolve, reject) => {
          // Node's WebSocket takes headers, and the Worker wants the
          // dashboard's own origin, as a browser would send.
          const ws = new WebSocket(logUrl.href, {
            headers: { origin: new URL(url).origin },
          } as unknown as string[]);
          ws.addEventListener("message", (event) => {
            resolve(JSON.parse(String(event.data)));
            ws.close(1000);
          });
          ws.addEventListener("error", () =>
            reject(new Error("The site log did not open")),
          );
        }),
    );

    // No agent runs in the test, so the stream says so.
    expect(first).toEqual({ type: "agent", connected: false });
  }),
);
