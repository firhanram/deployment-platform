import * as Cloudflare from "@alchemy.run/cloudflare";
import type { LogChunk, LogLine } from "@dp/agent-api";
import { Effect } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import {
  greetAgent,
  type LogStore,
  type Peer,
  parseAfter,
  receiveFromAgent,
  replayTo,
} from "./log-stream.ts";

const agentTag = "agent";
const viewerTag = "viewer";

const sqlStore = (sql: SqlStorage): LogStore => {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS chunks (
      seq INTEGER PRIMARY KEY,
      lines TEXT NOT NULL,
      bytes INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS state (
      key TEXT PRIMARY KEY,
      value INTEGER NOT NULL
    );
  `);
  return {
    lastSeq: () =>
      sql
        .exec<{ seq: number }>(
          "SELECT COALESCE(MAX(seq), 0) AS seq FROM chunks",
        )
        .one().seq,
    totalBytes: () =>
      sql
        .exec<{ bytes: number }>(
          "SELECT COALESCE(SUM(bytes), 0) AS bytes FROM chunks",
        )
        .one().bytes,
    append: (chunk, bytes) => {
      sql.exec(
        "INSERT INTO chunks (seq, lines, bytes) VALUES (?, ?, ?)",
        chunk.seq,
        JSON.stringify(chunk.lines),
        bytes,
      );
    },
    chunksAfter: (seq) =>
      sql
        .exec<{ seq: number; lines: string }>(
          "SELECT seq, lines FROM chunks WHERE seq > ? ORDER BY seq",
          seq,
        )
        .toArray()
        .map(
          (row): LogChunk => ({
            seq: row.seq,
            lines: JSON.parse(row.lines) as Array<LogLine>,
          }),
        ),
    isEnded: () =>
      sql.exec("SELECT 1 FROM state WHERE key = 'ended'").toArray().length > 0,
    markEnded: () => {
      sql.exec("INSERT OR IGNORE INTO state (key, value) VALUES ('ended', 1)");
    },
  };
};

const peer = (ws: WebSocket): Peer => ({
  send: (message) => ws.send(message),
  close: (code, reason) => ws.close(code, reason),
});

// One object per deployment holds its log in SQLite and forwards new output
// to every open browser. The Worker checks the caller and the deployment
// before forwarding a connection here, and says which side it is.
export class LogStream extends Cloudflare.DurableObject<LogStream>()(
  "LogStream",
  Effect.gen(function* () {
    const state = yield* Cloudflare.DurableObjectState;

    return Effect.gen(function* () {
      const native = state.raw;
      const store = sqlStore(native.storage.sql);

      return {
        fetch: Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const url = new URL(request.url, "http://log-stream");
          if (request.headers.upgrade?.toLowerCase() !== "websocket") {
            return HttpServerResponse.text("Expected a WebSocket", {
              status: 426,
            });
          }
          if (url.pathname === "/agent") {
            // Only the newest agent connection may write.
            for (const old of native.getWebSockets(agentTag)) {
              old.close(1000, "Replaced by a newer connection");
            }
            const [response, socket] = yield* Cloudflare.upgrade({
              tags: [agentTag],
            });
            greetAgent(store, peer(socket.ws));
            return response;
          }
          const [response, socket] = yield* Cloudflare.upgrade({
            tags: [viewerTag],
          });
          replayTo(
            store,
            peer(socket.ws),
            parseAfter(url.searchParams.get("after")),
          );
          return response;
        }),
        webSocketMessage: (
          socket: Cloudflare.WebSocket,
          message: string | ArrayBuffer,
        ) =>
          Effect.sync(() => {
            if (!native.getTags(socket.ws).includes(agentTag)) return;
            receiveFromAgent(
              store,
              message,
              peer(socket.ws),
              native.getWebSockets(viewerTag).map(peer),
            );
          }),
        webSocketClose: (
          socket: Cloudflare.WebSocket,
          code: number,
          reason: string,
        ) =>
          Effect.sync(() => {
            try {
              socket.ws.close(code === 1005 ? 1000 : code, reason);
            } catch {
              // Already closed.
            }
          }),
      };
    });
  }),
) {}
