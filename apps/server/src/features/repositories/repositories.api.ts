import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import { GithubUnavailable, Repository } from "./repository.model.ts";

export class RepositoriesApi extends HttpApiGroup.make("repositories")
  .add(
    HttpApiEndpoint.get("list", "/", {
      success: Schema.Array(Repository),
      error: GithubUnavailable.pipe(HttpApiSchema.status(503)),
    }),
  )
  .prefix("/repositories") {}
