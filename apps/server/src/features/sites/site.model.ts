import { Schema } from "effect";

// "removing" while the agent takes the site offline, "failed" if it could
// not. A failed deletion can be requested again.
export const SiteDeletion = Schema.Literals(["removing", "failed"]);
export type SiteDeletion = typeof SiteDeletion.Type;

export const Site = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  slug: Schema.String,
  repository: Schema.String,
  productionBranch: Schema.String,
  createdAt: Schema.String,
  deletion: Schema.NullOr(SiteDeletion),
  deletionFailure: Schema.NullOr(Schema.String),
});
export type Site = typeof Site.Type;

export const CreateSiteInput = Schema.Struct({
  name: Schema.String,
  repository: Schema.String,
  productionBranch: Schema.String,
});
export type CreateSiteInput = typeof CreateSiteInput.Type;

export class InvalidSiteName extends Schema.TaggedError<InvalidSiteName>()(
  "InvalidSiteName",
  { message: Schema.String },
) {}

export class InvalidRepository extends Schema.TaggedError<InvalidRepository>()(
  "InvalidRepository",
  { message: Schema.String },
) {}

export class InvalidBranch extends Schema.TaggedError<InvalidBranch>()(
  "InvalidBranch",
  { message: Schema.String },
) {}

export class SiteAlreadyExists extends Schema.TaggedError<SiteAlreadyExists>()(
  "SiteAlreadyExists",
  { message: Schema.String },
) {}

export const reservedSlugs: ReadonlySet<string> = new Set([
  "dash",
  "platform",
  "www",
  "api",
]);

export const toSlug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

// The slug becomes the site's DNS label, which is limited to 63 characters.
export const validateSlug = (slug: string): string | undefined => {
  if (slug === "") return "Name must contain at least one letter or number";
  if (slug.length > 63)
    return "Name must make an address of 63 characters or fewer";
  if (reservedSlugs.has(slug))
    return `"${slug}" is reserved. Choose another name.`;
  return undefined;
};

const githubOwner = /^[a-z0-9](?:[a-z0-9-]{0,38})$/i;
const githubRepositoryName = /^[a-z0-9._-]{1,100}$/i;

export const validateRepository = (repository: string): string | undefined => {
  const [owner, name, ...rest] = repository.split("/");
  const valid =
    rest.length === 0 &&
    owner !== undefined &&
    name !== undefined &&
    githubOwner.test(owner) &&
    githubRepositoryName.test(name) &&
    name !== "." &&
    name !== "..";
  return valid
    ? undefined
    : "Repository must be a GitHub repository written as owner/name";
};

// Follows git check-ref-format's rules for branch names.
export const validateBranch = (branch: string): string | undefined => {
  const valid =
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
  return valid ? undefined : "Branch is not a valid git branch name";
};
