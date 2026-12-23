export type DomainStatus = "configuring" | "ready" | "failed" | "removing";

export interface Domain {
  id: string;
  siteId: string;
  hostname: string;
  kind: "address" | "custom";
  status: DomainStatus;
  failureReason: string | null;
}

export function addressesBySite(domains: Domain[]): Map<string, Domain> {
  return new Map(
    domains
      .filter((domain) => domain.kind === "address")
      .map((domain) => [domain.siteId, domain]),
  );
}
