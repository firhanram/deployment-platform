import { Schema } from "effect";

export const Site = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  slug: Schema.String,
  createdAt: Schema.String,
});
export type Site = typeof Site.Type;

export const CreateSiteInput = Schema.Struct({
  name: Schema.String,
});
export type CreateSiteInput = typeof CreateSiteInput.Type;

export class InvalidSiteName extends Schema.TaggedError<InvalidSiteName>()(
  "InvalidSiteName",
  { message: Schema.String },
) {}

export class SiteAlreadyExists extends Schema.TaggedError<SiteAlreadyExists>()(
  "SiteAlreadyExists",
  { message: Schema.String },
) {}

export const toSlug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
