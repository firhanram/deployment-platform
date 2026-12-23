/**
 * @schema 2.11
 * @input size: enum("full", "compact", "vertical") = "full"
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
