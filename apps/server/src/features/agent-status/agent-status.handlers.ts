import { Effect, Option, Schema } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { SqlClient, SqlSchema } from "effect/sql";
import { Api } from "../../api.ts";

export const AgentStatusHandlers = HttpApiBuilder.group(
  Api,
  "agentStatus",
  Effect.fn(function* (handlers) {
    const sql = yield* SqlClient.SqlClient;

    const findLastSeen = SqlSchema.findOneOption({
      Request: Schema.Void,
      Result: Schema.Struct({ lastSeenAt: Schema.String }),
      execute: () => sql`SELECT lastSeenAt FROM agent_status WHERE id = 1`,
    });

    return handlers.handleAll({
      get: () =>
        findLastSeen().pipe(
          Effect.map((row) => ({
            lastSeenAt: Option.match(row, {
              onNone: () => null,
              onSome: ({ lastSeenAt }) => lastSeenAt,
            }),
          })),
          Effect.orDie,
        ),
    });
  }),
);
