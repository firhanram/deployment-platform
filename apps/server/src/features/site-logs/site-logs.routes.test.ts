import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { SqlClient } from "effect/sql";
import { Authenticator, AuthMiddleware } from "../../auth/auth.middleware.ts";
import type { Caller } from "../../auth/caller.ts";
import { testDatabaseLayer } from "../../database/test-database.ts";
import { SiteLogRoutes } from "./site-logs.routes.ts";
import {
  FakeSiteLogStreams,
  testSiteLogStreamsLayer,
} from "./test-site-log-streams.ts";

const origin = "https://dash.example.com";

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO sites (id, name, slug, createdAt) VALUES ('s1', 'Notes', 'notes', '2026-12-23T00:00:00Z')`;
  yield* sql`INSERT INTO sites (id, name, slug, createdAt, deletion) VALUES ('s2', 'Old', 'old', '2026-12-23T00:00:00Z', 'removing')`;
});

const callers: Record<string, Caller> = {
  owner: { _tag: "Owner", email: "owner@example.com" },
  agent: { _tag: "Agent" },
};

const call = (
  path: string,
  options: { caller?: string; headers?: Record<string, string> } = {},
) =>
  Effect.gen(function* () {
    const streams = new FakeSiteLogStreams();
    const authenticator = Layer.succeed(
      Authenticator,
      Authenticator.of({
        authenticate: () =>
          Effect.succeed(Option.fromNullishOr(callers[options.caller ?? ""])),
      }),
    );
    const { handler, dispose } = HttpRouter.toWebHandler(
      Layer.mergeAll(
        SiteLogRoutes,
        AuthMiddleware.pipe(Layer.provide(authenticator)),
        Layer.effectDiscard(seed),
      ).pipe(
        Layer.provide(testSiteLogStreamsLayer(streams)),
        Layer.provide(testDatabaseLayer),
        Layer.provide(HttpServer.layerServices),
      ),
      { disableLogger: true },
    );
    const response = yield* Effect.promise(() =>
      handler(
        new Request(`${origin}${path}`, {
          headers: { upgrade: "websocket", ...options.headers },
        }),
        Context.empty(),
      ),
    );
    yield* Effect.promise(dispose);
    return { status: response.status, opened: streams.opened };
  });

describe("site log routes", () => {
  it.effect("opens a site's log for the owner on the dashboard", () =>
    Effect.gen(function* () {
      const { status, opened } = yield* call("/api/sites/s1/logs", {
        caller: "owner",
        headers: { origin },
      });
      assert.strictEqual(status, 200);
      assert.deepStrictEqual(opened, [
        { siteId: "s1", side: { _tag: "Viewer" } },
      ]);
    }),
  );

  it.effect("refuses a browser on another origin", () =>
    Effect.gen(function* () {
      const tries: Array<Record<string, string>> = [
        { origin: "https://evil.example" },
        {},
      ];
      for (const headers of tries) {
        const { status, opened } = yield* call("/api/sites/s1/logs", {
          caller: "owner",
          headers,
        });
        assert.strictEqual(status, 403);
        assert.lengthOf(opened, 0);
      }
    }),
  );

  it.effect("refuses callers who are not the owner", () =>
    Effect.gen(function* () {
      for (const caller of ["agent", "nobody"]) {
        const { status } = yield* call("/api/sites/s1/logs", {
          caller,
          headers: { origin },
        });
        assert.strictEqual(status, 403);
      }
    }),
  );

  it.effect("needs a WebSocket", () =>
    Effect.gen(function* () {
      const { status } = yield* call("/api/sites/s1/logs", {
        caller: "owner",
        headers: { origin, upgrade: "" },
      });
      assert.strictEqual(status, 426);
    }),
  );

  it.effect("returns 404 for an unknown site", () =>
    Effect.gen(function* () {
      const { status } = yield* call("/api/sites/missing/logs", {
        caller: "owner",
        headers: { origin },
      });
      assert.strictEqual(status, 404);
    }),
  );

  it.effect("lets the agent write to a site's log by its slug", () =>
    Effect.gen(function* () {
      const { status, opened } = yield* call("/api/agent/sites/notes/logs", {
        caller: "agent",
      });
      assert.strictEqual(status, 200);
      assert.deepStrictEqual(opened, [
        { siteId: "s1", side: { _tag: "Agent" } },
      ]);
    }),
  );

  it.effect("refuses the agent for a site being deleted or unknown", () =>
    Effect.gen(function* () {
      const deleting = yield* call("/api/agent/sites/old/logs", {
        caller: "agent",
      });
      assert.strictEqual(deleting.status, 409);
      const unknown = yield* call("/api/agent/sites/missing/logs", {
        caller: "agent",
      });
      assert.strictEqual(unknown.status, 404);
    }),
  );

  it.effect("refuses the owner on the agent's path", () =>
    Effect.gen(function* () {
      const { status, opened } = yield* call("/api/agent/sites/notes/logs", {
        caller: "owner",
        headers: { origin },
      });
      assert.strictEqual(status, 403);
      assert.lengthOf(opened, 0);
    }),
  );
});
