import { DomainStatus } from "@dp/agent-api";
import { Schema } from "effect";
import { reservedSlugs } from "../sites/site.model.ts";

export const DomainKind = Schema.Literals(["address", "custom"]);

export const Domain = Schema.Struct({
  id: Schema.String,
  siteId: Schema.String,
  hostname: Schema.String,
  kind: DomainKind,
  status: DomainStatus,
  failureReason: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
});
export type Domain = typeof Domain.Type;

export const DomainRow = Schema.Struct({
  ...Domain.fields,
  dnsRecordId: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});
export type DomainRow = typeof DomainRow.Type;

export const CreateAddressInput = Schema.Struct({ siteId: Schema.String });

// A name gives a hostname under the sites' zone. main gives the zone's own
// name, which only one site can hold.
export const CreateDomainInput = Schema.Union([
  Schema.Struct({ siteId: Schema.String, name: Schema.String }),
  Schema.Struct({ siteId: Schema.String, main: Schema.Literal(true) }),
]);
export type CreateDomainInput = typeof CreateDomainInput.Type;

export class SiteNotFound extends Schema.TaggedError<SiteNotFound>()(
  "SiteNotFound",
  { message: Schema.String },
) {}

export class AddressInProgress extends Schema.TaggedError<AddressInProgress>()(
  "AddressInProgress",
  { message: Schema.String },
) {}

export class InvalidDomainName extends Schema.TaggedError<InvalidDomainName>()(
  "InvalidDomainName",
  { message: Schema.String },
) {}

export class DomainAlreadyUsed extends Schema.TaggedError<DomainAlreadyUsed>()(
  "DomainAlreadyUsed",
  { message: Schema.String },
) {}

export class DomainCannotRetry extends Schema.TaggedError<DomainCannotRetry>()(
  "DomainCannotRetry",
  { message: Schema.String },
) {}

const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// A custom domain is one DNS label under the sites' zone, like a site's own
// address, so it needs no zone of its own.
export const validateDomainName = (
  name: string,
  domain: string,
): string | undefined => {
  if (name === "") return "Enter a name for the domain";
  if (name.length > 63) return "The name must be 63 characters or fewer";
  if (!dnsLabel.test(name)) {
    return "Use only letters, numbers and hyphens, and start and end with a letter or number";
  }
  if (reservedSlugs.has(name)) {
    return `${name}.${domain} is reserved. Choose another name.`;
  }
  return undefined;
};

export const toDomain = ({
  id,
  siteId,
  hostname,
  kind,
  status,
  failureReason,
  createdAt,
}: DomainRow): Domain => ({
  id,
  siteId,
  hostname,
  kind,
  status,
  failureReason,
  createdAt,
});
