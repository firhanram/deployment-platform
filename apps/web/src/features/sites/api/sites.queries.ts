import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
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
      queryClient.invalidateQueries({ queryKey: sitesQueryOptions.queryKey }),
  });
}
