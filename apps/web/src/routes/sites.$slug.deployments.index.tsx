import { createFileRoute } from "@tanstack/react-router";
import { DeploymentsPage } from "@/features/deployments/components/deployments-page";

export const Route = createFileRoute("/sites/$slug/deployments/")({
  component: function SiteDeploymentsRoute() {
    const { slug } = Route.useParams();
    return <DeploymentsPage slug={slug} />;
  },
});
