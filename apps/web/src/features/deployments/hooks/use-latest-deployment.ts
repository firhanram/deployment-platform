import { useQuery } from "@tanstack/react-query";
import { latestDeploymentsQueryOptions } from "../api/deployments.queries";

export function useLatestDeployment(siteId: string) {
  const { data, isPending, error } = useQuery(latestDeploymentsQueryOptions);
  return { deployment: data?.get(siteId), isPending, error };
}
