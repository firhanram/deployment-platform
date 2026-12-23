import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleDashedIcon } from "lucide-react";
import { latestDeploymentsQueryOptions } from "@/features/deployments/api/deployments.queries";
import { StatusIcon } from "@/features/deployments/components/status-label";
import { statusLabels } from "@/features/deployments/model/deployment";
import { sitesQueryOptions } from "../api/sites.queries";

export function SiteNav({ onNavigate }: { onNavigate?: () => void }) {
  const { data: sites = [] } = useQuery(sitesQueryOptions);
  const { data: latest } = useQuery(latestDeploymentsQueryOptions);
  if (sites.length === 0) return null;

  return (
    <section aria-labelledby="site-nav-heading">
      <h2
        id="site-nav-heading"
        className="px-2.5 pt-4 pb-1 text-[13px] text-muted-foreground"
      >
        Go to site
      </h2>
      <ul>
        {sites.map((site) => {
          const status = latest?.get(site.id)?.status;
          return (
            <li key={site.id}>
              <Link
                to="/sites/$slug"
                params={{ slug: site.slug }}
                onClick={onNavigate}
                activeProps={{
                  "aria-current": "page",
                  className: "bg-nav-active",
                }}
                className="flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-nav-active focus-visible:outline-2 focus-visible:outline-ring"
              >
                {status ? (
                  <StatusIcon status={status} />
                ) : (
                  <CircleDashedIcon
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                )}
                <span className="truncate">{site.name}</span>
                <span className="sr-only">
                  ,{" "}
                  {status ? statusLabels[status].toLowerCase() : "not deployed"}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
