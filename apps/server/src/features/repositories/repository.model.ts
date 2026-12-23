import { Schema } from "effect";

export const Repository = Schema.Struct({
  fullName: Schema.String,
  defaultBranch: Schema.String,
  private: Schema.Boolean,
  pushedAt: Schema.NullOr(Schema.String),
});
export type Repository = typeof Repository.Type;

export class GithubUnavailable extends Schema.TaggedError<GithubUnavailable>()(
  "GithubUnavailable",
  { message: Schema.String },
) {}

export const githubUnavailable = new GithubUnavailable({
  message: "Your repositories could not be loaded from GitHub.",
});

export const byLastPush = (repositories: ReadonlyArray<Repository>) =>
  [...repositories].sort((a, b) =>
    (b.pushedAt ?? "").localeCompare(a.pushedAt ?? ""),
  );
