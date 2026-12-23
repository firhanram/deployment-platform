/**
 * @schema 2.11
 * @input size: enum("full", "compact", "vertical", "waterfall") = "full"
 * @input status: enum("queued", "building", "live", "failed", "superseded") = "live"
 * @input current: number = 4
 * @input progress: number = 1
 * @input clone: number = 2
 * @input build: number = 48
 * @input start: number = 3
 * @input health: number = 4
 */
const { size, status, current, progress, clone, build, start, health } = pencil.input;
const names = ["Clone", "Build", "Start", "Health check"];
const times = [clone, build, start, health];
const compact = size === "compact";
const vertical = size === "vertical";
const thick = compact ? 6 : 8;
const gap = compact ? 2 : 4;
const total = vertical ? pencil.height : pencil.width;
const min = compact ? 14 : vertical ? 40 : 96;
const active = status === "building" || status === "failed";
const reached = status === "queued" ? 0 : active ? current : 4;
const weights = times.map((t, i) => (i >= reached ? 0 : active && i === current - 1 ? t / Math.max(progress, 0.1) : t));
const sum = weights.reduce((a, b) => a + b, 0) || 1;
const spare = total - gap * 3 - min * 4;
const lengths = weights.map((w) => (reached === 0 ? (total - gap * 3) / 4 : min + (spare * w) / sum));
const doneFill = status === "live" ? "$status-live" : status === "building" ? "$status-building" : "$muted-foreground";
const duration = (s) => (s < 60 ? s + "s" : Math.floor(s / 60) + "m " + (s % 60) + "s");
const nodes = [];

if (size === "waterfall") {
  const W = pencil.width;
  const state = names.map((_, i) =>
    status === "queued" || i >= reached ? "pending" : active && i === current - 1 ? (status === "failed" ? "failed" : "running") : "done",
  );
  const fillOf = (s) => (s === "failed" ? "$destructive" : s === "running" ? "$status-building" : doneFill);
  const iconOf = {
    done: ["circle-check", doneFill],
    failed: ["circle-x", "$destructive"],
    running: ["loader-circle", "$status-building"],
    pending: ["circle-dashed", "$muted-foreground"],
  };
  const nameFill = { done: "$foreground", failed: "$destructive", running: "$status-building", pending: "$muted-foreground" };
  const short = (s) => (s < 1 ? "<1s" : duration(Math.round(s)));
  const label = (i) =>
    state[i] === "pending" ? (status === "failed" ? "Skipped" : status === "superseded" ? "" : "Waiting") : short(times[i]);
  const span =
    times.reduce((a, t, i) => a + (state[i] === "pending" ? 0 : t), 0) +
    (status === "building" ? times[current - 1] * (1 / Math.max(progress, 0.1) - 1) + times.slice(current).reduce((a, b) => a + b, 0) : 0);
  const nameW = W < 480 ? 112 : 140;
  const timeW = 64;
  const trackW = W - nameW - timeW - 16;
  const rowH = pencil.height / 4;
  const text = { type: "text", fontFamily: "$font-sans", fontSize: 14, lineHeight: 1.43 };
  [0.25, 0.5, 0.75, 1].forEach((f, k) =>
    nodes.push({ type: "rectangle", name: "Grid line " + (k + 1), fill: "$border", x: nameW + trackW * f, y: 0, width: 1, height: rowH * 4 }),
  );
  let t0 = 0;
  names.forEach((name, i) => {
    const s = state[i];
    const y = i * rowH;
    const mid = y + rowH / 2;
    if (i > 0) nodes.push({ type: "rectangle", name: name + " divider", fill: "$border", x: 0, y, width: W, height: 1 });
    nodes.push({ type: "icon", name: name + " icon", library: "lucide", icon: iconOf[s][0], fill: iconOf[s][1], x: 0, y: mid - 8, width: 16, height: 16 });
    nodes.push({ ...text, name: name + " name", content: name, fontWeight: "500", fill: nameFill[s], x: 24, y: mid - 10 });
    if (s !== "pending") {
      const x = nameW + (trackW * t0) / (span || 1);
      const length = Math.max(3, (trackW * times[i]) / (span || 1));
      nodes.push({
        type: "frame", name: name + " bar", layout: "none", clip: true, cornerRadius: 2, fill: fillOf(s),
        x, y: mid - thick / 2, width: length, height: thick,
        children: s === "running"
          ? Array.from({ length: Math.ceil((length + thick * 3) / (thick * 1.5)) }, (_, k) => ({
              type: "path", name: "Stripe", fill: "$background", opacity: 0.38,
              x: -thick * 2 + k * thick * 1.5, y: 0, width: thick * 1.75, height: thick,
              viewBox: [0, 0, 14, 8], geometry: "M8 0 L14 0 L6 8 L0 8 Z",
            }))
          : [],
      });
      if (s === "failed") nodes.push({
        type: "path", name: "Failed cross", stroke: "$destructive", strokeWidth: 2.5, strokeLinecap: "round",
        x: x + length + 4, y: mid - 5, width: 10, height: 10, viewBox: [0, 0, 10, 10], geometry: "M1 1 L9 9 M9 1 L1 9",
      });
      t0 += times[i];
    }
    const time = label(i);
    if (time) nodes.push({
      ...text, name: name + " time", content: time, fill: s === "failed" ? "$destructive" : "$muted-foreground",
      x: W - timeW, y: mid - 10, textGrowth: "fixed-width", width: timeW, textAlign: "right",
    });
  });
  return nodes;
}

