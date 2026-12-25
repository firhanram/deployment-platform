import { Schema } from "effect";

export const SiteUsage = Schema.Struct({
  siteId: Schema.String,
  memoryBytes: Schema.Number,
  memoryLimitBytes: Schema.Number,
  measuredAt: Schema.String,
});
export type SiteUsage = typeof SiteUsage.Type;
