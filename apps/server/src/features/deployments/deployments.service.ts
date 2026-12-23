import { Context, DateTime, Effect, Layer, Option } from "effect";
import {
  CannotRollBack,
  type CreateDeploymentInput,
  type Deployment,
  DeploymentInProgress,
  DeploymentNotFound,
  SiteBeingDeleted,
  SiteNotFound,
} from "./deployment.model.ts";
import { DeploymentsRepository } from "./deployments.repository.ts";

const siteNotFound = new SiteNotFound({ message: "The site does not exist" });

export class DeploymentsService extends Context.Service<
  DeploymentsService,
  {
    readonly latestPerSite: Effect.Effect<ReadonlyArray<Deployment>>;
    listForSite(
      siteId: string,
    ): Effect.Effect<ReadonlyArray<Deployment>, SiteNotFound>;
    create(
      input: CreateDeploymentInput,
    ): Effect.Effect<
      Deployment,
      SiteNotFound | DeploymentInProgress | SiteBeingDeleted
    >;
    rollBack(
      deploymentId: string,
    ): Effect.Effect<
      Deployment,
      DeploymentNotFound | CannotRollBack | DeploymentInProgress
    >;
    queuePush(push: {
      readonly repository: string;
      readonly branch: string;
      readonly deliveryId: string;
    }): Effect.Effect<ReadonlyArray<Deployment>>;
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

        const beingDeleted = yield* deployments.isBeingDeleted(input.siteId);
        if (Option.isNone(beingDeleted)) {
          return yield* new SiteNotFound({
            message: "The site does not exist",
          });
        }
        if (beingDeleted.value) {
          return yield* new SiteBeingDeleted({
            message: "The site is being deleted, so it cannot be deployed.",
          });
        }
        return yield* new DeploymentInProgress({
          message:
            "A deployment or rollback of this site is already in progress. Wait for it to finish.",
        });
      });

      const rollBack = Effect.fn("DeploymentsService.rollBack")(function* (
        deploymentId: string,
      ) {
        const queued = yield* deployments.queueRollback({
          deploymentId,
          jobId: crypto.randomUUID(),
          createdAt: DateTime.formatIso(yield* DateTime.now),
        });
        if (Option.isSome(queued)) return queued.value;
        const found = yield* deployments.find(deploymentId);
        if (Option.isNone(found)) {
          return yield* new DeploymentNotFound({
            message: "The deployment does not exist",
          });
        }
        if (found.value.status !== "superseded") {
          return yield* new CannotRollBack({
            message: "Only a superseded deployment can go live again.",
          });
        }
        if (found.value.imageRemovedAt !== null) {
          return yield* new CannotRollBack({
            message:
              "The image of this deployment was removed. Deploy the site instead.",
          });
        }
        return yield* new DeploymentInProgress({
          message:
            "A deployment or rollback of this site is already in progress. Wait for it to finish.",
        });
      });

      const listForSite = Effect.fn("DeploymentsService.listForSite")(
        function* (siteId: string) {
          if (!(yield* deployments.siteExists(siteId))) {
            return yield* siteNotFound;
          }
          return yield* deployments.listForSite(siteId);
        },
      );

      const queuePush = Effect.fn("DeploymentsService.queuePush")(
        function* (push: {
          readonly repository: string;
          readonly branch: string;
          readonly deliveryId: string;
        }) {
          const siteIds = yield* deployments.sitesDeployedFrom(push);
          const createdAt = DateTime.formatIso(yield* DateTime.now);
          const queued: Array<Deployment> = [];
          for (const siteId of siteIds) {
            const deployment = yield* deployments.queuePush({
              id: crypto.randomUUID(),
              jobId: crypto.randomUUID(),
              siteId,
              deliveryId: push.deliveryId,
              createdAt,
            });
            if (Option.isSome(deployment)) queued.push(deployment.value);
          }
          return queued;
        },
      );

      return DeploymentsService.of({
        latestPerSite: deployments.latestPerSite,
        listForSite,
        create,
        rollBack,
        queuePush,
      });
    }),
  );
}
