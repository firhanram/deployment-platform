import { request } from "@/lib/http";
import type { AgentStatus } from "../model/agent-status";

export const fetchAgentStatus = () => request<AgentStatus>("/agent-status");