const barTop = compact || vertical ? 0 : 26;

const bar = (name, pos, length, fill, children) => {
  nodes.push({
    type: "frame", name, layout: "none", clip: true, cornerRadius: 2, fill,
    x: vertical ? 0 : pos, y: vertical ? pos : barTop,
    width: vertical ? thick : length, height: vertical ? length : thick,
    children: children || [],
  });
};
const dashes = (name, pos, length) => {
  if (length < 3) return;
  const dash = 3;
  const step = 6;
  for (let d = 0; d + dash <= length; d += step) {
    nodes.push({
      type: "rectangle", name: name + " dash", fill: "$muted-foreground",
      x: vertical ? thick / 2 - 1 : pos + d, y: vertical ? pos + d : barTop + thick / 2 - 1,
      width: vertical ? 2 : dash, height: vertical ? dash : 2,
    });
  }
};

let pos = 0;
names.forEach((name, i) => {
  const length = lengths[i];
  const isCurrent = active && i === current - 1;
  const pending = i >= reached;
  if (pending) dashes(name, pos, length);
  else if (isCurrent && status === "building") {
    const filled = length * progress;
    const stripes = [];
    for (let s = -thick * 2; s < filled + thick; s += thick * 1.5) {
      stripes.push({
        type: "path", name: "Stripe", fill: "$background", opacity: 0.38,
        x: vertical ? 0 : s, y: vertical ? s : 0, width: thick * 1.75, height: thick,
        viewBox: [0, 0, 14, 8], geometry: "M8 0 L14 0 L6 8 L0 8 Z",
      });
    }
    bar(name + " in progress", pos, filled, "$status-building", stripes);
    dashes(name + " remaining", pos + filled + 4, length - filled - 4);
  } else if (isCurrent) {
    const cross = compact ? 8 : 12;
    const filled = Math.max(4, length * progress - cross - 3);
    bar(name + " failed", pos, filled, "$destructive");
    nodes.push({
      type: "path", name: "Failed cross", stroke: "$destructive", strokeWidth: compact ? 2 : 2.5, strokeLinecap: "round",
      x: vertical ? -2 : pos + filled + 4, y: vertical ? pos + filled + 4 : barTop + thick / 2 - cross / 2,
      width: cross, height: cross, viewBox: [0, 0, 10, 10], geometry: "M1 1 L9 9 M9 1 L1 9",
    });
  } else bar(name + " finished", pos, length, doneFill);

  if (!compact) {
    const time = pending ? "" : duration(times[i]);
    const text = { type: "text", fontFamily: "$font-sans", fontSize: 14, lineHeight: 1.43 };
    const label = isCurrent && status === "failed" ? "$destructive" : isCurrent ? "$status-building" : pending ? "$muted-foreground" : "$foreground";
    nodes.push({ ...text, name: name + " name", content: name, fontWeight: "500", fill: label, x: vertical ? 24 : pos, y: vertical ? pos - 4 : 0 });
    if (time) nodes.push({
      ...text, name: name + " time", content: time, fill: "$muted-foreground",
      x: vertical ? pencil.width - 60 : pos, y: vertical ? pos - 4 : barTop + thick + 6,
      ...(vertical ? { textGrowth: "fixed-width", width: 60, textAlign: "right" } : {}),
    });
  }
  pos += length + gap;
});
return nodes;
