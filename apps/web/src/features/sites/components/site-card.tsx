import { Link } from "@tanstack/react-router";
import { FolderGit2Icon, GitBranchIcon } from "lucide-react";
import { RelativeTime } from "@/components/relative-time";
import { DeployButton } from "@/features/deployments/components/deploy-button";
import { DeploymentTrack } from "@/features/deployments/components/deployment-track";
import { StatusLabel } from "@/features/deployments/components/status-label";
import { useLatestDeployment } from "@/features/deployments/hooks/use-latest-deployment";
import { useSiteDeployments } from "@/features/deployments/hooks/use-site-deployments";
import {
  type Deployment,
  deploymentDuration,
  deploymentSource,
} from "@/features/deployments/model/deployment";
import { AddressFailure } from "@/features/domains/components/address-failure";
import { useSiteAddress } from "@/features/domains/hooks/use-site-address";
import { formatDuration } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { type Site, siteAddress, siteInitial } from "../model/site";

export function SiteCard({ site, domain }: { site: Site; domain: string }) {
  const latest = useLatestDeployment(site.id);
  const now = useNow();
  const address = useSiteAddress(site.id);
  const deployment = latest.deployment;

  return (
    <article className="relative flex h-full flex-col overflow-hidden rounded-lg border bg-card transition-colors hover:border-foreground/20">
      <div className="flex flex-1 flex-col gap-4 p-5">
        <div className="flex items-center gap-3">
          <span
            aria-hidden
            className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-canvas font-semibold text-sm"
          >
            {siteInitial(site.name)}
          </span>
          <div className="min-w-0 flex-1 text-sm">
            <h3 className="truncate font-medium">
              <Link
                to="/sites/$slug"
                params={{ slug: site.slug }}
                className="after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ring"
              >
                {site.name}
              </Link>
            </h3>
            <p className="truncate text-muted-foreground">
              {address?.hostname ?? siteAddress(site.slug, domain)}
            </p>
          </div>
          {deployment && <StatusLabel status={deployment.status} />}
        </div>
        <p className="flex max-w-full items-center gap-1.5 self-start rounded-full bg-muted py-0.5 pr-2.5 pl-2 font-medium text-[13px]">
          <FolderGit2Icon aria-hidden className="size-3.5 shrink-0" />
          <span className="sr-only">Repository </span>
          <span className="truncate">{site.repository}</span>
        </p>
        {address?.status === "failed" && (
          <div className="relative z-10">
            <AddressFailure address={address} siteName={site.name} />
          </div>
        )}
        <div aria-live="polite" className="text-sm">
          {site.deletion === "removing" ? (
            <p className="text-muted-foreground">
              Deleting. The site disappears once the agent has removed it.
            </p>
          ) : site.deletion === "failed" ? (
            <p className="text-destructive">
              The site could not be deleted.{" "}
              <Link
                to="/sites/$slug/settings"
                params={{ slug: site.slug }}
                className="relative z-10 underline underline-offset-4"
              >
                Try again in settings
              </Link>
            </p>
          ) : deployment ? (
            <div className="space-y-1">
              <p className="truncate">{deploymentSource(deployment)}</p>
              <p className="flex items-center gap-1.5 text-muted-foreground">
                {deployment.status === "queued" ? (
                  <span>Deployment queued on</span>
                ) : (
                  <span>
                    {deployment.status === "building" && "Started "}
                    <RelativeTime
                      iso={deployment.createdAt}
                      now={now}
                      lowercase={deployment.status === "building"}
                    />{" "}
                    on
                  </span>
                )}
                <GitBranchIcon aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate font-mono text-[13px]">
                  {deployment.branch}
                </span>
              </p>
            </div>
          ) : latest.isPending ? null : latest.error ? (
            <p role="alert" className="text-destructive">
              Deployments could not be loaded. Reload the page to try again.
            </p>
          ) : (
            <div className="relative z-10 flex flex-col items-start gap-3">
              <p className="text-muted-foreground">Not deployed yet.</p>
              <DeployButton siteId={site.id} siteName={site.name} />
            </div>
          )}
        </div>
      </div>
      {deployment && (
        <div className="flex items-center gap-4 border-t px-5 py-3.5">
          <DeploymentTrack
            deployment={deployment}
            now={now}
            size="compact"
            className="min-w-0 flex-1"
          />
          {deployment.status === "failed" ? (
            <FailedNote siteId={site.id} />
          ) : (
            <Duration deployment={deployment} now={now} />
          )}
        </div>
      )}
    </article>
  );
}

function Duration({
  deployment,
  now,
}: {
  deployment: Deployment;
  now: number;
}) {
  const duration = deploymentDuration(deployment, now);
  if (duration === null) return null;
  return (
    <span className="shrink-0 text-muted-foreground text-sm tabular-nums">
      {formatDuration(duration)}
    </span>
  );
}

function FailedNote({ siteId }: { siteId: string }) {
  const { live } = useSiteDeployments(siteId);
  return (
    <span className="shrink-0 text-muted-foreground text-sm">
      {live ? "Previous version online" : "Offline"}
    </span>
  );
}

export function SiteCardPlaceholder() {
  return (
    <div
      aria-hidden
      className="flex flex-col gap-4 rounded-lg border bg-card p-5"
    >
      <div className="flex items-center gap-3">
        <span className="size-9 animate-pulse rounded-lg bg-muted" />
        <div className="flex-1 space-y-2">
          <div className="h-3.5 w-1/3 animate-pulse rounded bg-muted" />
          <div className="h-3.5 w-1/2 animate-pulse rounded bg-muted" />
        </div>
      </div>
      <div className="h-5 w-2/5 animate-pulse rounded-full bg-muted" />
      <div className="h-3.5 w-1/2 animate-pulse rounded bg-muted" />
    </div>
  );
}
