import { LayoutGridIcon, SearchIcon } from "lucide-react";
import type { ReactNode } from "react";
import { TopBar } from "@/components/layout/top-bar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AgentOfflineNotice } from "@/features/agent/components/agent-status";
import { useAddressDomain } from "../hooks/use-address-domain";
import { useSiteList } from "../hooks/use-site-list";
import { AddSiteLink } from "./add-site-link";
import { SiteCard, SiteCardPlaceholder } from "./site-card";

export function SitesPage() {
  const list = useSiteList();
  const domain = useAddressDomain();

  return (
    <>
      <TopBar
        crumbs={[{ label: "Sites" }]}
        action={<AddSiteLink className="lg:hidden" />}
      />
      <main id="content" className="flex flex-col gap-6 p-4 sm:p-8">
        <h1 className="sr-only">Sites</h1>
        <AgentOfflineNotice />
        {(list.showSearch || list.total > 0) && (
          <div className="flex items-center gap-3">
            {list.showSearch && (
              <div className="relative flex-1">
                <SearchIcon
                  aria-hidden
                  className="-translate-y-1/2 absolute top-1/2 left-3 size-4 text-muted-foreground"
                />
                <Input
                  type="search"
                  aria-label="Search sites"
                  placeholder="Search sites"
                  value={list.search}
                  onChange={(event) => list.setSearch(event.target.value)}
                  className="h-10 bg-card pl-9"
                />
              </div>
            )}
            <AddSiteLink className="ml-auto hidden lg:inline-flex" />
          </div>
        )}
        {list.isPending ? (
          list.showPlaceholders && (
            <div className="grid gap-4 lg:grid-cols-2">
              <SiteCardPlaceholder />
              <SiteCardPlaceholder />
            </div>
          )
        ) : list.error ? (
          <Notice>
            <p role="alert">{list.error.message}</p>
          </Notice>
        ) : list.total === 0 ? (
          <Notice>
            <LayoutGridIcon
              aria-hidden
              className="size-6 text-muted-foreground"
            />
            <p>
              No sites yet. Add a GitHub repository to deploy your first site.
            </p>
            <AddSiteLink />
          </Notice>
        ) : list.sites.length === 0 ? (
          <Notice>
            <p>No sites match "{list.search.trim()}".</p>
            <Button variant="outline" onClick={() => list.setSearch("")}>
              Clear search
            </Button>
          </Notice>
        ) : (
          <section aria-labelledby="sites-heading" className="space-y-3">
            <h2 id="sites-heading" className="font-medium text-base">
              Sites
            </h2>
            <ul className="grid gap-4 lg:grid-cols-2">
              {list.sites.map((site) => (
                <li key={site.id}>
                  <SiteCard site={site} domain={domain} />
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-[266px] flex-col items-center justify-center gap-3 rounded-lg border bg-card p-8 text-center text-sm">
      {children}
    </div>
  );
}
