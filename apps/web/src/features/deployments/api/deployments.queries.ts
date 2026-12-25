import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { isCapturing } from "@/features/previews/model/preview";
import { type Deployment, isSiteBusy, latestBySite } from "../model/deployment";
import {
  createDeployment,
  fetchLatestDeployments,
  fetchSiteDeployments,
  rollBackToDeployment,
} from "./deployments.api";

// Polled quickly only while something is moving, so a finished page costs
// little but still notices deployments started elsewhere. A picture is taken
// by a cron that runs every minute, so waiting for one needs less haste.
const refreshInterval = (deployments: Deployment[] | undefined) => {
  if (!deployments) return 30_000;
  if (isSiteBusy(deployments)) return 3_000;
  if (deployments.some(isCapturing)) return 10_000;
  return 30_000;
};

export const latestDeploymentsQueryOptions = queryOptions({
  queryKey: ["deployments", "latest"],
  queryFn: fetchLatestDeployments,
  select: latestBySite,
  refetchInterval: (query) => refreshInterval(query.state.data),
});

export const siteDeploymentsQueryOptions = (siteId: string) =>
  queryOptions({
    queryKey: ["deployments", "site", siteId],
    queryFn: () => fetchSiteDeployments(siteId),
    refetchInterval: (query) => refreshInterval(query.state.data),
  });

export function useRollBackMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: rollBackToDeployment,
    onSuccess: (deployment) =>
      queryClient.setQueryData<Deployment[]>(
        siteDeploymentsQueryOptions(deployment.siteId).queryKey,
        (deployments = []) =>
          deployments.map((other) =>
            other.id === deployment.id ? deployment : other,
          ),
      ),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["deployments"] }),
  });
}

export function useCreateDeploymentMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createDeployment,
    // Shown at once, so the button cannot be pressed again before the refetch.
    onSuccess: (deployment) => {
      queryClient.setQueryData<Deployment[]>(
        latestDeploymentsQueryOptions.queryKey,
        (latest = []) => [
          ...latest.filter((other) => other.siteId !== deployment.siteId),
          deployment,
        ],
      );
      queryClient.setQueryData<Deployment[]>(
        siteDeploymentsQueryOptions(deployment.siteId).queryKey,
        (deployments = []) => [deployment, ...deployments],
      );
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["deployments"] }),
  });
}
