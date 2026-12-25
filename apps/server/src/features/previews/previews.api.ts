import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import {
  Deployment,
  DeploymentNotFound,
} from "../deployments/deployment.model.ts";
import { CannotRetryPreview, PreviewNotFound } from "./preview.model.ts";

export class PreviewsApi extends HttpApiGroup.make("previews")
  .add(
    HttpApiEndpoint.get("image", "/:id/preview", {
      params: { id: Schema.String },
      success: Schema.Uint8Array.pipe(
        HttpApiSchema.asUint8Array({ contentType: "image/jpeg" }),
      ),
      error: [
        DeploymentNotFound.pipe(HttpApiSchema.status(404)),
        PreviewNotFound.pipe(HttpApiSchema.status(404)),
      ],
    }),
    HttpApiEndpoint.post("retry", "/:id/preview", {
      params: { id: Schema.String },
      success: Deployment.pipe(HttpApiSchema.status(202)),
      error: [
        DeploymentNotFound.pipe(HttpApiSchema.status(404)),
        CannotRetryPreview.pipe(HttpApiSchema.status(409)),
      ],
    }),
  )
  .prefix("/deployments") {}
