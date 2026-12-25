import { Context, DateTime, Duration, Effect, Layer, Option } from "effect";
import {
  type Deployment,
  DeploymentNotFound,
} from "../deployments/deployment.model.ts";
import { DeploymentsRepository } from "../deployments/deployments.repository.ts";
import { CannotRetryPreview, PreviewNotFound } from "./preview.model.ts";
import {
  CaptureFailed,
  captureTimeout,
  PreviewBrowser,
} from "./preview-browser.ts";
import { PreviewsRepository } from "./previews.repository.ts";

export const maxAttempts = 3;

// Keeps rows well within what D1 allows.
export const maxImageBytes = 1_000_000;

// A capture gives up after 30 seconds, so a claim this old was abandoned.
const claimExpiresAfter = Duration.minutes(2);

export type CaptureOutcome =
  | { readonly _tag: "NothingPending" }
  | { readonly _tag: "Captured"; readonly deploymentId: string }
  | { readonly _tag: "Failed"; readonly deploymentId: string }
  | { readonly _tag: "Discarded"; readonly deploymentId: string }
  | { readonly _tag: "LimitReached"; readonly deploymentId: string };

const isJpeg = (image: Uint8Array) =>
  image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;

export class PreviewsService extends Context.Service<
  PreviewsService,
  {
    image(
      deploymentId: string,
    ): Effect.Effect<Uint8Array, DeploymentNotFound | PreviewNotFound>;
    retry(
      deploymentId: string,
    ): Effect.Effect<Deployment, DeploymentNotFound | CannotRetryPreview>;
  }
>()("previews/PreviewsService") {
  static readonly layer = Layer.effect(
    PreviewsService,
    Effect.gen(function* () {
      const previews = yield* PreviewsRepository;
      const deployments = yield* DeploymentsRepository;

      const deploymentNotFound = new DeploymentNotFound({
        message: "The deployment does not exist",
      });

      const image = Effect.fn("PreviewsService.image")(function* (
        deploymentId: string,
      ) {
        const found = yield* previews.findImage(deploymentId);
        if (Option.isSome(found)) return found.value;
        if (Option.isNone(yield* deployments.find(deploymentId))) {
          return yield* deploymentNotFound;
        }
        return yield* new PreviewNotFound({
          message: "This deployment has no preview",
        });
      });

      const retry = Effect.fn("PreviewsService.retry")(function* (
        deploymentId: string,
      ) {
        const retried = yield* previews.retryIfLive(deploymentId);
        const deployment = yield* deployments.find(deploymentId);
        if (Option.isNone(deployment)) return yield* deploymentNotFound;
        if (retried) return deployment.value;
        if (deployment.value.status !== "live") {
          return yield* new CannotRetryPreview({
            message: "Only the live deployment's preview can be taken again.",
          });
        }
        return yield* new CannotRetryPreview({
          message: "The preview has not failed.",
        });
      });

      return PreviewsService.of({ image, retry });
    }),
  );
}

// Run by the Cron Trigger: takes at most one picture.
export class PreviewCapture extends Context.Service<
  PreviewCapture,
  { readonly captureNext: Effect.Effect<CaptureOutcome> }
>()("previews/PreviewCapture") {
  static readonly layer = Layer.effect(
    PreviewCapture,
    Effect.gen(function* () {
      const previews = yield* PreviewsRepository;
      const browser = yield* PreviewBrowser;

      const capture = (url: string) =>
        browser.capture(url).pipe(
          Effect.timeoutOrElse({
            duration: captureTimeout,
            orElse: () =>
              Effect.fail(
                new CaptureFailed({
                  message: "The page took longer than 30 seconds",
                }),
              ),
          }),
          Effect.flatMap((image) =>
            image.byteLength > maxImageBytes
              ? Effect.fail(
                  new CaptureFailed({
                    message: `The picture is ${image.byteLength} bytes, over the ${maxImageBytes} limit`,
                  }),
                )
              : isJpeg(image)
                ? Effect.succeed(image)
                : Effect.fail(
                    new CaptureFailed({ message: "The picture is not a JPEG" }),
                  ),
          ),
        );

      const failed = (
        deploymentId: string,
        reason: string,
      ): Effect.Effect<CaptureOutcome> =>
        Effect.gen(function* () {
          yield* Effect.logWarning("Could not capture a site preview", {
            deploymentId,
            reason,
          });
          yield* previews.recordFailure(deploymentId, maxAttempts);
          return { _tag: "Failed", deploymentId } as const;
        });

      const captureClaimed = Effect.fn("PreviewCapture.captureClaimed")(
        function* (deploymentId: string, hostname: string) {
          const result = yield* Effect.result(capture(`https://${hostname}/`));
          if (result._tag === "Failure") {
            if (result.failure._tag === "CaptureFailed") {
              return yield* failed(deploymentId, result.failure.message);
            }
            yield* previews.release(deploymentId);
            return { _tag: "LimitReached", deploymentId } as const;
          }
          const at = DateTime.formatIso(yield* DateTime.now);
          if (yield* previews.saveIfLive(deploymentId, result.success, at)) {
            return { _tag: "Captured", deploymentId } as const;
          }
          yield* previews.deleteUnlessLive(deploymentId);
          return { _tag: "Discarded", deploymentId } as const;
        },
      );

      const captureNext: Effect.Effect<CaptureOutcome> = Effect.gen(
        function* () {
          const current = yield* DateTime.now;
          const claimed = yield* previews.claimNext(
            DateTime.formatIso(current),
            DateTime.formatIso(
              DateTime.subtractDuration(current, claimExpiresAfter),
            ),
          );
          if (Option.isNone(claimed)) {
            return { _tag: "NothingPending" } as CaptureOutcome;
          }
          const { deploymentId } = claimed.value;

          const target = yield* previews.captureTarget(deploymentId);
          if (Option.isNone(target) || target.value.status !== "live") {
            yield* previews.deleteUnlessLive(deploymentId);
            return yield* captureNext;
          }
          if (target.value.hostname === null) {
            return yield* failed(
              deploymentId,
              "The site's address is not ready",
            );
          }
          return yield* captureClaimed(deploymentId, target.value.hostname);
        },
      ).pipe(Effect.withSpan("PreviewCapture.captureNext"));

      return PreviewCapture.of({ captureNext });
    }),
  );
}
