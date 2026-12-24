import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { TopBar } from "@/components/layout/top-bar";
import { sitesQueryOptions } from "@/features/sites/api/sites.queries";
import type { Site } from "@/features/sites/model/site";
import { useDelayed } from "@/lib/use-delayed";
import { useNow } from "@/lib/use-now";
import { siteDeploymentsQueryOptions } from "../api/deployments.queries";
import { isSiteBusy } from "../model/deployment";
import { DeploymentRow } from "./deployment-row";

export function DeploymentsPage({ slug }: { slug: string }) {
  const sites = useQuery(sitesQueryOptions);
  const site = sites.data?.find((candidate) => candidate.slug === slug);
  const showPlaceholders = useDelayed(sites.isPending, 300);

  return (
    <>
      <TopBar crumbs={[{ label: "Deployments" }]} />
      <main id="content" className="flex flex-col gap-6 p-4 sm:p-8">
        <h1 className="sr-only">
          {site ? `Deployments of ${site.name}` : "Deployments"}
        </h1>
        {sites.isPending ? (
          <ListCard>
            <Placeholders show={showPlaceholders} />
          </ListCard>
        ) : sites.error ? (
          <ListCard>
            <p role="alert" className="px-5 py-4 text-destructive text-sm">
              {sites.error.message}
            </p>
          </ListCard>
        ) : site ? (
          <SiteDeployments site={site} />
        ) : (
          <ListCard>
            <p className="px-5 py-4 text-sm">No site has the address {slug}.</p>
          </ListCard>
        )}
      </main>
    </>
  );
}

function SiteDeployments({ site }: { site: Site }) {
  const { data, isPending, error } = useQuery(
    siteDeploymentsQueryOptions(site.id),
  );
  const now = useNow();
  const showPlaceholders = useDelayed(isPending, 300);

  if (isPending) {
    return (
      <ListCard>
        <Placeholders show={showPlaceholders} />
      </ListCard>
    );
  }
  if (error) {
    return (
      <ListCard>
        <p role="alert" className="px-5 py-4 text-destructive text-sm">
          Deployments could not be loaded. Reload the page to try again.
        </p>
      </ListCard>
    );
  }

  const live = data.find((deployment) => deployment.status === "live");
  const siteBusy = isSiteBusy(data);

  return (
    <ListCard>
      {data.length === 0 ? (
        <p className="px-5 py-4 text-muted-foreground text-sm">
          Not deployed yet.
        </p>
      ) : (
        <ul aria-live="polite" className="divide-y">
          {data.map((deployment) => (
            <DeploymentRow
              key={deployment.id}
              deployment={deployment}
              site={site}
              live={live}
              siteBusy={siteBusy}
              now={now}
            />
          ))}
        </ul>
      )}
    </ListCard>
  );
}

function ListCard({ children }: { children: ReactNode }) {
  return (
    <section
      aria-labelledby="all-deployments-heading"
      className="rounded-lg border bg-card"
    >
      <h2
        id="all-deployments-heading"
        className="flex h-14 items-center border-b px-5 font-medium text-base"
      >
        All deployments
      </h2>
      {children}
    </section>
  );
}

function Placeholders({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <ul aria-hidden className="divide-y">
      {[1, 2, 3].map((row) => (
        <li key={row} className="flex h-14 items-center gap-4 px-5">
          <div className="h-3.5 w-20 animate-pulse rounded bg-muted" />
          <div className="h-3.5 w-1/3 animate-pulse rounded bg-muted" />
        </li>
      ))}
    </ul>
  );
}
