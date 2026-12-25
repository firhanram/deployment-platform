import { Link, useNavigate } from "@tanstack/react-router";
import { BoxIcon, ScrollTextIcon } from "lucide-react";
import { TopBar } from "@/components/layout/top-bar";
import { CardPlaceholder, PageNotice } from "@/components/page-notice";
import { Button, buttonVariants } from "@/components/ui/button";
import { AgentOfflineNotice } from "@/features/agent/components/agent-status";
import { useCreateDeploymentMutation } from "@/features/deployments/api/deployments.queries";
import { LogPanel } from "@/features/deployments/components/log-viewer";
import { useSiteDeployments } from "@/features/deployments/hooks/use-site-deployments";
import {
  type Deployment,
  shortCommit,
} from "@/features/deployments/model/deployment";
import { SiteNotFound } from "@/features/sites/components/site-not-found";
import { useSite } from "@/features/sites/hooks/use-site";
import type { Site } from "@/features/sites/model/site";
import { useDelayed } from "@/lib/use-delayed";
import { useSiteLog } from "../hooks/use-site-log";
import { type SiteLogView, siteLogView } from "../model/site-log";

export function SiteLogsPage({ slug }: { slug: string }) {
  const { site, isPending, error } = useSite(slug);

  if (site) return <SiteLogsContent site={site} />;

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

function SiteLogsContent({ site }: { site: Site }) {
  const log = useSiteLog(site.id);
  const { deployments, live, isPending, error } = useSiteDeployments(site.id);
  const hasLive = isPending || error ? undefined : live !== undefined;
  const view = siteLogView(log, log.connection, hasLive);
  const showPlaceholder = useDelayed(view.kind === "loading", 300);
  const source = deployments.find(
    (deployment) => deployment.id === log.deploymentId,
  );

  return (
    <>
      <TopBar crumbs={[{ label: "Logs" }]} />
      <main id="content" className="flex flex-col gap-6 p-4 sm:p-8">
        <h1 className="sr-only">Logs of {site.name}</h1>
        <AgentOfflineNotice />
        {error && view.kind === "loading" ? (
          <PageNotice>
            <p role="alert">
              The site's deployments could not be loaded. Reload the page to try
              again.
            </p>
          </PageNotice>
        ) : view.kind === "loading" ? (
          showPlaceholder && <CardPlaceholder />
        ) : view.kind === "deleted" ? (
          <PageNotice>
            <ScrollTextIcon
              aria-hidden
              className="size-6 text-muted-foreground"
            />
            <p role="status">This site was deleted, so its log has stopped.</p>
            <Link to="/" className={buttonVariants({ variant: "outline" })}>
              All sites
            </Link>
          </PageNotice>
        ) : view.kind === "not-live" ? (
          <NotLive site={site} deployed={deployments.length > 0} />
        ) : (
          <LogPanel
            title="Log"
            collapsible={false}
            tall
            lines={log.lines}
            status={
              log.deploymentId && (
                <DeploymentLink
                  site={site}
                  id={log.deploymentId}
                  deployment={source}
                />
              )
            }
            notice={noticeText(view)}
            emptyMessage={emptyText(view)}
          />
        )}
      </main>
    </>
  );
}

type LogShown = Extract<SiteLogView, { kind: "log" }>;

const noticeText = (view: LogShown) =>
  view.notice === "reconnecting"
    ? "Connection lost. Reconnecting…"
    : view.notice === "agent-offline"
      ? "The agent is not connected. New lines appear once it is back."
      : undefined;

const emptyText = (view: LogShown) =>
  view.empty === "waiting"
    ? "Waiting for output…"
    : view.empty === "agent-offline"
      ? "The log starts once the agent is back."
      : "Loading the log…";

function DeploymentLink({
  site,
  id,
  deployment,
}: {
  site: Site;
  id: string;
  deployment: Deployment | undefined;
}) {
  const label = deployment?.commit
    ? `Deployment ${shortCommit(deployment.commit)}`
    : "Live deployment";
  return (
    <Link
      to="/sites/$slug/deployments/$id"
      params={{ slug: site.slug, id }}
      className="truncate underline-offset-4 hover:text-foreground hover:underline"
    >
      {label}
    </Link>
  );
}

function NotLive({ site, deployed }: { site: Site; deployed: boolean }) {
  const deploy = useCreateDeploymentMutation();
  const navigate = useNavigate();

  const start = () =>
    deploy.mutate(site.id, {
      onSuccess: (queued) =>
        navigate({
          to: "/sites/$slug/deployments/$id",
          params: { slug: site.slug, id: queued.id },
        }),
    });

  return (
    <PageNotice>
      <BoxIcon aria-hidden className="size-6 text-muted-foreground" />
      <p>
        {deployed
          ? "No deployment is live, so nothing is writing a log."
          : "Not deployed yet. The log starts once a deployment is live."}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={start} disabled={deploy.isPending}>
          Deploy
        </Button>
        {deployed && (
          <Link
            to="/sites/$slug/deployments"
            params={{ slug: site.slug }}
            className={buttonVariants({ variant: "outline" })}
          >
            View deployments
          </Link>
        )}
      </div>
      {deploy.error && (
        <p role="alert" className="text-destructive">
          {deploy.error.message}
        </p>
      )}
    </PageNotice>
  );
}
