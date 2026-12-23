import { exactTime, relativeTime } from "@/lib/time";

export function RelativeTime({
  iso,
  now,
  className,
  lowercase = false,
}: {
  iso: string;
  now: number;
  className?: string;
  lowercase?: boolean;
}) {
  const text = relativeTime(iso, now);
  return (
    <time dateTime={iso} title={exactTime(iso)} className={className}>
      {lowercase ? text.charAt(0).toLowerCase() + text.slice(1) : text}
    </time>
  );
}
