import { useQuery } from "@tanstack/react-query";
import { sitesQueryOptions } from "../api/sites.queries";

export function useSite(slug: string) {
  const { data, isPending, error } = useQuery(sitesQueryOptions);
  return {
    site: data?.find((site) => site.slug === slug),
    isPending,
    error,
  };
}
