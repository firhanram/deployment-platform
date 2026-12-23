import { describe, expect, it } from "vitest";
import {
  applyLogMessage,
  emptyBuildLog,
  findInLog,
  formatDuration,
  lineCount,
  logUrl,
  parseLogMessage,
} from "./build-log";

const chunk = (seq: number, ...texts: string[]) => ({
  seq,
  lines: texts.map((text) => ({ time: seq, text })),
});

describe("applyLogMessage", () => {
  it("adds lines in order", () => {
    const state = applyLogMessage(emptyBuildLog, {
      type: "chunks",
      chunks: [chunk(2, "b"), chunk(1, "a")],
    });
    expect(state.lines.map((line) => line.text)).toEqual(["a", "b"]);
    expect(state.lastSeq).toBe(2);
  });

  it("skips chunks it already shows, such as a replay after reconnecting", () => {
    let state = applyLogMessage(emptyBuildLog, {
      type: "chunks",
      chunks: [chunk(1, "a"), chunk(2, "b")],
    });
    state = applyLogMessage(state, {
      type: "chunks",
      chunks: [chunk(2, "b"), chunk(3, "c")],
    });
    expect(state.lines.map((line) => line.text)).toEqual(["a", "b", "c"]);
  });

  it("marks the log as complete", () => {
    const state = applyLogMessage(emptyBuildLog, { type: "end" });
    expect(state.ended).toBe(true);
  });
});

describe("parseLogMessage", () => {
  it("ignores anything that is not a log message", () => {
    expect(parseLogMessage("<b>hi</b>")).toBeUndefined();
    expect(parseLogMessage('{"type":"other"}')).toBeUndefined();
    expect(parseLogMessage(new ArrayBuffer(2))).toBeUndefined();
    expect(parseLogMessage('{"type":"end"}')).toEqual({ type: "end" });
  });
});

describe("logUrl", () => {
  it("asks for the lines after the last one shown", () => {
    expect(
      logUrl({ protocol: "https:", host: "dash.example.com" }, "d1", 7),
    ).toBe("wss://dash.example.com/api/deployments/d1/logs?after=7");
    expect(logUrl({ protocol: "http:", host: "localhost:3000" }, "d1", 0)).toBe(
      "ws://localhost:3000/api/deployments/d1/logs?after=0",
    );
  });
});

describe("findInLog", () => {
  const lines = [
    { time: 0, text: "$ npm run build" },
    { time: 0, text: "error TS2305" },
  ];

  it("keeps lines that contain the text, ignoring case", () => {
    expect(findInLog(lines, " ERROR ")).toEqual([lines[1]]);
    expect(findInLog(lines, "")).toEqual(lines);
  });

  it("counts shown lines", () => {
    expect(lineCount(2, 2)).toBe("2 lines");
    expect(lineCount(1, 11)).toBe("1 of 11 lines");
    expect(lineCount(1, 1)).toBe("1 line");
  });
});

describe("formatDuration", () => {
  it("shows seconds, then minutes", () => {
    expect(formatDuration(24_400)).toBe("24s");
    expect(formatDuration(65_000)).toBe("1m 5s");
  });
});
