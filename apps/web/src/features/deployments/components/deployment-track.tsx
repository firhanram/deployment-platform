import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleXIcon,
  LoaderCircleIcon,
  XIcon,
} from "lucide-react";
import { elapsedInWords, formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import {
  type Deployment,
  type DeploymentStatus,
  type TrackStep,
  trackSteps,
  waterfallBars,
} from "../model/deployment";

type Size = "waterfall" | "full" | "compact";

const doneColour: Record<DeploymentStatus, string> = {
  queued: "bg-status-building",
  building: "bg-status-building",
  live: "bg-status-live",
  failed: "bg-muted-foreground",
  superseded: "bg-muted-foreground",
};

function describe(step: TrackStep): string {
  const time =
    step.durationMs === null ? null : elapsedInWords(step.durationMs);
  switch (step.state) {
    case "done":
      return `${step.label}, finished in ${time}`;
    case "current":
      return `${step.label}, running for ${time}`;
    case "failed":
      return time
        ? `${step.label}, failed after ${time}`
        : `${step.label}, failed`;
    case "pending":
      return `${step.label}, not started`;
  }
}

function announcement(steps: TrackStep[], status: DeploymentStatus): string {
  const failed = steps.find((step) => step.state === "failed");
  if (failed) return `${failed.label} failed`;
  const current = steps.find((step) => step.state === "current");
  if (current) return `${current.label} is running`;
  if (status === "queued") return "Queued";
  return steps.every((step) => step.state === "done")
    ? "All steps finished"
    : "";
}

export function DeploymentTrack({
  deployment,
  now,
  size = "full",
  estimate,
  className,
}: {
  deployment: Deployment;
  now: number;
  size?: Size;
  estimate?: Deployment;
  className?: string;
}) {
  const steps = trackSteps(deployment, now);
  const waterfall = (
    <Waterfall
      steps={steps}
      estimate={estimate && trackSteps(estimate, now)}
      status={deployment.status}
      className={cn(
        size === "full" && "sm:sr-only",
        size === "compact" && "sr-only",
      )}
    />
  );

  return (
    <div className={className}>
      {size !== "waterfall" && (
        <HorizontalTrack
          steps={steps}
          size={size}
          status={deployment.status}
          className={size === "full" ? "hidden sm:flex" : "flex"}
        />
      )}
      {waterfall}
      {size !== "compact" && (
        <p aria-live="polite" className="sr-only">
          {announcement(steps, deployment.status)}
        </p>
      )}
    </div>
  );
}

function Waterfall({
  steps,
  estimate,
  status,
  className,
}: {
  steps: TrackStep[];
  estimate: TrackStep[] | undefined;
  status: DeploymentStatus;
  className?: string;
}) {
  const bars = waterfallBars(steps, estimate);
  const notReached = status === "failed" ? "Skipped" : "Waiting";

  return (
    <div className={cn("relative text-sm", className)}>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-20 left-28 sm:left-35"
      >
        {[25, 50, 75, 100].map((at) => (
          <div
            key={at}
            className="absolute inset-y-0 w-px bg-border"
            style={{ left: `${at}%` }}
          />
        ))}
      </div>
      <ol>
        {steps.map((step, index) => {
          const bar = bars[index];
          return (
            <li
              key={step.name}
              aria-current={step.state === "current" ? "step" : undefined}
              className="flex h-9 items-center border-t first:border-t-0"
            >
              <span className="sr-only">{describe(step)}</span>
              <span
                aria-hidden
                className="flex w-28 shrink-0 items-center gap-2 sm:w-35"
              >
                <StepIcon step={step} status={status} />
                <span
                  className={cn(
                    "truncate font-medium",
                    step.state === "current" && "text-status-building",
                    step.state === "failed" && "text-destructive",
                    step.state === "pending" && "text-muted-foreground",
                  )}
                >
                  {step.label}
                </span>
              </span>
              <span aria-hidden className="relative mr-4 h-2 flex-1">
                {bar && <WaterfallBar step={step} status={status} bar={bar} />}
              </span>
              <span
                aria-hidden
                className={cn(
                  "w-16 shrink-0 text-right tabular-nums",
                  step.state === "failed"
                    ? "text-destructive"
                    : "text-muted-foreground",
                )}
              >
                {step.state === "pending"
                  ? status === "superseded" || status === "live"
                    ? null
                    : notReached
                  : step.durationMs !== null && formatDuration(step.durationMs)}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function WaterfallBar({
  step,
  status,
  bar,
}: {
  step: TrackStep;
  status: DeploymentStatus;
  bar: { start: number; length: number };
}) {
  const start = `${bar.start * 100}%`;
  const width = `max(3px, ${bar.length * 100}%)`;

  return (
    <>
      <span
        className={cn(
          "absolute inset-y-0 rounded-[2px] transition-[left,width] duration-150 motion-reduce:transition-none",
          step.state === "current"
            ? "track-stripe"
            : step.state === "failed"
              ? "bg-destructive"
              : doneColour[status],
        )}
        style={{ left: start, width }}
      />
      {step.state === "failed" && (
        <XIcon
          strokeWidth={3}
          className="-translate-y-1/2 absolute top-1/2 size-3 text-destructive"
          style={{ left: `calc(${start} + ${width} + 3px)` }}
        />
      )}
    </>
  );
}

function HorizontalTrack({
  steps,
  size,
  status,
  className,
}: {
  steps: TrackStep[];
  size: "full" | "compact";
  status: DeploymentStatus;
  className?: string;
}) {
  const known = steps.filter((step) => step.state !== "pending");
  const pending = steps.filter((step) => step.state === "pending");
  const knownSeconds = known.reduce(
    (sum, step) => sum + Math.max((step.durationMs ?? 0) / 1000, 1),
    0,
  );
  const full = size === "full";

  return (
    <div
      aria-hidden
      className={cn("items-end", full ? "gap-1" : "w-full gap-0.5", className)}
    >
      {known.map((step) => (
        <Segment
          key={step.name}
          step={step}
          size={size}
          status={status}
          grow={Math.max((step.durationMs ?? 0) / 1000, 1)}
        />
      ))}
      {known.length > 0 && pending.length > 0 && (
        <div className="flex-1" style={{ flexGrow: knownSeconds }}>
          {status === "building" && <DashedBar size={size} />}
          {full && <div className="h-5" />}
        </div>
      )}
      {pending.map((step) => (
        <Segment
          key={step.name}
          step={step}
          size={size}
          status={status}
          fixed={known.length > 0}
        />
      ))}
    </div>
  );
}

function Segment({
  step,
  size,
  status,
  grow = 1,
  fixed = false,
}: {
  step: TrackStep;
  size: "full" | "compact";
  status: DeploymentStatus;
  grow?: number;
  fixed?: boolean;
}) {
  const full = size === "full";
  const bar = cn(full ? "h-1.5" : "h-1", "rounded-full");

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-2",
        full ? "min-w-16" : "min-w-2",
      )}
      style={
        fixed
          ? { flex: full ? "0 0 6rem" : "0 0 0.75rem" }
          : { flexGrow: grow, flexBasis: 0 }
      }
    >
      {full && (
        <span
          className={cn(
            "truncate font-medium text-sm",
            step.state === "current" && "text-status-building",
            step.state === "failed" && "text-destructive",
            step.state === "pending" && "font-normal text-muted-foreground",
          )}
        >
          {step.label}
        </span>
      )}
      {step.state === "pending" ? (
        <DashedBar size={size} />
      ) : step.state === "failed" ? (
        <div className="flex items-center gap-0.5">
          <div className={cn(bar, "flex-1 bg-destructive")} />
          <XIcon
            className={cn(
              "shrink-0 text-destructive",
              full ? "size-4" : "size-3",
            )}
          />
        </div>
      ) : (
        <div
          className={cn(
            bar,
            step.state === "current" ? "track-stripe" : doneColour[status],
          )}
        />
      )}
      {full && (
        <span className="h-5 text-muted-foreground text-sm tabular-nums">
          {step.durationMs !== null && formatDuration(step.durationMs)}
        </span>
      )}
    </div>
  );
}

function DashedBar({ size }: { size: "full" | "compact" }) {
  return (
    <div className={cn("flex items-center", size === "full" ? "h-1.5" : "h-1")}>
      <div className="w-full border-muted-foreground border-t border-dashed" />
    </div>
  );
}

function StepIcon({
  step,
  status,
}: {
  step: TrackStep;
  status: DeploymentStatus;
}) {
  const className = "size-4 shrink-0";
  switch (step.state) {
    case "done":
      return (
        <CircleCheckIcon
          aria-hidden
          className={cn(
            className,
            status === "live"
              ? "text-status-live"
              : status === "building"
                ? "text-status-building"
                : "text-muted-foreground",
          )}
        />
      );
    case "current":
      return (
        <LoaderCircleIcon
          aria-hidden
          className={cn(
            className,
            "text-status-building motion-safe:animate-spin",
          )}
        />
      );
    case "failed":
      return (
        <CircleXIcon
          aria-hidden
          className={cn(className, "text-destructive")}
        />
      );
    case "pending":
      return (
        <CircleDashedIcon
          aria-hidden
          className={cn(className, "text-muted-foreground")}
        />
      );
  }
}
