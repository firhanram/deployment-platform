import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useSiteList } from "../hooks/use-site-list";

export function SiteList() {
  const { sites, search, setSearch, isPending, error } = useSiteList();

  if (isPending) return <p className="text-muted-foreground">Loading sites…</p>;
  if (error) return <p role="alert">{error.message}</p>;

  return (
    <section className="space-y-4">
      <Input
        type="search"
        aria-label="Search sites"
        placeholder="Search sites"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {sites.length === 0 ? (
        <p className="text-muted-foreground">No sites found.</p>
      ) : (
        <ul className="space-y-2">
          {sites.map((site) => (
            <li key={site.id}>
              <Card>
                <CardHeader>
                  <CardTitle>{site.name}</CardTitle>
                  <CardDescription>
                    {[site.slug, site.repository, site.productionBranch]
                      .filter(Boolean)
                      .join(" · ")}
                  </CardDescription>
                </CardHeader>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
