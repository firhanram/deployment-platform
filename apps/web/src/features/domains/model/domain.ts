export type DomainStatus = "configuring" | "ready" | "failed" | "removing";

export interface Domain {
  id: string;
  siteId: string;
  hostname: string;
  kind: "address" | "custom";
  status: DomainStatus;
  failureReason: string | null;
  createdAt: string;
}

export interface CreateDomainInput {
  siteId: string;
  name: string;
}

const reservedNames = new Set(["dash", "www", "api"]);
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export const normalizeDomainName = (name: string) => name.trim().toLowerCase();

export function validateDomainName(
  name: string,
  domain: string,
): string | undefined {
  const label = normalizeDomainName(name);
  if (label === "") return "Enter a name for the domain";
  if (label.length > 63) return "The name must be 63 characters or fewer";
  if (!dnsLabel.test(label)) {
    return "Use only letters, numbers and hyphens, and start and end with a letter or number";
  }
  if (reservedNames.has(label)) {
    return `${label}.${domain} is reserved. Choose another name.`;
  }
  return undefined;
}

export const domainsOfSite = (domains: Domain[], siteId: string) =>
  domains
    .filter((domain) => domain.kind === "custom" && domain.siteId === siteId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

export const isSettling = (domains: Domain[]) =>
  domains.some(
    (domain) => domain.status === "configuring" || domain.status === "removing",
  );

export function addressesBySite(domains: Domain[]): Map<string, Domain> {
  return new Map(
    domains
      .filter((domain) => domain.kind === "address")
      .map((domain) => [domain.siteId, domain]),
  );
}
