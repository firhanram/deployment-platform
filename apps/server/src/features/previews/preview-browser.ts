import type * as cf from "@cloudflare/workers-types";
import { Context, Data, Duration, Effect, Layer } from "effect";

export class BrowserLimitReached extends Data.TaggedError(
  "BrowserLimitReached",
)<{ readonly message: string }> {}

export class CaptureFailed extends Data.TaggedError("CaptureFailed")<{
  readonly message: string;
}> {}

export const captureTimeout = Duration.seconds(30);

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) =>
      new CaptureFailed({
        message: error instanceof Error ? error.message : String(error),
      }),
  });

// Takes the picture of a site's home page. The Worker drives Browser Run
// through its binding, and tests a fake.
export class PreviewBrowser extends Context.Service<
  PreviewBrowser,
  {
    capture(
      url: string,
    ): Effect.Effect<Uint8Array, CaptureFailed | BrowserLimitReached>;
  }
>()("previews/PreviewBrowser") {
  static readonly fromBinding = (binding: cf.BrowserRun) =>
    Layer.succeed(
      PreviewBrowser,
      PreviewBrowser.of({
        capture: Effect.fn("PreviewBrowser.capture")(function* (url: string) {
          // No cookies, credentials or extra headers, so a site behind a login
          // shows its login page. cacheTTL 0 keeps Browser Run from returning
          // its picture of the version the address served a moment ago.
          const response = yield* attempt(() =>
            binding.quickAction("screenshot", {
              url,
              viewport: { width: 1280, height: 800 },
              gotoOptions: {
                waitUntil: "load",
                timeout: Duration.toMillis(captureTimeout),
              },
              screenshotOptions: { type: "jpeg", quality: 80 },
              cacheTTL: 0,
            }),
          );
          // Browser Run answers 429 for both its rate and its daily limit.
          if (response.status === 429) {
            yield* attempt(async () => response.body?.cancel());
            return yield* new BrowserLimitReached({
              message: "Browser Run's limit was reached",
            });
          }
          if (!response.ok) {
            const body = yield* attempt(() => response.text());
            return yield* new CaptureFailed({
              message: `Browser Run answered ${response.status}: ${body.slice(0, 500)}`,
            });
          }
          return new Uint8Array(yield* attempt(() => response.arrayBuffer()));
        }),
      }),
    );
}
