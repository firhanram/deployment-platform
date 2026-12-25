import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { TopBar } from "@/components/layout/top-bar";
import { CardPlaceholder, PageNotice } from "@/components/page-notice";
import { Button, buttonVariants } from "@/components/ui/button";
import { AgentOfflineNotice } from "@/features/agent/components/agent-status";
import { SitePreview } from "@/features/previews/components/site-preview";
import { SiteNotFound } from "@/features/sites/components/site-not-found";
import { useAddressDomain } from "@/features/sites/hooks/use-address-domain";
import { useSite } from "@/features/sites/hooks/use-site";
import { type Site, siteAddress } from "@/features/sites/model/site";
import { formatDuration } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";
import { useCreateDeploymentMutation } from "../api/deployments.queries";
import { useSiteDeployments } from "../hooks/use-site-deployments";
import {
  type Deployment,
  deploymentDuration,
  shortCommit,
} from "../model/deployment";
import {
  DeploymentFacts,
  DeploymentOutcome,
  DeploymentSummary,
} from "./deployment-summary";
import { DeploymentTrack } from "./deployment-track";
import { LogViewer } from "./log-viewer";
import { CardHeader } from "./site-overview";

export function DeploymentPage({ slug, id }: { slug: string; id: string }) {
  const { site, isPending, error } = useSite(slug);

  if (site) return <DeploymentContent site={site} id={id} />;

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

function DeploymentContent({ site, id }: { site: Site; id: string }) {
  const { deployments, live, inProgress, isPending, showPlaceholders, error } =
    useSiteDeployments(site.id);
  const deployment = deployments.find((candidate) => candidate.id === id);
  const label = deployment?.commit
    ? shortCommit(deployment.commit)
    : "Deployment";

  return (
    <>
      <TopBar
        crumbs={[
          { label: site.name, to: "/sites/$slug", params: { slug: site.slug } },
          { label },
        ]}
      />
      <main id="content" className="flex flex-col gap-6 p-4 sm:p-8">
        <h1 className="sr-only">
          {site.name}, deployment {label}
        </h1>
        <AgentOfflineNotice />
        {isPending ? (
          showPlaceholders && (
            <>
              <CardPlaceholder />
              <CardPlaceholder />
            </>
          )
        ) : error ? (
          <PageNotice>
            <p role="alert">
              The deployment could not be loaded. Reload the page to try again.
            </p>
          </PageNotice>
        ) : deployment ? (
          <DeploymentDetails
            site={site}
            deployment={deployment}
            live={live}
            inProgress={inProgress}
          />
        ) : (
          <PageNotice>
            <p>
              This deployment does not exist. It may belong to another site.
            </p>
          </PageNotice>
        )}
      </main>
    </>
  );
}

function DeploymentDetails({
  site,
  deployment,
  live,
  inProgress,
}: {
  site: Site;
  deployment: Deployment;
  live: Deployment | undefined;
  inProgress: boolean;
}) {
  const address = siteAddress(site.slug, useAddressDomain());
  const now = useNow();
  const navigate = useNavigate();
  const deploy = useCreateDeploymentMutation();
  const queryClient = useQueryClient();
  const refreshStatus = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["deployments"] }),
    [queryClient],
  );
  const isLive = deployment.status === "live";
  const duration = deploymentDuration(deployment, now);

  const deployAgain = () =>
    deploy.mutate(site.id, {
      onSuccess: (queued) =>
        navigate({
          to: "/sites/$slug/deployments/$id",
          params: { slug: site.slug, id: queued.id },
        }),
    });

  return (
    <>
      <section
        aria-labelledby="deployment-details"
        className="rounded-lg border bg-card"
      >
        <CardHeader id="deployment-details" title="Deployment details">
          {isLive && (
            <a
              href={`https://${address}`}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ size: "lg" })}
            >
              Visit
            </a>
          )}
          <Button
            size="lg"
            variant={isLive ? "outline" : "default"}
            disabled={inProgress || deploy.isPending}
            onClick={deployAgain}
          >
            Deploy again
          </Button>
        </CardHeader>
        <div className="space-y-6 p-5">
          {deploy.error && (
            <p role="alert" className="text-destructive text-sm">
              {deploy.error.message}
            </p>
          )}
          <DeploymentSummary
            preview={<SitePreview deployment={deployment} address={address} />}
          >
            <DeploymentOutcome deployment={deployment} live={live} />
            <DeploymentFacts
              deployment={deployment}
              address={address}
              now={now}
            />
          </DeploymentSummary>
        </div>
      </section>
      <Collapsible
        title="Steps"
        aside={duration === null ? null : formatDuration(duration)}
      >
        <DeploymentTrack
          deployment={deployment}
          now={now}
          size="waterfall"
          estimate={live}
        />
      </Collapsible>
      <LogViewer deploymentId={deployment.id} onEnd={refreshStatus} />
    </>
  );
}

function Collapsible({
  title,
  aside,
  children,
}: {
  title: string;
  aside: string | null;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const bodyId = useId();

  return (
    <section className="rounded-lg border bg-card">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
          className="flex min-h-14 w-full items-center gap-2 px-5 text-left font-medium text-base focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-4 transition-transform motion-reduce:transition-none",
              !open && "-rotate-90",
            )}
          />
          <span className="flex-1">{title}</span>
          {aside && (
            <span className="font-normal text-muted-foreground text-sm tabular-nums">
              {aside}
            </span>
          )}
        </button>
      </h2>
      <div id={bodyId} hidden={!open} className="border-t p-5">
        {children}
      </div>
    </section>
  );
}
