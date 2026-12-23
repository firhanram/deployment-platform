/**
 * @schema 2.11
 * @input variant: enum("fitted", "segmented", "waterfall", "breadcrumb") = "fitted"
 * @input status: enum("building", "live", "failed") = "live"
 * @input current: number = 4
 * @input progress: number = 1
 * @input estimate: number = 57
 * @input clone: number = 1.2
 * @input build: number = 31.4
 * @input start: number = 0.3
 * @input health: number = 0.4
 */
const { variant, status, current, progress, estimate, clone, build, start, health } = pencil.input;
const W = pencil.width;
const names = ["Clone", "Build", "Start", "Health check"];
const times = [clone, build, start, health];
const active = status !== "live";
const state = names.map((_, i) =>
  !active || i < current - 1 ? "done" : i === current - 1 ? (status === "failed" ? "failed" : "running") : "pending",
);
const doneFill = status === "live" ? "$status-live" : status === "building" ? "$status-building" : "$muted-foreground";
const fillOf = (s) => (s === "failed" ? "$destructive" : s === "running" ? "$status-building" : s === "done" ? doneFill : "$muted");
const fmt = (t) => (t < 1 ? "<1s" : Math.round(t) + "s");
const timeOf = (i) =>
  state[i] === "pending" ? (status === "failed" ? "Skipped" : "Waiting") : state[i] === "running" ? fmt(times[i]) + "…" : fmt(times[i]);
const iconOf = (s) =>
  s === "done" ? ["circle-check", doneFill] : s === "failed" ? ["circle-x", "$destructive"] : s === "running" ? ["loader-circle", "$status-building"] : ["circle-dashed", "$muted-foreground"];
const nameFill = (s) => (s === "failed" ? "$destructive" : s === "running" ? "$status-building" : s === "pending" ? "$muted-foreground" : "$foreground");
const text = (name, content, x, y, fill, extra) => ({
  type: "text", name, content, x, y, fill, fontFamily: "$font-sans", fontSize: 14, lineHeight: 1.43, ...extra,
});
const icon = (name, s, x, y, size) => {
  const [glyph, fill] = iconOf(s);
  return { type: "icon", name, library: "lucide", icon: glyph, fill, x, y, width: size || 16, height: size || 16 };
};
const elapsed = times.reduce((a, t, i) => a + (state[i] === "pending" ? 0 : t), 0);
const span = status === "building" ? Math.max(estimate, elapsed + 1) : elapsed;
const nodes = [];

const stripes = (w, h) => {
  const out = [];
  for (let s = -h * 2; s < w + h; s += h * 1.5)
    out.push({ type: "path", name: "Stripe", fill: "$background", opacity: 0.38, x: s, y: 0, width: h * 1.75, height: h, viewBox: [0, 0, 14, 8], geometry: "M8 0 L14 0 L6 8 L0 8 Z" });
  return out;
};
const bar = (name, s, x, y, w, h) =>
  nodes.push({ type: "frame", name, layout: "none", clip: true, cornerRadius: h / 2 > 2 ? 2 : h / 2, fill: fillOf(s), x, y, width: w, height: h, children: s === "running" ? stripes(w, h) : [] });

const proportional = (total, gap, mins, weights) => {
  const lengths = weights.map(() => 0);
  let free = total - gap * (weights.length - 1);
  let open = weights.map((w) => w > 0);
  for (let pass = 0; pass < 4; pass++) {
    const sum = weights.reduce((a, w, i) => a + (open[i] ? w : 0), 0) || 1;
    const room = free - mins.reduce((a, m, i) => a + (open[i] ? 0 : m), 0);
    let clamped = false;
    weights.forEach((w, i) => {
      if (!open[i]) return;
      const l = (room * w) / sum;
      if (l < mins[i]) { open[i] = false; clamped = true; }
    });
    if (!clamped) {
      weights.forEach((w, i) => (lengths[i] = open[i] ? (room * w) / sum : mins[i]));
      return lengths;
    }
  }
  return mins.map((m, i) => (open[i] ? m : m));
};

if (variant === "fitted") {
  const mins = [56, 48, 48, 104];
  const weights = times.map((t, i) => (state[i] === "pending" ? 0 : state[i] === "running" ? Math.max(t / Math.max(progress, 0.1), t) : t));
  if (state.some((s) => s === "pending") && status === "building") weights[current - 1] = Math.max(estimate - elapsed, 1) + times[current - 1];
  const lengths = proportional(W, 4, mins, weights);
  let x = 0;
  names.forEach((n, i) => {
    const s = state[i];
    const l = lengths[i];
    nodes.push(text(n + " name", n, x, 0, nameFill(s), { fontWeight: "500" }));
    if (s === "pending") {
      for (let d = 0; d + 3 <= l; d += 6) nodes.push({ type: "rectangle", name: n + " dash", fill: "$muted-foreground", x: x + d, y: 29, width: 3, height: 2 });
    } else if (s === "running") {
      const f = l * progress;
      bar(n + " bar", s, x, 26, f, 8);
      for (let d = f + 4; d + 3 <= x + l - x; d += 6) nodes.push({ type: "rectangle", name: n + " dash", fill: "$muted-foreground", x: x + d, y: 29, width: 3, height: 2 });
    } else if (s === "failed") {
      bar(n + " bar", s, x, 26, l - 16, 8);
      nodes.push({ type: "path", name: "Failed cross", stroke: "$destructive", strokeWidth: 2.5, strokeLinecap: "round", x: x + l - 12, y: 24, width: 12, height: 12, viewBox: [0, 0, 10, 10], geometry: "M1 1 L9 9 M9 1 L1 9" });
    } else bar(n + " bar", s, x, 26, l, 8);
    if (s !== "pending") nodes.push(text(n + " time", timeOf(i), x, 40, "$muted-foreground"));
    x += l + 4;
  });
}

