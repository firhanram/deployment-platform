import { Schema } from "effect";

export const DomainKind = Schema.Literals(["address", "custom"]);

export const DomainStatus = Schema.Literals([
  "configuring",
  "ready",
  "failed",
  "removing",
]);
export type DomainStatus = typeof DomainStatus.Type;

export const Domain = Schema.Struct({
  id: Schema.String,
  siteId: Schema.String,
  hostname: Schema.String,
  kind: DomainKind,
  status: DomainStatus,
  failureReason: Schema.NullOr(Schema.String),
});
export type Domain = typeof Domain.Type;

export const DomainRow = Schema.Struct({
  ...Domain.fields,
  dnsRecordId: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});
export type DomainRow = typeof DomainRow.Type;

export const CreateAddressInput = Schema.Struct({ siteId: Schema.String });

export class SiteNotFound extends Schema.TaggedError<SiteNotFound>()(
  "SiteNotFound",
  { message: Schema.String },
) {}

export class AddressInProgress extends Schema.TaggedError<AddressInProgress>()(
  "AddressInProgress",
  { message: Schema.String },
) {}

export const toDomain = ({
  id,
  siteId,
  hostname,
  kind,
  status,
  failureReason,
}: DomainRow): Domain => ({
  id,
  siteId,
  hostname,
  kind,
  status,
  failureReason,
});
