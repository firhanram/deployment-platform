import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { SiteUsage } from "./usage.model.ts";

export class UsageApi extends HttpApiGroup.make("usage")
  .add(HttpApiEndpoint.get("list", "/", { success: Schema.Array(SiteUsage) }))
  .prefix("/usage") {}
