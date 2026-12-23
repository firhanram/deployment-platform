import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import {
  DeploymentInProgress,
  SiteNotFound,
} from "../deployments/deployment.model.ts";
import {
  CreateSiteInput,
  InvalidBranch,
  InvalidRepository,
  InvalidSiteName,
  Site,
  SiteAlreadyExists,
} from "./site.model.ts";

export class SitesApi extends HttpApiGroup.make("sites")
  .add(
    HttpApiEndpoint.get("list", "/", {
      success: Schema.Array(Site),
    }),
    HttpApiEndpoint.post("create", "/", {
      payload: CreateSiteInput,
      success: Site.pipe(HttpApiSchema.status(201)),
      error: [
        InvalidSiteName.pipe(HttpApiSchema.status(400)),
        InvalidRepository.pipe(HttpApiSchema.status(400)),
        InvalidBranch.pipe(HttpApiSchema.status(400)),
        SiteAlreadyExists.pipe(HttpApiSchema.status(409)),
      ],
    }),
    // Accepted rather than done: the agent removes the site, and the site
    // disappears from the list once it reports success.
    HttpApiEndpoint.delete("delete", "/:id", {
      params: { id: Schema.String },
      success: Site.pipe(HttpApiSchema.status(202)),
      error: [
        SiteNotFound.pipe(HttpApiSchema.status(404)),
        DeploymentInProgress.pipe(HttpApiSchema.status(409)),
      ],
    }),
  )
  .prefix("/sites") {}
