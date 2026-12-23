import { Context, DateTime, Effect, Layer, Option } from "effect";
import {
  type CreateDeploymentInput,
  type Deployment,
  DeploymentInProgress,
  SiteNotFound,
} from "./deployment.model.ts";
import { DeploymentsRepository } from "./deployments.repository.ts";

export class DeploymentsService extends Context.Service<
  DeploymentsService,
  {
    readonly latestPerSite: Effect.Effect<ReadonlyArray<Deployment>>;
    create(
      input: CreateDeploymentInput,
    ): Effect.Effect<Deployment, SiteNotFound | DeploymentInProgress>;
  }
>()("deployments/DeploymentsService") {
  static readonly layer = Layer.effect(
    DeploymentsService,
    Effect.gen(function* () {
      const deployments = yield* DeploymentsRepository;

      const create = Effect.fn("DeploymentsService.create")(function* (
        input: CreateDeploymentInput,
      ) {
        const queued = yield* deployments.queue({
          id: crypto.randomUUID(),
          jobId: crypto.randomUUID(),
          siteId: input.siteId,
          createdAt: DateTime.formatIso(yield* DateTime.now),
        });
        if (Option.isSome(queued)) return queued.value;

        if (!(yield* deployments.siteExists(input.siteId))) {
          return yield* new SiteNotFound({
            message: "The site does not exist",
          });
        }
        return yield* new DeploymentInProgress({
          message:
            "A deployment of this site is already queued or building. Wait for it to finish.",
        });
      });

      return DeploymentsService.of({
        latestPerSite: deployments.latestPerSite,
        create,
      });
    }),
  );
}
