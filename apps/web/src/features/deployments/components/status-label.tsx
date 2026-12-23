import { cn } from "cn";
import {
  CircleCheckIcon,
  CircleXIcon,
  ClockIcon,
  HistoryIcon,
  LoaderCircleIcon,
  type LucideIcon,
} from "lucide-react";
import { type DeploymentStatus, statusLabels } from "../model/deployment";

const statusStyles: Record<
  DeploymentStatus,
  { icon: LucideIcon; className: string }
> = {
  queued: { icon: ClockIcon, className: "text-muted-foreground" },
  building: { icon: LoaderCircleIcon, className: "text-status-building" },
  live: { icon: CircleCheckIcon, className: "text-status-live" },
  failed: { icon: CircleXIcon, className: "text-destructive" },
  superseded: { icon: HistoryIcon, className: "text-muted-foreground" },
};

const spinning = (status: DeploymentStatus) =>
  status === "building" && "motion-safe:animate-spin";

export function StatusIcon({
  status,
  className,
}: {
  status: DeploymentStatus;
  className?: string;
}) {
  const { icon: Icon, className: colour } = statusStyles[status];
  return (
    <Icon
      aria-hidden
      className={cn("size-4 shrink-0", colour, spinning(status), className)}
    />
  );
}

export function StatusLabel({
  status,
  className,
}: {
  status: DeploymentStatus;
  className?: string;
}) {
  const { icon: Icon, className: colour } = statusStyles[status];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 text-sm",
        colour,
        className,
      )}
    >
      <Icon aria-hidden className={cn("size-4", spinning(status))} />
      {statusLabels[status]}
    </span>
  );
}