if (variant === "segmented") {
  nodes.push({ type: "rectangle", name: "Track", fill: "$muted", cornerRadius: 4, x: 0, y: 0, width: W, height: 8 });
  const reachedW = status === "failed" ? W : (W * elapsed) / span;
  const weights = times.map((t, i) => (state[i] === "pending" ? 0 : t));
  const lengths = proportional(reachedW, 2, times.map((_, i) => (state[i] === "pending" ? 0 : 4)), weights);
  let x = 0;
  names.forEach((n, i) => {
    if (state[i] === "pending") return;
    bar(n + " segment", state[i], x, 0, lengths[i], 8);
    x += lengths[i] + 2;
  });
  const col = W / 4;
  names.forEach((n, i) => {
    const s = state[i];
    nodes.push({ type: "rectangle", name: n + " key", fill: fillOf(s === "pending" ? "pending" : s), stroke: s === "pending" ? "$muted-foreground" : undefined, strokeWidth: s === "pending" ? 1 : undefined, cornerRadius: 2, x: col * i, y: 26, width: 8, height: 8 });
    nodes.push(text(n + " name", n, col * i + 16, 20, nameFill(s), { fontWeight: "500" }));
    nodes.push(text(n + " time", timeOf(i), col * i + 16, 40, s === "failed" ? "$destructive" : "$muted-foreground"));
  });
}

if (variant === "waterfall") {
  const trackX = 140;
  const timeW = 64;
  const trackW = W - trackX - timeW - 16;
  const rowH = 36;
  [0.25, 0.5, 0.75, 1].forEach((f, k) =>
    nodes.push({ type: "rectangle", name: "Grid line " + (k + 1), fill: "$border", x: trackX + trackW * f, y: 0, width: 1, height: rowH * 4 }),
  );
  let t0 = 0;
  names.forEach((n, i) => {
    const s = state[i];
    const y = i * rowH;
    if (i > 0) nodes.push({ type: "rectangle", name: n + " divider", fill: "$border", x: 0, y, width: W, height: 1 });
    nodes.push(icon(n + " icon", s, 0, y + 10));
    nodes.push(text(n + " name", n, 24, y + 8, nameFill(s), { fontWeight: "500" }));
    if (s !== "pending") {
      const bx = trackX + (trackW * t0) / span;
      const bw = Math.max(3, (trackW * times[i]) / span);
      bar(n + " bar", s, bx, y + 14, bw, 8);
      if (s === "failed") nodes.push({ type: "path", name: "Failed cross", stroke: "$destructive", strokeWidth: 2.5, strokeLinecap: "round", x: bx + bw + 4, y: y + 13, width: 10, height: 10, viewBox: [0, 0, 10, 10], geometry: "M1 1 L9 9 M9 1 L1 9" });
      t0 += times[i];
    }
    nodes.push(text(n + " time", timeOf(i), W - timeW, y + 8, s === "failed" ? "$destructive" : "$muted-foreground", { textGrowth: "fixed-width", width: timeW, textAlign: "right" }));
  });
}

if (variant === "breadcrumb") {
  const chips = [];
  names.forEach((n, i) => {
    const s = state[i];
    if (i > 0) chips.push({ type: "icon", name: "Separator " + i, library: "lucide", icon: "chevron-right", fill: "$border", width: 16, height: 16 });
    chips.push({
      type: "frame", name: n + " chip", gap: 6, alignItems: "center", padding: [4, 10, 4, 8], cornerRadius: 6,
      fill: s === "failed" ? "#E7000B14" : s === "running" ? "#0961BB14" : undefined,
      stroke: s === "pending" ? "$border" : undefined, strokeWidth: s === "pending" ? 1 : undefined, strokeAlignment: "inner",
      children: [
        { ...icon(n + " icon", s, 0, 0, 14), x: undefined, y: undefined },
        { type: "text", name: n + " name", content: n, fill: nameFill(s), fontFamily: "$font-sans", fontSize: 14, fontWeight: "500", lineHeight: 1.43 },
        ...(s === "pending" ? [] : [{ type: "text", name: n + " time", content: timeOf(i), fill: s === "failed" ? "$destructive" : "$muted-foreground", fontFamily: "$font-sans", fontSize: 14, lineHeight: 1.43 }]),
      ],
    });
  });
  nodes.push({ type: "frame", name: "Chips", x: 0, y: 0, gap: 4, alignItems: "center", children: chips });
  nodes.push({ type: "rectangle", name: "Track", fill: "$muted", cornerRadius: 2, x: 0, y: 44, width: W, height: 4 });
  const reachedW = status === "failed" ? W : (W * elapsed) / span;
  const weights = times.map((t, i) => (state[i] === "pending" ? 0 : t));
  const lengths = proportional(reachedW, 2, times.map((_, i) => (state[i] === "pending" ? 0 : 3)), weights);
  let x = 0;
  names.forEach((n, i) => {
    if (state[i] === "pending") return;
    bar(n + " segment", state[i], x, 44, lengths[i], 4);
    x += lengths[i] + 2;
  });
}

return nodes;
