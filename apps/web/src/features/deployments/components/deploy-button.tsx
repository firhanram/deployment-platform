import { Button } from "@/components/ui/button";
import { useCreateDeploymentMutation } from "../api/deployments.queries";

export function DeployButton({
  siteId,
  siteName,
}: {
  siteId: string;
  siteName: string;
}) {
  const deploy = useCreateDeploymentMutation();

  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        variant="outline"
        size="lg"
        aria-label={`Deploy ${siteName}`}
        disabled={deploy.isPending}
        onClick={() => deploy.mutate(siteId)}
      >
        Deploy
      </Button>
      {deploy.error && (
        <p role="alert" className="text-destructive text-sm">
          {deploy.error.message}
        </p>
      )}
    </div>
  );
}
