import { Effect, Option } from "effect";
import { type CommandFailed, Commands } from "./commands.ts";

export const siteLabel = "dp.site";

export interface SiteContainer {
  readonly name: string;
  readonly site: string;
  readonly port: Option.Option<number>;
  readonly running: boolean;
}

export const listSiteContainers: Effect.Effect<
  ReadonlyArray<SiteContainer>,
  CommandFailed,
  Commands
> = Effect.gen(function* () {
  const commands = yield* Commands;
  const output = yield* commands.run(
    "docker",
    [
      "ps",
      "--all",
      "--no-trunc",
      "--filter",
      `label=${siteLabel}`,
      "--format",
      `{{.Names}}\t{{.Label "${siteLabel}"}}\t{{.Label "dp.port"}}\t{{.State}}`,
    ],
    { timeout: "1 minute", echo: false },
  );
  return output
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const [name = "", site = "", port = "", state = ""] = line.split("\t");
      const portNumber = Number(port);
      return {
        name: name.trim(),
        site: site.trim(),
        port:
          port.trim() !== "" && Number.isInteger(portNumber)
            ? Option.some(portNumber)
            : Option.none(),
        running: state.trim() === "running",
      };
    });
});

export const startContainer = (name: string) =>
  Effect.gen(function* () {
    const commands = yield* Commands;
    yield* commands.run("docker", ["start", name], {
      timeout: "2 minutes",
      echo: false,
    });
  });

export const removeContainer = (name: string) =>
  Effect.gen(function* () {
    const commands = yield* Commands;
    yield* commands
      .run("docker", ["rm", "--force", name], {
        timeout: "2 minutes",
        echo: false,
      })
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning(
            `Could not remove the container ${name}`,
            error.message,
          ),
        ),
      );
  });

export const removeImage = (image: string) =>
  Effect.gen(function* () {
    const commands = yield* Commands;
    yield* commands
      .run("docker", ["image", "rm", image], {
        timeout: "2 minutes",
        echo: false,
      })
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning(
            `Could not remove the image ${image}`,
            error.message,
          ),
        ),
      );
  });
