import type { SiteUsage, UsageReport } from "@dp/agent-api";
import { Effect, Schedule } from "effect";
import { Commands } from "./commands.ts";
import { Dashboard } from "./dashboard.ts";
import { LiveSites } from "./live-sites.ts";

export const usageInterval = "1 minute";

const unitBytes: Record<string, number> = {
  b: 1,
  kb: 1e3,
  mb: 1e6,
  gb: 1e9,
  tb: 1e12,
  kib: 2 ** 10,
  mib: 2 ** 20,
  gib: 2 ** 30,
  tib: 2 ** 40,
};

// Docker prints sizes such as "12.5MiB" or "1.944GiB".
export const parseSize = (text: string): number | undefined => {
  const match = /^([0-9]+(?:\.[0-9]+)?)\s*([a-z]+)$/i.exec(text.trim());
  if (!match) return undefined;
  const [, amount = "", unit = ""] = match;
  const size = unitBytes[unit.toLowerCase()];
  return size === undefined ? undefined : Math.round(Number(amount) * size);
};

// Reads the output of docker stats, one container a line: its name, a tab,
// then "<used> / <limit>".
export const parseStats = (
  output: string,
): ReadonlyMap<string, { readonly used: number; readonly limit: number }> => {
  const stats = new Map<string, { used: number; limit: number }>();
  for (const line of output.split("\n")) {
    const [name = "", memory = ""] = line.split("\t");
    const [used, limit] = memory.split("/").map(parseSize);
    if (name.trim() !== "" && used !== undefined && limit !== undefined) {
      stats.set(name.trim(), { used, limit });
    }
  }
  return stats;
};

export const measureUsage = Effect.gen(function* () {
  const commands = yield* Commands;
  const liveSites = yield* LiveSites;
  const live = yield* liveSites.current;
  const slugs = Object.keys(live);
  if (slugs.length === 0) return { sites: [] } satisfies UsageReport;

  // Without names, docker stats lists every running container, so a live
  // container that has stopped is left out instead of failing the command.
  const output = yield* commands.run(
    "docker",
    [
      "stats",
      "--no-stream",
      "--no-trunc",
      "--format",
      "{{.Name}}\t{{.MemUsage}}",
    ],
    { timeout: "1 minute", echo: false },
  );
  const stats = parseStats(output);
  const sites = slugs.flatMap((slug): Array<SiteUsage> => {
    const container = live[slug]?.container;
    const memory = container === undefined ? undefined : stats.get(container);
    return memory === undefined
      ? []
      : [
          {
            slug,
            memoryBytes: memory.used,
            memoryLimitBytes: memory.limit,
          },
        ];
  });
  return { sites } satisfies UsageReport;
});

export const reportUsage = Effect.gen(function* () {
  const dashboard = yield* Dashboard;
  yield* dashboard.reportUsage(yield* measureUsage);
});

export const runUsageReports = reportUsage.pipe(
  Effect.catch((error) =>
    Effect.logWarning("Could not report memory usage", error.message),
  ),
  Effect.repeat(Schedule.spaced(usageInterval)),
);
