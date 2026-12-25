import { Effect, Layer } from "effect";
import { HttpServerResponse } from "effect/http";
import { type SiteLogSide, SiteLogStreams } from "./site-logs.routes.ts";

export class FakeSiteLogStreams {
  readonly opened: Array<{ siteId: string; side: SiteLogSide }> = [];
  readonly removed: Array<string> = [];
}

export const testSiteLogStreamsLayer = (
  fake: FakeSiteLogStreams = new FakeSiteLogStreams(),
) =>
  Layer.succeed(
    SiteLogStreams,
    SiteLogStreams.of({
      connect: (siteId, side) =>
        Effect.sync(() => {
          fake.opened.push({ siteId, side });
          return HttpServerResponse.text("connected");
        }),
      remove: (siteId) => Effect.sync(() => void fake.removed.push(siteId)),
    }),
  );
