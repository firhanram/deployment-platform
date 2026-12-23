import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import {
  CreateDeploymentInput,
  Deployment,
  DeploymentInProgress,
  SiteNotFound,
} from "./deployment.model.ts";

export class DeploymentsApi extends HttpApiGroup.make("deployments")
  .add(
    HttpApiEndpoint.get("latest", "/latest", {
      success: Schema.Array(Deployment),
    }),
    HttpApiEndpoint.get("list", "/", {
      query: { siteId: Schema.String },
      success: Schema.Array(Deployment),
      error: SiteNotFound.pipe(HttpApiSchema.status(404)),
    }),
    HttpApiEndpoint.post("create", "/", {
      payload: CreateDeploymentInput,
      success: Deployment.pipe(HttpApiSchema.status(201)),
      error: [
        SiteNotFound.pipe(HttpApiSchema.status(404)),
        DeploymentInProgress.pipe(HttpApiSchema.status(409)),
      ],
    }),
  )
  .prefix("/deployments") {}
