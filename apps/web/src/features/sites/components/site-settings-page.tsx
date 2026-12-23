import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { TopBar } from "@/components/layout/top-bar";
import { buttonVariants } from "@/components/ui/button";
import { useDelayed } from "@/lib/use-delayed";
import { cn } from "@/lib/utils";
import { sitesQueryOptions } from "../api/sites.queries";
import { DeleteSiteCard } from "./delete-site-card";

export function SiteSettingsPage({ slug }: { slug: string }) {
  const { data: sites, isPending, error } = useQuery(sitesQueryOptions);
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
              className="h-36 animate-pulse rounded-lg border bg-card"
            />
          )
        ) : error ? (
          <p role="alert" className="text-destructive text-sm">
            {error.message}
          </p>
        ) : site ? (
          <DeleteSiteCard site={site} />
        ) : (
          <div className="flex flex-col items-start gap-3 rounded-lg border bg-card p-5 text-sm">
            <p>No site has the address {slug}.</p>
            <Link to="/" className={cn(buttonVariants({ variant: "outline" }))}>
              All sites
            </Link>
          </div>
        )}
      </main>
    </>
  );
}
