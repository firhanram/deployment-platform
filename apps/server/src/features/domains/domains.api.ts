import { DomainNotFound } from "@dp/agent-api";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import {
  AddressInProgress,
  CreateAddressInput,
  CreateDomainInput,
  Domain,
  DomainAlreadyUsed,
  DomainCannotRetry,
  InvalidDomainName,
  SiteNotFound,
} from "./domain.model.ts";

const params = { id: Schema.String };
const notFound = DomainNotFound.pipe(HttpApiSchema.status(404));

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
    HttpApiEndpoint.post("create", "/", {
      payload: CreateDomainInput,
      success: Domain.pipe(HttpApiSchema.status(201)),
      error: [
        InvalidDomainName.pipe(HttpApiSchema.status(400)),
        SiteNotFound.pipe(HttpApiSchema.status(404)),
        DomainAlreadyUsed.pipe(HttpApiSchema.status(409)),
      ],
    }),
    HttpApiEndpoint.delete("remove", "/:id", {
      params,
      success: Domain,
      error: notFound,
    }),
    HttpApiEndpoint.post("retry", "/:id/retry", {
      params,
      success: Domain,
      error: [notFound, DomainCannotRetry.pipe(HttpApiSchema.status(409))],
    }),
  )
  .prefix("/domains") {}
