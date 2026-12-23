import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

export const AgentStatus = Schema.Struct({
  lastSeenAt: Schema.NullOr(Schema.String),
});
export type AgentStatus = typeof AgentStatus.Type;

export class AgentStatusApi extends HttpApiGroup.make("agentStatus")
  .add(HttpApiEndpoint.get("get", "/", { success: AgentStatus }))
  .prefix("/agent-status") {}
