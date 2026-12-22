import { describe, expect, it } from "vitest";
import { filterSites, type Site, validateSiteName } from "./site";

const site = (name: string, slug: string): Site => ({
  id: slug,
  name,
  slug,
  createdAt: "2026-01-01T00:00:00.000Z",
});

describe("validateSiteName", () => {
  it("accepts a name with letters or numbers", () => {
    expect(validateSiteName("My Site")).toBeUndefined();
  });

  it.each(["", "   ", "!!!"])("rejects %j", (name) => {
    expect(validateSiteName(name)).toBeDefined();
  });
});

describe("filterSites", () => {
  const sites = [site("My Portfolio", "my-portfolio"), site("Docs", "docs")];

  it("returns every site when the search is blank", () => {
    expect(filterSites(sites, " ")).toEqual(sites);
  });

  it("matches the name case-insensitively", () => {
    expect(filterSites(sites, "PORT")).toEqual([sites[0]]);
  });
});
