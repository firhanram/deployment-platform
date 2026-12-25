import { type SiteLogLine, siteLogLimits } from "@dp/agent-api";
import { assert, describe, it } from "@effect/vitest";
import type { Peer } from "../logs/log-stream.ts";
import { makeSiteLogRelay } from "./site-log-relay.ts";

const fakePeer = () => {
  const received: Array<unknown> = [];
  let closed: { code: number; reason: string } | undefined;
  const peer: Peer = {
    send: (message) => {
      received.push(message === "pong" ? message : JSON.parse(message));
    },
    close: (code, reason) => {
      closed = { code, reason };
    },
  };
  return { peer, received, closed: () => closed };
};

const deploymentId = "7a2b3c4d-1e2f-4a5b-9c8d-0123456789ab";

const line = (text: string, source = "stdout"): SiteLogLine =>
  ({ time: 1000, source, text }) as SiteLogLine;

const session = JSON.stringify({ type: "session", deploymentId });
const lines = (...texts: Array<string>) =>
  JSON.stringify({ type: "lines", lines: texts.map((text) => line(text)) });

describe("site log relay", () => {
  it("asks the agent to start when the first page opens, and to stop when the last closes", () => {
    const relay = makeSiteLogRelay();
    const agent = fakePeer();
    const first = fakePeer();
    const second = fakePeer();

    relay.agentConnected(agent.peer, []);
    relay.viewerJoined(first.peer, agent.peer);
    relay.viewerJoined(second.peer, agent.peer);
    relay.viewerLeft(1, agent.peer);
    relay.viewerLeft(0, agent.peer);

    assert.deepStrictEqual(agent.received, [
      { type: "stop" },
      { type: "start" },
      { type: "stop" },
    ]);
    assert.deepStrictEqual(first.received, [
      { type: "agent", connected: true },
    ]);
  });

  it("tells a connecting agent to start when a page is already open", () => {
    const relay = makeSiteLogRelay();
    const agent = fakePeer();
    const viewer = fakePeer();

    relay.viewerJoined(viewer.peer, undefined);
    relay.agentConnected(agent.peer, [viewer.peer]);

    assert.deepStrictEqual(agent.received, [{ type: "start" }]);
    assert.deepStrictEqual(viewer.received, [
      { type: "agent", connected: false },
      { type: "agent", connected: true },
    ]);
  });

  it("forwards a session and its lines to every page", () => {
    const relay = makeSiteLogRelay();
    const agent = fakePeer();
    const first = fakePeer();
    const second = fakePeer();
    const viewers = [first.peer, second.peer];

    relay.receiveFromAgent(session, agent.peer, viewers);
    relay.receiveFromAgent(lines("listening on 3000"), agent.peer, viewers);

    for (const viewer of [first, second]) {
      assert.deepStrictEqual(viewer.received, [
        { type: "session", deploymentId, lines: [] },
        { type: "lines", lines: [line("listening on 3000")] },
      ]);
    }
  });

  it("gives a page that opens mid-session the lines kept so far", () => {
    const relay = makeSiteLogRelay();
    const agent = fakePeer();
    const first = fakePeer();
    const late = fakePeer();

    relay.agentConnected(agent.peer, [first.peer]);
    relay.receiveFromAgent(session, agent.peer, [first.peer]);
    relay.receiveFromAgent(lines("one", "two"), agent.peer, [first.peer]);
    relay.viewerJoined(late.peer, agent.peer);

    assert.deepStrictEqual(late.received, [
      { type: "agent", connected: true },
      { type: "session", deploymentId, lines: [line("one"), line("two")] },
    ]);
    assert.deepStrictEqual(agent.received, [{ type: "start" }]);
  });

  it("asks for a new session when it has forgotten the current one", () => {
    const relay = makeSiteLogRelay();
    const agent = fakePeer();
    const viewer = fakePeer();

    // As after the object was evicted from memory mid-session: lines arrive,
    // but the session they belong to is not known.
    relay.receiveFromAgent(lines("one"), agent.peer, [viewer.peer]);
    relay.viewerJoined(fakePeer().peer, agent.peer);

    assert.deepStrictEqual(agent.received, [{ type: "start" }]);
    assert.deepStrictEqual(viewer.received, [
      { type: "lines", lines: [line("one")] },
    ]);
  });

  it("does not restart a session that was just asked for", () => {
    const relay = makeSiteLogRelay();
    const agent = fakePeer();

    relay.agentConnected(agent.peer, []);
    relay.viewerJoined(fakePeer().peer, agent.peer);
    relay.viewerJoined(fakePeer().peer, agent.peer);

    assert.deepStrictEqual(agent.received, [
      { type: "stop" },
      { type: "start" },
    ]);
  });

  it("tells the agent to stop when it sends lines nobody is watching", () => {
    const relay = makeSiteLogRelay();
    const agent = fakePeer();

    relay.receiveFromAgent(lines("late"), agent.peer, []);

    assert.deepStrictEqual(agent.received, [{ type: "stop" }]);
  });

  it("keeps only the newest lines of a session", () => {
    const relay = makeSiteLogRelay();
    const agent = fakePeer();
    const viewer = fakePeer();

    relay.receiveFromAgent(session, agent.peer, [viewer.peer]);
    for (let i = 0; i < siteLogLimits.keptLines + 5; i++) {
      relay.receiveFromAgent(lines(`line ${i}`), agent.peer, [viewer.peer]);
    }
    const late = fakePeer();
    relay.viewerJoined(late.peer, agent.peer);

    const snapshot = late.received[1] as { lines: Array<SiteLogLine> };
    assert.strictEqual(snapshot.lines.length, siteLogLimits.keptLines);
    assert.strictEqual(snapshot.lines[0]?.text, "line 5");
  });

  it("shortens long lines and drops what does not fit in one batch", () => {
    const relay = makeSiteLogRelay();
    const agent = fakePeer();
    const viewer = fakePeer();
    const long = "x".repeat(siteLogLimits.lineLength * 2);
    const count = Math.ceil(
      (siteLogLimits.batchBytes / siteLogLimits.lineLength) * 2,
    );

    relay.receiveFromAgent(
      lines(...Array.from({ length: count }, () => long)),
      agent.peer,
      [viewer.peer],
    );

    const [message] = viewer.received as Array<{ lines: Array<SiteLogLine> }>;
    const sent = message?.lines ?? [];
    assert.isBelow(sent.length, count);
    for (const kept of sent) {
      assert.strictEqual(kept.text.length, siteLogLimits.lineLength);
    }
  });

  it("closes an agent that sends something else", () => {
    const relay = makeSiteLogRelay();
    const agent = fakePeer();

    relay.receiveFromAgent('{"type":"end"}', agent.peer, [fakePeer().peer]);

    assert.strictEqual(agent.closed()?.code, 1003);
  });

  it("answers a ping", () => {
    const relay = makeSiteLogRelay();
    const agent = fakePeer();

    relay.receiveFromAgent("ping", agent.peer, []);

    assert.deepStrictEqual(agent.received, ["pong"]);
  });

  it("tells pages when the agent leaves, and forgets the session", () => {
    const relay = makeSiteLogRelay();
    const agent = fakePeer();
    const viewer = fakePeer();

    relay.receiveFromAgent(session, agent.peer, [viewer.peer]);
    relay.agentLeft([viewer.peer]);
    const late = fakePeer();
    relay.viewerJoined(late.peer, undefined);

    assert.deepStrictEqual(viewer.received.at(-1), {
      type: "agent",
      connected: false,
    });
    assert.deepStrictEqual(late.received, [
      { type: "agent", connected: false },
    ]);
  });
});
