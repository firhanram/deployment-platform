import * as Cloudflare from "@alchemy.run/cloudflare";
import { siteLogPing, siteLogPong } from "@dp/agent-api";
import { Effect } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import type { Peer } from "../logs/log-stream.ts";
import { makeSiteLogRelay } from "./site-log-relay.ts";

const agentTag = "agent";
const viewerTag = "viewer";

const peer = (ws: WebSocket): Peer => ({
  send: (message) => ws.send(message),
  close: (code, reason) => ws.close(code, reason),
});

const closeQuietly = (ws: WebSocket, code: number, reason: string) => {
  try {
    ws.close(code, reason);
  } catch {
    // Already closed.
  }
};

// One object per site relays its live container's output from the agent to
// every open page. The Worker checks the caller and the site before
// forwarding a connection here, and says which side it is.
export class SiteLogStream extends Cloudflare.DurableObject<SiteLogStream>()(
  "SiteLogStream",
  Effect.gen(function* () {
    const state = yield* Cloudflare.DurableObjectState;

    return Effect.gen(function* () {
      const native = state.raw;
      const relay = makeSiteLogRelay();
      native.setWebSocketAutoResponse(
        new WebSocketRequestResponsePair(siteLogPing, siteLogPong),
      );

      const open = (tag: string, except?: WebSocket) =>
        native
          .getWebSockets(tag)
          .filter(
            (ws) =>
              ws !== except && ws.readyState === WebSocket.READY_STATE_OPEN,
          );
      const agentPeer = (except?: WebSocket) => {
        const [agent] = open(agentTag, except);
        return agent === undefined ? undefined : peer(agent);
      };

      const left = (ws: WebSocket) => {
        if (native.getTags(ws).includes(agentTag)) {
          // A replaced connection closes after its successor has connected.
          if (agentPeer(ws) === undefined) {
            relay.agentLeft(open(viewerTag).map(peer));
          }
        } else {
          relay.viewerLeft(open(viewerTag, ws).length, agentPeer());
        }
      };

      return {
        fetch: Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const url = new URL(request.url, "http://site-log-stream");
          if (request.headers.upgrade?.toLowerCase() !== "websocket") {
            return HttpServerResponse.text("Expected a WebSocket", {
              status: 426,
            });
          }
          if (url.pathname === "/agent") {
            // Only the newest agent connection may write.
            for (const old of native.getWebSockets(agentTag)) {
              closeQuietly(old, 1000, "Replaced by a newer connection");
            }
            const [response, socket] = yield* Cloudflare.upgrade({
              tags: [agentTag],
            });
            relay.agentConnected(peer(socket.ws), open(viewerTag).map(peer));
            return response;
          }
          const [response, socket] = yield* Cloudflare.upgrade({
            tags: [viewerTag],
          });
          relay.viewerJoined(peer(socket.ws), agentPeer());
          return response;
        }),
        webSocketMessage: (
          socket: Cloudflare.WebSocket,
          message: string | ArrayBuffer,
        ) =>
          Effect.sync(() => {
            if (!native.getTags(socket.ws).includes(agentTag)) return;
            relay.receiveFromAgent(
              message,
              peer(socket.ws),
              open(viewerTag).map(peer),
            );
          }),
        webSocketClose: (
          socket: Cloudflare.WebSocket,
          code: number,
          reason: string,
        ) =>
          Effect.sync(() => {
            closeQuietly(socket.ws, code === 1005 ? 1000 : code, reason);
            left(socket.ws);
          }),
        webSocketError: (socket: Cloudflare.WebSocket) =>
          Effect.sync(() => left(socket.ws)),
        // Called when the site is deleted: every page and the agent are
        // disconnected, and anything the object holds is dropped.
        remove: () =>
          Effect.gen(function* () {
            relay.forget();
            for (const ws of native.getWebSockets()) {
              closeQuietly(ws, 1000, "The site was deleted");
            }
            yield* Effect.promise(() => native.storage.deleteAll());
          }),
      };
    });
  }),
) {}
