import {
  Context,
  Data,
  Duration,
  Effect,
  Layer,
  Redacted,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

export class CommandFailed extends Data.TaggedError("CommandFailed")<{
  readonly message: string;
  readonly output: string;
}> {}

export type OutputStream = "stdout" | "stderr";

export interface RunOptions {
  readonly cwd?: string;
  readonly env?: Record<string, string | Redacted.Redacted<string>>;
  readonly timeout: Duration.Input;
  // Whether the output also goes to the agent's own log.
  readonly echo?: boolean;
  // Receives output as it arrives. The build log masks secrets per line.
  readonly onOutput?: (text: string, stream: OutputStream) => void;
}

// Only these variables reach the commands the agent starts. The agent's
// secrets are never in its environment, and this keeps anything added to it
// later out of builds too.
const inheritedVariables = [
  "PATH",
  "HOME",
  "LANG",
  "DOCKER_HOST",
  "DOCKER_CONFIG",
  "XDG_RUNTIME_DIR",
] as const;

const outputLimit = 64 * 1024;

// Every command is a program and a list of arguments. Nothing is passed
// through a shell, so no value in a job can change what runs.
export class Commands extends Context.Service<
  Commands,
  {
    run(
      command: string,
      args: ReadonlyArray<string>,
      options: RunOptions,
    ): Effect.Effect<string, CommandFailed>;
  }
>()("agent/Commands") {
  static readonly layer = Layer.effect(
    Commands,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      const run = (
        command: string,
        args: ReadonlyArray<string>,
        options: RunOptions,
      ) => {
        const secrets = Object.values(options.env ?? {}).flatMap((value) =>
          Redacted.isRedacted(value) && Redacted.value(value) !== ""
            ? [Redacted.value(value)]
            : [],
        );
        const mask = (text: string) =>
          secrets.reduce(
            (masked, secret) => masked.replaceAll(secret, "***"),
            text,
          );
        const display = [command, ...args.slice(0, 2)].join(" ");

        let output = "";
        const decoders = {
          stdout: new TextDecoder(),
          stderr: new TextDecoder(),
        };
        const append = (stream: OutputStream) => (chunk: Uint8Array) =>
          Effect.sync(() => {
            const text = decoders[stream].decode(chunk, { stream: true });
            if (options.echo !== false) process.stdout.write(mask(text));
            options.onOutput?.(text, stream);
            output = (output + text).slice(-outputLimit);
          });

        return Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make(command, args, {
                cwd: options.cwd,
                env: { ...inherited(), ...options.env },
                extendEnv: false,
                shell: false,
                stdin: "ignore",
                forceKillAfter: "10 seconds",
              }),
            );
            // Read apart rather than through handle.all, so a line written
            // to one is never split by output written to the other.
            yield* Effect.all(
              [
                Stream.runForEach(handle.stdout, append("stdout")),
                Stream.runForEach(handle.stderr, append("stderr")),
              ],
              { concurrency: 2, discard: true },
            );
            const status = yield* handle.exitStatus;
            if (status._tag === "Exited" && status.code === 0) {
              return mask(output);
            }
            return yield* new CommandFailed({
              message:
                status._tag === "Exited"
                  ? `${display} exited with code ${status.code}`
                  : `${display} was stopped by ${status.signal}`,
              output: mask(output),
            });
          }),
        ).pipe(
          Effect.catchTag("PlatformError", (error) =>
            Effect.fail(
              new CommandFailed({
                message: `${display} could not run: ${error.message}`,
                output: mask(output),
              }),
            ),
          ),
          Effect.timeoutOrElse({
            duration: options.timeout,
            orElse: () =>
              Effect.fail(
                new CommandFailed({
                  message: `${display} took longer than ${Duration.format(Duration.fromInputUnsafe(options.timeout))}`,
                  output: mask(output),
                }),
              ),
          }),
        );
      };

      return Commands.of({ run });
    }),
  );
}

const inherited = () =>
  Object.fromEntries(
    inheritedVariables.flatMap((name) => {
      const value = process.env[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );
