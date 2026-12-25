import { useEffect, useState } from "react";
import { reconnectDelay } from "@/features/deployments/model/build-log";
import {
  applySiteLogMessage,
  emptySiteLog,
  isSiteDeletedClose,
  parseSiteLogMessage,
  type SiteLogConnection,
  type SiteLogState,
  siteLogUrl,
} from "../model/site-log";

export function useSiteLog(siteId: string) {
  const [log, setLog] = useState<SiteLogState>(emptySiteLog);
  const [connection, setConnection] = useState<SiteLogConnection>("connecting");

  useEffect(() => {
    let state = emptySiteLog;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let stopped = false;
    setLog(state);
    setConnection("connecting");

    const connect = () => {
      socket = new WebSocket(siteLogUrl(window.location, siteId));
      socket.addEventListener("open", () => {
        attempt = 0;
        setConnection("open");
      });
      socket.addEventListener("message", (event) => {
        const message = parseSiteLogMessage(event.data);
        if (!message) return;
        state = applySiteLogMessage(state, message);
        setLog(state);
      });
      socket.addEventListener("close", (event) => {
        if (stopped) return;
        if (isSiteDeletedClose(event)) {
          stopped = true;
          setConnection("deleted");
          return;
        }
        setConnection("reconnecting");
        retry = setTimeout(connect, reconnectDelay(attempt++));
      });
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socket?.close();
    };
  }, [siteId]);

  return { ...log, connection };
}
