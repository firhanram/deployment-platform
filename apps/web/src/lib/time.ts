export function formatDuration(ms: number): string {
  if (ms < 1000) return "<1s";
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total}s`;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

const units: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
];

function largestUnit(seconds: number): [Intl.RelativeTimeFormatUnit, number] {
  for (const [unit, size] of units) {
    if (seconds >= size) return [unit, Math.floor(seconds / size)];
  }
  return ["second", 0];
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

export function relativeTime(iso: string, now: number): string {
  const seconds = Math.max(
    0,
    Math.floor((now - new Date(iso).getTime()) / 1000),
  );
  const [unit, count] = largestUnit(seconds);
  const text = relative.format(-count, unit);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function elapsedInWords(ms: number): string {
  const [unit, count] = largestUnit(Math.max(0, Math.floor(ms / 1000)));
  return new Intl.NumberFormat("en", {
    style: "unit",
    unit,
    unitDisplay: "long",
  }).format(count);
}

const exact = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "medium",
});

export const exactTime = (iso: string) => exact.format(new Date(iso));

const yearIn = (date: Date, timeZone: string | undefined) =>
  new Intl.DateTimeFormat("en", { year: "numeric", timeZone }).format(date);

// Lists show the day only. The year appears once it is not the current one.
export function listDate(iso: string, now: number, timeZone?: string): string {
  const date = new Date(iso);
  const sameYear = yearIn(date, timeZone) === yearIn(new Date(now), timeZone);
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
    timeZone,
  }).format(date);
}

export interface ZonedTime {
  zone: string;
  date: string;
  time: string;
}

export function zonedTime(iso: string, timeZone?: string): ZonedTime {
  const date = new Date(iso);
  const offset =
    new Intl.DateTimeFormat("en", { timeZoneName: "shortOffset", timeZone })
      .formatToParts(date)
      .find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  return {
    zone: /^GMT([+-]0)?$/.test(offset) ? "UTC" : offset,
    date: new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeZone,
    }).format(date),
    time: new Intl.DateTimeFormat("en", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
      timeZone,
    }).format(date),
  };
}
