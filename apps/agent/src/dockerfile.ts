import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";

export type PackageManager = "npm" | "pnpm" | "yarn";

export type SiteKind =
  | { readonly _tag: "Static" }
  | {
      readonly _tag: "NodeStatic";
      readonly packageManager: PackageManager;
      readonly hasLockfile: boolean;
    }
  | {
      readonly _tag: "NodeServer";
      readonly packageManager: PackageManager;
      readonly hasLockfile: boolean;
      readonly hasBuild: boolean;
    };

export class UnsupportedSite extends Error {}

// The port every site's container listens on.
export const sitePort = 3000;

const packageJsonLimit = 1024 * 1024;

// `start` scripts that run a development server rather than the built site,
// so a site that uses one is served as static files instead.
const devServerStart =
  /^\s*(?:react-scripts start|vite(?:\s|$)|astro dev|ng serve|vue-cli-service serve)/;

// Decides how to build a site from the files in its repository. Only the
// presence of files and the names of scripts are read: nothing from the
// repository is copied into the Dockerfile.
export const detectSite = async (directory: string): Promise<SiteKind> => {
  const packageJson = await readPackageJson(directory);
  if (packageJson === undefined) {
    if (!(await isFile(join(directory, "index.html")))) {
      throw new UnsupportedSite(
        "The repository has neither a package.json nor an index.html at its root",
      );
    }
    return { _tag: "Static" };
  }

  const scripts = packageJson.scripts;
  const packageManager = await detectPackageManager(directory);
  const hasLockfile =
    packageManager !== "npm" ||
    (await isFile(join(directory, "package-lock.json")));
  const hasBuild = typeof scripts.build === "string";
  const start = scripts.start;

  if (typeof start === "string" && !devServerStart.test(start)) {
    return { _tag: "NodeServer", packageManager, hasLockfile, hasBuild };
  }
  if (hasBuild) return { _tag: "NodeStatic", packageManager, hasLockfile };
  if (await isFile(join(directory, "index.html"))) return { _tag: "Static" };
  throw new UnsupportedSite(
    "package.json has neither a build nor a start script, and there is no index.html at the root",
  );
};

const readPackageJson = async (
  directory: string,
): Promise<{ scripts: Record<string, unknown> } | undefined> => {
  const path = join(directory, "package.json");
  const stats = await lstat(path).catch(() => undefined);
  if (stats === undefined) return undefined;
  if (!stats.isFile()) {
    throw new UnsupportedSite("package.json is not a regular file");
  }
  if (stats.size > packageJsonLimit) {
    throw new UnsupportedSite("package.json is larger than 1 MB");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new UnsupportedSite("package.json is not valid JSON");
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new UnsupportedSite("package.json is not a JSON object");
  }
  const scripts = "scripts" in parsed ? parsed.scripts : undefined;
  return {
    scripts:
      typeof scripts === "object" && scripts !== null
        ? (scripts as Record<string, unknown>)
        : {},
  };
};

const detectPackageManager = async (
  directory: string,
): Promise<PackageManager> => {
  if (await isFile(join(directory, "pnpm-lock.yaml"))) return "pnpm";
  if (await isFile(join(directory, "yarn.lock"))) return "yarn";
  return "npm";
};

const isFile = async (path: string) =>
  (await lstat(path).catch(() => undefined))?.isFile() ?? false;

const install = (packageManager: PackageManager, hasLockfile: boolean) => {
  switch (packageManager) {
    case "pnpm":
      return "pnpm install --frozen-lockfile";
    case "yarn":
      return "yarn install --frozen-lockfile";
    case "npm":
      return hasLockfile ? "npm ci" : "npm install";
  }
};

const nodeImage = "node:24-alpine";

// Without a `packageManager` field in package.json, corepack would fetch
// whichever version is newest on the day, so the same commit could build
// today and fail tomorrow. A site's own field still takes precedence.
const defaultVersions = {
  pnpm: "pnpm@10.34.10",
  yarn: "yarn@1.22.22",
} as const;
const staticImage = "caddy:2-alpine";

const serveStatic = (from: string) => [
  `FROM ${staticImage}`,
  from,
  `EXPOSE ${sitePort}`,
  `CMD ["caddy", "file-server", "--root", "/srv", "--listen", ":${sitePort}"]`,
];

const nodeSetup = (packageManager: PackageManager) => [
  `FROM ${nodeImage} AS build`,
  ...(packageManager === "npm" ? [] : ["RUN corepack enable"]),
  "RUN install -d -o node -g node /app",
  "WORKDIR /app",
  "USER node",
  ...(packageManager === "npm"
    ? []
    : [`RUN corepack install -g ${defaultVersions[packageManager]}`]),
  "COPY --chown=node:node . .",
];

// Every line is fixed text chosen from the site's kind.
export const dockerfileFor = (site: SiteKind): string => {
  const lines = (() => {
    switch (site._tag) {
      case "Static":
        return serveStatic("COPY . /srv");
      case "NodeStatic":
        return [
          ...nodeSetup(site.packageManager),
          `RUN ${install(site.packageManager, site.hasLockfile)}`,
          `RUN ${site.packageManager} run build`,
          // The agent clones with umask 0077 and bundlers copy public/ files
          // with their mode, so they arrive as 0600. Caddy runs with every
          // capability dropped and could not read them.
          `RUN mkdir /tmp/site && for dir in dist build out; do if [ -f "$dir/index.html" ]; then cp -R "$dir/." /tmp/site/ && chmod -R a+rX /tmp/site && exit 0; fi; done; echo "The build made no dist, build or out folder with an index.html" >&2; exit 1`,
          "",
          ...serveStatic("COPY --from=build /tmp/site /srv"),
        ];
      case "NodeServer":
        return [
          ...nodeSetup(site.packageManager),
          `RUN ${install(site.packageManager, site.hasLockfile)}`,
          ...(site.hasBuild ? [`RUN ${site.packageManager} run build`] : []),
          `ENV NODE_ENV=production PORT=${sitePort} HOST=0.0.0.0`,
          `EXPOSE ${sitePort}`,
          `CMD ["${site.packageManager}", "start"]`,
        ];
    }
  })();
  return `${lines.join("\n")}\n`;
};
