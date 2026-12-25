import { Link, useRouterState } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  GlobeIcon,
  HistoryIcon,
  LayersIcon,
  LayoutDashboardIcon,
  LayoutGridIcon,
  ScrollTextIcon,
  SettingsIcon,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar";
import { AgentStatusCard } from "@/features/agent/components/agent-status";
import { activeLinkProps } from "./active-link";

const sitePage = /^\/sites\/([^/]+)(?:\/.*)?$/;

export function AppSidebar() {
  const { setOpenMobile } = useSidebar();
  const closeMobile = () => setOpenMobile(false);
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  const onSitesPage = pathname === "/" || pathname === "/sites/new";
  const siteSlug = onSitesPage ? undefined : sitePage.exec(pathname)?.[1];

  return (
    <Sidebar>
      <SidebarHeader>
        <div className="flex h-10 items-center gap-2.5 px-2.5 font-medium text-sm">
          <LayersIcon aria-hidden className="size-[18px]" />
          Deployment Platform
        </div>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Main">
          {siteSlug ? (
            <SidebarGroup>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    className="h-9"
                    render={<Link to="/" onClick={closeMobile} />}
                  >
                    <ArrowLeftIcon aria-hidden />
                    <span>All sites</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
              <SidebarSeparator className="mx-0 my-1" />
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    className="h-9"
                    render={
                      <Link
                        to="/sites/$slug"
                        params={{ slug: siteSlug }}
                        activeOptions={{ exact: true }}
                        activeProps={activeLinkProps}
                        onClick={closeMobile}
                      />
                    }
                  >
                    <LayoutDashboardIcon aria-hidden />
                    <span>Overview</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    className="h-9"
                    render={
                      <Link
                        to="/sites/$slug/deployments"
                        params={{ slug: siteSlug }}
                        activeProps={activeLinkProps}
                        onClick={closeMobile}
                      />
                    }
                  >
                    <HistoryIcon aria-hidden />
                    <span>Deployments</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    className="h-9"
                    render={
                      <Link
                        to="/sites/$slug/logs"
                        params={{ slug: siteSlug }}
                        activeProps={activeLinkProps}
                        onClick={closeMobile}
                      />
                    }
                  >
                    <ScrollTextIcon aria-hidden />
                    <span>Logs</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    className="h-9"
                    render={
                      <Link
                        to="/sites/$slug/settings"
                        params={{ slug: siteSlug }}
                        hash="domains"
                        onClick={closeMobile}
                      />
                    }
                  >
                    <GlobeIcon aria-hidden />
                    <span>Domains</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    className="h-9"
                    render={
                      <Link
                        to="/sites/$slug/settings"
                        params={{ slug: siteSlug }}
                        activeProps={activeLinkProps}
                        onClick={closeMobile}
                      />
                    }
                  >
                    <SettingsIcon aria-hidden />
                    <span>Settings</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroup>
          ) : (
            <SidebarGroup>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    className="h-9 font-medium"
                    isActive={onSitesPage}
                    render={
                      <Link
                        to="/"
                        onClick={closeMobile}
                        aria-current={onSitesPage ? "page" : undefined}
                      />
                    }
                  >
                    <LayoutGridIcon aria-hidden />
                    <span>Sites</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroup>
          )}
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <AgentStatusCard />
      </SidebarFooter>
    </Sidebar>
  );
}
