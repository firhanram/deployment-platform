import { createFileRoute } from "@tanstack/react-router";
import { SiteLogsPage } from "@/features/site-logs/components/site-logs-page";

export const Route = createFileRoute("/sites/$slug/logs")({
  component: function SiteLogsRoute() {
    const { slug } = Route.useParams();
    return <SiteLogsPage slug={slug} />;
  },
});
