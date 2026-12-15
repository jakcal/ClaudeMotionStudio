/* VFX cursor-tap: a macOS pointer or a finger dot travels between targets on a slightly arced path
   (spring arrival, idle drift at rest), presses (scale 0.9) and leaves a ripple ring on every tap.
   API: const fx = VFX["cursor-tap"](null, { stage, taps:[{t, el} | {t, x, y}], style, from, lead, size, color });
        fx.seek(t); fx.pressed(t) -> tap index while pressing (t-0.07 .. t+0.18) or null
   Inputs: stage = the positioned container the pointer lives in (default #stage); a tap's el is measured
   at factory time (rectIn, its centre + optional dx/dy); x/y are stage px. Times: design s. */
(function () {
  const { clamp, seg, lerp, o5, out, step, drift, rectIn, el: mk } = VFX.util;
  VFX.css(
    "cursor-tap",
    `.vfx-ct-p{position:absolute;left:0;top:0;z-index:1000;pointer-events:none;will-change:transform}
.vfx-ct-p svg{display:block;overflow:visible;filter:drop-shadow(0 3px 5px rgba(0,0,0,.28)) drop-shadow(0 10px 18px rgba(0,0,0,.14))}
.vfx-ct-f{border-radius:50%;background:radial-gradient(circle at 50% 42%,rgba(255,255,255,.75),rgba(255,255,255,.38) 70%);border:2.5px solid rgba(255,255,255,.95);box-shadow:0 6px 22px rgba(0,0,0,.25),inset 0 0 0 1px rgba(0,0,0,.06);box-sizing:border-box}
.vfx-ct-r{position:absolute;left:0;top:0;z-index:999;border-radius:50%;pointer-events:none;box-sizing:border-box;will-change:transform,opacity}`,
  );
  // macOS arrow, hotspot at (1.5, 1.5) of a 20x30 box
  const ARROW =
    '<svg viewBox="0 0 20 30"><path d="M1.5 1.5 L1.5 23.2 L6.6 18.4 L10.2 26.6 L13.6 25.1 L10.1 17.1 L17.2 17.1 Z" fill="#111" stroke="#fff" stroke-width="1.7" stroke-linejoin="round" paint-order="stroke"/></svg>';

  VFX.register("cursor-tap", (_el, o = {}) => {
    const stage = o.stage || document.getElementById("stage");
    const finger = o.style === "finger";
    const size = o.size ?? (finger ? 86 : 52);
    const color = o.color ?? (finger ? "rgba(255,255,255,.9)" : "rgba(15,23,42,.55)");
    const taps = (o.taps || []).map((k) => {
      if (k.el) {
        const r = rectIn(k.el, stage);
        return { t: k.t, x: r.cx + (k.dx || 0), y: r.cy + (k.dy || 0) };
      }
      return { t: k.t, x: k.x, y: k.y };
    });
    if (!taps.length) throw new Error("cursor-tap: taps[] required");
    const W = stage.offsetWidth;
    const H = stage.offsetHeight;
    const from = o.from ?? { x: clamp(taps[0].x + W * 0.28, 0, W + 40), y: clamp(taps[0].y + H * 0.22, 0, H + 60) };
    const lead = o.lead ?? 0.9;

    // travel segments: depart -> arrive, quadratic bezier with a control point bowed off the chord
    const segs = [];
    let prev = { x: from.x, y: from.y, t: taps[0].t - lead - 0.3 };
    taps.forEach((k, i) => {
      const arrive = k.t - 0.07;
      const dist = Math.hypot(k.x - prev.x, k.y - prev.y);
      const want = clamp(0.38 + dist / 2600, 0.42, 0.95);
      const earliest = i === 0 ? k.t - lead : prev.t + 0.16;
      const depart = Math.max(earliest, arrive - want);
      const mx = (prev.x + k.x) / 2;
      const my = (prev.y + k.y) / 2;
      let nx = -(k.y - prev.y);
      let ny = k.x - prev.x;
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl;
      ny /= nl;
      if (ny > 0) (nx = -nx), (ny = -ny); // bow upward, like a wrist arc
      const bow = dist * 0.14;
      segs.push({ a: prev, b: k, c: { x: mx + nx * bow, y: my + ny * bow }, depart, dur: Math.max(0.2, arrive - depart) });
      prev = k;
    });

    const p = mk("div", "vfx-ct-p", stage, finger ? "" : ARROW);
    if (finger) {
      p.classList.add("vfx-ct-f");
      p.style.width = p.style.height = `${size}px`;
    } else {
      p.firstChild.style.width = `${size * (20 / 30)}px`;
      p.firstChild.style.height = `${size}px`;
    }
    const hx = finger ? size / 2 : size * (1.5 / 30);
    const hy = finger ? size / 2 : size * (1.5 / 30);
    const rs = finger ? size * 1.9 : size * 2.3;
    const rings = taps.map(() => {
      const r = mk("div", "vfx-ct-r", stage);
      r.style.width = r.style.height = `${rs}px`;
      r.style.border = `${finger ? 4 : 3}px solid ${color}`;
      r.style.background = finger ? "rgba(255,255,255,.16)" : "transparent";
      return r;
    });

    const posAt = (t) => {
      let x = from.x;
      let y = from.y;
      for (const s of segs) {
        if (t < s.depart) break;
        // critically-ish damped spring that lands at the arrival time
        const u = clamp(step(t - s.depart, 0.95 / s.dur, 0.82), 0, 1.03);
        const q = 1 - u;
        x = q * q * s.a.x + 2 * q * u * s.c.x + u * u * s.b.x;
        y = q * q * s.a.y + 2 * q * u * s.c.y + u * u * s.b.y;
      }
      return { x, y };
    };
    const pressed = (t) => {
      for (let i = 0; i < taps.length; i++) if (t >= taps[i].t - 0.07 && t <= taps[i].t + 0.18) return i;
      return null;
    };

    return {
      el: p,
      taps,
      pressed,
      seek(t) {
        const { x, y } = posAt(t);
        let near = 9;
        for (const k of taps) near = Math.min(near, Math.abs(t - k.t));
        const moving = segs.some((s) => t > s.depart && t < s.depart + s.dur);
        const calm = moving ? 0 : clamp((near - 0.15) / 0.4);
        const dx = drift(t, 3.1, 0.9) * 5 * calm;
        const dy = drift(t, 7.4, 0.8) * 4 * calm;
        let press = 0;
        for (const k of taps) {
          if (t < k.t - 0.08 || t > k.t + 1.2) continue;
          press = Math.max(press, t < k.t ? out(seg(t, k.t - 0.08, k.t)) : 1 - step(t - k.t, 3.4, 0.74));
        }
        const sc = 1 - 0.1 * press;
        const fadeIn = o5(seg(t, segs[0].depart - 0.25, segs[0].depart + 0.05));
        const fadeOut = o.hideAt != null ? 1 - out(seg(t, o.hideAt, o.hideAt + 0.3)) : 1;
        p.style.opacity = (fadeIn * fadeOut).toFixed(3);
        p.style.transformOrigin = `${hx}px ${hy}px`;
        p.style.transform = `translate(${(x + dx - hx).toFixed(2)}px,${(y + dy - hy).toFixed(2)}px) scale(${sc.toFixed(4)})`;
        if (finger) p.style.background = `radial-gradient(circle at 50% 42%,rgba(255,255,255,${(0.75 + 0.2 * press).toFixed(3)}),rgba(255,255,255,${(0.38 + 0.3 * press).toFixed(3)}) 70%)`;
        rings.forEach((r, i) => {
          const k = taps[i];
          const q = seg(t, k.t, k.t + 0.65);
          const on = t >= k.t && q < 1;
          r.style.visibility = on ? "inherit" : "hidden";
          if (!on) return;
          const e = o5(q);
          r.style.opacity = ((1 - e) * (finger ? 0.9 : 0.75)).toFixed(3);
          r.style.transform = `translate(${(k.x - rs / 2).toFixed(2)}px,${(k.y - rs / 2).toFixed(2)}px) scale(${lerp(0.22, 1, e).toFixed(4)})`;
        });
      },
    };
  });
})();
