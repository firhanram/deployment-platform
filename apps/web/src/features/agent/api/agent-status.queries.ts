import { queryOptions } from "@tanstack/react-query";
import { fetchAgentStatus } from "./agent-status.api";

export const agentStatusQueryOptions = queryOptions({
  queryKey: ["agent-status"],
  queryFn: fetchAgentStatus,
  refetchInterval: 30_000,
});
