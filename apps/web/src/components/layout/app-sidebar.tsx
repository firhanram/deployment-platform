import { Link, useRouterState } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  GlobeIcon,
  HistoryIcon,
  LayersIcon,
  LayoutDashboardIcon,
  LayoutGridIcon,
  SettingsIcon,
} from "lucide-react";
import { AgentStatusCard } from "@/features/agent/components/agent-status";
import { SiteNav } from "@/features/sites/components/site-nav";
import { cn } from "@/lib/utils";

const itemClass =
  "flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-nav-active focus-visible:outline-2 focus-visible:outline-ring";

const activeProps = {
  "aria-current": "page",
  className: "bg-nav-active font-medium",
} as const;

const sitePage = /^\/sites\/([^/]+)(?:\/.*)?$/;

export function AppSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  const onSitesPage = pathname === "/" || pathname === "/sites/new";
  const siteSlug = onSitesPage ? undefined : sitePage.exec(pathname)?.[1];

  return (
    <nav
      aria-label="Main"
      className="flex h-full flex-col gap-1 overflow-y-auto p-3"
    >
      <div className="flex h-10 items-center gap-2.5 px-2.5 font-medium text-sm">
        <LayersIcon aria-hidden className="size-[18px]" />
        Deployment Platform
      </div>
      {siteSlug ? (
        <>
          <Link to="/" onClick={onNavigate} className={cn(itemClass, "mt-1")}>
            <ArrowLeftIcon aria-hidden className="size-4" />
            All sites
          </Link>
          <div className="my-1 border-t" />
          <Link
            to="/sites/$slug"
            params={{ slug: siteSlug }}
            activeOptions={{ exact: true }}
            activeProps={activeProps}
            onClick={onNavigate}
            className={itemClass}
          >
            <LayoutDashboardIcon aria-hidden className="size-4" />
            Overview
          </Link>
          <Link
            to="/sites/$slug/deployments"
            params={{ slug: siteSlug }}
            activeProps={activeProps}
            onClick={onNavigate}
            className={itemClass}
          >
            <HistoryIcon aria-hidden className="size-4" />
            Deployments
          </Link>
          <Link
            to="/sites/$slug/settings"
            params={{ slug: siteSlug }}
            hash="domains"
            onClick={onNavigate}
            className={itemClass}
          >
            <GlobeIcon aria-hidden className="size-4" />
            Domains
          </Link>
          <Link
            to="/sites/$slug/settings"
            params={{ slug: siteSlug }}
            activeProps={activeProps}
            onClick={onNavigate}
            className={itemClass}
          >
            <SettingsIcon aria-hidden className="size-4" />
            Settings
          </Link>
        </>
      ) : (
        <>
          <Link
            to="/"
            onClick={onNavigate}
            aria-current={onSitesPage ? "page" : undefined}
            className={cn(
              itemClass,
              "mt-1 font-medium",
              onSitesPage && "bg-nav-active",
            )}
          >
            <LayoutGridIcon aria-hidden className="size-4" />
            Sites
          </Link>
          <SiteNav onNavigate={onNavigate} />
        </>
      )}
      <div className="mt-auto pt-4">
        <AgentStatusCard />
      </div>
    </nav>
  );
}
