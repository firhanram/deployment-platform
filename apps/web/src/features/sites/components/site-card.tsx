import { Link } from "@tanstack/react-router";
import { GitCommitHorizontalIcon } from "lucide-react";
import { DeployButton } from "@/features/deployments/components/deploy-button";
import { DeploymentTrack } from "@/features/deployments/components/deployment-track";
import { StatusLabel } from "@/features/deployments/components/status-label";
import { useLatestDeployment } from "@/features/deployments/hooks/use-latest-deployment";
import { deploymentSource } from "@/features/deployments/model/deployment";
import { AddressFailure } from "@/features/domains/components/address-failure";
import { useSiteAddress } from "@/features/domains/hooks/use-site-address";
import { useNow } from "@/lib/use-now";
import { type Site, siteAddress } from "../model/site";

export function SiteCard({ site, domain }: { site: Site; domain: string }) {
  const latest = useLatestDeployment(site.id);
  const now = useNow();
  const address = useSiteAddress(site.id);

  return (
    <article className="flex h-full flex-col gap-3.5 rounded-lg border bg-card p-5">
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-full border font-medium text-sm"
        >
          {site.name.trim().charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1 text-sm">
          <h3 className="truncate font-medium">
            <Link
              to="/sites/$slug"
              params={{ slug: site.slug }}
              className="hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            >
              {site.name}
            </Link>
          </h3>
          <p className="truncate text-muted-foreground">
            {address?.hostname ?? siteAddress(site.slug, domain)}
          </p>
        </div>
        {latest.deployment && <StatusLabel status={latest.deployment.status} />}
      </div>
      {address?.status === "failed" && (
        <AddressFailure address={address} siteName={site.name} />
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
              className="underline underline-offset-4"
            >
              Try again in settings
            </Link>
          </p>
        ) : latest.deployment ? (
          <div className="space-y-1">
            <p className="flex items-center gap-2">
              <GitCommitHorizontalIcon
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="truncate">
                {deploymentSource(latest.deployment)}
              </span>
            </p>
            {latest.deployment.status === "queued" && (
              <p className="text-muted-foreground">Deployment queued</p>
            )}
          </div>
        ) : latest.isPending ? null : latest.error ? (
          <p role="alert" className="text-destructive">
            Deployments could not be loaded. Reload the page to try again.
          </p>
        ) : (
          <div className="flex flex-col items-start gap-3.5">
            <p className="text-muted-foreground">Not deployed yet.</p>
            <DeployButton siteId={site.id} siteName={site.name} />
          </div>
        )}
      </div>
      {latest.deployment && (
        <DeploymentTrack
          deployment={latest.deployment}
          now={now}
          size="compact"
        />
      )}
    </article>
  );
}

export function SiteCardPlaceholder() {
  return (
    <div
      aria-hidden
      className="flex flex-col gap-3.5 rounded-lg border bg-card p-5"
    >
      <div className="flex items-center gap-3">
        <span className="size-9 animate-pulse rounded-full bg-muted" />
        <div className="flex-1 space-y-2">
          <div className="h-3.5 w-1/3 animate-pulse rounded bg-muted" />
          <div className="h-3.5 w-1/2 animate-pulse rounded bg-muted" />
        </div>
      </div>
      <div className="h-3.5 w-1/4 animate-pulse rounded bg-muted" />
    </div>
  );
}
