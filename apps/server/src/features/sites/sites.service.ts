import { Context, DateTime, Effect, Layer, Option } from "effect";
import {
  DeploymentInProgress,
  SiteNotFound,
} from "../deployments/deployment.model.ts";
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
    requestDeletion(
      siteId: string,
    ): Effect.Effect<Site, SiteNotFound | DeploymentInProgress>;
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
          deletion: null,
          deletionFailure: null,
        };
        yield* sites.insert(site, `${slug}.${yield* domains.domain}`);
        // A failed DNS record is saved on the address and retried from there,
        // so it does not undo the site.
        yield* domains.createAddress(site.id).pipe(Effect.ignore);
        return site;
      });

      const requestDeletion = Effect.fn("SitesService.requestDeletion")(
        function* (siteId: string) {
          const requested = yield* sites.requestDeletion({
            siteId,
            jobId: crypto.randomUUID(),
            createdAt: DateTime.formatIso(yield* DateTime.now),
          });
          if (Option.isSome(requested)) return requested.value;

          const site = yield* sites.find(siteId);
          if (Option.isNone(site)) {
            return yield* new SiteNotFound({
              message: "The site does not exist",
            });
          }
          if (site.value.deletion === "removing") return site.value;
          return yield* new DeploymentInProgress({
            message:
              "A deployment of this site is queued or building. Delete the site once it finishes.",
          });
        },
      );

      return SitesService.of({ list: sites.list, create, requestDeletion });
    }),
  );
}
