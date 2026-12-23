import { useQuery } from "@tanstack/react-query";
import { useStore } from "@tanstack/react-store";
import { useDelayed } from "@/lib/use-delayed";
import { sitesQueryOptions } from "../api/sites.queries";
import { filterSites } from "../model/site";
import { setSiteSearch, siteSearchStore } from "../store/site-search.store";

export const searchThreshold = 5;

export function useSiteList() {
  const search = useStore(siteSearchStore, (state) => state);
  const { data = [], isPending, error } = useQuery(sitesQueryOptions);

  return {
    sites: data.length > searchThreshold ? filterSites(data, search) : data,
    total: data.length,
    showSearch: data.length > searchThreshold,
    search,
    setSearch: setSiteSearch,
    isPending,
    showPlaceholders: useDelayed(isPending, 300),
    error,
  };
}
