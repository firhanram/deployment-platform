import { Schema } from "effect";

export const PreviewStatus = Schema.Literals(["pending", "ready", "failed"]);
export type PreviewStatus = typeof PreviewStatus.Type;

export class PreviewNotFound extends Schema.TaggedError<PreviewNotFound>()(
  "PreviewNotFound",
  { message: Schema.String },
) {}

export class CannotRetryPreview extends Schema.TaggedError<CannotRetryPreview>()(
  "CannotRetryPreview",
  { message: Schema.String },
) {}
