import { Option } from "effect";
import { describe, expect, it } from "vitest";
import { parseJob } from "./job.ts";

const job = {
  type: "deploy",
  id: "0b6f5e3c-8a52-4d0e-9a57-0f5b7a3c2d11",
  deploymentId: "5d3c1f7a-2b4e-4c6d-8e9f-a0b1c2d3e4f5",
  site: {
    id: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
    slug: "garden-journal",
    repository: "example/garden-journal",
  },
  branch: "main",
};

describe("parseJob", () => {
  it("accepts a valid deploy job", () => {
    expect(parseJob(job)).toEqual({ _tag: "Accepted", job });
  });

  it("accepts a valid rollback job", () => {
    const rollback = {
      type: "rollback",
      id: job.id,
      deploymentId: job.deploymentId,
      site: { id: job.site.id, slug: job.site.slug },
    };
    expect(parseJob(rollback)).toEqual({ _tag: "Accepted", job: rollback });
  });

  it("rejects a rollback job with an invalid slug", () => {
    expect(
      parseJob({
        type: "rollback",
        id: job.id,
        deploymentId: job.deploymentId,
        site: { id: job.site.id, slug: "../etc" },
      }),
    ).toMatchObject({
      _tag: "Rejected",
      reason: "The site's address is not a valid DNS label",
    });
  });

  it.each(["main", "feature/new-header", "release-1.2"])(
    "accepts the branch %s",
    (branch) => {
      expect(parseJob({ ...job, branch })._tag).toBe("Accepted");
    },
  );

  it("accepts a valid remove job", () => {
    const remove = {
      type: "remove",
      id: job.id,
      site: { id: job.site.id, slug: job.site.slug },
    };
    expect(parseJob(remove)).toEqual({ _tag: "Accepted", job: remove });
  });

  it("rejects a remove job with an invalid address", () => {
    expect(
      parseJob({
        type: "remove",
        id: job.id,
        site: { id: job.site.id, slug: "../etc" },
      }),
    ).toMatchObject({ _tag: "Rejected", jobId: Option.some(job.id) });
  });

  it("rejects an unknown job type and keeps its ID to report it", () => {
    expect(parseJob({ ...job, type: "runCommand" })).toEqual({
      _tag: "Rejected",
      jobId: Option.some(job.id),
      reason: 'The agent does not know the job type "runCommand"',
    });
  });

  it("rejects a job with missing fields", () => {
    const { site: _, ...withoutSite } = job;
    expect(parseJob(withoutSite)).toMatchObject({
      _tag: "Rejected",
      jobId: Option.some(job.id),
    });
  });

  it("rejects a job without a usable ID", () => {
    expect(parseJob({ ...job, id: "../../etc" })).toMatchObject({
      _tag: "Rejected",
      jobId: Option.none(),
    });
    expect(parseJob(null)).toMatchObject({
      _tag: "Rejected",
      jobId: Option.none(),
    });
  });

  it.each([
    ["deployment ID", { deploymentId: "x; rm -rf /" }],
    ["site ID", { site: { ...job.site, id: "1" } }],
    ["slug", { site: { ...job.site, slug: "Garden Journal" } }],
    ["slug", { site: { ...job.site, slug: "-garden" } }],
    ["repository", { site: { ...job.site, repository: "example" } }],
    ["repository", { site: { ...job.site, repository: "a/b/c" } }],
    ["repository", { site: { ...job.site, repository: "example/.." } }],
    [
      "repository",
      { site: { ...job.site, repository: "https://evil.test/x" } },
    ],
    ["branch", { branch: "--upload-pack=touch /tmp/x" }],
    ["branch", { branch: "main..dev" }],
    ["branch", { branch: "main branch" }],
  ])("rejects an invalid %s", (_, change) => {
    const parsed = parseJob({ ...job, ...change });
    expect(parsed._tag).toBe("Rejected");
  });
});
