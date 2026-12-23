import { Job } from "@dp/agent-api";
import { Option, Schema } from "effect";

export type ParsedJob =
  | { readonly _tag: "Accepted"; readonly job: Job }
  | {
      readonly _tag: "Rejected";
      readonly jobId: Option.Option<string>;
      readonly reason: string;
    };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const slug = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const githubOwner = /^[a-z0-9](?:[a-z0-9-]{0,38})$/i;
const githubRepositoryName = /^[a-z0-9._-]{1,100}$/i;

const decodeJob = Schema.decodeUnknownOption(Job);

// The dashboard checks these values too. The agent checks them again because
// they end up in git and docker arguments, image names and folder names.
export const parseJob = (input: unknown): ParsedJob => {
  const rawId =
    typeof input === "object" && input !== null && "id" in input
      ? input.id
      : undefined;
  const jobId =
    typeof rawId === "string" && uuid.test(rawId)
      ? Option.some(rawId)
      : Option.none();
  const reject = (reason: string): ParsedJob => ({
    _tag: "Rejected",
    jobId,
    reason,
  });

  const decoded = decodeJob(input);
  if (Option.isNone(decoded)) {
    const type =
      typeof input === "object" && input !== null && "type" in input
        ? input.type
        : undefined;
    return reject(
      typeof type === "string" &&
        type !== "deploy" &&
        type !== "rollback" &&
        type !== "remove"
        ? `The agent does not know the job type "${type.slice(0, 50)}"`
        : "The job is missing fields or has fields of the wrong type",
    );
  }
  const job = decoded.value;
  if (Option.isNone(jobId)) return reject("The job ID is not a UUID");
  if (!uuid.test(job.site.id)) return reject("The site ID is not a UUID");
  if (!slug.test(job.site.slug)) {
    return reject("The site's address is not a valid DNS label");
  }
  if (job.type === "remove") return { _tag: "Accepted", job };
  if (!uuid.test(job.deploymentId)) {
    return reject("The deployment ID is not a UUID");
  }
  if (job.type === "rollback") return { _tag: "Accepted", job };
  if (!isRepository(job.site.repository)) {
    return reject(
      "The repository is not a GitHub repository written as owner/name",
    );
  }
  if (!isBranch(job.branch))
    return reject("The branch is not a valid git branch name");
  return { _tag: "Accepted", job };
};

const isRepository = (repository: string) => {
  const [owner, name, ...rest] = repository.split("/");
  return (
    rest.length === 0 &&
    owner !== undefined &&
    name !== undefined &&
    githubOwner.test(owner) &&
    githubRepositoryName.test(name) &&
    name !== "." &&
    name !== ".."
  );
};

// Follows git check-ref-format's rules for branch names.
const isBranch = (branch: string) =>
  branch !== "" &&
  branch !== "@" &&
  branch.length <= 255 &&
  // biome-ignore lint/suspicious/noControlCharactersInRegex: git rejects control characters in branch names
  !/[\s~^:?*[\\\x00-\x1f\x7f]/.test(branch) &&
  !branch.includes("..") &&
  !branch.includes("@{") &&
  !branch.includes("//") &&
  !branch.startsWith("-") &&
  !branch.startsWith("/") &&
  !branch.endsWith("/") &&
  !branch.endsWith(".") &&
  !branch
    .split("/")
    .some((part) => part.startsWith(".") || part.endsWith(".lock"));
