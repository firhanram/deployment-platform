import type { AgentDomain, DomainReport } from "@dp/agent-api";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option, Redacted } from "effect";
import { Dashboard } from "./dashboard.ts";
import { DomainChecks, isCustomDomain, syncDomains } from "./domains.ts";
import {
  type LiveSite,
  LiveSites,
  type LiveState,
  type RoutedDomains,
  RoutingFailed,
} from "./live-sites.ts";
import { AgentSettings } from "./settings.ts";

const portfolio: LiveSite = {
  container: "dp-site-my-portfolio-11111111-2222-4333-8444-555555555555",
  deploymentId: "11111111-2222-4333-8444-555555555555",
  port: 20000,
};

const domain = (overrides: Partial<AgentDomain> = {}): AgentDomain => ({
  id: "d1",
  hostname: "portfolio.example.com",
  siteSlug: "my-portfolio",
  status: "configuring",
  ...overrides,
});

const vps = "203.0.113.10";

const setup = (options: {
  readonly domains: ReadonlyArray<AgentDomain>;
  readonly live?: LiveState;
  readonly routed?: RoutedDomains;
  readonly dns?: Record<string, ReadonlyArray<string>>;
  readonly certificates?: ReadonlyArray<string>;
  readonly caddyRefuses?: boolean;
}) => {
  const state = { routed: options.routed ?? {}, sets: 0 };
  const reports: Array<{ id: string; report: DomainReport }> = [];
  const dns = options.dns ?? {
    "my-portfolio.example.com": [vps],
    "portfolio.example.com": [vps],
  };
  const layer = Layer.mergeAll(
    Layer.succeed(
      Dashboard,
      Dashboard.of({
        claim: Effect.succeed(null),
        heartbeat: () => Effect.void,
        reportStep: () => Effect.void,
        reportResult: () => Effect.void,
        domains: Effect.succeed({ domains: options.domains }),
        reportDomain: (id, report) =>
          Effect.sync(() => void reports.push({ id, report })),
        reportUsage: () => Effect.void,
      }),
    ),
    Layer.succeed(
      LiveSites,
      LiveSites.of({
        current: Effect.succeed(options.live ?? { "my-portfolio": portfolio }),
        switchTo: () => Effect.succeed(Option.none()),
        remove: () => Effect.void,
        domains: Effect.sync(() => state.routed),
        setDomains: (routed) =>
          options.caddyRefuses
            ? Effect.fail(new RoutingFailed({ message: "invalid host" }))
            : Effect.sync(() => {
                state.routed = routed;
                state.sets++;
              }),
        sync: Effect.void,
        restore: Effect.void,
      }),
    ),
    Layer.succeed(
      DomainChecks,
      DomainChecks.of({
        addresses: (hostname) => Effect.succeed(dns[hostname] ?? []),
        hasCertificate: (hostname) =>
          Effect.succeed(options.certificates?.includes(hostname) ?? false),
      }),
    ),
    Layer.succeed(
      AgentSettings,
      AgentSettings.of({
        dashboardUrl: new URL("https://dash.example.com"),
        siteDomain: "example.com",
        accessClientId: Redacted.make("id"),
        accessClientSecret: Redacted.make("secret"),
        githubToken: Option.none(),
        workDirectory: "",
        buildLimits: { cpus: 1, memory: "2g" },
        caddyAdminSocket: "",
        rollbackImages: 2,
      }),
    ),
  );
  return {
    sync: syncDomains.pipe(Effect.provide(layer)),
    state,
    reports,
  };
};

