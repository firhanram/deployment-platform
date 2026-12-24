import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ArrowUpRightIcon,
  CopyIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  HistoryIcon,
  ScrollTextIcon,
} from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";
import { ListDate } from "@/components/list-date";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { Site } from "@/features/sites/model/site";
import { formatDuration } from "@/lib/time";
import {
  commitLabel,
  commitUrl,
  type Deployment,
  type DeploymentStatus,
  deploymentDuration,
  deploymentSource,
  isRollingBack,
  rollBackBlocker,
  shortCommit,
  statusLabels,
} from "../model/deployment";
import { RollBackDialog } from "./roll-back-dialog";

const dotColours: Record<DeploymentStatus, string> = {
  queued: "bg-muted-foreground",
  building: "bg-status-building",
  live: "bg-status-live",
  failed: "bg-destructive",
  superseded: "bg-muted-foreground",
};

export function DeploymentRow({
  deployment,
  site,
  live,
  siteBusy,
  now,
}: {
  deployment: Deployment;
  site: Pick<Site, "slug" | "repository">;
  live: Deployment | undefined;
  siteBusy: boolean;
  now: number;
}) {
  const duration = deploymentDuration(deployment, now);
  const rollingBack = isRollingBack(deployment);

  return (
    <li className="flex flex-col gap-2 py-3 pr-3 pl-5 text-sm sm:min-h-14 sm:justify-center sm:py-2">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 sm:flex-nowrap">
        <Link
          to="/sites/$slug/deployments/$id"
          params={{ slug: site.slug, id: deployment.id }}
          className="w-full min-w-0 truncate rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring sm:w-auto sm:flex-1"
        >
          {deploymentSource(deployment)}
        </Link>
        <span className="flex shrink-0 items-center gap-2 sm:w-44">
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full",
              dotColours[rollingBack ? "building" : deployment.status],
            )}
          />
          <span
            className={cn(
              "font-medium",
              deployment.status === "failed" && "text-destructive",
            )}
          >
            {rollingBack ? "Rolling back…" : statusLabels[deployment.status]}
          </span>
          {duration !== null && !rollingBack && (
            <span className="text-muted-foreground tabular-nums">
              {formatDuration(duration)}
            </span>
          )}
        </span>
        <span className="hidden w-24 shrink-0 items-center gap-1.5 md:flex">
          {deployment.commit && (
            <>
              <GitCommitHorizontalIcon
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="sr-only">Commit </span>
              <span className="font-mono text-[13px]">
                {shortCommit(deployment.commit)}
              </span>
            </>
          )}
        </span>
        <span className="hidden w-36 min-w-0 shrink-0 items-center gap-1.5 lg:flex">
          <GitBranchIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
          />
          <span className="sr-only">Branch </span>
          <span className="truncate font-mono text-[13px]">
            {deployment.branch}
          </span>
        </span>
        <ListDate
          iso={deployment.createdAt}
          now={now}
          className="ml-auto shrink-0 text-right text-muted-foreground sm:ml-0 sm:w-24"
        />
        <RowMenu
          deployment={deployment}
          site={site}
          live={live}
          siteBusy={siteBusy}
        />
      </div>
      {deployment.rollbackStatus === "failed" && (
        <p role="alert">
          <span className="text-destructive">Rollback failed.</span>{" "}
          {deployment.rollbackFailureReason}{" "}
          {live && (
            <span className="text-muted-foreground">
              {commitLabel(live)} is still online.
            </span>
          )}
        </p>
      )}
    </li>
  );
}

function RowMenu({
  deployment,
  site,
  live,
  siteBusy,
}: {
  deployment: Deployment;
  site: Pick<Site, "slug" | "repository">;
  live: Deployment | undefined;
  siteBusy: boolean;
}) {
  const [rollBackOpen, setRollBackOpen] = useState(false);
  const failed = deployment.status === "failed";
  const commitReason = deployment.commit ? null : "Commit not known yet";

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Actions for ${commitLabel(deployment)}`}
            />
          }
        >
          <EllipsisIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem
            render={
              <Link
                to="/sites/$slug/deployments/$id"
                params={{ slug: site.slug, id: deployment.id }}
              />
            }
          >
            {failed ? (
              <ScrollTextIcon aria-hidden />
            ) : (
              <ArrowUpRightIcon aria-hidden />
            )}
            {failed ? "View log" : "View deployment"}
          </DropdownMenuItem>
          <ReasonItem
            reason={rollBackBlocker(deployment, siteBusy)}
            onClick={() => setRollBackOpen(true)}
          >
            <HistoryIcon aria-hidden />
            Roll back to this version
          </ReasonItem>
          <DropdownMenuSeparator />
          <ReasonItem
            reason={commitReason}
            onClick={() => navigator.clipboard.writeText(deployment.commit)}
          >
            <CopyIcon aria-hidden />
            Copy commit hash
          </ReasonItem>
          <ReasonItem
            reason={commitReason}
            render={
              <a
                href={commitUrl(site.repository, deployment.commit)}
                target="_blank"
                rel="noreferrer"
              />
            }
          >
            <ExternalLinkIcon aria-hidden />
            View commit on GitHub
          </ReasonItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <RollBackDialog
        deployment={deployment}
        live={live}
        open={rollBackOpen}
        onOpenChange={setRollBackOpen}
      />
    </>
  );
}

// A disabled item stays focusable and says why in a tooltip, so the menu keeps
// the same shape on every row.
function ReasonItem({
  reason,
  onClick,
  render,
  children,
}: {
  reason: string | null;
  onClick?: () => void;
  render?: ReactElement;
  children: ReactNode;
}) {
  if (reason === null) {
    return (
      <DropdownMenuItem onClick={onClick} render={render}>
        {children}
      </DropdownMenuItem>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <DropdownMenuItem
            disabled
            className="data-disabled:pointer-events-auto"
          />
        }
      >
        {children}
        <span className="sr-only">. {reason}</span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{reason}</TooltipContent>
    </Tooltip>
  );
}
