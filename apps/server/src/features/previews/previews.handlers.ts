import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { Api } from "../../api.ts";
import { PreviewsService } from "./previews.service.ts";

export const PreviewsHandlers = HttpApiBuilder.group(
  Api,
  "previews",
  Effect.fn(function* (handlers) {
    const previews = yield* PreviewsService;

    return handlers.handleAll({
      // The type is fixed and nosniff set, so the bytes can only ever be
      // shown as a picture, whatever a site managed to put in them.
      image: ({ params }) =>
        previews.image(params.id).pipe(
          Effect.map((image) =>
            HttpServerResponse.uint8Array(image, {
              contentType: "image/jpeg",
              headers: {
                "x-content-type-options": "nosniff",
                "cache-control": "private, max-age=86400",
              },
            }),
          ),
        ),
      retry: ({ params }) => previews.retry(params.id),
    });
  }),
);
