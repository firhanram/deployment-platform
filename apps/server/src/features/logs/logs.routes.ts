import { Context, Effect, Option, Result } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { SqlClient } from "effect/sql";
import type { Caller } from "../../auth/caller.ts";
import { CurrentCaller } from "../../auth/require-caller.ts";
import { parseAfter } from "./log-stream.ts";

export type LogSide =
  | { readonly _tag: "Agent" }
  | { readonly _tag: "Viewer"; readonly after: number };

// Opens a WebSocket to a deployment's log stream. The Worker provides the
// Durable Object, and tests a fake.
export class LogStreams extends Context.Service<
  LogStreams,
  {
    connect(
      deploymentId: string,
      side: LogSide,
    ): Effect.Effect<HttpServerResponse.HttpServerResponse>;
  }
>()("logs/LogStreams") {}

export const logStreamPath = (side: LogSide) =>
  side._tag === "Agent" ? "/agent" : `/viewer?after=${side.after}`;

export const fail = (status: number, message: string) =>
  HttpServerResponse.jsonUnsafe({ message }, { status });

const requestUrl = (request: HttpServerRequest.HttpServerRequest) =>
  request.source instanceof Request
    ? new URL(request.source.url)
    : new URL(request.url, "http://localhost");

// Checks who may open a log WebSocket, before anything is looked up. Returns
// the refusal, or the request's URL.
export const checkLogRequest = (allowed: Caller["_tag"], what: string) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const caller = yield* CurrentCaller;
    if (Option.isNone(caller) || caller.value._tag !== allowed) {
      return Result.fail(fail(403, "Forbidden"));
    }
    const url = requestUrl(request);
    // A page on another site cannot open the owner's log with their Access
    // cookie, because browsers always send the page's origin.
    if (allowed === "Owner" && request.headers.origin !== url.origin) {
      return Result.fail(
        fail(403, `The ${what} can only be opened from the dashboard`),
      );
    }
    if (request.headers.upgrade?.toLowerCase() !== "websocket") {
      return Result.fail(fail(426, `Open the ${what} with a WebSocket`));
    }
    return Result.succeed(url);
  });

export const LogRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    const sql = yield* SqlClient.SqlClient;
    const logStreams = yield* LogStreams;

    const deploymentStatus = (id: string) =>
      sql<{
        status: string;
      }>`SELECT status FROM deployments WHERE id = ${id}`.pipe(
        Effect.map((rows) => Option.fromNullishOr(rows[0]?.status)),
        Effect.orDie,
      );

    const openLog = (allowed: Caller["_tag"]) =>
      Effect.gen(function* () {
        const checked = yield* checkLogRequest(allowed, "log");
        if (Result.isFailure(checked)) return checked.failure;
        const url = checked.success;

        const { id = "" } = yield* HttpRouter.params;
        const status = yield* deploymentStatus(id);
        if (Option.isNone(status)) return fail(404, "Deployment not found");
        if (allowed === "Agent" && status.value !== "building") {
          return fail(
            409,
            "Only a deployment that is building can add to its log",
          );
        }

        return yield* logStreams.connect(
          id,
          allowed === "Agent"
            ? { _tag: "Agent" }
            : {
                _tag: "Viewer",
                after: parseAfter(url.searchParams.get("after")),
              },
        );
      });

    yield* router.add("GET", "/api/deployments/:id/logs", openLog("Owner"));
    yield* router.add(
      "GET",
      "/api/agent/deployments/:id/logs",
      openLog("Agent"),
    );
  }),
);
