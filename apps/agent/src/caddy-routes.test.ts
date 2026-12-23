import { describe, expect, it } from "vitest";
import { hasSiteRoutes, withSiteRoutes } from "./caddy.ts";

const sites = [{ hostnames: ["garden.example.com"], port: 20000 }];

describe("withSiteRoutes", () => {
  it("keeps the admin settings and other servers", () => {
    const config = withSiteRoutes(
      {
        admin: { listen: "unix//run/caddy/admin.sock|0660" },
        apps: { http: { servers: { other: { listen: [":8080"] } } } },
      },
      sites,
    );
    expect(config.admin).toEqual({
      listen: "unix//run/caddy/admin.sock|0660",
    });
    expect(
      Object.keys((config.apps as { http: { servers: object } }).http.servers),
    ).toEqual(["other", "dp"]);
  });

  it("removes the agent's server when no site is live", () => {
    const config = withSiteRoutes(withSiteRoutes({}, sites), []);
    expect(config).toEqual({ apps: { http: { servers: {} } } });
  });
});

describe("hasSiteRoutes", () => {
  it("ignores the order of keys, which Caddy sorts", () => {
    const config = JSON.parse(
      JSON.stringify(withSiteRoutes({}, sites), (_, value) =>
        value && typeof value === "object" && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).reverse())
          : value,
      ),
    );
    expect(hasSiteRoutes(config, sites)).toBe(true);
  });

  it("notices a changed port or a missing server", () => {
    const config = withSiteRoutes({}, sites);
    expect(
      hasSiteRoutes(config, [
        { hostnames: ["garden.example.com"], port: 20001 },
      ]),
    ).toBe(false);
    expect(hasSiteRoutes({}, sites)).toBe(false);
    expect(hasSiteRoutes({}, [])).toBe(true);
  });
});
