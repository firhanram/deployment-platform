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

export interface AddressRecord {
  readonly hostname: string;
  readonly domainId: string;
}

export interface DnsRecordsClient {
  readonly domain: string;
  createAddressRecord(
    record: AddressRecord,
  ): Effect.Effect<string, DnsRecordFailed>;
}

const CloudflareRecord = Schema.Struct({
  id: Schema.String,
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

export const failed = (reason: string) =>
  new DnsRecordFailed({
    message: `The address could not be created: ${reason}.`,
  });

// The comment marks records this Worker created, so a record whose ID was
// never saved, because the Worker stopped after creating it, is taken back
// instead of being reported as someone else's.
export const ownerComment = (domainId: string) =>
  `deployment-platform domain ${domainId}`;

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
    ) =>
      client.execute(request).pipe(
        Effect.flatMap((response) => response.json),
        Effect.flatMap(Schema.decodeUnknownEffect(schema)),
        Effect.timeout(Duration.seconds(10)),
        Effect.catch(() => Effect.fail(failed("Cloudflare did not answer"))),
      );

    const createAddressRecord = Effect.fn("DnsRecords.createAddressRecord")(
      function* ({ hostname, domainId }: AddressRecord) {
        const comment = ownerComment(domainId);
        const existing = yield* send(
          HttpClientRequest.get(recordsUrl, {
            urlParams: { name: hostname, per_page: "100" },
          }),
          ListResponse,
        );
        if (!existing.success) {
          return yield* failed(
            `Cloudflare refused to list records (${existing.errors[0]?.message ?? "no reason given"})`,
          );
        }
        const records = existing.result ?? [];
        const ours = records.find((record) => record.comment === comment);
        if (ours) return ours.id;
        if (records.length > 0) {
          return yield* failed("a record with this name already exists");
        }

        const created = yield* send(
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
        );
        if (!created.success || !created.result) {
          return yield* failed(
            `Cloudflare refused the record (${created.errors[0]?.message ?? "no reason given"})`,
          );
        }
        return created.result.id;
      },
    );

    return {
      domain: config.domain,
      createAddressRecord,
    } satisfies DnsRecordsClient;
  });

export const localDnsRecords: DnsRecordsClient = {
  domain: "localhost",
  createAddressRecord: () => Effect.succeed(`local-${crypto.randomUUID()}`),
};

export class DnsRecords extends Context.Service<
  DnsRecords,
  {
    readonly domain: Effect.Effect<string>;
    createAddressRecord(
      record: AddressRecord,
    ): Effect.Effect<string, DnsRecordFailed>;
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
        createAddressRecord: (record) =>
          Effect.flatMap(load, (client) => client.createAddressRecord(record)),
      });
    }),
  );
}
