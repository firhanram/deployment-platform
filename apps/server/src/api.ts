import { HttpApi } from "effect/http-api";
import { SitesApi } from "./features/sites/sites.api.ts";

export class Api extends HttpApi.make("deployment-platform")
  .add(SitesApi)
  .prefix("/api") {}
