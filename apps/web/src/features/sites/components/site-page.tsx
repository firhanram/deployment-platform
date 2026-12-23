import { TopBar } from "@/components/layout/top-bar";
import { Button } from "@/components/ui/button";
import { AgentOfflineNotice } from "@/features/agent/components/agent-status";
import { useCreateDeploymentMutation } from "@/features/deployments/api/deployments.queries";
import { SiteOverview } from "@/features/deployments/components/site-overview";
import { useSiteDeployments } from "@/features/deployments/hooks/use-site-deployments";
import { useAddressDomain } from "../hooks/use-address-domain";
import { useSite } from "../hooks/use-site";
import { type Site, siteAddress } from "../model/site";
import { SiteNotFound } from "./site-not-found";

export function SitePage({ slug }: { slug: string }) {
  const { site, isPending, error } = useSite(slug);

  if (site) return <SiteContent site={site} />;

  return (
    <>
      <TopBar crumbs={[{ label: "Sites", to: "/" }, { label: slug }]} />
      <main id="content" className="flex flex-col gap-6 p-4 sm:p-8">
        <AgentOfflineNotice />
        {isPending ? null : error ? (
          <p role="alert" className="text-destructive text-sm">
            {error.message}
          </p>
        ) : (
          <SiteNotFound slug={slug} />
        )}
      </main>
    </>
  );
}

function SiteContent({ site }: { site: Site }) {
  const address = siteAddress(site.slug, useAddressDomain());
  const { inProgress } = useSiteDeployments(site.id);
  const deploy = useCreateDeploymentMutation();
  const deploying = inProgress || deploy.isPending;

  return (
    <>
      <TopBar
        crumbs={[{ label: "Sites", to: "/" }, { label: site.name }]}
        action={
          <Button
            size="lg"
            aria-label={`Deploy ${site.name}`}
            disabled={deploying}
            onClick={() => deploy.mutate(site.id)}
          >
            Deploy
          </Button>
        }
      />
      <main id="content" className="flex flex-col gap-6 p-4 sm:p-8">
        <h1 className="sr-only">{site.name}</h1>
        <AgentOfflineNotice />
        {deploy.error && (
          <p role="alert" className="text-destructive text-sm">
            {deploy.error.message}
          </p>
        )}
        <SiteOverview
          site={site}
          address={address}
          deploying={deploying}
          onDeploy={() => deploy.mutate(site.id)}
        />
      </main>
    </>
  );
}
