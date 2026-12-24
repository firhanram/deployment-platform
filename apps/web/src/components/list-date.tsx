import { Tooltip } from "@base-ui/react/tooltip";
import { cn } from "cn";
import { listDate, relativeTime, zonedTime } from "@/lib/time";

export function ListDate({
  iso,
  now,
  className,
}: {
  iso: string;
  now: number;
  className?: string;
}) {
  const utc = zonedTime(iso, "UTC");
  const local = zonedTime(iso);

  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        render={
          <time
            dateTime={iso}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: the exact time opens on focus, so keyboard users can read it
            tabIndex={0}
            className={cn(
              "rounded-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring",
              className,
            )}
          />
        }
      >
        {listDate(iso, now)}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="left" sideOffset={8} className="z-50">
          <Tooltip.Popup className="flex w-80 flex-col gap-2.5 rounded-lg border bg-popover px-3.5 py-3 text-popover-foreground text-sm shadow-md">
            <p className="text-muted-foreground">{relativeTime(iso, now)}</p>
            <dl className="flex flex-col gap-2">
              <Zone time={utc} />
              {local.zone !== utc.zone && <Zone time={local} />}
            </dl>
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function Zone({ time }: { time: ReturnType<typeof zonedTime> }) {
  return (
    <div className="flex items-center gap-2">
      <dt className="w-14 shrink-0 rounded bg-muted py-px text-center font-mono text-muted-foreground text-xs">
        {time.zone}
      </dt>
      <dd className="flex flex-1 items-center justify-between gap-2">
        <span>{time.date}</span>
        <span className="font-mono text-muted-foreground text-xs">
          {time.time}
        </span>
      </dd>
    </div>
  );
}
