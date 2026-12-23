import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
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
  )
  .prefix("/sites") {}
