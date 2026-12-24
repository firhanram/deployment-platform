import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { HttpClient, HttpClientResponse, UrlParams } from "effect/http";
import { makeCloudflareDnsRecords, ownerComment } from "./dns-records.ts";

interface Sent {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

const cloudflare = (answers: ReadonlyArray<unknown>) => {
  const sent: Array<Sent> = [];
  const layer = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        const body =
          request.body._tag === "Uint8Array"
            ? JSON.parse(new TextDecoder().decode(request.body.body))
            : undefined;
        sent.push({
          method: request.method,
          url: `${request.url}?${UrlParams.toString(request.urlParams)}`,
          body,
        });
        const answer = answers[sent.length - 1];
        return HttpClientResponse.fromWeb(
          request,
          answer instanceof Response ? answer : Response.json(answer),
        );
      }),
    ),
  );
  return { sent, layer };
};

const ok = (result: unknown) => ({ success: true, errors: [], result });

const remove = (answers: ReadonlyArray<unknown>) => {
  const fake = cloudflare(answers);
  const run = Effect.gen(function* () {
    const dns = yield* makeCloudflareDnsRecords({
      apiToken: Redacted.make("token"),
      zoneId: "zone",
      ipv4: "192.0.2.10",
      domain: "example.com",
    });
    return yield* dns.deleteRecord({
      recordId: "record-1",
      hostname: "notes.example.com",
    });
  }).pipe(Effect.provide(fake.layer));
  return { sent: fake.sent, run };
};

const create = (
  answers: ReadonlyArray<unknown>,
  kind: "address" | "custom" = "address",
) => {
  const fake = cloudflare(answers);
  const run = Effect.gen(function* () {
    const dns = yield* makeCloudflareDnsRecords({
      apiToken: Redacted.make("token"),
      zoneId: "zone",
      ipv4: "192.0.2.10",
      domain: "example.com",
    });
    return yield* dns.createRecord({
      hostname: "notes.example.com",
      domainId: "domain-1",
      kind,
    });
  }).pipe(Effect.provide(fake.layer));
  return { sent: fake.sent, run };
};

describe("Cloudflare DNS records", () => {
  it.effect("creates one DNS-only A record when the name is free", () =>
    Effect.gen(function* () {
      const { sent, run } = create([ok([]), ok({ id: "record-1" })]);

      assert.strictEqual(yield* run, "record-1");
      assert.strictEqual(sent.length, 2);
      assert.strictEqual(sent[0]?.method, "GET");
      assert.include(
        sent[0]?.url,
        "https://api.cloudflare.com/client/v4/zones/zone/dns_records?name=notes.example.com",
      );
      assert.strictEqual(sent[1]?.method, "POST");
      assert.deepStrictEqual(sent[1]?.body, {
        type: "A",
        name: "notes.example.com",
        content: "192.0.2.10",
        ttl: 1,
        proxied: false,
        comment: ownerComment("domain-1"),
      });
    }),
  );

  it.effect("refuses a name that already has a record", () =>
    Effect.gen(function* () {
      const { sent, run } = create([
        ok([{ id: "theirs", type: "A", comment: "Old host" }]),
      ]);

      const error = yield* Effect.flip(run);
      assert.strictEqual(
        error.message,
        "The address could not be created: a record with this name already exists.",
      );
      assert.deepStrictEqual(
        sent.map((request) => request.method),
        ["GET"],
      );
    }),
  );

  for (const type of ["AAAA", "CNAME"]) {
    it.effect(`refuses a name that already has a ${type} record`, () =>
      Effect.gen(function* () {
        const { run } = create([ok([{ id: "theirs", type }])]);

        const error = yield* Effect.flip(run);
        assert.include(error.message, "a record with this name already exists");
      }),
    );
  }

  it.effect("keeps the mail and other records that share the name", () =>
    Effect.gen(function* () {
      const { sent, run } = create([
        ok([
          { id: "mx", type: "MX", comment: null },
          { id: "spf", type: "TXT", comment: null },
          { id: "caa", type: "CAA", comment: null },
        ]),
        ok({ id: "record-1" }),
      ]);

      assert.strictEqual(yield* run, "record-1");
      assert.deepStrictEqual(
        sent.map((request) => request.method),
        ["GET", "POST"],
      );
    }),
  );

  it.effect("takes back a record it created but did not save", () =>
    Effect.gen(function* () {
      const { sent, run } = create([
        ok([{ id: "ours", comment: ownerComment("domain-1") }]),
      ]);

      assert.strictEqual(yield* run, "ours");
      assert.strictEqual(sent.length, 1);
    }),
  );

  it.effect("reports a record Cloudflare refuses", () =>
    Effect.gen(function* () {
      const { run } = create([
        ok([]),
        { success: false, errors: [{ message: "Record quota exceeded" }] },
      ]);

      const error = yield* Effect.flip(run);
      assert.strictEqual(
        error.message,
        "The address could not be created: Cloudflare refused the record (Record quota exceeded).",
      );
    }),
  );

  it.effect("reports an answer it cannot read", () =>
    Effect.gen(function* () {
      const { run } = create(["<html>"]);

      const error = yield* Effect.flip(run);
      assert.strictEqual(
        error.message,
        "The address could not be created: Cloudflare did not answer.",
      );
    }),
  );

  it.effect("deletes a record by its ID", () =>
    Effect.gen(function* () {
      const { sent, run } = remove([ok({ id: "record-1" })]);

      yield* run;
      assert.strictEqual(sent.length, 1);
      assert.strictEqual(sent[0]?.method, "DELETE");
      assert.include(
        sent[0]?.url,
        "https://api.cloudflare.com/client/v4/zones/zone/dns_records/record-1",
      );
    }),
  );

  it.effect("counts a record that is already gone as deleted", () =>
    Effect.gen(function* () {
      const { run } = remove([
        Response.json(
          {
            success: false,
            errors: [{ message: "Record does not exist." }],
            result: null,
          },
          { status: 404 },
        ),
      ]);

      yield* run;
    }),
  );

  it.effect("reports a deletion Cloudflare refuses", () =>
    Effect.gen(function* () {
      const { run } = remove([
        Response.json(
          {
            success: false,
            errors: [{ message: "Authentication error" }],
            result: null,
          },
          { status: 403 },
        ),
      ]);

      const error = yield* Effect.flip(run);
      assert.strictEqual(
        error.message,
        "The DNS record of notes.example.com could not be deleted: Cloudflare refused to delete it (Authentication error).",
      );
    }),
  );

  it.effect("reports a deletion Cloudflare does not answer", () =>
    Effect.gen(function* () {
      const { run } = remove(["<html>"]);

      const error = yield* Effect.flip(run);
      assert.strictEqual(
        error.message,
        "The DNS record of notes.example.com could not be deleted: Cloudflare did not answer.",
      );
    }),
  );

  it.effect("names a custom domain whose record cannot be created", () =>
    Effect.gen(function* () {
      const { run } = create(
        [ok([{ id: "theirs", type: "CNAME", comment: null }])],
        "custom",
      );

      const error = yield* Effect.flip(run);
      assert.strictEqual(
        error.message,
        "The DNS record of notes.example.com could not be created: a record with this name already exists.",
      );
    }),
  );
});
