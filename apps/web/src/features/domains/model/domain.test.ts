import { describe, expect, it } from "vitest";
import {
  addressesBySite,
  type Domain,
  domainsOfSite,
  isSettling,
  mainDomainHolder,
  validateDomainName,
} from "./domain";

const domain = (overrides: Partial<Domain>): Domain => ({
  id: "d1",
  siteId: "s1",
  hostname: "portfolio.example.com",
  kind: "custom",
  status: "configuring",
  failureReason: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

describe("validateDomainName", () => {
  it("accepts a DNS label in any case and with spaces around it", () => {
    expect(validateDomainName(" Portfolio ", "example.com")).toBeUndefined();
  });

  it.each(["", "-portfolio", "port_folio", "a.b", "a".repeat(64)])(
    "rejects %j",
    (name) => {
      expect(validateDomainName(name, "example.com")).toBeDefined();
    },
  );

  it("names the reserved address", () => {
    expect(validateDomainName("dash", "example.com")).toBe(
      "dash.example.com is reserved. Choose another name.",
    );
  });
});

describe("domainsOfSite", () => {
  it("keeps only the site's domains, oldest first", () => {
    const older = domain({ id: "a", createdAt: "2026-01-01T00:00:00.000Z" });
    const newer = domain({ id: "b", createdAt: "2026-01-02T00:00:00.000Z" });
    expect(
      domainsOfSite([newer, domain({ siteId: "s2" }), older], "s1"),
    ).toEqual([older, newer]);
  });
});

describe("isSettling", () => {
  it("is true while a domain is being set up or removed", () => {
    expect(isSettling([domain({ status: "ready" })])).toBe(false);
    expect(isSettling([domain({ status: "removing" })])).toBe(true);
    expect(isSettling([domain({})])).toBe(true);
  });
});

describe("addressesBySite", () => {
  it("keeps only each site's address", () => {
    const address = domain({ id: "address", kind: "address" });
    const custom = domain({
      id: "custom",
      kind: "custom",
      hostname: "n.example.com",
    });
    const other = domain({ id: "other", siteId: "other", kind: "address" });

    const addresses = addressesBySite([custom, address, other]);

    expect([...addresses]).toEqual([
      ["s1", address],
      ["other", other],
    ]);
  });
});

describe("mainDomainHolder", () => {
  it("names the site that holds the platform's own domain", () => {
    const main = domain({ siteId: "s2", hostname: "example.com" });
    expect(mainDomainHolder([domain({}), main], "example.com")).toBe("s2");
  });

  it("is undefined while no site holds it", () => {
    expect(mainDomainHolder([domain({})], "example.com")).toBeUndefined();
  });
});
