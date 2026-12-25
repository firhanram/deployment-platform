import type { UsageReport } from "@dp/agent-api";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { CommandFailed, Commands } from "./commands.ts";
import { Dashboard } from "./dashboard.ts";
import { LiveSites, type LiveState } from "./live-sites.ts";
import { parseSize, parseStats, reportUsage } from "./usage.ts";

const portfolio = "dp-site-my-portfolio-11111111-2222-4333-8444-555555555555";
const notes = "dp-site-notes-66666666-7777-4888-8999-000000000000";

const live: LiveState = {
  "my-portfolio": { container: portfolio, deploymentId: "a", port: 20000 },
  notes: { container: notes, deploymentId: "b", port: 20001 },
};

const setup = (options: {
  readonly live?: LiveState;
  readonly stats?: string;
  readonly statsFail?: boolean;
}) => {
  const reports: Array<UsageReport> = [];
  const commands: Array<ReadonlyArray<string>> = [];
  const layer = Layer.mergeAll(
    Layer.succeed(
      Commands,
      Commands.of({
        run: (command, args) =>
          Effect.suspend(() => {
            commands.push([command, ...args]);
            return options.statsFail
              ? Effect.fail(
                  new CommandFailed({ message: "docker failed", output: "" }),
                )
              : Effect.succeed(options.stats ?? "");
          }),
      }),
    ),
    Layer.succeed(
      LiveSites,
      LiveSites.of({
        current: Effect.succeed(options.live ?? live),
        switchTo: () => Effect.succeed(Option.none()),
        remove: () => Effect.void,
        domains: Effect.succeed({}),
        setDomains: () => Effect.void,
        sync: Effect.void,
        restore: Effect.void,
      }),
    ),
    Layer.succeed(
      Dashboard,
      Dashboard.of({
        claim: Effect.succeed(null),
        heartbeat: () => Effect.void,
        reportStep: () => Effect.void,
        reportResult: () => Effect.void,
        domains: Effect.succeed({ domains: [] }),
        reportDomain: () => Effect.void,
        reportUsage: (report) => Effect.sync(() => void reports.push(report)),
      }),
    ),
  );
  return { run: reportUsage.pipe(Effect.provide(layer)), reports, commands };
};

describe("parseSize", () => {
  it("reads binary and decimal units", () => {
    assert.strictEqual(parseSize("0B"), 0);
    assert.strictEqual(parseSize("512KiB"), 512 * 1024);
    assert.strictEqual(parseSize("12.5MiB"), 13_107_200);
    assert.strictEqual(parseSize("1.5GiB"), 1_610_612_736);
    assert.strictEqual(parseSize("3.2 MB"), 3_200_000);
  });

  it("rejects what is not a size", () => {
    assert.strictEqual(parseSize("--"), undefined);
    assert.strictEqual(parseSize("12"), undefined);
    assert.strictEqual(parseSize("12XB"), undefined);
  });
});

describe("parseStats", () => {
  it("reads each container's used and available memory", () => {
    const stats = parseStats(
      `${portfolio}\t48MiB / 1GiB\nbuildkit\t-- / --\n\n`,
    );
    assert.deepStrictEqual(
      [...stats],
      [[portfolio, { used: 48 * 2 ** 20, limit: 2 ** 30 }]],
    );
  });
});

describe("reportUsage", () => {
  it.effect("reports the memory of each live site's container", () =>
    Effect.gen(function* () {
      const { run, reports } = setup({
        stats: [
          `${portfolio}\t48MiB / 3.8GiB`,
          `${notes}\t1.2GiB / 2GiB`,
          "dp-site-my-portfolio-old\t20MiB / 3.8GiB",
        ].join("\n"),
      });
      yield* run;

      assert.deepStrictEqual(reports, [
        {
          sites: [
            {
              slug: "my-portfolio",
              memoryBytes: 48 * 2 ** 20,
              memoryLimitBytes: Math.round(3.8 * 2 ** 30),
            },
            {
              slug: "notes",
              memoryBytes: Math.round(1.2 * 2 ** 30),
              memoryLimitBytes: 2 * 2 ** 30,
            },
          ],
        },
      ]);
    }),
  );

  it.effect("leaves out a live site whose container is not running", () =>
    Effect.gen(function* () {
      const { run, reports } = setup({
        stats: `${portfolio}\t48MiB / 1GiB`,
      });
      yield* run;

      assert.deepStrictEqual(
        reports[0]?.sites.map((site) => site.slug),
        ["my-portfolio"],
      );
    }),
  );

  it.effect("reports no sites without running docker when none is live", () =>
    Effect.gen(function* () {
      const { run, reports, commands } = setup({ live: {} });
      yield* run;

      assert.deepStrictEqual(reports, [{ sites: [] }]);
      assert.deepStrictEqual(commands, []);
    }),
  );

  it.effect("reports nothing when docker stats fails", () =>
    Effect.gen(function* () {
      const { run, reports } = setup({ statsFail: true });
      const error = yield* Effect.flip(run);

      assert.strictEqual(error.message, "docker failed");
      assert.deepStrictEqual(reports, []);
    }),
  );
});
