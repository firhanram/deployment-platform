import { Context, DateTime, Effect, Layer } from "effect";
import { DomainsService } from "../domains/domains.service.ts";
import {
  type CreateSiteInput,
  InvalidBranch,
  InvalidRepository,
  InvalidSiteName,
  type Site,
  type SiteAlreadyExists,
  toSlug,
  validateBranch,
  validateRepository,
  validateSlug,
} from "./site.model.ts";
import { SitesRepository } from "./sites.repository.ts";

export class SitesService extends Context.Service<
  SitesService,
  {
    readonly list: Effect.Effect<ReadonlyArray<Site>>;
    create(
      input: CreateSiteInput,
    ): Effect.Effect<
      Site,
      InvalidSiteName | InvalidRepository | InvalidBranch | SiteAlreadyExists
    >;
  }
>()("sites/SitesService") {
  static readonly layer = Layer.effect(
    SitesService,
    Effect.gen(function* () {
      const sites = yield* SitesRepository;
      const domains = yield* DomainsService;

      const create = Effect.fn("SitesService.create")(function* (
        input: CreateSiteInput,
      ) {
        const slug = toSlug(input.name);
        const slugError = validateSlug(slug);
        if (slugError) {
          return yield* new InvalidSiteName({ message: slugError });
        }

        const repository = input.repository.trim();
        const repositoryError = validateRepository(repository);
        if (repositoryError) {
          return yield* new InvalidRepository({ message: repositoryError });
        }

        const productionBranch = input.productionBranch.trim();
        const branchError = validateBranch(productionBranch);
        if (branchError) {
          return yield* new InvalidBranch({ message: branchError });
        }

        const site: Site = {
          id: crypto.randomUUID(),
          name: input.name.trim(),
          slug,
          repository,
          productionBranch,
          createdAt: DateTime.formatIso(yield* DateTime.now),
        };
        yield* sites.insert(site);
        // A failed DNS record is saved on the address and retried from there,
        // so it does not undo the site.
        yield* domains.createAddress(site.id).pipe(Effect.ignore);
        return site;
      });

      return SitesService.of({ list: sites.list, create });
    }),
  );
}
