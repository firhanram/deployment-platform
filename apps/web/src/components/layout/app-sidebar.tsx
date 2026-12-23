import { Link, useRouterState } from "@tanstack/react-router";
import { LayersIcon, LayoutGridIcon } from "lucide-react";
import { AgentStatusCard } from "@/features/agent/components/agent-status";
import { SiteNav } from "@/features/sites/components/site-nav";
import { cn } from "@/lib/utils";

export function AppSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  const onSitesPage = pathname === "/" || pathname === "/sites/new";

  return (
    <nav
      aria-label="Main"
      className="flex h-full flex-col gap-1 overflow-y-auto p-3"
    >
      <div className="flex h-10 items-center gap-2.5 px-2.5 font-medium text-sm">
        <LayersIcon aria-hidden className="size-[18px]" />
        Deployment Platform
      </div>
      <Link
        to="/"
        onClick={onNavigate}
        aria-current={onSitesPage ? "page" : undefined}
        className={cn(
          "mt-1 flex h-9 items-center gap-2.5 rounded-md px-2.5 font-medium text-sm hover:bg-nav-active focus-visible:outline-2 focus-visible:outline-ring",
          onSitesPage && "bg-nav-active",
        )}
      >
        <LayoutGridIcon aria-hidden className="size-4" />
        Sites
      </Link>
      <SiteNav onNavigate={onNavigate} />
      <div className="mt-auto pt-4">
        <AgentStatusCard />
      </div>
    </nav>
  );
}
