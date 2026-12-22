import { useQuery } from "@tanstack/react-query";
import { useStore } from "@tanstack/react-store";
import { sitesQueryOptions } from "../api/sites.queries";
import { filterSites } from "../model/site";
import { setSiteSearch, siteSearchStore } from "../store/site-search.store";

export function useSiteList() {
  const search = useStore(siteSearchStore, (state) => state);
  const { data = [], isPending, error } = useQuery(sitesQueryOptions);

  return {
    sites: filterSites(data, search),
    search,
    setSearch: setSiteSearch,
    isPending,
    error,
  };
}
