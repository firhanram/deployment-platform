import { useQuery } from "@tanstack/react-query";
import { useDelayed } from "@/lib/use-delayed";
import { siteDeploymentsQueryOptions } from "../api/deployments.queries";
import { isInProgress } from "../model/deployment";

export function useSiteDeployments(siteId: string) {
  const { data, isPending, error } = useQuery(
    siteDeploymentsQueryOptions(siteId),
  );
  const deployments = data ?? [];
  return {
    deployments,
    live: deployments.find((deployment) => deployment.status === "live"),
    inProgress: deployments.some(isInProgress),
    isPending,
    showPlaceholders: useDelayed(isPending, 300),
    error,
  };
}
