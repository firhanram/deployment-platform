import { Config, Effect, Option, Redacted, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { DeploymentsService } from "../deployments/deployments.service.ts";
import { verifyGithubSignature } from "./github-signature.ts";
import { githubWebhookPath } from "./github-webhook-path.ts";

const PushEvent = Schema.fromJsonString(
  Schema.Struct({
    ref: Schema.String,
    deleted: Schema.optional(Schema.Boolean),
    repository: Schema.Struct({ full_name: Schema.String }),
  }),
);

const branchRef = "refs/heads/";

const reply = (status: number, body: Record<string, unknown>) =>
  HttpServerResponse.jsonUnsafe(body, { status });

const ignored = (reason: string) =>
  reply(200, { message: `Ignored: ${reason}` });

const loadSecret = Config.option(Config.Redacted("GITHUB_WEBHOOK_SECRET")).pipe(
  Effect.map(Option.filter((secret) => Redacted.value(secret) !== "")),
  Effect.orDie,
);

export const GithubWebhookRoute = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const deployments = yield* DeploymentsService;

    const handle = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const secret = yield* loadSecret;
      if (Option.isNone(secret)) {
        return reply(503, { message: "The webhook secret is not configured" });
      }

      // The signature covers the exact bytes GitHub sent, so it is checked
      // before the body is parsed.
      const body = yield* request.arrayBuffer;
      const signed = yield* verifyGithubSignature(
        secret.value,
        body,
        request.headers["x-hub-signature-256"],
      );
      if (!signed) return reply(401, { message: "Invalid signature" });

      const event = request.headers["x-github-event"];
      if (event === "ping") return reply(200, { message: "pong" });
      if (event !== "push") return ignored(`the ${event} event is not used`);

      const deliveryId = request.headers["x-github-delivery"];
      if (deliveryId === undefined || deliveryId === "") {
        return reply(400, { message: "The delivery ID is missing" });
      }

      const push = yield* Schema.decodeUnknownEffect(PushEvent)(
        new TextDecoder().decode(body),
      ).pipe(Effect.option);
      if (Option.isNone(push)) {
        return reply(400, { message: "The push event is malformed" });
      }
      const { ref, deleted, repository } = push.value;
      if (!ref.startsWith(branchRef)) return ignored("not a branch push");
      if (deleted === true) return ignored("the branch was deleted");

      const queued = yield* deployments.queuePush({
        repository: repository.full_name,
        branch: ref.slice(branchRef.length),
        deliveryId,
      });
      if (queued.length === 0) {
        return ignored(
          "no site deploys this branch, a deployment is already queued, or this delivery was handled before",
        );
      }
      return reply(202, {
        message: "Deployment queued",
        deployments: queued.map((deployment) => deployment.id),
      });
    }).pipe(
      Effect.catchTag("HttpServerError", () =>
        Effect.succeed(reply(400, { message: "The body could not be read" })),
      ),
    );

    yield* router.add("POST", githubWebhookPath, handle);
  }),
);
