export interface Site {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
}

export interface CreateSiteInput {
  name: string;
}

export function validateSiteName(name: string): string | undefined {
  return /[a-z0-9]/i.test(name)
    ? undefined
    : "Name must contain at least one letter or number";
}

export function filterSites(sites: Site[], search: string): Site[] {
  const term = search.trim().toLowerCase();
  return sites.filter(
    (site) =>
      site.name.toLowerCase().includes(term) || site.slug.includes(term),
  );
}
