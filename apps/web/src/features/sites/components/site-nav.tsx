import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleDashedIcon } from "lucide-react";
import { activeLinkProps } from "@/components/layout/active-link";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { latestDeploymentsQueryOptions } from "@/features/deployments/api/deployments.queries";
import { StatusIcon } from "@/features/deployments/components/status-label";
import { statusLabels } from "@/features/deployments/model/deployment";
import { sitesQueryOptions } from "../api/sites.queries";

export function SiteNav({ onNavigate }: { onNavigate?: () => void }) {
  const { data: sites = [] } = useQuery(sitesQueryOptions);
  const { data: latest } = useQuery(latestDeploymentsQueryOptions);
  if (sites.length === 0) return null;

  return (
    <SidebarGroup render={<section aria-labelledby="site-nav-heading" />}>
      <SidebarGroupLabel
        id="site-nav-heading"
        render={<h2>Go to site</h2>}
        className="font-normal text-[13px] text-muted-foreground"
      />
      <SidebarMenu>
        {sites.map((site) => {
          const status = latest?.get(site.id)?.status;
          return (
            <SidebarMenuItem key={site.id}>
              <SidebarMenuButton
                className="h-9"
                render={
                  <Link
                    to="/sites/$slug"
                    params={{ slug: site.slug }}
                    onClick={onNavigate}
                    activeProps={activeLinkProps}
                  />
                }
              >
                {status ? (
                  <StatusIcon status={status} />
                ) : (
                  <CircleDashedIcon
                    aria-hidden
                    className="text-muted-foreground"
                  />
                )}
                <span className="truncate">{site.name}</span>
                <span className="sr-only">
                  ,{" "}
                  {status ? statusLabels[status].toLowerCase() : "not deployed"}
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </SidebarGroup>
  );
}
