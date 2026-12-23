import { useQuery } from "@tanstack/react-query";
import { addressesQueryOptions } from "../api/domains.queries";

export function useSiteAddress(siteId: string) {
  const { data } = useQuery(addressesQueryOptions);
  return data?.get(siteId);
}
