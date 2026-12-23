import { createFileRoute } from "@tanstack/react-router";
import { DeploymentPage } from "@/features/deployments/components/deployment-page";

export const Route = createFileRoute("/sites/$slug/deployments/$id")({
  component: function DeploymentRoute() {
    const { slug, id } = Route.useParams();
    return <DeploymentPage slug={slug} id={id} />;
  },
});
