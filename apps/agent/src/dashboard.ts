import { AgentApi, type JobResult, type StepReport } from "@dp/agent-api";
import { Context, Data, Effect, Layer, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { HttpApi, HttpApiClient } from "effect/http-api";
import { AgentSettings } from "./settings.ts";

export class DashboardError extends Data.TaggedError("DashboardError")<{
  readonly message: string;
}> {}

class AgentHttpApi extends HttpApi.make("deployment-platform")
  .add(AgentApi)
  .prefix("/api") {}

// Only the outer shape is checked here, so a job the agent cannot accept still
// arrives with its ID and can be reported as failed instead of left claimed.
const RawClaimResult = Schema.Struct({ job: Schema.Unknown });

export class Dashboard extends Context.Service<
  Dashboard,
  {
    readonly claim: Effect.Effect<unknown, DashboardError>;
    heartbeat(jobId: string): Effect.Effect<void, DashboardError>;
    reportStep(
      jobId: string,
      report: StepReport,
    ): Effect.Effect<void, DashboardError>;
    reportResult(
      jobId: string,
      result: JobResult,
    ): Effect.Effect<void, DashboardError>;
  }
>()("agent/Dashboard") {
  static readonly layer = Layer.effect(
    Dashboard,
    Effect.gen(function* () {
      const settings = yield* AgentSettings;
      const http = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(
          HttpClientRequest.setHeaders({
            "CF-Access-Client-Id": Redacted.value(settings.accessClientId),
            "CF-Access-Client-Secret": Redacted.value(
              settings.accessClientSecret,
            ),
          }),
        ),
        HttpClient.filterStatusOk,
      );
      const client = yield* HttpApiClient.make(AgentHttpApi, {
        baseUrl: settings.dashboardUrl,
        transformClient: () => http,
      });
      const claimUrl = new URL("/api/agent/jobs/claim", settings.dashboardUrl);

      const failWith =
        (action: string) =>
        (error: unknown): DashboardError =>
          new DashboardError({
            message: `Could not ${action}: ${error instanceof Error ? error.message : String(error)}`,
          });

      const claim = http.post(claimUrl).pipe(
        Effect.flatMap((response) => response.json),
        Effect.flatMap(Schema.decodeUnknownEffect(RawClaimResult)),
        Effect.map(({ job }) => job),
        Effect.mapError(failWith("claim a job")),
      );

      return Dashboard.of({
        claim,
        heartbeat: (id) =>
          client.agent
            .heartbeat({ params: { id } })
            .pipe(Effect.mapError(failWith("send a heartbeat"))),
        reportStep: (id, payload) =>
          client.agent
            .reportStep({ params: { id }, payload })
            .pipe(Effect.mapError(failWith(`report the ${payload.step} step`))),
        reportResult: (id, payload) =>
          client.agent
            .reportResult({ params: { id }, payload })
            .pipe(Effect.mapError(failWith("report the result"))),
      });
    }),
  );
}
