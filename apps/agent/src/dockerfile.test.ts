import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectSite, dockerfileFor, UnsupportedSite } from "./dockerfile.ts";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "dp-agent-site-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const files = async (entries: Record<string, string>) => {
  for (const [name, content] of Object.entries(entries)) {
    await writeFile(join(directory, name), content);
  }
};

const packageJson = (scripts: Record<string, string>) =>
  JSON.stringify({ name: "site", scripts });

describe("detectSite", () => {
  it("serves a repository with only an index.html as a static site", async () => {
    await files({ "index.html": "<h1>Hi</h1>" });
    expect(await detectSite(directory)).toEqual({ _tag: "Static" });
  });

  it("builds a Node.js site without a start script into static files", async () => {
    await files({
      "package.json": packageJson({ dev: "vite", build: "vite build" }),
      "pnpm-lock.yaml": "",
    });
    expect(await detectSite(directory)).toEqual({
      _tag: "NodeStatic",
      packageManager: "pnpm",
      hasLockfile: true,
    });
  });

  it("treats a start script that runs a development server as static", async () => {
    await files({
      "package.json": packageJson({
        start: "react-scripts start",
        build: "react-scripts build",
      }),
      "package-lock.json": "{}",
    });
    expect(await detectSite(directory)).toEqual({
      _tag: "NodeStatic",
      packageManager: "npm",
      hasLockfile: true,
    });
  });

  it("runs a Node.js site with a start script as a server", async () => {
    await files({
      "package.json": packageJson({ build: "next build", start: "next start" }),
      "yarn.lock": "",
    });
    expect(await detectSite(directory)).toEqual({
      _tag: "NodeServer",
      packageManager: "yarn",
      hasLockfile: true,
      hasBuild: true,
    });
  });

  it("uses npm install when npm has no lockfile", async () => {
    await files({ "package.json": packageJson({ start: "node server.js" }) });
    const site = await detectSite(directory);
    expect(site).toEqual({
      _tag: "NodeServer",
      packageManager: "npm",
      hasLockfile: false,
      hasBuild: false,
    });
    expect(dockerfileFor(site)).toContain("RUN npm install\n");
  });

  it.each([
    ["an empty repository", {}],
    [
      "package.json without build or start",
      { "package.json": packageJson({}) },
    ],
    ["invalid package.json", { "package.json": "{ nope" }],
  ])("refuses %s", async (_, entries) => {
    await files(entries);
    await expect(detectSite(directory)).rejects.toBeInstanceOf(UnsupportedSite);
  });

  it("refuses a package.json that is a link", async () => {
    await mkdir(join(directory, "elsewhere"));
    await writeFile(join(directory, "elsewhere", "p.json"), packageJson({}));
    await symlink(
      join(directory, "elsewhere", "p.json"),
      join(directory, "package.json"),
    );
    await expect(detectSite(directory)).rejects.toThrow(
      "package.json is not a regular file",
    );
  });
});

describe("dockerfileFor", () => {
  it("serves static files on the site port", () => {
    expect(dockerfileFor({ _tag: "Static" })).toBe(
      [
        "FROM caddy:2-alpine",
        "COPY . /srv",
        "EXPOSE 3000",
        'CMD ["caddy", "file-server", "--root", "/srv", "--listen", ":3000"]',
        "",
      ].join("\n"),
    );
  });

  it("builds static files with the site's package manager", () => {
    const dockerfile = dockerfileFor({
      _tag: "NodeStatic",
      packageManager: "pnpm",
      hasLockfile: true,
    });
    expect(dockerfile).toContain("RUN corepack enable\n");
    expect(dockerfile).toContain(
      "USER node\nRUN corepack install -g pnpm@10.34.10\n",
    );
    expect(dockerfile).toContain("RUN pnpm install --frozen-lockfile\n");
    expect(dockerfile).toContain("RUN pnpm run build\n");
    expect(dockerfile).toContain("chmod -R a+rX /tmp/site");
    expect(dockerfile).toContain("COPY --from=build /tmp/site /srv\n");
  });

  it("pins yarn classic for sites that do not name a version", () => {
    const dockerfile = dockerfileFor({
      _tag: "NodeServer",
      packageManager: "yarn",
      hasLockfile: true,
      hasBuild: false,
    });
    expect(dockerfile).toContain("RUN corepack install -g yarn@1.22.22\n");
  });

  it("runs a server as the unprivileged node user", () => {
    const dockerfile = dockerfileFor({
      _tag: "NodeServer",
      packageManager: "npm",
      hasLockfile: true,
      hasBuild: true,
    });
    expect(dockerfile).toContain("USER node\n");
    expect(dockerfile).toContain("RUN npm ci\n");
    expect(dockerfile).toContain('CMD ["npm", "start"]\n');
    expect(dockerfile).not.toContain("corepack");
  });
});
