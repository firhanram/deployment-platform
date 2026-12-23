import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { TopBar } from "@/components/layout/top-bar";
import { buttonVariants } from "@/components/ui/button";
import { DomainsCard } from "@/features/domains/components/domains-card";
import { useDelayed } from "@/lib/use-delayed";
import { cn } from "@/lib/utils";
import { sitesQueryOptions } from "../api/sites.queries";
import { useAddressDomain } from "../hooks/use-address-domain";
import { siteAddress } from "../model/site";
import { DeleteSiteCard } from "./delete-site-card";

export function SiteSettingsPage({ slug }: { slug: string }) {
  const { data: sites, isPending, error } = useQuery(sitesQueryOptions);
  const domain = useAddressDomain();
  const showPlaceholder = useDelayed(isPending, 300);
  const site = sites?.find((candidate) => candidate.slug === slug);

  return (
    <>
      <TopBar crumbs={[{ label: "Settings" }]} context={site?.name} />
      <main id="content" className="flex flex-col gap-6 p-4 sm:p-8">
        <h1 className="font-semibold text-2xl">Settings</h1>
        {isPending ? (
          showPlaceholder && (
            <div
              aria-hidden
              className="h-[287px] animate-pulse rounded-lg border bg-card"
            />
          )
        ) : error ? (
          <p role="alert" className="text-destructive text-sm">
            {error.message}
          </p>
        ) : site ? (
          <>
            <DomainsCard
              site={site}
              siteAddress={siteAddress(site.slug, domain)}
              domain={domain}
            />
            <DeleteSiteCard site={site} />
          </>
        ) : (
          <div className="flex flex-col items-center gap-3 rounded-lg border bg-card p-8 text-center text-sm">
            <p>No site has the address {siteAddress(slug, domain)}.</p>
            <Link to="/" className={cn(buttonVariants({ variant: "outline" }))}>
              All sites
            </Link>
          </div>
        )}
      </main>
    </>
  );
}
