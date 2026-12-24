import {
  Config,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";
import {
  FetchHttpClient,
  HttpBody,
  HttpClient,
  HttpClientRequest,
} from "effect/http";

export class DnsRecordFailed extends Schema.TaggedError<DnsRecordFailed>()(
  "DnsRecordFailed",
  { message: Schema.String },
) {}

export interface NewRecord {
  readonly hostname: string;
  readonly domainId: string;
  readonly kind: "address" | "custom";
}

export interface SavedRecord {
  readonly recordId: string;
  readonly hostname: string;
}

export interface DnsRecordsClient {
  readonly domain: string;
  createRecord(record: NewRecord): Effect.Effect<string, DnsRecordFailed>;
  deleteRecord(record: SavedRecord): Effect.Effect<void, DnsRecordFailed>;
}

const CloudflareRecord = Schema.Struct({
  id: Schema.String,
  type: Schema.optional(Schema.String),
  comment: Schema.optional(Schema.NullOr(Schema.String)),
});

const CloudflareResponse = <A extends Schema.Top>(result: A) =>
  Schema.Struct({
    success: Schema.Boolean,
    errors: Schema.Array(Schema.Struct({ message: Schema.String })),
    result: Schema.optional(Schema.NullOr(result)),
  });

const ListResponse = CloudflareResponse(Schema.Array(CloudflareRecord));
const CreateResponse = CloudflareResponse(CloudflareRecord);
const DeleteResponse = CloudflareResponse(Schema.Struct({ id: Schema.String }));

export const createFailed =
  ({ kind, hostname }: Pick<NewRecord, "kind" | "hostname">) =>
  (reason: string) =>
    new DnsRecordFailed({
      message:
        kind === "address"
          ? `The address could not be created: ${reason}.`
          : `The DNS record of ${hostname} could not be created: ${reason}.`,
    });

export const deleteFailed = (hostname: string) => (reason: string) =>
  new DnsRecordFailed({
    message: `The DNS record of ${hostname} could not be deleted: ${reason}.`,
  });

// The comment marks records this Worker created, so a record whose ID was
// never saved, because the Worker stopped after creating it, is taken back
// instead of being reported as someone else's.
export const ownerComment = (domainId: string) =>
  `deployment-platform domain ${domainId}`;

// Only records that send visitors somewhere conflict with the new A record.
// The zone's own name usually also holds MX, TXT or CAA records, which stay.
const addressTypes = new Set(["A", "AAAA", "CNAME"]);

export const makeCloudflareDnsRecords = (config: {
  readonly apiToken: Redacted.Redacted<string>;
  readonly zoneId: string;
  readonly ipv4: string;
  readonly domain: string;
}) =>
  Effect.gen(function* () {
    const recordsUrl = `https://api.cloudflare.com/client/v4/zones/${config.zoneId}/dns_records`;
    const client = (yield* HttpClient.HttpClient).pipe(
      HttpClient.mapRequest(
        HttpClientRequest.bearerToken(Redacted.value(config.apiToken)),
      ),
    );

    const send = <A extends Schema.Top>(
      request: HttpClientRequest.HttpClientRequest,
      schema: A,
      fail: (reason: string) => DnsRecordFailed,
    ) =>
      client.execute(request).pipe(
        Effect.flatMap((response) =>
          Effect.map(response.json, (json) => ({
            status: response.status,
            json,
          })),
        ),
        Effect.flatMap(({ status, json }) =>
          Effect.map(Schema.decodeUnknownEffect(schema)(json), (body) => ({
            status,
            body,
          })),
        ),
        Effect.timeout(Duration.seconds(10)),
        Effect.catch(() => Effect.fail(fail("Cloudflare did not answer"))),
      );

    const createRecord = Effect.fn("DnsRecords.createRecord")(function* (
      record: NewRecord,
    ) {
      const { hostname, domainId } = record;
      const failed = createFailed(record);
      const comment = ownerComment(domainId);
      const { body: existing } = yield* send(
        HttpClientRequest.get(recordsUrl, {
          urlParams: { name: hostname, per_page: "100" },
        }),
        ListResponse,
        failed,
      );
      if (!existing.success) {
        return yield* failed(
          `Cloudflare refused to list records (${existing.errors[0]?.message ?? "no reason given"})`,
        );
      }
      const records = existing.result ?? [];
      const ours = records.find((record) => record.comment === comment);
      if (ours) return ours.id;
      if (records.some((record) => addressTypes.has(record.type ?? ""))) {
        return yield* failed("a record with this name already exists");
      }

      const { body: created } = yield* send(
        HttpClientRequest.post(recordsUrl, {
          body: HttpBody.jsonUnsafe({
            type: "A",
            name: hostname,
            content: config.ipv4,
            ttl: 1,
            proxied: false,
            comment,
          }),
        }),
        CreateResponse,
        failed,
      );
      if (!created.success || !created.result) {
        return yield* failed(
          `Cloudflare refused the record (${created.errors[0]?.message ?? "no reason given"})`,
        );
      }
      return created.result.id;
    });

    // A record that is already gone counts as deleted, so a deletion that
    // stopped part way can be repeated.
    const deleteRecord = Effect.fn("DnsRecords.deleteRecord")(function* ({
      recordId,
      hostname,
    }: SavedRecord) {
      const fail = deleteFailed(hostname);
      const { status, body } = yield* send(
        HttpClientRequest.delete(
          `${recordsUrl}/${encodeURIComponent(recordId)}`,
        ),
        DeleteResponse,
        fail,
      );
      if (status === 404 || body.success) return;
      return yield* fail(
        `Cloudflare refused to delete it (${body.errors[0]?.message ?? "no reason given"})`,
      );
    });

    return {
      domain: config.domain,
      createRecord,
      deleteRecord,
    } satisfies DnsRecordsClient;
  });

export const localDnsRecords: DnsRecordsClient = {
  domain: "localhost",
  createRecord: () => Effect.succeed(`local-${crypto.randomUUID()}`),
  deleteRecord: () => Effect.void,
};

export class DnsRecords extends Context.Service<
  DnsRecords,
  {
    readonly domain: Effect.Effect<string>;
    createRecord(record: NewRecord): Effect.Effect<string, DnsRecordFailed>;
    deleteRecord(record: SavedRecord): Effect.Effect<void, DnsRecordFailed>;
  }
>()("domains/DnsRecords") {
  // Built on the first request, like the Authenticator: the Worker's setup
  // also runs in Node when Alchemy plans a deploy, without its variables.
  static readonly layer = Layer.effect(
    DnsRecords,
    Effect.gen(function* () {
      const load = yield* Effect.cached(
        Effect.gen(function* () {
          const devEmail = yield* Config.option(
            Config.String("ACCESS_DEV_EMAIL"),
          );
          if (Option.isSome(devEmail)) return localDnsRecords;
          return yield* makeCloudflareDnsRecords({
            apiToken: yield* Config.Redacted("DNS_API_TOKEN"),
            zoneId: yield* Config.String("DNS_ZONE_ID"),
            ipv4: yield* Config.String("VPS_IPV4"),
            domain: yield* Config.String("ADDRESS_DOMAIN"),
          });
        }).pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie),
      );
      return DnsRecords.of({
        domain: Effect.map(load, (client) => client.domain),
        createRecord: (record) =>
          Effect.flatMap(load, (client) => client.createRecord(record)),
        deleteRecord: (record) =>
          Effect.flatMap(load, (client) => client.deleteRecord(record)),
      });
    }),
  );
}
