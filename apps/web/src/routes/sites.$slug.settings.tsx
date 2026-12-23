import { createFileRoute } from "@tanstack/react-router";
import { SiteSettingsPage } from "@/features/sites/components/site-settings-page";

export const Route = createFileRoute("/sites/$slug/settings")({
  component: SiteSettingsRoute,
});

function SiteSettingsRoute() {
  const { slug } = Route.useParams();
  return <SiteSettingsPage slug={slug} />;
}
