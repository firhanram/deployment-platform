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
import { StatusLabel } from "./status-label";

export function DeploymentFacts({
  deployment,
  address,
  now,
  memory,
}: {
  deployment: Deployment;
  address: string;
  now: number;
  memory?: ReactNode;
}) {
  const duration = deploymentDuration(deployment, now);

  return (
    <dl className="@container grid gap-6 text-sm">
      <div
        className={cn(
          "grid gap-4",
          memory ? "@md:grid-cols-2 @2xl:grid-cols-4" : "@md:grid-cols-3",
        )}
      >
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
        {memory && <Fact label="Memory">{memory}</Fact>}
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

// The preview sits beside the outcome and facts. Without one they take the
// full width.
export function DeploymentSummary({
  preview,
  children,
}: {
  preview?: ReactNode;
  children: ReactNode;
}) {
  if (!preview) return <div className="space-y-6">{children}</div>;
  return (
    <div className="grid items-start gap-6 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      {preview}
      <div className="min-w-0 space-y-6">{children}</div>
    </div>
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
