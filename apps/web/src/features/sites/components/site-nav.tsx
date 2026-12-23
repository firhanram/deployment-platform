import { useQuery } from "@tanstack/react-query";
import { CircleDashedIcon } from "lucide-react";
import { sitesQueryOptions } from "../api/sites.queries";

export function SiteNav() {
  const { data: sites = [] } = useQuery(sitesQueryOptions);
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
        {sites.map((site) => (
          <li
            key={site.id}
            className="flex h-9 items-center gap-2.5 px-2.5 text-sm"
          >
            <CircleDashedIcon
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span className="truncate">{site.name}</span>
            <span className="sr-only">, not deployed</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
