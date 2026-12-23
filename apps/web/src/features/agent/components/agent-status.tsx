import { useQuery } from "@tanstack/react-query";
import { PlugZapIcon, UnplugIcon } from "lucide-react";
import { RelativeTime } from "@/components/relative-time";
import { useNow } from "@/lib/use-now";
import { agentStatusQueryOptions } from "../api/agent-status.queries";
import { isAgentOffline, offlineMessage } from "../model/agent-status";

export function AgentStatusCard() {
  const { data } = useQuery(agentStatusQueryOptions);
  const now = useNow(10_000);
  if (!data) return null;
  const offline = isAgentOffline(data, now);
  const Icon = offline ? UnplugIcon : PlugZapIcon;

  return (
    <div className="flex gap-2.5 rounded-lg border bg-card p-3 text-sm">
      <Icon
        aria-hidden
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
      />
      <div className="min-w-0">
        <p className="font-medium">
          {offline ? "Agent offline" : "Agent connected"}
        </p>
        <p className="text-[13px] text-muted-foreground">
          {data.lastSeenAt ? (
            <>
              Seen <RelativeTime iso={data.lastSeenAt} now={now} lowercase />
            </>
          ) : (
            "Never connected"
          )}
        </p>
      </div>
    </div>
  );
}

export function AgentOfflineNotice() {
  const { data } = useQuery(agentStatusQueryOptions);
  const now = useNow(10_000);
  if (!data || !isAgentOffline(data, now)) return null;

  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-lg border bg-card px-4 py-3.5 text-sm"
    >
      <UnplugIcon aria-hidden className="size-4 shrink-0" />
      <p>{offlineMessage(data, now)}</p>
    </div>
  );
}
