export interface SiteUsage {
  siteId: string;
  memoryBytes: number;
  memoryLimitBytes: number;
  measuredAt: string;
}

// The agent reports every minute, so an older reading means it stopped.
export const staleAfterMs = 3 * 60 * 1000;

export const currentUsage = (
  usage: ReadonlyArray<SiteUsage>,
  siteId: string,
  now: number,
) =>
  usage.find(
    (site) =>
      site.siteId === siteId &&
      now - new Date(site.measuredAt).getTime() <= staleAfterMs,
  );

const units = ["B", "KB", "MB", "GB", "TB"];

export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  const rounded =
    value < 10 && unit > 0 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${rounded} ${units[unit]}`;
}

export function memoryShare(usage: SiteUsage): string {
  if (usage.memoryLimitBytes <= 0) return "";
  const percent = (usage.memoryBytes / usage.memoryLimitBytes) * 100;
  if (percent > 0 && percent < 1) return "<1%";
  return `${Math.min(100, Math.round(percent))}%`;
}
