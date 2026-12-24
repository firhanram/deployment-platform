// "removing" while the agent takes the site offline, "failed" if it could not.
export type SiteDeletion = "removing" | "failed";

export interface Site {
  id: string;
  name: string;
  slug: string;
  repository: string;
  productionBranch: string;
  createdAt: string;
  deletion: SiteDeletion | null;
  deletionFailure: string | null;
}

export interface CreateSiteInput {
  name: string;
  repository: string;
  productionBranch: string;
}

const reservedSlugs = new Set(["dash", "platform", "www", "api"]);

export const toSlug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

// Sites share the dashboard's zone: dash.example.com serves the dashboard and
// garden-journal.example.com a site. Used before the stored address is known.
export function addressDomain(dashboardHostname: string): string {
  const dot = dashboardHostname.indexOf(".");
  return dot === -1 ? dashboardHostname : dashboardHostname.slice(dot + 1);
}

export const siteInitial = (name: string) =>
  name.trim().charAt(0).toUpperCase();

export const siteAddress = (slug: string, domain: string) =>
  `${slug}.${domain}`;

export function nameFromRepository(repository: string): string {
  const name = (repository.split("/").pop() ?? "")
    .replace(/[-_.]+/g, " ")
    .trim()
    .toLowerCase();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function validateSiteName(
  name: string,
  domain: string,
): string | undefined {
  const slug = toSlug(name);
  if (slug === "") return "Name must contain at least one letter or number";
  if (slug.length > 63)
    return "Name must make an address of 63 characters or fewer";
  if (reservedSlugs.has(slug))
    return `${siteAddress(slug, domain)} is reserved. Choose another name.`;
  return undefined;
}

const githubOwner = /^[a-z0-9](?:[a-z0-9-]{0,38})$/i;
const githubRepositoryName = /^[a-z0-9._-]{1,100}$/i;

export function validateRepository(repository: string): string | undefined {
  const [owner, name, ...rest] = repository.trim().split("/");
  const valid =
    rest.length === 0 &&
    owner !== undefined &&
    name !== undefined &&
    githubOwner.test(owner) &&
    githubRepositoryName.test(name) &&
    name !== "." &&
    name !== "..";
  return valid
    ? undefined
    : "Repository must be a GitHub repository written as owner/name";
}

export function validateBranch(branch: string): string | undefined {
  const trimmed = branch.trim();
  const valid =
    trimmed !== "" &&
    trimmed !== "@" &&
    trimmed.length <= 255 &&
    // biome-ignore lint/suspicious/noControlCharactersInRegex: git rejects control characters in branch names
    !/[\s~^:?*[\\\x00-\x1f\x7f]/.test(trimmed) &&
    !trimmed.includes("..") &&
    !trimmed.includes("@{") &&
    !trimmed.includes("//") &&
    !trimmed.startsWith("-") &&
    !trimmed.startsWith("/") &&
    !trimmed.endsWith("/") &&
    !trimmed.endsWith(".") &&
    !trimmed
      .split("/")
      .some((part) => part.startsWith(".") || part.endsWith(".lock"));
  return valid ? undefined : "Branch is not a valid git branch name";
}

export function filterSites(sites: Site[], search: string): Site[] {
  const term = search.trim().toLowerCase();
  return sites.filter(
    (site) =>
      site.name.toLowerCase().includes(term) ||
      site.slug.includes(term) ||
      site.repository.toLowerCase().includes(term),
  );
}

export const confirmsDeletion = (typed: string, site: Pick<Site, "name">) =>
  typed.trim() === site.name.trim();

export const isBeingDeleted = (sites: Site[] | undefined) =>
  sites?.some((site) => site.deletion === "removing") ?? false;
