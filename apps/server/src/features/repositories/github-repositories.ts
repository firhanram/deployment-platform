import {
  Config,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";
import {
  FetchHttpClient,
  HttpBody,
  HttpClient,
  HttpClientRequest,
} from "effect/http";
import {
  byLastPush,
  type GithubUnavailable,
  githubUnavailable,
  type Repository,
} from "./repository.model.ts";

const api = "https://api.github.com";

const Installation = Schema.Struct({ id: Schema.Number });
const AccessToken = Schema.Struct({ token: Schema.String });
const RepositoryPage = Schema.Struct({
  total_count: Schema.Number,
  repositories: Schema.Array(
    Schema.Struct({
      full_name: Schema.String,
      default_branch: Schema.String,
      private: Schema.Boolean,
      pushed_at: Schema.NullOr(Schema.String),
    }),
  ),
});

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const encodeJson = (value: unknown) =>
  base64Url(new TextEncoder().encode(JSON.stringify(value)));

const importPrivateKey = (pem: string) => {
  if (pem.includes("BEGIN RSA PRIVATE KEY")) {
    return Effect.fail(
      "GITHUB_APP_PRIVATE_KEY is in PKCS#1 format. Convert it with: openssl pkcs8 -topk8 -nocrypt -in key.pem",
    );
  }
  const body = pem
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "")
    .replace(/\\n|\s/g, "");
  return Effect.tryPromise({
    try: () =>
      crypto.subtle.importKey(
        "pkcs8",
        Uint8Array.from(atob(body), (char) => char.charCodeAt(0)),
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["sign"],
      ),
    catch: (cause) => `GITHUB_APP_PRIVATE_KEY could not be read: ${cause}`,
  });
};

// GitHub accepts an app's token for at most ten minutes, and allows for
// clocks that run a little fast.
const signAppToken = (appId: string, key: CryptoKey) =>
  Effect.tryPromise({
    try: async () => {
      const now = Math.floor(Date.now() / 1000);
      const unsigned = `${encodeJson({ alg: "RS256", typ: "JWT" })}.${encodeJson(
        { iat: now - 60, exp: now + 540, iss: appId },
      )}`;
      const signature = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        key,
        new TextEncoder().encode(unsigned),
      );
      return `${unsigned}.${base64Url(new Uint8Array(signature))}`;
    },
    catch: (cause) => `The GitHub App token could not be signed: ${cause}`,
  });

export const makeGithubRepositories = (config: {
  readonly appId: string;
  readonly privateKey: Redacted.Redacted<string>;
}) =>
  Effect.gen(function* () {
    const client = (yield* HttpClient.HttpClient).pipe(
      HttpClient.mapRequest(
        HttpClientRequest.setHeaders({
          accept: "application/vnd.github+json",
          "user-agent": "deployment-platform",
          "x-github-api-version": "2022-11-28",
        }),
      ),
      HttpClient.filterStatusOk,
    );

    const send = <A extends Schema.Top>(
      request: HttpClientRequest.HttpClientRequest,
      schema: A,
    ) =>
      client.execute(request).pipe(
        Effect.flatMap((response) => response.json),
        Effect.flatMap(Schema.decodeUnknownEffect(schema)),
        Effect.timeout(Duration.seconds(10)),
        Effect.mapError(
          (cause) =>
            `GitHub refused ${request.method} ${request.url}: ${cause}`,
        ),
      );

    const listInstallation = Effect.fn("GithubRepositories.listInstallation")(
      function* (appToken: string, installationId: number) {
        const { token } = yield* send(
          HttpClientRequest.post(
            `${api}/app/installations/${installationId}/access_tokens`,
            {
              body: HttpBody.jsonUnsafe({ permissions: { metadata: "read" } }),
            },
          ).pipe(HttpClientRequest.bearerToken(appToken)),
          AccessToken,
        );
        const repositories: Array<Repository> = [];
        for (let page = 1; ; page++) {
          const result = yield* send(
            HttpClientRequest.get(`${api}/installation/repositories`, {
              urlParams: { per_page: "100", page: String(page) },
            }).pipe(HttpClientRequest.bearerToken(token)),
            RepositoryPage,
          );
          for (const repository of result.repositories) {
            repositories.push({
              fullName: repository.full_name,
              defaultBranch: repository.default_branch,
              private: repository.private,
              pushedAt: repository.pushed_at,
            });
          }
          if (
            result.repositories.length === 0 ||
            repositories.length >= result.total_count
          ) {
            return repositories;
          }
        }
      },
    );

    const list = Effect.gen(function* () {
      const key = yield* importPrivateKey(Redacted.value(config.privateKey));
      const appToken = yield* signAppToken(config.appId, key);
      const installations = yield* send(
        HttpClientRequest.get(`${api}/app/installations`).pipe(
          HttpClientRequest.bearerToken(appToken),
        ),
        Schema.Array(Installation),
      );
      const lists = yield* Effect.forEach(installations, (installation) =>
        listInstallation(appToken, installation.id),
      );
      return byLastPush(lists.flat());
    }).pipe(
      Effect.tapError((reason) =>
        Effect.logError("Could not list GitHub repositories", reason),
      ),
      Effect.mapError(() => githubUnavailable),
    );

    return { list };
  });

const day = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) =>
  new Date(Date.now() - days * day).toISOString();

// Local development has no GitHub App, so it lists a fixed set to choose from.
export const localRepositories = (): ReadonlyArray<Repository> => [
  {
    fullName: "example/garden-journal",
    defaultBranch: "main",
    private: true,
    pushedAt: daysAgo(0.1),
  },
  {
    fullName: "example/recipes",
    defaultBranch: "main",
    private: false,
    pushedAt: daysAgo(1),
  },
  {
    fullName: "example/my-portfolio",
    defaultBranch: "main",
    private: false,
    pushedAt: daysAgo(3),
  },
  {
    fullName: "example/notes",
    defaultBranch: "trunk",
    private: true,
    pushedAt: daysAgo(5),
  },
];

export class GithubRepositories extends Context.Service<
  GithubRepositories,
  {
    readonly list: Effect.Effect<ReadonlyArray<Repository>, GithubUnavailable>;
  }
>()("repositories/GithubRepositories") {
  // Built on the first request, like DnsRecords: the Worker's setup also runs
  // in Node when Alchemy plans a deploy, without its variables.
  static readonly layer = Layer.effect(
    GithubRepositories,
    Effect.gen(function* () {
      const load = yield* Effect.cached(
        Effect.gen(function* () {
          const appId = yield* Config.option(
            Config.NonEmptyString("GITHUB_APP_ID"),
          );
          const privateKey = yield* Config.option(
            Config.NonEmptyString("GITHUB_APP_PRIVATE_KEY").pipe(
              Config.map(Redacted.make),
            ),
          );
          if (Option.isSome(appId) && Option.isSome(privateKey)) {
            return yield* makeGithubRepositories({
              appId: appId.value,
              privateKey: privateKey.value,
            });
          }
          const devEmail = yield* Config.option(
            Config.String("ACCESS_DEV_EMAIL"),
          );
          if (Option.isSome(devEmail)) {
            return { list: Effect.sync(localRepositories) };
          }
          return {
            list: Effect.logError(
              "Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY to list repositories",
            ).pipe(Effect.andThen(Effect.fail(githubUnavailable))),
          };
        }).pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie),
      );
      return GithubRepositories.of({
        list: Effect.flatMap(load, (source) => source.list),
      });
    }),
  );
}
