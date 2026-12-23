import { Effect } from "effect";
import { type DeploymentRef, imageName } from "./build.ts";
import { type CommandFailed, Commands } from "./commands.ts";

const deploymentTag =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const imageExists = (deployment: DeploymentRef) =>
  Effect.gen(function* () {
    const commands = yield* Commands;
    const output = yield* commands.run(
      "docker",
      ["image", "ls", "--quiet", imageName(deployment)],
      { timeout: "1 minute", echo: false },
    );
    return output.trim() !== "";
  });

// The site's deployment images, newest first.
const listImages = (slug: string) =>
  Effect.gen(function* () {
    const commands = yield* Commands;
    const output = yield* commands.run(
      "docker",
      [
        "image",
        "ls",
        "--format",
        "{{.CreatedAt}}\t{{.Tag}}",
        `dp-site-${slug}`,
      ],
      { timeout: "1 minute", echo: false },
    );
    return output
      .split("\n")
      .map((line) => line.split("\t"))
      .flatMap(([createdAt = "", tag = ""]) =>
        deploymentTag.test(tag.trim())
          ? [{ createdAt: createdAt.trim(), deploymentId: tag.trim() }]
          : [],
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });

// Keeps the live deployment's image and the newest `keep` others of the site,
// for rollback, and returns the deployments whose images were removed.
export const pruneImages = (
  live: DeploymentRef,
  keep: number,
): Effect.Effect<ReadonlyArray<string>, CommandFailed, Commands> =>
  Effect.gen(function* () {
    const commands = yield* Commands;
    const earlier = (yield* listImages(live.site.slug)).filter(
      (image) => image.deploymentId !== live.deploymentId,
    );
    const removed: Array<string> = [];
    for (const { deploymentId } of earlier.slice(keep)) {
      const image = imageName({ deploymentId, site: live.site });
      yield* commands
        .run("docker", ["image", "rm", image], {
          timeout: "2 minutes",
          echo: false,
        })
        .pipe(
          Effect.andThen(Effect.sync(() => removed.push(deploymentId))),
          Effect.catch((error) =>
            Effect.logWarning(
              `Could not remove the image ${image}`,
              error.message,
            ),
          ),
        );
    }
    return removed;
  });
