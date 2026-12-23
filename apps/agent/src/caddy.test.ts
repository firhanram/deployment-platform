import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option, Redacted } from "effect";
import { Caddy } from "./caddy.ts";
import { AgentSettings } from "./settings.ts";

interface Received {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly host: string | undefined;
  readonly body: string;
}

// A stand-in for Caddy's admin API on a unix socket.
const fakeAdmin = (respond: (request: Received) => [number, string]) =>
  Effect.gen(function* () {
    const directory = yield* Effect.promise(() =>
      mkdtemp(join(tmpdir(), "dp-caddy-")),
    );
    const socket = join(directory, "admin.sock");
    const received: Array<Received> = [];
    const server = createServer((req: IncomingMessage, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const request = {
          method: req.method,
          url: req.url,
          host: req.headers.host,
          body,
        };
        received.push(request);
        const [status, text] = respond(request);
        res.writeHead(status).end(text);
      });
    });
    yield* Effect.promise(
      () => new Promise<void>((resolve) => server.listen(socket, resolve)),
    );
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        await new Promise((resolve) => server.close(resolve));
        await rm(directory, { recursive: true, force: true });
      }),
    );
    const layer = Caddy.layer.pipe(
      Layer.provide(
        Layer.succeed(
          AgentSettings,
          AgentSettings.of({
            dashboardUrl: new URL("https://dash.example.com"),
            siteDomain: "example.com",
            accessClientId: Redacted.make("id"),
            accessClientSecret: Redacted.make("secret"),
            githubToken: Option.none(),
            workDirectory: directory,
            buildLimits: { cpus: 1, memory: "2g" },
            caddyAdminSocket: socket,
            rollbackImages: 2,
          }),
        ),
      ),
    );
    return { layer, received };
  });

describe("Caddy", () => {
  it.live("reads and loads the config over the admin socket", () =>
    Effect.gen(function* () {
      const { layer, received } = yield* fakeAdmin((request) =>
        request.method === "GET"
          ? [200, JSON.stringify({ admin: { listen: "unix//x" } })]
          : [200, ""],
      );
      const config = yield* Effect.gen(function* () {
        const caddy = yield* Caddy;
        const config = yield* caddy.config;
        yield* caddy.load({ apps: {} });
        return config;
      }).pipe(Effect.provide(layer));

      assert.deepStrictEqual(config, { admin: { listen: "unix//x" } });
      assert.deepStrictEqual(received, [
        { method: "GET", url: "/config/", host: "127.0.0.1", body: "" },
        {
          method: "POST",
          url: "/load",
          host: "127.0.0.1",
          body: '{"apps":{}}',
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.live("fails with Caddy's message when it refuses a config", () =>
    Effect.gen(function* () {
      const { layer } = yield* fakeAdmin(() => [
        400,
        '{"error":"loading config: unknown module"}',
      ]);
      const error = yield* Effect.gen(function* () {
        const caddy = yield* Caddy;
        yield* caddy.load({});
      }).pipe(Effect.provide(layer), Effect.flip);

      assert.include(error.message, "status 400");
      assert.include(error.message, "unknown module");
    }).pipe(Effect.scoped),
  );
});
