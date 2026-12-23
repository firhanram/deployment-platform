import { Effect, Redacted } from "effect";

const prefix = "sha256=";

const fromHex = (hex: string): Uint8Array<ArrayBuffer> | undefined => {
  if (!/^[0-9a-f]{64}$/i.test(hex)) return undefined;
  const bytes = new Uint8Array(32);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
};

// crypto.subtle.verify compares in constant time, unlike comparing hex strings.
export const verifyGithubSignature = Effect.fn("verifyGithubSignature")(
  function* (
    secret: Redacted.Redacted<string>,
    body: ArrayBuffer,
    header: string | undefined,
  ) {
    if (header === undefined || !header.startsWith(prefix)) return false;
    const signature = fromHex(header.slice(prefix.length));
    if (signature === undefined) return false;
    const key = yield* Effect.promise(() =>
      crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(Redacted.value(secret)),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["verify"],
      ),
    );
    return yield* Effect.promise(() =>
      crypto.subtle.verify("HMAC", key, signature, body),
    );
  },
);
