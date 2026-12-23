import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import {
  AddressInProgress,
  CreateAddressInput,
  Domain,
  SiteNotFound,
} from "./domain.model.ts";

export class DomainsApi extends HttpApiGroup.make("domains")
  .add(
    HttpApiEndpoint.get("list", "/", {
      success: Schema.Array(Domain),
    }),
    HttpApiEndpoint.post("createAddress", "/address", {
      payload: CreateAddressInput,
      success: Domain,
      error: [
        SiteNotFound.pipe(HttpApiSchema.status(404)),
        AddressInProgress.pipe(HttpApiSchema.status(409)),
      ],
    }),
  )
  .prefix("/domains") {}
