import { describe, expect, it } from "vitest";
import {
  addressDomain,
  confirmsDeletion,
  filterSites,
  nameFromRepository,
  type Site,
  siteAddress,
  validateBranch,
  validateRepository,
  validateSiteName,
} from "./site";

const site = (name: string, slug: string, repository: string): Site => ({
  id: slug,
  name,
  slug,
  repository,
  productionBranch: "main",
  createdAt: "2026-01-01T00:00:00.000Z",
  deletion: null,
  deletionFailure: null,
});

describe("addressDomain", () => {
  it("is the dashboard's parent domain", () => {
    expect(addressDomain("dash.example.com")).toBe("example.com");
  });

  it("is the hostname itself when it has no parent", () => {
    expect(addressDomain("localhost")).toBe("localhost");
  });
});

describe("siteAddress", () => {
  it("puts the slug under the domain", () => {
    expect(siteAddress("garden-journal", "example.com")).toBe(
      "garden-journal.example.com",
    );
  });
});

describe("nameFromRepository", () => {
  it.each([
    ["example/garden-journal", "Garden journal"],
    ["example/photo_archive.v2", "Photo archive v2"],
    ["garden-journal", "Garden journal"],
    ["example/", ""],
  ])("turns %j into %j", (repository, name) => {
    expect(nameFromRepository(repository)).toBe(name);
  });
});

describe("validateSiteName", () => {
  it("accepts a name with letters or numbers", () => {
    expect(validateSiteName("My Site", "example.com")).toBeUndefined();
  });

  it.each(["", "   ", "!!!", "a".repeat(64)])("rejects %j", (name) => {
    expect(validateSiteName(name, "example.com")).toBeDefined();
  });

  it.each(["dash", "WWW", "api!"])("rejects the reserved name %j", (name) => {
    expect(validateSiteName(name, "example.com")).toMatch(
      /^(dash|www|api)\.example\.com is reserved\. Choose another name\.$/,
    );
  });
});

describe("validateRepository", () => {
  it.each(["example/garden-journal", " example/site.github.io "])(
    "accepts %j",
    (repository) => {
      expect(validateRepository(repository)).toBeUndefined();
    },
  );

  it.each([
    "",
    "garden-journal",
    "https://github.com/example/garden-journal",
    "example/garden/journal",
    "example/..",
  ])("rejects %j", (repository) => {
    expect(validateRepository(repository)).toBeDefined();
  });
});

describe("validateBranch", () => {
  it.each(["main", "release/v1.2"])("accepts %j", (branch) => {
    expect(validateBranch(branch)).toBeUndefined();
  });

  it.each(["", "my branch", "feature..x", "-main", "main/", "main.lock"])(
    "rejects %j",
    (branch) => {
      expect(validateBranch(branch)).toBeDefined();
    },
  );
});

describe("filterSites", () => {
  const sites = [
    site("My Portfolio", "my-portfolio", "example/portfolio"),
    site("Docs", "docs", "example/handbook"),
  ];

  it("returns every site when the search is blank", () => {
    expect(filterSites(sites, " ")).toEqual(sites);
  });

  it("matches the name case-insensitively", () => {
    expect(filterSites(sites, "PORT")).toEqual([sites[0]]);
  });

  it("matches the repository", () => {
    expect(filterSites(sites, "handbook")).toEqual([sites[1]]);
  });
});

describe("confirmsDeletion", () => {
  const portfolio = { name: "My portfolio" };

  it("accepts the site's exact name", () => {
    expect(confirmsDeletion("My portfolio", portfolio)).toBe(true);
    expect(confirmsDeletion(" My portfolio ", portfolio)).toBe(true);
  });

  it.each(["", "my portfolio", "My portfoli", "my-portfolio"])(
    "refuses %j",
    (typed) => {
      expect(confirmsDeletion(typed, portfolio)).toBe(false);
    },
  );
});
