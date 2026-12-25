import { NodeServices } from "@effect/platform-node";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { Commands } from "./commands.ts";

const TestLayer = Commands.layer.pipe(Layer.provide(NodeServices.layer));

const node = (script: string, ...args: Array<string>) =>
  Effect.gen(function* () {
    const commands = yield* Commands;
    return yield* commands.run(process.execPath, ["-e", script, ...args], {
      timeout: "10 seconds",
    });
  });

describe("Commands", () => {
  it.live("passes each argument as it is, without a shell", () =>
    Effect.gen(function* () {
      const output = yield* node(
        "process.stdout.write(JSON.stringify(process.argv.slice(1)))",
        "; echo injected",
        "$(whoami)",
      );
      assert.deepStrictEqual(JSON.parse(output), [
        "; echo injected",
        "$(whoami)",
      ]);
    }).pipe(Effect.provide(TestLayer)),
  );

  it.live("fails with the exit code and output", () =>
    Effect.gen(function* () {
      const error = yield* node(
        "console.error('broken'); process.exit(3)",
      ).pipe(Effect.flip);
      assert.include(error.message, "exited with code 3");
      assert.include(error.output, "broken");
    }).pipe(Effect.provide(TestLayer)),
  );

  it.live("says which stream each piece of output came from", () =>
    Effect.gen(function* () {
      const commands = yield* Commands;
      const received: Array<[string, string]> = [];
      yield* commands.run(
        process.execPath,
        ["-e", "process.stdout.write('out'); process.stderr.write('err')"],
        {
          timeout: "10 seconds",
          echo: false,
          onOutput: (text, stream) => received.push([stream, text]),
        },
      );
      assert.sameDeepMembers(received, [
        ["stdout", "out"],
        ["stderr", "err"],
      ]);
    }).pipe(Effect.provide(TestLayer)),
  );

  it.live("stops a command that runs past its timeout", () =>
    Effect.gen(function* () {
      const commands = yield* Commands;
      const error = yield* commands
        .run(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], {
          timeout: "200 millis",
        })
        .pipe(Effect.flip);
      assert.include(error.message, "took longer than");
    }).pipe(Effect.provide(TestLayer)),
  );

  it.live("passes only chosen variables and masks secret ones", () =>
    Effect.gen(function* () {
      process.env.DP_AGENT_TEST_LEAK = "leaked";
      const commands = yield* Commands;
      const output = yield* commands
        .run(
          process.execPath,
          [
            "-e",
            "console.log(process.env.DP_AGENT_TEST_LEAK ?? 'absent', process.env.TOKEN)",
          ],
          {
            env: { TOKEN: Redacted.make("s3cret") },
            timeout: "10 seconds",
          },
        )
        .pipe(
          Effect.ensuring(
            Effect.sync(() => delete process.env.DP_AGENT_TEST_LEAK),
          ),
        );
      assert.strictEqual(output.trim(), "absent ***");
    }).pipe(Effect.provide(TestLayer)),
  );
});
