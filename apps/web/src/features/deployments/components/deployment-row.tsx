import { exactTime, relativeTime } from "@/lib/relative-time";
import {
  canRollBack,
  type Deployment,
  deploymentSource,
  isRollingBack,
  stepLabels,
} from "../model/deployment";
import { RollBackButton } from "./roll-back-button";
import { StatusLabel } from "./status-label";

export function DeploymentRow({
  deployment,
  live,
  siteBusy,
}: {
  deployment: Deployment;
  live: Deployment | undefined;
  siteBusy: boolean;
}) {
  const rollbackFailed = deployment.rollbackStatus === "failed";

  return (
    <div className="flex flex-col gap-2 px-5 py-3 sm:min-h-14 sm:justify-center">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="w-[120px] shrink-0">
          <StatusLabel status={deployment.status} />
        </div>
        <p className="flex min-w-0 flex-1 basis-60 items-center gap-3 text-sm">
          {deployment.commit && (
            <span className="shrink-0 font-mono text-[13px]">
              {deployment.commit.slice(0, 7)}
            </span>
          )}
          <span className="truncate">{deploymentSource(deployment)}</span>
        </p>
        <div className="flex w-24 shrink-0 justify-end text-muted-foreground text-sm">
          <RowAction deployment={deployment} live={live} siteBusy={siteBusy} />
        </div>
        <time
          dateTime={deployment.createdAt}
          title={exactTime(deployment.createdAt)}
          className="w-24 shrink-0 text-right text-muted-foreground text-sm tabular-nums"
        >
          {relativeTime(deployment.createdAt)}
        </time>
      </div>
      {rollbackFailed && (
        <p role="alert" className="text-sm sm:pl-[136px]">
          <span className="text-destructive">Rollback failed.</span>{" "}
          {deployment.rollbackFailureReason}{" "}
          {live && (
            <span className="text-muted-foreground">
              {live.commit.slice(0, 7) || "The current version"} is still
              online.
            </span>
          )}
        </p>
      )}
    </div>
  );
}

function RowAction({
  deployment,
  live,
  siteBusy,
}: {
  deployment: Deployment;
  live: Deployment | undefined;
  siteBusy: boolean;
}) {
  if (deployment.status === "live") return <span>Current</span>;
  if (deployment.status === "failed" && deployment.failedStep) {
    return <span>{stepLabels[deployment.failedStep]} failed</span>;
  }
  if (isRollingBack(deployment)) return <span>Rolling back…</span>;
  if (canRollBack(deployment)) {
    return (
      <RollBackButton deployment={deployment} live={live} disabled={siteBusy} />
    );
  }
  return null;
}
