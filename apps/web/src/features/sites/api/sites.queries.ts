import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { createDeployment } from "@/features/deployments/api/deployments.api";
import { domainsQueryOptions } from "@/features/domains/api/domains.queries";
import { type CreateSiteInput, isBeingDeleted, type Site } from "../model/site";
import { createSite, deleteSite, fetchSites } from "./sites.api";

export const sitesQueryOptions = queryOptions({
  queryKey: ["sites"],
  queryFn: fetchSites,
  // A deleted site stays listed until the agent has removed it.
  refetchInterval: (query) => (isBeingDeleted(query.state.data) ? 5000 : false),
});

// A new site deploys at once. If that cannot be queued, the site is still
// added, and its page offers Deploy.
const createAndDeploySite = async (input: CreateSiteInput) => {
  const site = await createSite(input);
  await createDeployment(site.id).catch(() => undefined);
  return site;
};

export function useCreateSiteMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createAndDeploySite,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["deployments"] }),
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
