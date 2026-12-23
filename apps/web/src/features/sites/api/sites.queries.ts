import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { domainsQueryOptions } from "@/features/domains/api/domains.queries";
import { isBeingDeleted, type Site } from "../model/site";
import { createSite, deleteSite, fetchSites } from "./sites.api";

export const sitesQueryOptions = queryOptions({
  queryKey: ["sites"],
  queryFn: fetchSites,
  // A deleted site stays listed until the agent has removed it.
  refetchInterval: (query) => (isBeingDeleted(query.state.data) ? 5000 : false),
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

export function useDeleteSiteMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: deleteSite,
    onSuccess: (deleting) =>
      queryClient.setQueryData<Site[]>(sitesQueryOptions.queryKey, (sites) =>
        sites?.map((site) => (site.id === deleting.id ? deleting : site)),
      ),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: sitesQueryOptions.queryKey }),
  });
}
