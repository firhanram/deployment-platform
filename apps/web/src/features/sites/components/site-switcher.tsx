import { Select } from "@base-ui/react/select";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  CheckIcon,
  ChevronsUpDownIcon,
  CircleDashedIcon,
  LayoutGridIcon,
  PlusIcon,
  SearchIcon,
} from "lucide-react";
import { useState } from "react";
import { latestDeploymentsQueryOptions } from "@/features/deployments/api/deployments.queries";
import { StatusIcon } from "@/features/deployments/components/status-label";
import { statusLabels } from "@/features/deployments/model/deployment";
import { sitesQueryOptions } from "../api/sites.queries";
import { siteInitial } from "../model/site";

const allSites = "all";

const optionClass =
  "flex h-9 cursor-default select-none items-center gap-2.5 rounded-md px-2.5 text-sm outline-none data-highlighted:bg-nav-active data-selected:font-medium";

export function SiteSwitcher({ slug }: { slug?: string }) {
  const { data: sites = [] } = useQuery(sitesQueryOptions);
  const { data: latest } = useQuery(latestDeploymentsQueryOptions);
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const current = sites.find((site) => site.slug === slug);
  const currentStatus = current && latest?.get(current.id)?.status;

  const items = [
    { value: allSites, label: "All sites" },
    ...sites.map((site) => ({ value: site.slug, label: site.name })),
  ];

  return (
    <Select.FilterProvider value={query} onValueChange={setQuery}>
      <Select.Root
        items={items}
        value={current?.slug ?? allSites}
        onValueChange={(value) => {
          if (value === allSites) navigate({ to: "/" });
          else if (typeof value === "string")
            navigate({ to: "/sites/$slug", params: { slug: value } });
        }}
      >
        <Select.Trigger
          aria-label="Switch site"
          className="group flex min-w-0 items-center gap-1 rounded-md text-sm outline-none focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1">
            <span
              aria-hidden
              className="flex size-5 shrink-0 items-center justify-center rounded-[5px] border bg-card font-semibold text-[11px]"
            >
              {current ? (
                siteInitial(current.name)
              ) : (
                <LayoutGridIcon className="size-3" />
              )}
            </span>
            <span className="truncate font-medium">
              {current?.name ?? "All sites"}
            </span>
            {current &&
              (currentStatus ? (
                <StatusIcon status={currentStatus} className="size-3.5" />
              ) : (
                <CircleDashedIcon
                  aria-hidden
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
              ))}
          </span>
          <span className="flex h-7 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground group-hover:bg-nav-active group-hover:text-foreground group-data-popup-open:bg-nav-active group-data-popup-open:text-foreground">
            <ChevronsUpDownIcon aria-hidden className="size-3.5" />
          </span>
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner
            align="start"
            sideOffset={6}
            className="z-50 outline-none"
          >
            <Select.Popup className="flex max-h-[min(32rem,var(--available-height))] w-80 max-w-[calc(100vw-2rem)] origin-(--transform-origin) flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg outline-none transition-[scale,opacity] duration-150 data-ending-style:scale-95 data-starting-style:scale-95 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none">
              <div className="flex h-12 shrink-0 items-center gap-2.5 border-b pr-3 pl-3.5">
                <SearchIcon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <Select.Input
                  aria-label="Find a site"
                  placeholder="Find a site…"
                  className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
                <kbd className="hidden rounded border px-1.5 py-px font-sans text-muted-foreground text-xs sm:inline">
                  Esc
                </kbd>
              </div>
              <Select.Empty className="flex flex-col items-center gap-3 px-5 py-7 text-center text-muted-foreground text-sm empty:hidden">
                {query.trim() && (
                  <>
                    <p>No sites match “{query.trim()}”.</p>
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      className="inline-flex h-8 items-center rounded-md border bg-background px-3 font-medium text-foreground text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      Clear search
                    </button>
                  </>
                )}
              </Select.Empty>
              <Select.List className="min-h-0 flex-1 scroll-py-1.5 overflow-y-auto p-1.5 outline-none empty:hidden">
                <Select.Item value={allSites} className={optionClass}>
                  <LayoutGridIcon
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <Select.ItemText className="flex-1 truncate">
                    All sites
                  </Select.ItemText>
                  <Select.ItemIndicator>
                    <CheckIcon aria-hidden className="size-4" />
                  </Select.ItemIndicator>
                </Select.Item>
                {sites.length > 0 && (
                  <Select.Separator className="-mx-1.5 my-1.5 h-px bg-border" />
                )}
                {sites.map((site) => {
                  const status = latest?.get(site.id)?.status;
                  return (
                    <Select.Item
                      key={site.id}
                      value={site.slug}
                      label={site.name}
                      className={optionClass}
                    >
                      {status ? (
                        <StatusIcon status={status} />
                      ) : (
                        <CircleDashedIcon
                          aria-hidden
                          className="size-4 shrink-0 text-muted-foreground"
                        />
                      )}
                      <Select.ItemText className="flex-1 truncate">
                        {site.name}
                      </Select.ItemText>
                      <span className="sr-only">
                        ,{" "}
                        {status
                          ? statusLabels[status].toLowerCase()
                          : "not deployed"}
                      </span>
                      <Select.ItemIndicator>
                        <CheckIcon aria-hidden className="size-4" />
                      </Select.ItemIndicator>
                    </Select.Item>
                  );
                })}
              </Select.List>
              <div className="shrink-0 border-t p-1.5">
                <Link
                  to="/sites/new"
                  className="flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm outline-none hover:bg-nav-active focus-visible:bg-nav-active"
                >
                  <PlusIcon aria-hidden className="size-4" />
                  Add site
                </Link>
              </div>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </Select.FilterProvider>
  );
}
