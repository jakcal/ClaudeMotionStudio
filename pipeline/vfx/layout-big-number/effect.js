/* VFX layout-big-number: full-bleed metric. A giant number (tight tracking, tabular figures, optional unit)
   is fitted to the safe width, with a small label above and a context line below. The number lands from
   oversized on a spring (scale ~1.9 -> 1), the label and context rise after it, an accent rule draws
   under the label, then the number breathes with a small drift.
   API: const L = VFX["layout-big-number"](stage, { W, H, t0?, ground?, ink?, accent?, unit?, fit?, align?, ghost? });
        L.slots.number (put the digits in it; it may change over time), L.slots.label, L.slots.context;
        L.fit() re-measures (called automatically when the number's text length changes); L.seek(t)
   fit: a reference string (e.g. "12,480") measured instead of the live text, so a counting number keeps
   one size. */
(function () {
  const { clamp, lerp, step, drift, el } = VFX.util;
  VFX.css(
    "layout-big-number",
    `.vfx-bn-root{position:absolute;inset:0;overflow:hidden}
.vfx-bn-blk{position:absolute;display:flex;flex-direction:column;box-sizing:border-box}
.vfx-bn-label{font-weight:700;text-transform:uppercase;letter-spacing:.16em;line-height:1.1}
.vfx-bn-rule{display:block;transform-origin:0 50%}
.vfx-bn-numrow{display:flex;align-items:flex-start;white-space:nowrap;transform-origin:50% 55%}
.vfx-bn-num{font-weight:800;letter-spacing:-.055em;line-height:.8;font-variant-numeric:tabular-nums;display:block;padding:0 .04em .12em 0}
.vfx-bn-ghost{position:absolute;left:0;top:0;white-space:nowrap;font-weight:800;letter-spacing:-.055em;line-height:.8;font-variant-numeric:tabular-nums;color:transparent;transform-origin:0 0}
.vfx-bn-unit{font-weight:800;letter-spacing:-.03em;line-height:1;display:block}
.vfx-bn-ctx{line-height:1.25}
.vfx-bn-meas{position:absolute;left:0;top:0;visibility:hidden;white-space:nowrap}`,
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
  VFX.register("layout-big-number", (stage, o = {}) => {
    const W = o.W ?? stage.offsetWidth;
    const H = o.H ?? stage.offsetHeight;
    const z = safe(W, H);
    const s = z.s;
    const t0 = o.t0 ?? 0;
    const ground = o.ground ?? "#101113";
    const ink = o.ink ?? "#f4f1ea";
    const accent = o.accent ?? "#ff6a2a";
    const aw = W - z.l - z.r;
    const ah = H - z.t - z.b;

    const root = el("div", "vfx-bn-root", stage);
    root.style.backgroundImage = `linear-gradient(${ground},${ground})`;
    root.style.color = ink;
    // ghost: the same number, outlined and far bigger, bleeding off the frame behind the block
    const ghost = o.ghost === false ? null : el("div", "vfx-bn-ghost", root);
    if (ghost) ghost.style.webkitTextStroke = `${px(Math.max(2, 3 * s))} ${ink}`;
    const blk = el("div", "vfx-bn-blk", root);
    Object.assign(blk.style, { left: px(z.l), top: px(z.t), width: px(aw), height: px(ah), justifyContent: "center", alignItems: o.align === "center" ? "center" : "flex-start", textAlign: o.align === "center" ? "center" : "left" });
    const label = el("div", "vfx-bn-label", blk);
    Object.assign(label.style, { fontSize: px(40 * s), color: accent });
    const rule = el("i", "vfx-bn-rule", blk);
    Object.assign(rule.style, { width: px(120 * s), height: px(8 * s), background: accent, borderRadius: px(4 * s), margin: `${px(26 * s)} 0 ${px(30 * s)}` });
    if (o.align === "center") rule.style.transformOrigin = "50% 50%";
    const row = el("div", "vfx-bn-numrow", blk);
    const number = el("div", "vfx-bn-num", row);
    const unit = o.unit ? el("div", "vfx-bn-unit", row, o.unit) : null;
    const context = el("div", "vfx-bn-ctx", blk);
    Object.assign(context.style, { fontSize: px(44 * s), maxWidth: px(Math.min(aw, 900 * s)), marginTop: px(22 * s), opacity: 0.72 });
    const meas = el("div", "vfx-bn-meas vfx-bn-numrow", root);
    const mNum = el("div", "vfx-bn-num", meas);
    const mUnit = o.unit ? el("div", "vfx-bn-unit", meas, o.unit) : null;

    let fitKey = null;
    let fsz = 300 * s;
    function fit() {
      const ref = o.fit ?? number.textContent;
      const B = 200;
      meas.style.fontSize = `${B}px`;
      mNum.style.fontSize = `${B}px`;
      mNum.textContent = ref || "0";
      if (mUnit) Object.assign(mUnit.style, { fontSize: `${B * 0.34}px`, marginTop: `${B * 0.02}px`, marginLeft: `${B * 0.06}px` });
      const w = meas.offsetWidth || 1;
      // fill the safe width; never taller than ~58 % of the safe height (labels need room)
      fsz = Math.min((B * aw * 0.985) / w, (ah * 0.58) / 0.8);
      number.style.fontSize = px(fsz);
      if (unit) Object.assign(unit.style, { fontSize: px(fsz * 0.34), marginTop: px(fsz * 0.02), marginLeft: px(fsz * 0.06), color: accent });
      if (ghost) ghost.style.fontSize = px(fsz * (H > W * 1.1 ? 2.1 : 1.7));
      fitKey = o.fit ?? String(number.textContent.length);
    }

    return {
      root,
      slots: { number, label, context },
      fit,
      seek(t) {
        root.style.backgroundPosition = `${Math.round(t * 1000) % 7}px 0`; // full repaint: frames independent of seek order
        if (fitKey !== (o.fit ?? String(number.textContent.length))) fit();
        const idle = t - t0;
        const p = step(t - t0, 1.35, 0.76);
        const k = clamp(p);
        const sc = lerp(1.9, 1, p) * (1 + 0.008 * drift(idle, 3, 0.6) * k);
        const ty = (1 - p) * 40 * s + drift(idle, 5, 0.5) * 6 * s * k;
        const tx = drift(idle, 9, 0.45) * 5 * s * k;
        row.style.transform = `translate(${tx.toFixed(1)}px,${ty.toFixed(1)}px) scale(${sc.toFixed(4)})`;
        row.style.opacity = clamp(p * 3).toFixed(3);
        if (ghost) {
          if (ghost.textContent !== number.textContent) ghost.textContent = number.textContent;
          const pg = step(t - t0 - 0.1, 0.7, 0.85);
          const gx = z.l * 0.4 + (1 - pg) * 160 * s + drift(idle, 13, 0.3) * 24 * s - idle * 6 * s;
          const gy = H * (H > W * 1.1 ? 0.64 : 0.52) + drift(idle, 17, 0.3) * 14 * s;
          ghost.style.transform = `translate(${gx.toFixed(1)}px,${gy.toFixed(1)}px) scale(${lerp(1.15, 1, pg).toFixed(4)})`;
          ghost.style.opacity = (0.11 * clamp(pg * 1.5)).toFixed(3);
        }
        const pl = step(t - t0 - 0.35, 2, 0.8);
        label.style.transform = `translateY(${((1 - pl) * 40 * s).toFixed(1)}px)`;
        label.style.opacity = clamp(pl * 1.5).toFixed(3);
        const pr = Math.min(1.08, step(t - t0 - 0.45, 1.8, 0.74));
        rule.style.transform = `scaleX(${pr.toFixed(4)})`;
        const pc = step(t - t0 - 0.55, 1.8, 0.8);
        context.style.transform = `translateY(${((1 - pc) * 50 * s).toFixed(1)}px)`;
        context.style.opacity = (0.72 * clamp(pc * 1.5)).toFixed(3);
      },
    };
  });
})();
