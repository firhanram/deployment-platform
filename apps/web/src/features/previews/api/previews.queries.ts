import { useMutation, useQueryClient } from "@tanstack/react-query";
import { siteDeploymentsQueryOptions } from "@/features/deployments/api/deployments.queries";
import type { Deployment } from "@/features/deployments/model/deployment";
import { retryPreview } from "./previews.api";

export function useRetryPreviewMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: retryPreview,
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
