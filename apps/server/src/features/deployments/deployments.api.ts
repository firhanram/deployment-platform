import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import {
  CannotRollBack,
  CreateDeploymentInput,
  Deployment,
  DeploymentInProgress,
  DeploymentNotFound,
  SiteBeingDeleted,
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
    HttpApiEndpoint.post("rollBack", "/:id/rollback", {
      params: { id: Schema.String },
      success: Deployment.pipe(HttpApiSchema.status(202)),
      error: [
        DeploymentNotFound.pipe(HttpApiSchema.status(404)),
        CannotRollBack.pipe(HttpApiSchema.status(409)),
        DeploymentInProgress.pipe(HttpApiSchema.status(409)),
      ],
    }),
    HttpApiEndpoint.post("create", "/", {
      payload: CreateDeploymentInput,
      success: Deployment.pipe(HttpApiSchema.status(201)),
      error: [
        SiteNotFound.pipe(HttpApiSchema.status(404)),
        DeploymentInProgress.pipe(HttpApiSchema.status(409)),
        SiteBeingDeleted.pipe(HttpApiSchema.status(409)),
      ],
    }),
  )
  .prefix("/deployments") {}
