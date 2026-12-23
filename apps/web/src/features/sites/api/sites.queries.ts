import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { domainsQueryOptions } from "@/features/domains/api/domains.queries";
import { createSite, fetchSites } from "./sites.api";

export const sitesQueryOptions = queryOptions({
  queryKey: ["sites"],
  queryFn: fetchSites,
});

export function useCreateSiteMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createSite,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: sitesQueryOptions.queryKey }),
        queryClient.invalidateQueries({
          queryKey: domainsQueryOptions.queryKey,
        }),
      ]),
  });
}
