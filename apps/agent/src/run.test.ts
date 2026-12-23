import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { firstHostPort, pickPort, SiteProbe } from "./run.ts";

const serve = (status: number) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<Server>((resolve) => {
          const server = createServer((_, res) =>
            res.writeHead(status, { location: "/home" }).end(),
          );
          server.listen(0, "127.0.0.1", () => resolve(server));
        }),
    ),
    (server) =>
      Effect.promise(() => new Promise((resolve) => server.close(resolve))),
  ).pipe(Effect.map((server) => (server.address() as AddressInfo).port));

const isHealthy = (port: number) =>
  Effect.gen(function* () {
    const probe = yield* SiteProbe;
    return yield* probe.isHealthy(port);
  }).pipe(Effect.provide(SiteProbe.layer));

describe("SiteProbe", () => {
  it.live("counts a redirect or a missing page as an answer", () =>
    Effect.gen(function* () {
      for (const status of [200, 302, 404]) {
        const port = yield* serve(status);
        assert.isTrue(yield* isHealthy(port), String(status));
      }
    }).pipe(Effect.scoped),
  );

  it.live("does not count a server error or a closed port", () =>
    Effect.gen(function* () {
      const port = yield* serve(503);
      assert.isFalse(yield* isHealthy(port));
      assert.isFalse(yield* isHealthy(1));
    }).pipe(Effect.scoped),
  );
});

describe("pickPort", () => {
  it("takes the first port no container uses", () => {
    assert.deepStrictEqual(
      pickPort(new Set([firstHostPort, firstHostPort + 2])),
      Option.some(firstHostPort + 1),
    );
  });
});
