import { request } from "node:http";
import { Context, Data, Effect, Layer } from "effect";
import { AgentSettings } from "./settings.ts";

export class CaddyError extends Data.TaggedError("CaddyError")<{
  readonly message: string;
}> {}

export interface SiteRoute {
  readonly hostnames: ReadonlyArray<string>;
  readonly port: number;
}

// The one HTTP server in Caddy's config that the agent owns.
export const serverName = "dp";

const responseLimit = 4 * 1024 * 1024;

// Talks to Caddy's admin API over its unix socket.
export class Caddy extends Context.Service<
  Caddy,
  {
    readonly config: Effect.Effect<unknown, CaddyError>;
    load(config: unknown): Effect.Effect<void, CaddyError>;
  }
>()("agent/Caddy") {
  static readonly layer = Layer.effect(
    Caddy,
    Effect.gen(function* () {
      const settings = yield* AgentSettings;
      const call = (method: "GET" | "POST", path: string, body?: string) =>
        Effect.callback<string, CaddyError>((resume) => {
          const fail = (message: string) =>
            resume(
              Effect.fail(
                new CaddyError({
                  message: `Caddy's admin API ${method} ${path}: ${message}`,
                }),
              ),
            );
          const req = request(
            {
              socketPath: settings.caddyAdminSocket,
              path,
              method,
              // Over a unix socket, Caddy accepts only an empty Host or a
              // loopback address.
              headers: {
                host: "127.0.0.1",
                ...(body === undefined
                  ? {}
                  : { "content-type": "application/json" }),
              },
              timeout: 30_000,
            },
            (res) => {
              let text = "";
              res.setEncoding("utf8");
              res.on("data", (chunk: string) => {
                text += chunk;
                if (text.length > responseLimit) {
                  res.destroy();
                  fail("the response is too large");
                }
              });
              res.on("end", () => {
                if (res.statusCode === 200) {
                  resume(Effect.succeed(text));
                } else {
                  fail(
                    `status ${res.statusCode}: ${text.trim().slice(0, 500)}`,
                  );
                }
              });
            },
          );
          req.on("timeout", () => req.destroy(new Error("timed out")));
          req.on("error", (error) => fail(error.message));
          req.end(body);
          return Effect.sync(() => req.destroy());
        });

      return Caddy.of({
        config: call("GET", "/config/").pipe(
          Effect.flatMap((text) =>
            Effect.try({
              try: () => JSON.parse(text) as unknown,
              catch: () =>
                new CaddyError({ message: "Caddy returned invalid JSON" }),
            }),
          ),
        ),
        load: (config) =>
          call("POST", "/load", JSON.stringify(config)).pipe(Effect.asVoid),
      });
    }),
  );
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const routeFor = (site: SiteRoute) => ({
  match: [{ host: [...site.hostnames] }],
  handle: [
    {
      handler: "reverse_proxy",
      upstreams: [{ dial: `127.0.0.1:${site.port}` }],
    },
  ],
  terminal: true,
});

const siteServer = (sites: ReadonlyArray<SiteRoute>) =>
  sites.length === 0
    ? undefined
    : { listen: [":443"], routes: sites.map(routeFor) };

// Replaces the agent's server and keeps the rest of the config, such as the
// admin socket. Caddy gets each hostname's certificate because the server
// listens on 443.
export const withSiteRoutes = (
  config: unknown,
  sites: ReadonlyArray<SiteRoute>,
): Record<string, unknown> => {
  const root = isObject(config) ? config : {};
  const apps = isObject(root.apps) ? root.apps : {};
  const http = isObject(apps.http) ? apps.http : {};
  const { [serverName]: _, ...otherServers } = isObject(http.servers)
    ? http.servers
    : {};
  const server = siteServer(sites);
  const servers = server
    ? { ...otherServers, [serverName]: server }
    : otherServers;
  return { ...root, apps: { ...apps, http: { ...http, servers } } };
};

export const hasSiteRoutes = (
  config: unknown,
  sites: ReadonlyArray<SiteRoute>,
) => {
  const root = isObject(config) ? config : {};
  const apps = isObject(root.apps) ? root.apps : {};
  const http = isObject(apps.http) ? apps.http : {};
  const servers = isObject(http.servers) ? http.servers : {};
  return canonical(servers[serverName]) === canonical(siteServer(sites));
};

// Caddy returns objects with their keys sorted, so key order is ignored.
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
};
