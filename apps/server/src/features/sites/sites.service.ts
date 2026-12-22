import { randomUUID } from "node:crypto";
import { Context, DateTime, Effect, Layer } from "effect";
import {
  type CreateSiteInput,
  InvalidSiteName,
  type Site,
  type SiteAlreadyExists,
  toSlug,
} from "./site.model.ts";
import { SitesRepository } from "./sites.repository.ts";

export class SitesService extends Context.Service<
  SitesService,
  {
    readonly list: Effect.Effect<ReadonlyArray<Site>>;
    create(
      input: CreateSiteInput,
    ): Effect.Effect<Site, InvalidSiteName | SiteAlreadyExists>;
  }
>()("sites/SitesService") {
  static readonly layer = Layer.effect(
    SitesService,
    Effect.gen(function* () {
      const repository = yield* SitesRepository;

      const create = Effect.fn("SitesService.create")(function* (
        input: CreateSiteInput,
      ) {
        const slug = toSlug(input.name);
        if (slug === "") {
          return yield* new InvalidSiteName({
            message: "Name must contain at least one letter or number",
          });
        }

        const site: Site = {
          id: randomUUID(),
          name: input.name.trim(),
          slug,
          createdAt: DateTime.formatIso(yield* DateTime.now),
        };
        yield* repository.insert(site);
        return site;
      });

      return SitesService.of({ list: repository.list, create });
    }),
  );
}
