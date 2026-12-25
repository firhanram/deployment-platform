import { Link } from "@tanstack/react-router";
import { BoxIcon } from "lucide-react";
import type { ReactNode } from "react";
import { CardPlaceholder, PageNotice } from "@/components/page-notice";
import { Button, buttonVariants } from "@/components/ui/button";
import { SitePreview } from "@/features/previews/components/site-preview";
import type { Site } from "@/features/sites/model/site";
import { MemoryUsage } from "@/features/usage/components/memory-usage";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";
import { useSiteDeployments } from "../hooks/use-site-deployments";
import type { Deployment } from "../model/deployment";
import { DeploymentRow } from "./deployment-row";
import {
  DeploymentFacts,
  DeploymentOutcome,
  DeploymentSummary,
} from "./deployment-summary";
import { DeploymentTrack } from "./deployment-track";

export function SiteOverview({
  site,
  address,
  onDeploy,
  deploying,
}: {
  site: Site;
  address: string;
  onDeploy: () => void;
  deploying: boolean;
}) {
  const { deployments, live, inProgress, isPending, showPlaceholders, error } =
    useSiteDeployments(site.id);
  const now = useNow();

  if (isPending) {
    return showPlaceholders ? (
      <>
        <CardPlaceholder />
        <CardPlaceholder />
      </>
    ) : null;
  }
  if (error) {
    return (
      <PageNotice>
        <p role="alert">
          Deployments could not be loaded. Reload the page to try again.
        </p>
      </PageNotice>
    );
  }
  const [latest] = deployments;
  if (!latest) {
    return (
      <PageNotice>
        <BoxIcon aria-hidden className="size-6 text-muted-foreground" />
        <p>Not deployed yet.</p>
        <Button onClick={onDeploy} disabled={deploying}>
          Deploy
        </Button>
      </PageNotice>
    );
  }

  const newer = latest.status !== "live" ? latest : undefined;
  const earlier = deployments.filter(
    (deployment) => deployment !== newer && deployment !== live,
  );

  return (
    <>
      {newer && (
        <DeploymentCard
          title="Latest deployment"
          deployment={newer}
          site={site}
          address={address}
          live={live}
          now={now}
          showPreview={!live}
        />
      )}
      {live && (
        <DeploymentCard
          title="Live deployment"
          deployment={live}
          site={site}
          address={address}
          live={live}
          now={now}
          showPreview
        />
      )}
      {earlier.length > 0 && (
        <section
          aria-labelledby="earlier-deployments"
          className="rounded-lg border bg-card"
        >
          <h2
            id="earlier-deployments"
            className="border-b px-5 py-4 font-medium text-base"
          >
            Earlier deployments
          </h2>
          <ul className="divide-y">
            {earlier.map((deployment) => (
              <DeploymentRow
                key={deployment.id}
                deployment={deployment}
                site={site}
                live={live}
                siteBusy={inProgress}
                now={now}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function DeploymentCard({
  title,
  deployment,
  site,
  address,
  live,
  now,
  showPreview,
}: {
  title: string;
  deployment: Deployment;
  site: Site;
  address: string;
  live: Deployment | undefined;
  now: number;
  // The live card already shows the site, so a newer deployment's card
  // shows a preview only while the site has never been live.
  showPreview: boolean;
}) {
  const id = `deployment-${deployment.id}`;

  return (
    <section aria-labelledby={id} className="rounded-lg border bg-card">
      <CardHeader id={id} title={title}>
        <Link
          to="/sites/$slug/deployments/$id"
          params={{ slug: site.slug, id: deployment.id }}
          className={buttonVariants({ variant: "outline", size: "lg" })}
        >
          View deployment
        </Link>
        {deployment.status === "live" && (
          <a
            href={`https://${address}`}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            Visit
          </a>
        )}
      </CardHeader>
      <div className="p-5">
        <DeploymentSummary
          preview={
            showPreview && (
              <SitePreview deployment={deployment} address={address} />
            )
          }
        >
          <DeploymentOutcome deployment={deployment} live={live} />
          <DeploymentFacts
            deployment={deployment}
            address={address}
            now={now}
            memory={
              deployment.status === "live" && (
                <MemoryUsage siteId={site.id} now={now} />
              )
            }
          />
        </DeploymentSummary>
      </div>
      <div className="border-t p-5">
        <DeploymentTrack deployment={deployment} now={now} estimate={live} />
      </div>
    </section>
  );
}

export function CardHeader({
  id,
  title,
  children,
  className,
}: {
  id: string;
  title: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-14 flex-wrap items-center justify-between gap-3 border-b px-5 py-2.5",
        className,
      )}
    >
      <h2 id={id} className="font-medium text-base">
        {title}
      </h2>
      {children && <div className="flex gap-2">{children}</div>}
    </div>
  );
}
