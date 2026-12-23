import { Link } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GlobeIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { RelativeTime } from "@/components/relative-time";
import { formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import {
  type Deployment,
  deploymentDuration,
  failureTitle,
  isInProgress,
  shortCommit,
} from "../model/deployment";
import { DeploymentTrack } from "./deployment-track";
import { StatusLabel } from "./status-label";

export function DeploymentFacts({
  deployment,
  address,
  now,
}: {
  deployment: Deployment;
  address: string;
  now: number;
}) {
  const duration = deploymentDuration(deployment, now);

  return (
    <dl className="grid gap-6 text-sm">
      <div className="grid gap-4 sm:grid-cols-3">
        <Fact label="Status">
          <StatusLabel status={deployment.status} />
        </Fact>
        <Fact label="Created">
          <RelativeTime iso={deployment.createdAt} now={now} />
        </Fact>
        <Fact label="Duration">
          <span className="tabular-nums">
            {duration === null
              ? "Not started"
              : isInProgress(deployment)
                ? `${formatDuration(duration)} so far`
                : formatDuration(duration)}
          </span>
        </Fact>
      </div>
      <Fact label="Address">
        <span className="flex items-center gap-2">
          <GlobeIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
          />
          {deployment.status === "live" ? (
            <a
              href={`https://${address}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 hover:underline"
            >
              {address}
              <ArrowUpRightIcon aria-hidden className="size-3.5" />
            </a>
          ) : (
            address
          )}
        </span>
      </Fact>
      <Fact label="Source">
        <span className="flex items-center gap-2">
          <GitBranchIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
          />
          <span className="sr-only">Branch </span>
          <span className="font-mono text-[13px]">{deployment.branch}</span>
        </span>
        {deployment.commit && (
          <span className="flex min-w-0 items-center gap-2">
            <GitCommitHorizontalIcon
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span className="sr-only">Commit </span>
            <span className="font-mono text-[13px]">
              {shortCommit(deployment.commit)}
            </span>
            <span className="truncate">
              {deployment.commitMessage.split("\n")[0]}
            </span>
          </span>
        )}
      </Fact>
    </dl>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-col gap-2">{children}</dd>
    </div>
  );
}

// Says what visitors see, so the owner knows whether a failure is urgent.
export function DeploymentOutcome({
  deployment,
  live,
}: {
  deployment: Deployment;
  live: Deployment | undefined;
}) {
  const previousOnline =
    live !== undefined &&
    live.id !== deployment.id &&
    live.createdAt < deployment.createdAt;

  if (deployment.status === "failed") {
    return (
      <Outcome title={failureTitle(deployment)} className="text-destructive">
        {[
          deployment.failureReason,
          previousOnline
            ? "The previous version is still online."
            : live === undefined
              ? "The site is not online yet."
              : null,
        ]
          .filter(Boolean)
          .join(" ")}
      </Outcome>
    );
  }
  if (isInProgress(deployment)) {
    const visitors = live
      ? "The previous version stays online until the health check passes."
      : "The site goes online once the health check passes.";
    return deployment.status === "queued" ? (
      <Outcome title="Queued" className="text-muted-foreground">
        Deployment queued. It starts when the agent picks it up. {visitors}
      </Outcome>
    ) : (
      <Outcome title="Building" className="text-status-building">
        {visitors}
      </Outcome>
    );
  }
  return null;
}

function Outcome({
  title,
  className,
  children,
}: {
  title: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <h2 className={cn("font-semibold text-2xl", className)}>{title}</h2>
      {children && <p className="text-sm">{children}</p>}
    </div>
  );
}

export function DeploymentRow({
  deployment,
  slug,
  now,
}: {
  deployment: Deployment;
  slug: string;
  now: number;
}) {
  const note =
    deployment.status === "live"
      ? "Current"
      : deployment.status === "failed"
        ? failureTitle(deployment)
        : null;

  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-4 text-sm">
      <StatusLabel status={deployment.status} className="w-28" />
      <Link
        to="/sites/$slug/deployments/$id"
        params={{ slug, id: deployment.id }}
        className="flex min-w-0 flex-1 items-center gap-3 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
      >
        {deployment.commit && (
          <span className="font-mono text-[13px]">
            {shortCommit(deployment.commit)}
          </span>
        )}
        <span className="truncate">
          {deployment.commitMessage.split("\n")[0] || deployment.branch}
        </span>
      </Link>
      <DeploymentTrack
        deployment={deployment}
        now={now}
        size="compact"
        className="hidden w-[200px] md:block"
      />
      <span className="hidden w-28 text-right text-muted-foreground sm:block">
        {note}
      </span>
      <RelativeTime
        iso={deployment.createdAt}
        now={now}
        className="w-24 text-right text-muted-foreground"
      />
    </li>
  );
}
