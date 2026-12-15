/* VFX layout-before-after: comparison slider. Two versions of one screen stacked in a rounded frame; the
   "after" one is clipped to the right of a vertical handle (line + round knob with arrows) that springs to
   each keyed position over time, as if dragged. "Before" / "After" pills sit in the top corners and fade
   when their side is covered. The frame scales in at t0 and drifts slightly.
   API: const L = VFX["layout-before-after"](stage, { W, H, keys?, labels?, t0?, aspect?, accent?, radius? });
        L.slots.before, L.slots.after (same size, same place); L.pos(t) = handle position 0..1; L.seek(t)
   keys: [[t, pos 0..1], ...] sorted by t; position = share of the frame showing "before" (left of the handle). */
(function () {
  const { clamp, lerp, step, springTo, drift, el } = VFX.util;
  VFX.css(
    "layout-before-after",
    `.vfx-ba-root{position:absolute;inset:0;overflow:hidden}
.vfx-ba-frame{position:absolute;overflow:hidden;box-sizing:border-box}
.vfx-ba-pane{position:absolute;inset:0;overflow:hidden}
.vfx-ba-line{position:absolute;top:0;bottom:0;left:0;background:#fff}
.vfx-ba-knob{position:absolute;left:0;top:50%;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center}
.vfx-ba-knob i{display:block;border-left:4px solid #1d1f23;border-bottom:4px solid #1d1f23}
.vfx-ba-tag{position:absolute;top:0;font-weight:700;letter-spacing:.02em;border-radius:99px;white-space:nowrap}`,
  );
  function safe(W, H) {
    const s = Math.min(W, H) / 1080;
    const r = H / W;
    if (r > 1.6) return { s, l: 72 * s, t: 300 * s, r: 140 * s, b: 350 * s };
    if (r > 1.1) return { s, l: 60 * s, t: 60 * s, r: 60 * s, b: 120 * s };
    if (r > 0.8) return { s, l: 60 * s, t: 60 * s, r: 60 * s, b: 60 * s };
    return { s, l: 96 * s, t: 64 * s, r: 96 * s, b: 140 * s };
  }
  const px = (v) => `${v.toFixed(1)}px`;
  VFX.register("layout-before-after", (stage, o = {}) => {
    const W = o.W ?? stage.offsetWidth;
    const H = o.H ?? stage.offsetHeight;
    const z = safe(W, H);
    const s = z.s;
    const t0 = o.t0 ?? 0;
    const keys = o.keys && o.keys.length ? o.keys : [[t0, 0.85], [t0 + 1, 0.2], [t0 + 2.4, 0.5]];
    const labels = o.labels ?? ["Before", "After"];
    const accent = o.accent ?? "#ff6a2a";
    const aw = W - z.l - z.r;
    const ah = H - z.t - z.b;
    // frame: fills the safe zone, or a given aspect (w / h) centred in it
    let fw = aw;
    let fh = ah;
    if (o.aspect) {
      fw = Math.min(aw, ah * o.aspect);
      fh = fw / o.aspect;
    }
    const fx = z.l + (aw - fw) / 2;
    const fy = z.t + (ah - fh) / 2;

    const root = el("div", "vfx-ba-root", stage);
    const ground = o.ground ?? "rgba(128,128,128,.004)";
    root.style.backgroundImage = `linear-gradient(${ground},${ground})`;
    const frame = el("div", "vfx-ba-frame", root);
    const rad = (o.radius ?? 34) * s;
    Object.assign(frame.style, {
      left: px(fx),
      top: px(fy),
      width: px(fw),
      height: px(fh),
      borderRadius: px(rad),
      boxShadow: `0 0 0 ${px(2 * s)} rgba(20,22,26,.08),0 ${px(50 * s)} ${px(110 * s)} ${px(-34 * s)} rgba(15,17,25,.42)`,
    });
    const before = el("div", "vfx-ba-pane", frame);
    const after = el("div", "vfx-ba-pane", frame);
    const fs = 30 * s;
    const tag = (txt, side) => {
      const e = el("div", "vfx-ba-tag", frame, txt);
      Object.assign(e.style, { fontSize: px(fs), padding: `${px(12 * s)} ${px(24 * s)}`, [side]: px(28 * s), top: px(28 * s) });
      return e;
    };
    const tagB = tag(labels[0], "left");
    Object.assign(tagB.style, { background: "rgba(20,22,26,.78)", color: "#fff" });
    const tagA = tag(labels[1], "right");
    Object.assign(tagA.style, { background: accent, color: "#fff" });
    const lw = 6 * s;
    const line = el("div", "vfx-ba-line", frame);
    Object.assign(line.style, { width: px(lw), boxShadow: `0 0 ${px(18 * s)} rgba(0,0,0,.3)` });
    const kd = 96 * s;
    const knob = el("div", "vfx-ba-knob", frame);
    Object.assign(knob.style, { width: px(kd), height: px(kd), gap: px(16 * s), boxShadow: `0 ${px(10 * s)} ${px(30 * s)} rgba(0,0,0,.3),0 0 0 ${px(5 * s)} rgba(255,255,255,.35)` });
    [45, 225].forEach((r) => {
      const c = el("i", "", knob);
      Object.assign(c.style, { width: px(16 * s), height: px(16 * s), transform: `rotate(${r}deg)` });
    });

    const pos = (t) => {
      const base = springTo(t, keys, 1.15, 0.8);
      const settle = clamp(t - keys[0][0]); // tiny hand jitter once it is moving
      return clamp(base + drift(t, 4, 1.3) * 0.004 * settle, 0, 1);
    };

    return {
      root,
      slots: { before, after },
      pos,
      seek(t) {
        root.style.backgroundPosition = `${Math.round(t * 1000) % 7}px 0`; // full repaint: frames independent of seek order
        const idle = t - t0;
        const pf = step(t - t0, 1.3, 0.8);
        const k = clamp(pf);
        const sc = lerp(0.9, 1, pf);
        const dx = drift(idle, 11, 0.4) * 5 * s * k;
        const dy = (1 - pf) * 80 * s + drift(idle, 13, 0.45) * 5 * s * k;
        frame.style.transform = `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px) scale(${sc.toFixed(4)})`;
        frame.style.opacity = clamp(pf * 2.2).toFixed(3);
        const p = pos(t);
        const x = p * fw;
        after.style.clipPath = `inset(0 0 0 ${x.toFixed(1)}px)`;
        line.style.transform = `translateX(${(x - lw / 2).toFixed(1)}px)`;
        // knob: follows the line, squashes slightly with the handle's speed
        const v = (pos(t + 0.02) - pos(t - 0.02)) / 0.04;
        const sq = clamp(Math.abs(v) * 0.08, 0, 0.12);
        const ky = drift(idle, 7, 0.6) * 10 * s;
        const kp = step(t - t0 - 0.25, 2, 0.74);
        knob.style.transform = `translate(${(x - kd / 2).toFixed(1)}px,${(-kd / 2 + ky).toFixed(1)}px) scale(${(kp * (1 + sq)).toFixed(4)},${(kp * (1 - sq * 0.6)).toFixed(4)})`;
        line.style.opacity = clamp(kp * 2).toFixed(3);
        // labels fade when the handle covers their side
        tagB.style.opacity = (clamp((p * fw - 60 * s - tagB.offsetWidth) / (80 * s)) * clamp(kp * 2)).toFixed(3);
        tagA.style.opacity = (clamp(((1 - p) * fw - 60 * s - tagA.offsetWidth) / (80 * s)) * clamp(kp * 2)).toFixed(3);
      },
    };
  });
})();
