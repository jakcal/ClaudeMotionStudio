/* VFX animated-beam: a curved beam between two elements (21st.dev Animated Beam ported to seek(t)): a faint
   quadratic bezier from A's edge to B's edge with curvature, drawn in at t0, then a light pulse travelling
   along it every cycle (colour fading from tail to head), with both endpoints glowing as it leaves and lands.
   Call it once per beam (several beams into one hub = several calls on the same container).
   API: const fx = VFX["animated-beam"](container, { from, to, curvature, t0, dur, gap, color, colorFrom, colorTo, width, reverse, pulse, fromOffset, toOffset });
        fx.seek(t); fx.arrivals(upTo) -> design times the pulse lands on B (sfx / hub reaction); fx.path (the SVG path)
   container: positioned element holding both nodes (measured with rectIn at factory time; nodes need z-index > 0).
   Times: design s. */
(function () {
  const { clamp, seg, io, o5, out, rectIn, lerp } = VFX.util;
  const NS = "http://www.w3.org/2000/svg";
  const S = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  VFX.css("animated-beam", `.vfx-ab{position:absolute;left:0;top:0;overflow:visible;pointer-events:none;z-index:0;will-change:transform}`);
  const hex = (c) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(c);
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const mix = (a, b, x) => {
    const A = hex(a);
    const B = hex(b);
    if (!A || !B) return x < 0.5 ? a : b;
    return `rgb(${A.map((v, i) => Math.round(lerp(v, B[i], x))).join(",")})`;
  };
  VFX.register("animated-beam", (container, o = {}) => {
    const box = container || document.getElementById("stage");
    const W = box.offsetWidth;
    const H = box.offsetHeight;
    const A = rectIn(o.from, box);
    const B = rectIn(o.to, box);
    const t0 = o.t0 ?? 0;
    const dur = o.dur ?? 1.6;
    const gap = o.gap ?? 0.5;
    const color = o.color ?? "#ff6a2a";
    const cFrom = o.colorFrom ?? (o.color ? color : "#ffaa40");
    const cTo = o.colorTo ?? (o.color ? color : "#9c40ff");
    const width = o.width ?? 3;
    const curv = o.curvature ?? 0;
    const round = (el, R) => parseFloat(getComputedStyle(el).borderTopLeftRadius) >= Math.min(R.w, R.h) / 2 - 1;
    const ax = A.cx + (o.fromOffset?.x ?? 0);
    const ay = A.cy + (o.fromOffset?.y ?? 0);
    const bx = B.cx + (o.toOffset?.x ?? 0);
    const by = B.cy + (o.toOffset?.y ?? 0);
    // first control point, then leave each node along the curve's own tangent
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    let nx = -(by - ay);
    let ny = bx - ax;
    const nl = Math.hypot(nx, ny) || 1;
    nx /= nl;
    ny /= nl;
    const cx = mx + nx * curv;
    const cy = my + ny * curv;
    const edge = (R, round_, px, py, qx, qy) => {
      let dx = qx - px;
      let dy = qy - py;
      const l = Math.hypot(dx, dy) || 1;
      dx /= l;
      dy /= l;
      const k = round_ ? Math.min(R.w, R.h) / 2 : Math.min(dx ? R.w / 2 / Math.abs(dx) : 1e9, dy ? R.h / 2 / Math.abs(dy) : 1e9);
      return [px + dx * (k + 4), py + dy * (k + 4)];
    };
    const [sx, sy] = edge(A, round(o.from, A), ax, ay, cx, cy);
    const [ex, ey] = edge(B, round(o.to, B), bx, by, cx, cy);
    const d = `M${sx.toFixed(2)},${sy.toFixed(2)} Q${cx.toFixed(2)},${cy.toFixed(2)} ${ex.toFixed(2)},${ey.toFixed(2)}`;
    const svg = S("svg", { class: "vfx-ab", width: W, height: H, viewBox: `0 0 ${W} ${H}` });
    box.insertBefore(svg, box.firstChild);
    const base = S("path", { d, fill: "none", stroke: o.baseColor ?? "currentColor", "stroke-opacity": o.baseOpacity ?? 0.16, "stroke-width": width, "stroke-linecap": "round" }, svg);
    const L = base.getTotalLength();
    base.setAttribute("stroke-dasharray", `${L} ${L}`);
    // the pulse: K stacked dashes sharing one head, longer ones fainter and closer to colorFrom
    // (solid strokes, no SVG gradient: gradients re-rasterised in part dither differently by seek order)
    const plen = o.pulse ?? clamp(L * 0.35, 90, 320);
    const K = 7;
    const glow = S("path", { d, fill: "none", stroke: cTo, "stroke-opacity": 0.18, "stroke-width": width * 5, "stroke-linecap": "round" }, svg);
    const dashes = [];
    for (let k = 0; k < K; k++) {
      const f = (K - k) / K; // 1 = longest
      dashes.push({
        len: plen * f,
        el: S("path", { d, fill: "none", stroke: mix(cFrom, cTo, 1 - f), "stroke-opacity": (0.22 + 0.1 * (1 - f)).toFixed(3), "stroke-width": width * (1 + 0.35 * (1 - f)), "stroke-linecap": "round" }, svg),
      });
    }
    const dot = (x, y) => ({
      halo: S("circle", { cx: x, cy: y, r: 0, fill: cTo, "fill-opacity": 0 }, svg),
      core: S("circle", { cx: x, cy: y, r: width * 1.6, fill: cTo, "fill-opacity": 0 }, svg),
    });
    const P0 = dot(sx, sy);
    const P1 = dot(ex, ey);
    const startP = t0 + 0.45; // after the base line has drawn in
    const cyc = dur + gap;
    const rev = !!o.reverse;
    // head position along the path (0..L+plen) for the cycle running at t
    const headAt = (t) => {
      if (t < startP) return -1;
      const ph = ((t - startP) % cyc) / dur;
      if (ph > 1) return -1;
      return io(ph) * (L + plen);
    };
    // endpoint glow: 1 at the moment the head passes, decays
    const flash = (t, at) => {
      if (t < startP) return 0;
      const k = Math.floor((t - startP) / cyc);
      let v = 0;
      for (const kk of [k, k - 1]) {
        if (kk < 0) continue;
        const tt = startP + kk * cyc + at;
        if (t >= tt) v = Math.max(v, Math.exp(-(t - tt) * 3.2));
      }
      return v;
    };
    // the times the head crosses 0 and L (inverse of io on the cycle)
    const inv = (y) => {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 28; i++) {
        const m = (lo + hi) / 2;
        if (io(m) < y) lo = m;
        else hi = m;
      }
      return ((lo + hi) / 2) * dur;
    };
    const tLeave = inv(plen / (L + plen) * 0.5);
    const tLand = inv(L / (L + plen));
    return {
      svg,
      path: base,
      arrivals: (upTo = 1e9) => {
        const r = [];
        for (let k = 0; startP + k * cyc + tLand <= upTo; k++) r.push(+(startP + k * cyc + tLand).toFixed(4));
        return r;
      },
      seek(t) {
        const draw = io(seg(t, t0, t0 + 0.45));
        base.setAttribute("stroke-dashoffset", (rev ? -1 : 1) * (L * (1 - draw)).toFixed(2));
        base.setAttribute("visibility", t < t0 ? "hidden" : "visible");
        const h = headAt(t);
        const on = h >= 0;
        dashes.forEach(({ len, el }) => {
          // dash [h - len, h] clipped to the path, placed with a negative dashoffset
          const a = clamp(h - len, 0, L);
          const b = clamp(h, 0, L);
          const vis = on && b - a > 0.5;
          el.setAttribute("visibility", vis ? "visible" : "hidden");
          if (!vis) return;
          el.setAttribute("stroke-dasharray", `${(b - a).toFixed(2)} ${(L * 2 + 10).toFixed(2)}`);
          el.setAttribute("stroke-dashoffset", (-(rev ? L - b : a)).toFixed(2));
        });
        {
          const a = clamp(h - plen * 0.35, 0, L);
          const b = clamp(h, 0, L);
          const vis = on && b - a > 0.5;
          glow.setAttribute("visibility", vis ? "visible" : "hidden");
          if (vis) {
            glow.setAttribute("stroke-dasharray", `${(b - a).toFixed(2)} ${(L * 2 + 10).toFixed(2)}`);
            glow.setAttribute("stroke-dashoffset", (-(rev ? L - b : a)).toFixed(2));
          }
        }
        const app = out(seg(t, t0 + 0.2, t0 + 0.6));
        const fS = flash(t, tLeave);
        const fE = flash(t, tLand);
        const [fa, fb] = rev ? [fE, fS] : [fS, fE];
        for (const [P, f] of [[P0, fa], [P1, fb]]) {
          P.core.setAttribute("fill-opacity", (app * (0.55 + 0.45 * f)).toFixed(3));
          P.core.setAttribute("r", (width * (1.5 + 0.6 * f)).toFixed(2));
          P.halo.setAttribute("fill-opacity", (app * (0.1 + 0.22 * f)).toFixed(3));
          P.halo.setAttribute("r", (width * (3.5 + 5 * o5(1 - f) * f + 2 * f)).toFixed(2));
        }
      },
    };
  });
})();
