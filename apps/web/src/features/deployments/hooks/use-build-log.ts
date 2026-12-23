import { useEffect, useState } from "react";
import {
  applyLogMessage,
  type BuildLogState,
  emptyBuildLog,
  logUrl,
  parseLogMessage,
  reconnectDelay,
} from "../model/build-log";

export type LogConnection = "connecting" | "open" | "reconnecting" | "closed";

export function useBuildLog(deploymentId: string) {
  const [log, setLog] = useState<BuildLogState>(emptyBuildLog);
  const [connection, setConnection] = useState<LogConnection>("connecting");

  useEffect(() => {
    let state = emptyBuildLog;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let stopped = false;
    setLog(state);
    setConnection("connecting");

    const connect = () => {
      // Asks only for what is not shown yet, so nothing is lost or repeated.
      socket = new WebSocket(
        logUrl(window.location, deploymentId, state.lastSeq),
      );
      socket.addEventListener("open", () => {
        attempt = 0;
        setConnection("open");
      });
      socket.addEventListener("message", (event) => {
        const message = parseLogMessage(event.data);
        if (!message) return;
        state = applyLogMessage(state, message);
        setLog(state);
        if (state.ended) {
          stopped = true;
          setConnection("closed");
          socket?.close();
        }
      });
      socket.addEventListener("close", () => {
        if (stopped) return;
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
  }, [deploymentId]);

  return { ...log, connection };
}