describe("syncDomains", () => {
  it.effect("routes a domain once its DNS record points to the VPS", () =>
    Effect.gen(function* () {
      const { sync, state, reports } = setup({ domains: [domain()] });
      yield* sync;

      assert.deepStrictEqual(state.routed, {
        "portfolio.example.com": "my-portfolio",
      });
      assert.deepStrictEqual(reports, []);
    }),
  );

  it.effect("routes the sites' zone once it points to the VPS", () =>
    Effect.gen(function* () {
      const { sync, state } = setup({
        domains: [domain({ hostname: "example.com" })],
        dns: { "my-portfolio.example.com": [vps], "example.com": [vps] },
      });
      yield* sync;

      assert.deepStrictEqual(state.routed, { "example.com": "my-portfolio" });
    }),
  );

  it.effect("waits while the DNS record is missing or points elsewhere", () =>
    Effect.gen(function* () {
      for (const found of [[], ["198.51.100.7"], [vps, "198.51.100.7"]]) {
        const { sync, state, reports } = setup({
          domains: [domain()],
          dns: {
            "my-portfolio.example.com": [vps],
            "portfolio.example.com": found,
          },
        });
        yield* sync;

        assert.deepStrictEqual(state.routed, {});
        assert.deepStrictEqual(reports, []);
      }
    }),
  );

  it.effect("waits until the site is live", () =>
    Effect.gen(function* () {
      const { sync, state } = setup({ domains: [domain()], live: {} });
      yield* sync;

      assert.deepStrictEqual(state.routed, {});
    }),
  );

  it.effect("reports a routed domain ready once HTTPS works", () =>
    Effect.gen(function* () {
      const { sync, reports } = setup({
        domains: [domain()],
        certificates: ["portfolio.example.com"],
      });
      yield* sync;

      assert.deepStrictEqual(reports, [
        { id: "d1", report: { status: "ready" } },
      ]);
    }),
  );

  it.effect("keeps a ready domain routed without checking DNS again", () =>
    Effect.gen(function* () {
      const { sync, state, reports } = setup({
        domains: [domain({ status: "ready" })],
        dns: {},
        certificates: ["portfolio.example.com"],
      });
      yield* sync;

      assert.deepStrictEqual(state.routed, {
        "portfolio.example.com": "my-portfolio",
      });
      assert.deepStrictEqual(reports, []);
    }),
  );

  it.effect("takes a removed domain out of Caddy, then reports it", () =>
    Effect.gen(function* () {
      const { sync, state, reports } = setup({
        domains: [domain({ status: "removing" })],
        routed: { "portfolio.example.com": "my-portfolio" },
      });
      yield* sync;

      assert.deepStrictEqual(state.routed, {});
      assert.deepStrictEqual(reports, [
        { id: "d1", report: { status: "removed" } },
      ]);
    }),
  );

  it.effect("drops domains the dashboard no longer lists", () =>
    Effect.gen(function* () {
      const { sync, state } = setup({
        domains: [],
        routed: { "portfolio.example.com": "my-portfolio" },
      });
      yield* sync;

      assert.deepStrictEqual(state.routed, {});
    }),
  );

  it.effect("reports a new domain failed when Caddy refuses it", () =>
    Effect.gen(function* () {
      const { sync, reports } = setup({
        domains: [domain()],
        caddyRefuses: true,
      });
      yield* sync;

      assert.deepStrictEqual(reports, [
        {
          id: "d1",
          report: {
            status: "failed",
            reason: "Caddy refused the route: invalid host",
          },
        },
      ]);
    }),
  );

  it.effect("leaves Caddy alone when nothing changed", () =>
    Effect.gen(function* () {
      const { sync, state } = setup({
        domains: [domain()],
        routed: { "portfolio.example.com": "my-portfolio" },
      });
      yield* sync;

      assert.strictEqual(state.sets, 0);
    }),
  );

  it.effect("ignores a hostname outside the sites' zone", () =>
    Effect.gen(function* () {
      const { sync, state } = setup({
        domains: [domain({ hostname: "portfolio.attacker.test" })],
        dns: {
          "my-portfolio.example.com": [vps],
          "portfolio.attacker.test": [vps],
        },
      });
      yield* sync;

      assert.deepStrictEqual(state.routed, {});
    }),
  );
});

describe("isCustomDomain", () => {
  it("accepts the sites' zone itself", () => {
    assert.isTrue(
      isCustomDomain(domain({ hostname: "example.com" }), "example.com"),
    );
  });

  for (const hostname of [
    "com",
    "evil-example.com",
    ".example.com",
    "a.b.example.com",
    "-a.example.com",
    "a_b.example.com",
    "portfolio.example.com.evil.test",
  ]) {
    it(`rejects ${hostname}`, () => {
      assert.isFalse(isCustomDomain(domain({ hostname }), "example.com"));
    });
  }

  it("rejects a site slug that is not a DNS label", () => {
    assert.isFalse(
      isCustomDomain(domain({ siteSlug: "../etc" }), "example.com"),
    );
  });
});
