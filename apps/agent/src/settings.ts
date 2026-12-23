import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Context, Data, Effect, Layer, Option, Redacted } from "effect";

export class InvalidSettings extends Data.TaggedError("InvalidSettings")<{
  readonly message: string;
}> {}

export interface BuildLimits {
  readonly cpus: number;
  readonly memory: string;
}

export class AgentSettings extends Context.Service<
  AgentSettings,
  {
    readonly dashboardUrl: URL;
    // Sites share the dashboard's zone: dash.example.com serves the dashboard
    // and garden-journal.example.com a site.
    readonly siteDomain: string;
    readonly accessClientId: Redacted.Redacted<string>;
    readonly accessClientSecret: Redacted.Redacted<string>;
    readonly githubToken: Option.Option<Redacted.Redacted<string>>;
    readonly workDirectory: string;
    readonly buildLimits: BuildLimits;
    readonly caddyAdminSocket: string;
    // How many images of earlier deployments each site keeps for rollback.
    readonly rollbackImages: number;
  }
>()("agent/AgentSettings") {
  // Secrets come from systemd's LoadCredential, never from the environment,
  // so the commands the agent starts cannot inherit them.
  static readonly layer = Layer.effect(
    AgentSettings,
    Effect.gen(function* () {
      const env = process.env;
      const dashboardUrl = yield* parseDashboardUrl(env.DASHBOARD_URL);
      const credentials = env.CREDENTIALS_DIRECTORY;
      if (!credentials) {
        return yield* new InvalidSettings({
          message:
            "CREDENTIALS_DIRECTORY is not set. Start the agent with its systemd service.",
        });
      }
      const readCredential = (name: string) =>
        Effect.tryPromise({
          try: () => readFile(join(credentials, name), "utf8"),
          catch: () =>
            new InvalidSettings({
              message: `Cannot read the ${name} credential`,
            }),
        }).pipe(Effect.map((value) => value.trim()));

      const accessClientId = yield* readCredential("access-client-id");
      const accessClientSecret = yield* readCredential("access-client-secret");
      if (!accessClientId || !accessClientSecret) {
        return yield* new InvalidSettings({
          message: "The Access client ID and secret must not be empty",
        });
      }
      const githubToken = yield* readCredential("github-token").pipe(
        Effect.orElseSucceed(() => ""),
      );

      return AgentSettings.of({
        dashboardUrl,
        siteDomain: siteDomainOf(dashboardUrl),
        accessClientId: Redacted.make(accessClientId),
        accessClientSecret: Redacted.make(accessClientSecret),
        githubToken: githubToken
          ? Option.some(Redacted.make(githubToken))
          : Option.none(),
        workDirectory: env.STATE_DIRECTORY ?? process.cwd(),
        buildLimits: yield* parseBuildLimits(env.BUILD_CPUS, env.BUILD_MEMORY),
        caddyAdminSocket: env.CADDY_ADMIN_SOCKET || "/run/caddy/admin.sock",
        rollbackImages: yield* parseRollbackImages(
          env.ROLLBACK_IMAGES || undefined,
        ),
      });
    }),
  );
}

export const siteDomainOf = (dashboardUrl: URL) => {
  const hostname = dashboardUrl.hostname;
  const dot = hostname.indexOf(".");
  return dot === -1 ? hostname : hostname.slice(dot + 1);
};

const parseDashboardUrl = (value: string | undefined) => {
  const url = URL.canParse(value ?? "") ? new URL(value ?? "") : undefined;
  return url?.protocol === "https:"
    ? Effect.succeed(url)
    : Effect.fail(
        new InvalidSettings({
          message: "DASHBOARD_URL must be the dashboard's https:// address",
        }),
      );
};

export const parseBuildLimits = (
  cpus = "1",
  memory = "2g",
): Effect.Effect<BuildLimits, InvalidSettings> => {
  const cpuCount = Number(cpus);
  if (!Number.isFinite(cpuCount) || cpuCount <= 0 || cpuCount > 64) {
    return Effect.fail(
      new InvalidSettings({ message: "BUILD_CPUS must be a number above 0" }),
    );
  }
  if (!/^[1-9][0-9]*[mg]$/.test(memory)) {
    return Effect.fail(
      new InvalidSettings({
        message: "BUILD_MEMORY must be a size such as 2g or 1536m",
      }),
    );
  }
  return Effect.succeed({ cpus: cpuCount, memory });
};

export const defaultRollbackImages = 2;

export const parseRollbackImages = (
  value = String(defaultRollbackImages),
): Effect.Effect<number, InvalidSettings> => {
  const count = Number(value);
  return Number.isInteger(count) && count >= 0 && count <= 20
    ? Effect.succeed(count)
    : Effect.fail(
        new InvalidSettings({
          message: "ROLLBACK_IMAGES must be a whole number from 0 to 20",
        }),
      );
};
