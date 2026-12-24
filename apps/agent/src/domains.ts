import { Resolver } from "node:dns/promises";
import { connect } from "node:tls";
import type { AgentDomain, DomainReport } from "@dp/agent-api";
import { Context, Effect, Layer, Schedule } from "effect";
import { Dashboard } from "./dashboard.ts";
import { LiveSites, type RoutedDomains } from "./live-sites.ts";
import { AgentSettings } from "./settings.ts";

export const domainSyncInterval = "30 seconds";

// Public resolvers, so a record the owner has just created or changed is not
// hidden by the VPS's own DNS cache.
const resolverServers = ["1.1.1.1", "8.8.8.8"];

export class DomainChecks extends Context.Service<
  DomainChecks,
  {
    addresses(hostname: string): Effect.Effect<ReadonlyArray<string>>;
    // Whether Caddy on this VPS serves a valid certificate for the hostname.
    hasCertificate(hostname: string): Effect.Effect<boolean>;
  }
>()("agent/DomainChecks") {
  static readonly layer = Layer.sync(DomainChecks, () => {
    const resolver = new Resolver({ timeout: 5000, tries: 2 });
    resolver.setServers(resolverServers);
    const lookup = (resolve: () => Promise<Array<string>>) =>
      Effect.promise(() => resolve().catch(() => [] as Array<string>));
    return DomainChecks.of({
      addresses: (hostname) =>
        Effect.all([
          lookup(() => resolver.resolve4(hostname)),
          lookup(() => resolver.resolve6(hostname)),
        ]).pipe(Effect.map(([v4, v6]) => [...v4, ...v6])),
      // Connects to Caddy on this machine with the hostname as SNI, so the
      // check does not depend on the VPS reaching its own public address.
      hasCertificate: (hostname) =>
        Effect.callback<boolean>((resume) => {
          const socket = connect({
            host: "127.0.0.1",
            port: 443,
            servername: hostname,
            timeout: 10_000,
          });
          const finish = (valid: boolean) => {
            socket.destroy();
            resume(Effect.succeed(valid));
          };
          socket.once("secureConnect", () => finish(true));
          socket.once("timeout", () => finish(false));
          socket.once("error", () => finish(false));
          return Effect.sync(() => socket.destroy());
        }),
    });
  });
}

const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// The hostnames end up in Caddy's config, so only the sites' zone itself or a
// single label under it is accepted, as the dashboard allows.
export const isCustomDomain = (domain: AgentDomain, siteDomain: string) => {
  const suffix = `.${siteDomain}`;
  return (
    dnsLabel.test(domain.siteSlug) &&
    (domain.hostname === siteDomain ||
      (domain.hostname.endsWith(suffix) &&
        dnsLabel.test(domain.hostname.slice(0, -suffix.length))))
  );
};

const sameRouting = (a: RoutedDomains, b: RoutedDomains) => {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((hostname) => a[hostname] === b[hostname])
  );
};

// The DNS record points to the VPS when the domain resolves to exactly the
// addresses of the site's own address, which already reaches this Caddy.
const pointsToSite = (domain: AgentDomain, siteDomain: string) =>
  Effect.gen(function* () {
    const checks = yield* DomainChecks;
    const [found, expected] = yield* Effect.all([
      checks.addresses(domain.hostname),
      checks.addresses(`${domain.siteSlug}.${siteDomain}`),
    ]);
    const allowed = new Set(expected);
    return found.length > 0 && found.every((address) => allowed.has(address));
  });

// Brings Caddy's custom domains in line with the dashboard. A domain is
// routed only once its DNS record points to the VPS, so Caddy never asks for
// a certificate it cannot get, and it is reported ready once HTTPS works.
export const syncDomains = Effect.gen(function* () {
  const dashboard = yield* Dashboard;
  const liveSites = yield* LiveSites;
  const settings = yield* AgentSettings;

  const { domains: listed } = yield* dashboard.domains;
  const domains = listed.filter((domain) =>
    isCustomDomain(domain, settings.siteDomain),
  );
  for (const domain of listed) {
    if (!domains.includes(domain)) {
      yield* Effect.logWarning(
        `Ignored the custom domain ${domain.hostname.slice(0, 300)}: it is not ${settings.siteDomain} or a single name under it`,
      );
    }
  }

  const live = yield* liveSites.current;
  const routed = yield* liveSites.domains;
  const wanted: Record<string, string> = {};
  const added: Array<AgentDomain> = [];
  for (const domain of domains) {
    if (domain.status === "removing" || domain.status === "failed") continue;
    if (live[domain.siteSlug] === undefined) continue;
    if (
      routed[domain.hostname] === domain.siteSlug ||
      domain.status === "ready"
    ) {
      wanted[domain.hostname] = domain.siteSlug;
    } else if (yield* pointsToSite(domain, settings.siteDomain)) {
      wanted[domain.hostname] = domain.siteSlug;
      added.push(domain);
    }
  }

  const report = (domain: AgentDomain, domainReport: DomainReport) =>
    dashboard
      .reportDomain(domain.id, domainReport)
      .pipe(Effect.catch((error) => Effect.logWarning(error.message)));

  if (!sameRouting(wanted, routed)) {
    const changed = yield* liveSites.setDomains(wanted).pipe(
      Effect.as(true),
      Effect.catch((error) =>
        Effect.gen(function* () {
          yield* Effect.logError(
            "Could not route the custom domains",
            error.message,
          );
          for (const domain of added) {
            yield* report(domain, {
              status: "failed",
              reason: `Caddy refused the route: ${error.message}`.slice(
                0,
                2000,
              ),
            });
          }
          return false;
        }),
      ),
    );
    if (!changed) return;
    for (const domain of added) {
      yield* Effect.logInfo(`Routed ${domain.hostname} to ${domain.siteSlug}`);
    }
  }

  const checks = yield* DomainChecks;
  for (const domain of domains) {
    if (domain.status === "removing" && wanted[domain.hostname] === undefined) {
      yield* report(domain, { status: "removed" });
    } else if (
      domain.status === "configuring" &&
      wanted[domain.hostname] !== undefined &&
      (yield* checks.hasCertificate(domain.hostname))
    ) {
      yield* report(domain, { status: "ready" });
    }
  }
});

export const runDomainSync = syncDomains.pipe(
  Effect.catch((error) =>
    Effect.logWarning("Could not sync the custom domains", error.message),
  ),
  Effect.repeat(Schedule.spaced(domainSyncInterval)),
);
