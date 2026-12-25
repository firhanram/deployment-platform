import { useQuery } from "@tanstack/react-query";
import { usageQueryOptions } from "../api/usage.queries";
import { currentUsage, formatBytes, memoryShare } from "../model/usage";

export function MemoryUsage({ siteId, now }: { siteId: string; now: number }) {
  const { data } = useQuery(usageQueryOptions);
  const usage = data && currentUsage(data, siteId, now);

  if (!usage) {
    return <span className="text-muted-foreground">Not measured yet</span>;
  }

  const share = memoryShare(usage);
  return (
    <>
      <span className="tabular-nums">{formatBytes(usage.memoryBytes)}</span>
      {share && (
        <>
          <span
            aria-hidden
            className="h-1.5 w-full max-w-40 overflow-hidden rounded-full bg-muted"
          >
            <span
              className="block h-full rounded-full bg-foreground/70"
              style={{ width: share === "<1%" ? "1%" : share }}
            />
          </span>
          <span className="text-muted-foreground tabular-nums">
            {share} of {formatBytes(usage.memoryLimitBytes)}
          </span>
        </>
      )}
    </>
  );
}
