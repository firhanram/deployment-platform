import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { type Deployment, latestBySite } from "../model/deployment";
import { createDeployment, fetchLatestDeployments } from "./deployments.api";

export const latestDeploymentsQueryOptions = queryOptions({
  queryKey: ["deployments", "latest"],
  queryFn: fetchLatestDeployments,
  select: latestBySite,
});

export function useCreateDeploymentMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createDeployment,
    // Shown at once, so the button cannot be pressed again before the refetch.
    onSuccess: (deployment) =>
      queryClient.setQueryData<Deployment[]>(
        latestDeploymentsQueryOptions.queryKey,
        (latest = []) => [
          ...latest.filter((other) => other.siteId !== deployment.siteId),
          deployment,
        ],
      ),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: latestDeploymentsQueryOptions.queryKey,
      }),
  });
}
