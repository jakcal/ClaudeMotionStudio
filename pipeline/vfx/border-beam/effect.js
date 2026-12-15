/* VFX border-beam: a glowing beam of light travels around an element's rounded border (21st.dev Border Beam
   ported to seek(t)). A conic gradient whose start angle comes from t, masked to a ring on the border; the
   angle is arc-length corrected so the beam keeps a constant speed along long and short sides. Soft glow.
   API: const fx = VFX["border-beam"](el, { colorFrom, colorTo, speed, t0, size, width, glow, beams, reverse, offset });
        fx.seek(t)
   el: any element with a size (border-radius read from its CSS; position:relative set if static).
   Keep el overflow visible for the glow. Times: design s. */
(function () {
  const { clamp, seg, o5 } = VFX.util;
  VFX.css(
    "border-beam",
    `.vfx-bb{position:absolute;pointer-events:none;box-sizing:border-box;will-change:opacity;
-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}
.vfx-bb-g{position:absolute;pointer-events:none;will-change:opacity}`,
  );
  VFX.register("border-beam", (el, o = {}) => {
    const cs = getComputedStyle(el);
    if (cs.position === "static") el.style.position = "relative";
    const W = el.offsetWidth;
    const H = el.offsetHeight;
    const r = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, W / 2, H / 2);
    const bt = parseFloat(cs.borderTopWidth) || 0;
    const bl = parseFloat(cs.borderLeftWidth) || 0;
    const t0 = o.t0 ?? 0;
    const lap = o.speed ?? 4; // seconds per lap
    const width = o.width ?? 2.5;
    const from = o.colorFrom ?? "#ffaa40";
    const to = o.colorTo ?? "#9c40ff";
    const P = 2 * (W - 2 * r) + 2 * (H - 2 * r) + 2 * Math.PI * r;
    const len = o.size ?? Math.min(P * 0.22, 420); // beam length along the border, px
    const nb = o.beams ?? 1;
    const dir = o.reverse ? -1 : 1;
    const glowW = o.glow ?? 1;

    // point on the rounded-rect perimeter at arc length s (clockwise from the top-left straight)
    const pt = (s) => {
      s = ((s % P) + P) % P;
      const a = W - 2 * r;
      const b = H - 2 * r;
      const q = (Math.PI * r) / 2;
      const segs = [
        [a, (u) => [r + u, 0]],
        [q, (u) => [W - r + r * Math.sin(u / r), r - r * Math.cos(u / r)]],
        [b, (u) => [W, r + u]],
        [q, (u) => [W - r + r * Math.cos(u / r), H - r + r * Math.sin(u / r)]],
        [a, (u) => [W - r - u, H]],
        [q, (u) => [r - r * Math.sin(u / r), H - r + r * Math.cos(u / r)]],
        [b, (u) => [0, H - r - u]],
        [q, (u) => [r - r * Math.cos(u / r), r - r * Math.sin(u / r)]],
      ];
      for (const [l, f] of segs) {
        if (s <= l) return f(s);
        s -= l;
      }
      return [r, 0];
    };
    // CSS conic angle (0 = up, clockwise) of a perimeter point, seen from the centre
    const ang = (s) => {
      const [x, y] = pt(s);
      return ((Math.atan2(x - W / 2, -(y - H / 2)) * 180) / Math.PI + 360) % 360;
    };
    const ring = document.createElement("div");
    ring.className = "vfx-bb";
    ring.style.cssText += `;inset:${-bt}px ${-bl}px;border-radius:inherit;padding:${width}px`;
    const gw = width * 5 * glowW;
    const glow = document.createElement("div");
    glow.className = "vfx-bb-g";
    glow.style.cssText += `;inset:${-bt - gw / 2}px ${-bl - gw / 2}px;border-radius:${r + gw / 2}px;filter:blur(${(gw * 0.55).toFixed(1)}px)`;
    const gring = document.createElement("div");
    gring.className = "vfx-bb";
    gring.style.cssText += `;inset:0;border-radius:inherit;padding:${gw}px`;
    glow.appendChild(gring);
    el.appendChild(glow);
    el.appendChild(ring);

    const grad = (t) => {
      const base = (((t - t0) / lap) * P * dir + (o.offset ?? 0) * P) % P;
      const parts = [];
      for (let k = 0; k < nb; k++) {
        const sh = base + (k * P) / nb;
        const head = sh;
        const tail = head - len * dir;
        const aH = ang(head);
        const aT = ang(tail);
        let span = dir > 0 ? (aH - aT + 360) % 360 : (aT - aH + 360) % 360;
        span = clamp(span, 1, 300);
        const a0 = dir > 0 ? aT : aH;
        // tail fades in from transparent, head is the brightest
        const c0 = dir > 0 ? from : to;
        const c1 = dir > 0 ? to : from;
        const stops = dir > 0
          ? `transparent 0deg,${c0} ${(span * 0.45).toFixed(2)}deg,${c1} ${(span * 0.96).toFixed(2)}deg,transparent ${span.toFixed(2)}deg`
          : `transparent 0deg,${c0} ${(span * 0.04).toFixed(2)}deg,${c1} ${(span * 0.55).toFixed(2)}deg,transparent ${span.toFixed(2)}deg`;
        parts.push(`conic-gradient(from ${a0.toFixed(2)}deg at 50% 50%,${stops},transparent 360deg)`);
      }
      return parts.join(",");
    };
    return {
      el: ring,
      seek(t) {
        const a = o5(seg(t, t0, t0 + 0.5));
        const g = grad(t);
        ring.style.background = g;
        gring.style.background = g;
        ring.style.opacity = a.toFixed(3);
        glow.style.opacity = (a * 0.75).toFixed(3);
      },
    };
  });
})();
