import { describe, expect, it } from "vitest";
import { addressesBySite, type Domain } from "./domain";

const domain = (overrides: Partial<Domain>): Domain => ({
  id: "domain",
  siteId: "site",
  hostname: "notes.example.com",
  kind: "address",
  status: "ready",
  failureReason: null,
  ...overrides,
});

describe("addressesBySite", () => {
  it("keeps only each site's address", () => {
    const address = domain({ id: "address" });
    const custom = domain({
      id: "custom",
      kind: "custom",
      hostname: "n.example.com",
    });
    const other = domain({ id: "other", siteId: "other" });

    const addresses = addressesBySite([custom, address, other]);

    expect([...addresses]).toEqual([
      ["site", address],
      ["other", other],
    ]);
  });
});
