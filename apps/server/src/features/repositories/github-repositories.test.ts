import { assert, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer, Redacted } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import {
  GithubRepositories,
  makeGithubRepositories,
} from "./github-repositories.ts";

const generatePem = Effect.promise(async () => {
  const keys = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const der = new Uint8Array(
    (await crypto.subtle.exportKey("pkcs8", keys.privateKey)) as ArrayBuffer,
  );
  const body = btoa(String.fromCharCode(...der));
  return {
    publicKey: keys.publicKey,
    pem: `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`,
  };
});

const repository = (name: string, pushedAt: string | null) => ({
  full_name: `example/${name}`,
  default_branch: "main",
  private: name === "notes",
  pushed_at: pushedAt,
});

// Two pages of one repository each, so the client has to follow them.
const fakeGithub = (seen: Array<{ url: string; authorization: string }>) =>
  HttpClient.make((request, url) => {
    const authorization = request.headers.authorization ?? "";
    seen.push({ url: `${request.method} ${url.pathname}`, authorization });
    const json = (body: unknown, status = 200) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify(body), { status }),
        ),
      );
    if (url.pathname === "/app/installations") return json([{ id: 7 }]);
    if (url.pathname === "/app/installations/7/access_tokens") {
      return json({ token: "installation-token" }, 201);
    }
    if (url.pathname === "/installation/repositories") {
      return url.searchParams.get("page") === "1"
        ? json({
            total_count: 2,
            repositories: [repository("notes", "2026-01-01T00:00:00Z")],
          })
        : json({
            total_count: 2,
            repositories: [repository("recipes", "2026-02-01T00:00:00Z")],
          });
    }
    return json({ message: "Not Found" }, 404);
  });

it.effect("lists every page of repositories, most recently pushed first", () =>
  Effect.gen(function* () {
    const { pem, publicKey } = yield* generatePem;
    const seen: Array<{ url: string; authorization: string }> = [];
    const github = yield* makeGithubRepositories({
      appId: "123",
      // As written on one line in .env, with \n for each line break.
      privateKey: Redacted.make(pem.replace(/\n/g, "\\n")),
    }).pipe(Effect.provideService(HttpClient.HttpClient, fakeGithub(seen)));

    const repositories = yield* github.list;

    assert.deepStrictEqual(
      repositories.map((repo) => repo.fullName),
      ["example/recipes", "example/notes"],
    );
    assert.strictEqual(repositories[1]?.private, true);
    assert.strictEqual(
      seen.find((call) => call.url === "GET /installation/repositories")
        ?.authorization,
      "Bearer installation-token",
    );

    const appToken = seen[0]?.authorization.replace("Bearer ", "") ?? "";
    const [header, payload, signature] = appToken.split(".");
    const decode = (part = "") =>
      Uint8Array.from(
        atob(part.replace(/-/g, "+").replace(/_/g, "/")),
        (char) => char.charCodeAt(0),
      );
    const valid = yield* Effect.promise(() =>
      crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        publicKey,
        decode(signature),
        new TextEncoder().encode(`${header}.${payload}`),
      ),
    );
    assert.isTrue(valid);
    assert.strictEqual(
      JSON.parse(new TextDecoder().decode(decode(payload))).iss,
      "123",
    );
  }),
);

it.effect("reports GitHub as unavailable when it refuses", () =>
  Effect.gen(function* () {
    const { pem } = yield* generatePem;
    const refusing = HttpClient.make((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response("{}", { status: 401 }),
        ),
      ),
    );
    const github = yield* makeGithubRepositories({
      appId: "123",
      privateKey: Redacted.make(pem),
    }).pipe(Effect.provideService(HttpClient.HttpClient, refusing));

    const error = yield* Effect.flip(github.list);

    assert.strictEqual(error._tag, "GithubUnavailable");
  }),
);

const listWith = (config: Record<string, string>) =>
  GithubRepositories.use((github) => github.list).pipe(
    Effect.provide(GithubRepositories.layer),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(config))),
  );

it.effect("lists sample repositories in local development", () =>
  Effect.gen(function* () {
    const repositories = yield* listWith({
      ACCESS_DEV_EMAIL: "owner@localhost",
    });

    assert.strictEqual(repositories[0]?.fullName, "example/garden-journal");
  }),
);

it.effect("reports GitHub as unavailable before the app is set up", () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(listWith({ GITHUB_APP_ID: "" }));

    assert.strictEqual(error._tag, "GithubUnavailable");
  }),
);

it.effect("refuses a key GitHub issued in PKCS#1 format", () =>
  Effect.gen(function* () {
    const github = yield* makeGithubRepositories({
      appId: "123",
      privateKey: Redacted.make("-----BEGIN RSA PRIVATE KEY-----\nAAAA\n"),
    }).pipe(
      Effect.provide(Layer.succeed(HttpClient.HttpClient, fakeGithub([]))),
    );

    const error = yield* Effect.flip(github.list);

    assert.strictEqual(error._tag, "GithubUnavailable");
  }),
);
