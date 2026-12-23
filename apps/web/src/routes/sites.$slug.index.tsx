import { createFileRoute } from "@tanstack/react-router";
import { SitePage } from "@/features/sites/components/site-page";

export const Route = createFileRoute("/sites/$slug/")({
  component: function SiteRoute() {
    const { slug } = Route.useParams();
    return <SitePage slug={slug} />;
  },
});
