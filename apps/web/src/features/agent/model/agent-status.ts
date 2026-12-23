import { elapsedInWords } from "@/lib/time";

export interface AgentStatus {
  lastSeenAt: string | null;
}

export const offlineAfterMs = 3 * 60 * 1000;

export const isAgentOffline = (status: AgentStatus, now: number) =>
  status.lastSeenAt === null ||
  now - new Date(status.lastSeenAt).getTime() > offlineAfterMs;

export function offlineMessage(status: AgentStatus, now: number): string {
  if (status.lastSeenAt === null) {
    return "The agent has not connected yet. New deployments will wait until it connects.";
  }
  const away = elapsedInWords(now - new Date(status.lastSeenAt).getTime());
  return `The agent has not connected for ${away}. New deployments will wait until it is back.`;
}
