/* VFX chart-draw: an SVG chart built in code that draws itself from t. Line: smooth monotone path drawn by
   stroke-dashoffset, area fill revealed under the pen, dots pop as the pen passes, a glowing head, then a
   value tag and an idle pulse on the last point. Bar: bars grow from the baseline with a spring stagger.
   Y gridlines + labels fade in first; x labels under the plot.
   API: const fx = VFX["chart-draw"](el, { data, labels, kind, t0, dur, color, yMax, ticks, format, font, pad, highlight, tag });
        fx.seek(t); fx.pointAt(i) -> {x, y} in el px (to anchor a callout); fx.passAt(i) -> design time the pen reaches point i
   el: an empty positioned block with a size (offsetWidth/Height measured at factory time). Times: design s. */
(function () {
  const { clamp, seg, io, out, o5, step, lerp } = VFX.util;
  const NS = "http://www.w3.org/2000/svg";
  const S = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  VFX.css(
    "chart-draw",
    `.vfx-cd{position:absolute;left:0;top:0;overflow:visible;will-change:transform,opacity}
.vfx-cd text{font-variant-numeric:tabular-nums}
.vfx-cd-aw{position:absolute;left:0;top:0;overflow:hidden}
.vfx-cd-head{position:absolute;left:0;top:0;border-radius:50%;will-change:transform,opacity}
.vfx-cd-tag{position:absolute;left:0;top:0;white-space:nowrap;font-weight:700;border-radius:999px;will-change:transform,opacity;font-variant-numeric:tabular-nums}`,
  );
  let uid = 0;
  // compact money-ish labels: 12400 -> 12.4k
  const compact = (v) => (Math.abs(v) >= 1000 ? `${+(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `${+v.toFixed(0)}`);
  const niceMax = (m) => {
    const p = Math.pow(10, Math.floor(Math.log10(m || 1)));
    for (const k of [1, 1.2, 1.5, 1.6, 1.8, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (k * p >= m) return k * p;
    return 10 * p;
  };
  VFX.register("chart-draw", (el, o = {}) => {
    const id = `vfxcd${uid++}`;
    const data = o.data || [];
    const kind = o.kind === "bar" ? "bar" : "line";
    const t0 = o.t0 ?? 0;
    const dur = o.dur ?? 1.4;
    const color = o.color ?? "#ff6a2a";
    const fmt = o.format || compact;
    const fs = o.font ?? 28;
    const W = el.offsetWidth;
    const H = el.offsetHeight;
    const pad = Object.assign({ l: fs * 3.2, r: fs * 0.8, t: fs * 0.9, b: o.labels ? fs * 2.2 : fs * 0.6 }, o.pad || {});
    const ticks = o.ticks ?? 4;
    const yMax = o.yMax ?? niceMax(Math.max(...data) * 1.08);
    const X0 = pad.l;
    const X1 = W - pad.r;
    const Y0 = H - pad.b;
    const Y1 = pad.t;
    const n = data.length;
    const xs = data.map((_, i) => (kind === "bar" ? X0 + ((i + 0.5) * (X1 - X0)) / n : X0 + (i * (X1 - X0)) / Math.max(1, n - 1)));
    const ys = data.map((v) => Y0 - (v / yMax) * (Y0 - Y1));
    if (getComputedStyle(el).position === "static") el.style.position = "relative";
    // three layers, each its own compositor layer: static text (grid, labels), animated shapes (no text),
    // the value tag. Repainting text under moving shapes re-rasters it differently by seek order.
    const svg = S("svg", { class: "vfx-cd", width: W, height: H, viewBox: `0 0 ${W} ${H}` }, el);
    const plot = S("svg", { class: "vfx-cd", width: W, height: H, viewBox: `0 0 ${W} ${H}` }, el);
    const tag = document.createElement("div");
    tag.className = "vfx-cd-tag";
    el.appendChild(tag);

    // grid + y labels
    const grid = [];
    for (let k = 0; k <= ticks; k++) {
      const v = (yMax * k) / ticks;
      const y = Y0 - (v / yMax) * (Y0 - Y1);
      const gg = S("g", {}, svg);
      S("line", { x1: X0, x2: X1, y1: y, y2: y, stroke: "currentColor", "stroke-opacity": k === 0 ? 0.22 : 0.09, "stroke-width": 2, "stroke-dasharray": k === 0 ? "" : "4 8" }, gg);
      const tx = S("text", { x: X0 - fs * 0.6, y: y + fs * 0.35, "text-anchor": "end", "font-size": fs, fill: "currentColor", "fill-opacity": 0.5 }, gg);
      tx.textContent = fmt(v);
      grid.push(gg);
    }
    const xl = (o.labels || []).map((s, i) => {
      const tx = S("text", { x: xs[i], y: Y0 + fs * 1.55, "text-anchor": kind === "line" && i === 0 ? "start" : kind === "line" && i === n - 1 ? "end" : "middle", "font-size": fs, fill: "currentColor", "fill-opacity": 0.5 }, svg);
      tx.textContent = s;
      return tx;
    });
    const gridAt = (t) => out(seg(t, t0 - 0.45, t0 - 0.05));
    const seekGrid = (t) => {
      const a = gridAt(t);
      svg.style.opacity = a.toFixed(3);
      svg.style.transform = `translateY(${((1 - a) * 10).toFixed(2)}px)`;
    };

    if (kind === "bar") {
      const bw = Math.min(((X1 - X0) / n) * 0.58, fs * 3);
      const st = o.stagger ?? Math.min(0.09, dur / Math.max(1, n));
      const hi = o.highlight ?? n - 1;
      const bars = data.map((v, i) => S("rect", { x: xs[i] - bw / 2, width: bw, y: Y0, height: 0, rx: Math.min(bw / 2, 12), fill: color, "fill-opacity": i === hi ? 1 : 0.28 }, plot));
      tag.textContent = o.tag ?? fmt(data[hi]);
      tag.style.fontSize = `${fs * 1.1}px`;
      const tw = tag.offsetWidth;
      const th = tag.offsetHeight;
      const barAt = (i) => t0 + i * st;
      return {
        svg,
        pointAt: (i) => ({ x: xs[i], y: ys[i] }),
        passAt: barAt,
        seek(t) {
          seekGrid(t);
          bars.forEach((b, i) => {
            const p = Math.max(0, step(t - barAt(i), 1.9, 0.76));
            const h = (Y0 - ys[i]) * p;
            b.setAttribute("y", (Y0 - h).toFixed(2));
            b.setAttribute("height", Math.max(0, h).toFixed(2));
          });
          const tp = o5(seg(t, barAt(hi) + 0.35, barAt(hi) + 0.8));
          tag.style.opacity = tp.toFixed(3);
          tag.style.transform = `translate(${(xs[hi] - tw / 2).toFixed(2)}px,${(ys[hi] - th - fs * 0.3 + (1 - tp) * 14).toFixed(2)}px)`;
        },
      };
    }

    // monotone cubic (Fritsch-Carlson): smooth, never overshoots the data
    const dx = xs.slice(1).map((x, i) => x - xs[i]);
    const m = ys.slice(1).map((y, i) => (y - ys[i]) / dx[i]);
    const tg = ys.map((_, i) => (i === 0 ? m[0] : i === n - 1 ? m[n - 2] : m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2));
    for (let i = 0; i < n - 1; i++) {
      if (m[i] === 0) {
        tg[i] = tg[i + 1] = 0;
        continue;
      }
      const a = tg[i] / m[i];
      const b = tg[i + 1] / m[i];
      const h = a * a + b * b;
      if (h > 9) {
        const s = 3 / Math.sqrt(h);
        tg[i] = s * a * m[i];
        tg[i + 1] = s * b * m[i];
      }
    }
    let d = `M${xs[0].toFixed(2)},${ys[0].toFixed(2)}`;
    for (let i = 0; i < n - 1; i++) {
      const h = dx[i] / 3;
      d += ` C${(xs[i] + h).toFixed(2)},${(ys[i] + tg[i] * h).toFixed(2)} ${(xs[i + 1] - h).toFixed(2)},${(ys[i + 1] - tg[i + 1] * h).toFixed(2)} ${xs[i + 1].toFixed(2)},${ys[i + 1].toFixed(2)}`;
    }
    // gradient area on its own static layer, revealed by a clipping box that widens with the pen:
    // repainting a gradient in part gives different dither by seek order, so it is painted once
    const aw = document.createElement("div");
    aw.className = "vfx-cd-aw";
    aw.style.height = `${H}px`;
    el.insertBefore(aw, plot);
    const asvg = S("svg", { class: "vfx-cd", width: W, height: H, viewBox: `0 0 ${W} ${H}` }, aw);
    const g = S("linearGradient", { id: `${id}g`, x1: 0, y1: 0, x2: 0, y2: 1 }, S("defs", {}, asvg));
    S("stop", { offset: 0, "stop-color": color, "stop-opacity": 0.32 }, g);
    S("stop", { offset: 1, "stop-color": color, "stop-opacity": 0 }, g);
    S("path", { d: `${d} L${X1},${Y0} L${X0},${Y0} Z`, fill: `url(#${id}g)` }, asvg);
    const line = S("path", { d, fill: "none", stroke: color, "stroke-width": o.width ?? 6, "stroke-linecap": "round", "stroke-linejoin": "round" }, plot);
    const L = line.getTotalLength();
    line.setAttribute("stroke-dasharray", `${L} ${L}`);
    // length fraction at which the pen reaches each data point (sampled once)
    const N = 240;
    const samp = [];
    for (let k = 0; k <= N; k++) samp.push(line.getPointAtLength((L * k) / N));
    const fracAtX = (x) => {
      for (let k = 0; k <= N; k++) if (samp[k].x >= x - 0.5) return k / N;
      return 1;
    };
    const ioInv = (y) => {
      let lo = 0;
      let hi = 1;
      for (let k = 0; k < 30; k++) {
        const mid = (lo + hi) / 2;
        if (io(mid) < y) lo = mid;
        else hi = mid;
      }
      return (lo + hi) / 2;
    };
    const passAt = (i) => t0 + dur * ioInv(fracAtX(xs[i]));
    const tps = xs.map((_, i) => passAt(i));
    const rr = xs.map((_, i) => (i === n - 1 ? 11 : 8));
    const sw = (o.width ?? 6) * 0.7;
    const dots = xs.map((x, i) => S("circle", { cx: x, cy: ys[i], r: 0, fill: i === n - 1 ? color : "#fff", stroke: color, "stroke-width": sw }, plot));
    const halo = S("circle", { cx: xs[n - 1], cy: ys[n - 1], r: 11, fill: "none", stroke: color, "stroke-width": 3 }, plot);
    const head = document.createElement("div");
    head.className = "vfx-cd-head";
    const hr = 30;
    head.style.cssText += `;width:${hr * 2}px;height:${hr * 2}px;background:radial-gradient(circle,${color} 0,${color}88 22%,${color}00 70%)`;
    el.insertBefore(head, tag);
    tag.textContent = o.tag ?? fmt(data[n - 1]);
    tag.style.cssText += `;font-size:${fs * 1.05}px;padding:${fs * 0.32}px ${fs * 0.7}px;background:currentColor`;
    const tagIn = document.createElement("span");
    tagIn.style.color = o.tagInk ?? "#fff";
    tagIn.textContent = tag.textContent;
    tag.textContent = "";
    tag.appendChild(tagIn);
    const tw = tag.offsetWidth;
    const th = tag.offsetHeight;
    return {
      svg,
      pointAt: (i) => ({ x: xs[i], y: ys[i] }),
      passAt,
      seek(t) {
        seekGrid(t);
        const p = io(seg(t, t0, t0 + dur));
        line.setAttribute("stroke-dashoffset", (L * (1 - p)).toFixed(2));
        line.setAttribute("opacity", t < t0 ? 0 : 1);
        const hp = line.getPointAtLength(L * p);
        aw.style.width = `${Math.max(0, hp.x).toFixed(2)}px`;
        asvg.style.opacity = out(seg(t, t0 + 0.1, t0 + dur * 0.6)).toFixed(3);
        const drawing = t > t0 && p < 1;
        const hOp = clamp(seg(t, t0, t0 + 0.12)) * (1 - seg(t, t0 + dur, t0 + dur + 0.25));
        head.style.transform = `translate(${(hp.x - hr).toFixed(2)}px,${(hp.y - hr).toFixed(2)}px)`;
        head.style.opacity = (drawing || hOp > 0 ? hOp : 0).toFixed(3);
        dots.forEach((c, i) => {
          const s = Math.max(0, step(t - tps[i], 3.0, 0.74));
          c.setAttribute("r", (rr[i] * s).toFixed(3));
          c.setAttribute("stroke-width", (sw * Math.min(1, s)).toFixed(3));
        });
        // idle pulse on the last point once the line has landed
        const last = tps[n - 1];
        const ph = t > last + 0.3 ? (((t - last - 0.3) / 1.6) % 1) : -1;
        halo.setAttribute("opacity", ph < 0 ? 0 : ((1 - ph) * 0.5).toFixed(3));
        halo.setAttribute("r", ph < 0 ? 11 : lerp(11, 34, o5(ph)).toFixed(2));
        const tp = o5(seg(t, last + 0.1, last + 0.55));
        const tx = clamp(xs[n - 1], X0 + tw / 2, X1 - tw / 2);
        const ty = ys[n - 1] - th - fs * 0.9 + (1 - tp) * 16;
        tag.style.opacity = tp.toFixed(3);
        tag.style.transform = `translate(${(tx - tw / 2).toFixed(2)}px,${ty.toFixed(2)}px)`;
      },
    };
  });
})();
