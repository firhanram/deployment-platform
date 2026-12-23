import type { RemoveJob } from "@dp/agent-api";
import { Data, Effect } from "effect";
import { withOutput } from "./build.ts";
import { type CommandFailed, Commands } from "./commands.ts";
import { listSiteContainers } from "./containers.ts";
import { LiveSites } from "./live-sites.ts";

export class RemoveFailed extends Data.TaggedError("RemoveFailed")<{
  readonly reason: string;
}> {}

const commandFailed = (error: CommandFailed) =>
  new RemoveFailed({ reason: withOutput(error.message, error.output) });

const options = { timeout: "2 minutes", echo: false } as const;

export const siteImagesArgs = (slug: string) => [
  "image",
  "ls",
  "--format",
  "{{.Repository}}:{{.Tag}}",
  `dp-site-${slug}`,
];

// Every part is looked up again on each run and anything already gone is
// skipped, so a removal that failed part way can simply be run again.
export const removeSite = Effect.fn("removeSite")(function* (job: RemoveJob) {
  const commands = yield* Commands;
  const liveSites = yield* LiveSites;
  const { slug } = job.site;

  yield* liveSites.remove(slug).pipe(
    Effect.mapError(
      (error) =>
        new RemoveFailed({
          reason: `Could not take the site out of Caddy's routes: ${error.message}`,
        }),
    ),
  );

  const containers = yield* listSiteContainers.pipe(
    Effect.mapError(commandFailed),
  );
  for (const container of containers) {
    if (container.site !== slug) continue;
    yield* commands
      .run("docker", ["rm", "--force", container.name], options)
      .pipe(Effect.mapError(commandFailed));
  }

  const images = yield* commands
    .run("docker", siteImagesArgs(slug), options)
    .pipe(Effect.mapError(commandFailed));
  for (const image of images.split("\n")) {
    const name = image.trim();
    // An untagged image has no name to remove it by.
    if (name === "" || name.endsWith(":<none>")) continue;
    yield* commands
      .run("docker", ["image", "rm", name], options)
      .pipe(Effect.mapError(commandFailed));
  }
});
