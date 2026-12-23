import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/http";
import { SqlClient } from "effect/sql";
import { Authenticator, AuthMiddleware } from "../../auth/auth.middleware.ts";
import type { Caller } from "../../auth/caller.ts";
import { testDatabaseLayer } from "../../database/test-database.ts";
import { LogRoutes, type LogSide, LogStreams } from "./logs.routes.ts";

const building = "6f1c2d4e-0a3b-4c5d-8e9f-0123456789ab";
const live = "7a2b3c4d-1e2f-4a5b-9c8d-0123456789ab";
const origin = "https://dash.example.com";

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO sites (id, name, slug, createdAt) VALUES ('s1', 'Notes', 'notes', '2026-12-23T00:00:00Z')`;
  for (const [id, status] of [
    [building, "building"],
    [live, "live"],
  ] as const) {
    yield* sql`INSERT INTO deployments (id, siteId, branch, status, createdAt) VALUES (${id}, 's1', 'main', ${status}, '2026-12-23T00:00:00Z')`;
  }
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
    const opened: Array<{ id: string; side: LogSide }> = [];
    const logStreams = Layer.succeed(
      LogStreams,
      LogStreams.of({
        connect: (id, side) =>
          Effect.sync(() => {
            opened.push({ id, side });
            return HttpServerResponse.text("connected");
          }),
      }),
    );
    const authenticator = Layer.succeed(
      Authenticator,
      Authenticator.of({
        authenticate: () =>
          Effect.succeed(Option.fromNullishOr(callers[options.caller ?? ""])),
      }),
    );
    const { handler, dispose } = HttpRouter.toWebHandler(
      Layer.mergeAll(
        LogRoutes,
        AuthMiddleware.pipe(Layer.provide(authenticator)),
        Layer.effectDiscard(seed),
      ).pipe(
        Layer.provide(logStreams),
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
    return { status: response.status, opened };
  });

describe("log routes", () => {
  it.effect("opens the log for the owner on the dashboard", () =>
    Effect.gen(function* () {
      const { status, opened } = yield* call(
        `/api/deployments/${building}/logs?after=12`,
        { caller: "owner", headers: { origin } },
      );
      assert.strictEqual(status, 200);
      assert.deepStrictEqual(opened, [
        { id: building, side: { _tag: "Viewer", after: 12 } },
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
        const { status, opened } = yield* call(
          `/api/deployments/${building}/logs`,
          { caller: "owner", headers },
        );
        assert.strictEqual(status, 403);
        assert.lengthOf(opened, 0);
      }
    }),
  );

  it.effect("refuses callers who are not the owner", () =>
    Effect.gen(function* () {
      for (const caller of ["agent", "nobody"]) {
        const { status } = yield* call(`/api/deployments/${building}/logs`, {
          caller,
          headers: { origin },
        });
        assert.strictEqual(status, 403);
      }
    }),
  );

  it.effect("needs a WebSocket", () =>
    Effect.gen(function* () {
      const { status } = yield* call(`/api/deployments/${building}/logs`, {
        caller: "owner",
        headers: { origin, upgrade: "" },
      });
      assert.strictEqual(status, 426);
    }),
  );

  it.effect("returns 404 for an unknown deployment", () =>
    Effect.gen(function* () {
      const { status } = yield* call(
        "/api/deployments/00000000-0000-4000-8000-000000000000/logs",
        { caller: "owner", headers: { origin } },
      );
      assert.strictEqual(status, 404);
    }),
  );

  it.effect("lets the agent write to a deployment that is building", () =>
    Effect.gen(function* () {
      const { status, opened } = yield* call(
        `/api/agent/deployments/${building}/logs`,
        { caller: "agent" },
      );
      assert.strictEqual(status, 200);
      assert.deepStrictEqual(opened, [
        { id: building, side: { _tag: "Agent" } },
      ]);
    }),
  );

  it.effect("refuses the agent once the deployment has finished", () =>
    Effect.gen(function* () {
      const { status } = yield* call(`/api/agent/deployments/${live}/logs`, {
        caller: "agent",
      });
      assert.strictEqual(status, 409);
    }),
  );

  it.effect("refuses the owner on the agent's path", () =>
    Effect.gen(function* () {
      const { status } = yield* call(
        `/api/agent/deployments/${building}/logs`,
        { caller: "owner", headers: { origin } },
      );
      assert.strictEqual(status, 403);
    }),
  );
});
