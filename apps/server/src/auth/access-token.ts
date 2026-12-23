import { Clock, Effect, Ref, Schema } from "effect";
import { Base64Url } from "effect/encoding";
import { HttpClient } from "effect/http";

export const AccessClaims = Schema.Struct({
  iss: Schema.String,
  aud: Schema.Union([Schema.String, Schema.Array(Schema.String)]),
  exp: Schema.Number,
  nbf: Schema.optional(Schema.Number),
  email: Schema.optional(Schema.String),
  common_name: Schema.optional(Schema.String),
});
export type AccessClaims = typeof AccessClaims.Type;

const TokenHeader = Schema.Struct({
  alg: Schema.Literal("RS256"),
  kid: Schema.String,
});

const SigningKeySet = Schema.Struct({
  keys: Schema.Array(
    Schema.Struct({
      kid: Schema.String,
      kty: Schema.String,
      n: Schema.optional(Schema.String),
      e: Schema.optional(Schema.String),
    }),
  ),
});

export class InvalidAccessToken extends Schema.TaggedError<InvalidAccessToken>()(
  "InvalidAccessToken",
  { reason: Schema.String },
) {}

const invalid = (reason: string) => new InvalidAccessToken({ reason });

const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;

export const importSigningKey = (jwk: JsonWebKey) =>
  Effect.tryPromise({
    try: () =>
      crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"]),
    catch: () => invalid("The signing key could not be imported"),
  });

export interface AccessSigningKeys {
  find(kid: string): Effect.Effect<CryptoKey, InvalidAccessToken>;
}

export const makeAccessSigningKeys = Effect.fn("makeAccessSigningKeys")(
  function* (teamDomain: string) {
    const client = (yield* HttpClient.HttpClient).pipe(
      HttpClient.filterStatusOk,
    );
    const cache = yield* Ref.make(new Map<string, CryptoKey>());

    const refresh = Effect.gen(function* () {
      const response = yield* client.get(
        `https://${teamDomain}/cdn-cgi/access/certs`,
      );
      const { keys } = yield* Schema.decodeUnknownEffect(SigningKeySet)(
        yield* response.json,
      );
      const imported = new Map<string, CryptoKey>();
      for (const { kid, kty, n, e } of keys) {
        if (kty === "RSA" && n !== undefined && e !== undefined) {
          imported.set(kid, yield* importSigningKey({ kty, n, e }));
        }
      }
      yield* Ref.set(cache, imported);
      return imported;
    }).pipe(
      Effect.catchTag(["HttpClientError", "SchemaError"], () =>
        Effect.fail(invalid("The signing keys could not be loaded")),
      ),
    );

    // Unknown key ids trigger a refresh, so Cloudflare's key rotation is picked up.
    const find = Effect.fn("AccessSigningKeys.find")(function* (kid: string) {
      const cached = (yield* Ref.get(cache)).get(kid);
      if (cached !== undefined) return cached;
      const key = (yield* refresh).get(kid);
      if (key === undefined) return yield* invalid("Unknown signing key");
      return key;
    });

    return { find } satisfies AccessSigningKeys;
  },
);

const decodeSegment = <S extends Schema.Constraint>(
  schema: S,
  segment: string,
) =>
  Effect.gen(function* () {
    const json = yield* Effect.fromResult(Base64Url.decodeString(segment));
    return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(
      json,
    );
  }).pipe(Effect.mapError(() => invalid("The token is malformed")));

export const verifyAccessToken = Effect.fn("verifyAccessToken")(function* (
  token: string,
  keys: AccessSigningKeys,
  expected: { readonly teamDomain: string; readonly audience: string },
) {
  const [headerSegment, payloadSegment, signatureSegment, ...rest] =
    token.split(".");
  if (
    headerSegment === undefined ||
    payloadSegment === undefined ||
    signatureSegment === undefined ||
    rest.length > 0
  ) {
    return yield* invalid("The token is malformed");
  }

  const header = yield* decodeSegment(TokenHeader, headerSegment);
  const claims = yield* decodeSegment(AccessClaims, payloadSegment);
  const signature = yield* Effect.fromResult(
    Base64Url.decode(signatureSegment),
  ).pipe(Effect.mapError(() => invalid("The token is malformed")));

  const key = yield* keys.find(header.kid);
  const signed = yield* Effect.promise(() =>
    crypto.subtle.verify(
      algorithm,
      key,
      signature,
      new TextEncoder().encode(`${headerSegment}.${payloadSegment}`),
    ),
  );
  if (!signed) return yield* invalid("The signature is invalid");

  if (claims.iss !== `https://${expected.teamDomain}`) {
    return yield* invalid("The issuer is not the Access team");
  }
  const audiences = typeof claims.aud === "string" ? [claims.aud] : claims.aud;
  if (!audiences.includes(expected.audience)) {
    return yield* invalid("The audience is not this application");
  }
  const now = (yield* Clock.currentTimeMillis) / 1000;
  if (claims.exp <= now) return yield* invalid("The token has expired");
  if (claims.nbf !== undefined && claims.nbf > now) {
    return yield* invalid("The token is not valid yet");
  }

  return claims;
});
