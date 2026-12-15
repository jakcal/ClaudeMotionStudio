/* VFX layout-phone-cards: an off-centre, tilted phone with 2-4 floating cards (KPI, notification, chip)
   around it at different depths. The phone rises on a spring and keeps a slow parallax sway; each card pops
   out of the phone at its own time and drifts by its depth (front cards over the phone, back cards behind).
   Portrait (9:16, 4:5): phone right, cards on its left, caption at the bottom of the safe zone.
   Landscape (16:9, 1:1): caption column left, phone right of centre, cards on both sides.
   API: const L = VFX["layout-phone-cards"](stage, { W, H, cards?, times?, tilt?, t0?, screen?, barInk?, ground? });
        L.slots.screen (phone screen below the status bar), L.slots.cards[i] (white card chrome, fill it),
        L.slots.caption; L.phone (the device element); L.seek(t) */
(function () {
  const { clamp, lerp, step, drift, el } = VFX.util;
  VFX.css(
    "layout-phone-cards",
    `.vfx-pc-root{position:absolute;inset:0;overflow:hidden;perspective:2600px}
.vfx-pc-phone{position:absolute;box-sizing:border-box;background:linear-gradient(145deg,#2a2c31,#0b0c0e 55%,#1b1c20);box-shadow:inset 0 0 0 2px rgba(255,255,255,.08),0 60px 120px -30px rgba(10,12,20,.55),0 18px 40px -12px rgba(10,12,20,.35)}
.vfx-pc-scr{position:absolute;overflow:hidden;background:#fff}
.vfx-pc-bar{position:absolute;left:0;right:0;top:0;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box;font-weight:600;letter-spacing:-.01em;color:#111}
.vfx-pc-isl{position:absolute;left:50%;background:#000;border-radius:99px;transform:translateX(-50%)}
.vfx-pc-ic{display:flex;align-items:flex-end}
.vfx-pc-sig{background:currentColor;border-radius:2px}
.vfx-pc-bat{box-sizing:border-box;border:2px solid currentColor;border-radius:6px;position:relative}
.vfx-pc-bat i{position:absolute;left:2px;top:2px;bottom:2px;width:70%;background:currentColor;border-radius:2px}
.vfx-pc-screen{position:absolute;left:0;right:0;bottom:0;overflow:hidden}
.vfx-pc-card{position:absolute;left:0;top:0;box-sizing:border-box;background:#fff;color:#14161a;transform-origin:50% 50%}
.vfx-pc-cap{position:absolute;box-sizing:border-box;display:flex;flex-direction:column}`,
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
  // card anchors in phone units: e = where the card's inner edge sits (0..1 across the phone; e < 0.5 puts
  // the card on the left with its right edge at e, else on the right with its left edge at e), y = card
  // centre (0..1 down the phone), d = depth 0.4 back (behind the phone, small drift) .. 1 front
  const ANCHORS = {
    portrait: [
      { e: 0.14, y: 0.2, d: 1 },
      { e: 0.08, y: 0.46, d: 0.55 },
      { e: 0.3, y: 0.68, d: 0.95 },
      { e: 0.22, y: 0.9, d: 1 },
    ],
    land: [
      { e: 0.14, y: 0.2, d: 1 },
      { e: 0.92, y: 0.34, d: 0.55 },
      { e: 0.26, y: 0.7, d: 0.9 },
      { e: 0.8, y: 0.82, d: 1 },
    ],
  };
  VFX.register("layout-phone-cards", (stage, o = {}) => {
    const W = o.W ?? stage.offsetWidth;
    const H = o.H ?? stage.offsetHeight;
    const z = safe(W, H);
    const s = z.s;
    const land = W / H >= 0.95;
    const n = clamp(Math.round(o.cards ?? 3), 0, 4);
    const t0 = o.t0 ?? 0;
    const times = o.times ?? Array.from({ length: n }, (_, i) => t0 + 0.7 + i * 0.45);
    const tilt = o.tilt ?? -6;

    // geometry
    let pw, ph, pxl, pyt, cap;
    const availH = H - z.t - z.b;
    if (land) {
      ph = availH * 0.98;
      pw = ph / 2.05;
      const cx = W * (W / H > 1.4 ? 0.67 : 0.7);
      pxl = cx - pw / 2;
      pyt = z.t + (availH - ph) / 2;
      const capR = pxl - pw * 0.62 - 24 * s;
      cap = { x: z.l, y: z.t, w: Math.max(240 * s, capR - z.l), h: availH, justify: "center" };
    } else {
      ph = availH * (H / W > 1.6 ? 0.77 : 0.72);
      pw = ph / 2.05;
      pxl = W - z.r - pw - 20 * s;
      pyt = z.t;
      const cy = pyt + ph + 50 * s;
      cap = { x: z.l, y: cy, w: W - z.l - z.r, h: H - z.b - cy, justify: "flex-end" };
    }

    const root = el("div", "vfx-pc-root", stage);
    const ground = o.ground ?? "rgba(128,128,128,.004)"; // near-invisible default: the film's own background shows
    root.style.backgroundImage = `linear-gradient(${ground},${ground})`;
    const capEl = el("div", "vfx-pc-cap", root);
    Object.assign(capEl.style, { left: px(cap.x), top: px(cap.y), width: px(cap.w), height: px(cap.h), justifyContent: cap.justify });

    const phone = el("div", "vfx-pc-phone", root);
    const bez = pw * 0.034;
    Object.assign(phone.style, { left: px(pxl), top: px(pyt), width: px(pw), height: px(ph), borderRadius: px(pw * 0.16), zIndex: 2 });
    const scr = el("div", "vfx-pc-scr", phone);
    Object.assign(scr.style, { left: px(bez), top: px(bez), right: px(bez), bottom: px(bez), borderRadius: px(pw * 0.16 - bez), background: o.screen ?? "#fff" });
    const barH = pw * 0.13;
    const bar = el("div", "vfx-pc-bar", scr);
    const fs = Math.max(26 * s, pw * 0.052);
    Object.assign(bar.style, { height: px(barH), padding: `0 ${px(pw * 0.09)}`, fontSize: px(fs), color: o.barInk ?? "#111" });
    el("span", "", bar, "9:41");
    const isl = el("div", "vfx-pc-isl", scr);
    Object.assign(isl.style, { top: px(barH * 0.26), width: px(pw * 0.3), height: px(barH * 0.46) });
    const ic = el("div", "vfx-pc-ic", bar);
    ic.style.gap = px(fs * 0.12);
    [0.35, 0.55, 0.75, 0.95].forEach((h) => {
      const b = el("i", "vfx-pc-sig", ic);
      Object.assign(b.style, { width: px(fs * 0.16), height: px(fs * 0.7 * h), display: "block" });
    });
    const bat = el("div", "vfx-pc-bat", ic);
    Object.assign(bat.style, { width: px(fs * 1.1), height: px(fs * 0.58), marginLeft: px(fs * 0.3) });
    el("i", "", bat);
    const screen = el("div", "vfx-pc-screen", scr);
    screen.style.top = px(barH);

    const anchors = ANCHORS[land ? "land" : "portrait"];
    const cards = [];
    for (let i = 0; i < n; i++) {
      const c = el("div", "vfx-pc-card", root);
      const a = anchors[i];
      Object.assign(c.style, {
        borderRadius: px(30 * s),
        padding: `${px(26 * s)} ${px(32 * s)}`,
        maxWidth: px((land ? 460 : 500) * s),
        zIndex: a.d >= 0.8 ? 3 : 1,
        boxShadow: `0 ${px(30 * s * a.d)} ${px(70 * s * a.d)} ${px(-16 * s)} rgba(12,14,24,${(0.18 + 0.2 * a.d).toFixed(2)}),0 ${px(4 * s)} ${px(12 * s)} rgba(12,14,24,.08)`,
      });
      cards.push(c);
    }

    return {
      root,
      phone,
      slots: { screen, cards, caption: capEl },
      seek(t) {
        root.style.backgroundPosition = `${Math.round(t * 1000) % 7}px 0`; // full repaint: frames independent of seek order
        const idle = t - t0;
        const pP = step(t - t0, 1.25, 0.78);
        const sway = drift(idle, 2, 0.5);
        const ry = -10 * (1 - pP) + sway * 5; // parallax sway (deg)
        const rz = tilt + (1 - pP) * 8 + drift(idle, 4, 0.4) * 0.8;
        const py = (1 - pP) * H * 0.45 + drift(idle, 6, 0.6) * 8 * s;
        phone.style.transform = `translateY(${py.toFixed(1)}px) rotateY(${ry.toFixed(2)}deg) rotateZ(${rz.toFixed(2)}deg)`;
        phone.style.opacity = clamp(pP * 2.5).toFixed(3);
        const pC = step(t - t0 - 0.3, 1.8, 0.8);
        capEl.style.transform = `translateY(${((1 - pC) * 60 * s).toFixed(1)}px)`;
        capEl.style.opacity = clamp(pC * 1.5).toFixed(3);
        // phone centre after the entrance, for the cards' pop-out direction
        const pcx = pxl + pw / 2;
        const pcy = pyt + ph / 2 + py;
        cards.forEach((c, i) => {
          const a = anchors[i];
          const cw = c.offsetWidth;
          const ch = c.offsetHeight;
          let x = a.e < 0.5 ? pxl + a.e * pw - cw : pxl + a.e * pw;
          let y = pyt + a.y * ph - ch / 2;
          x = clamp(x, z.l, W - z.r - cw);
          y = clamp(y, z.t, H - z.b - ch);
          const p = step(t - (times[i] ?? t0 + 0.7 + i * 0.45), 2, 0.74);
          const k = clamp(p);
          // pop out of the phone, then drift by depth (front cards move more: parallax with the sway)
          const dx = (1 - k) * (pcx - (x + cw / 2)) * 0.55 + drift(idle, 10 + i * 3, 0.55) * 14 * s * a.d - sway * 18 * s * a.d;
          const dy = (1 - k) * (pcy - (y + ch / 2)) * 0.55 + drift(idle, 20 + i * 5, 0.5) * 12 * s * a.d;
          const sc = lerp(0.55, 1, p) * (0.86 + 0.14 * a.d);
          const rot = (1 - k) * (i % 2 ? 8 : -8) + drift(idle, 30 + i, 0.45) * 1.2;
          c.style.transform = `translate(${(x + dx).toFixed(1)}px,${(y + dy).toFixed(1)}px) rotate(${rot.toFixed(2)}deg) scale(${sc.toFixed(4)})`;
          c.style.opacity = clamp(p * 2.2).toFixed(3);
        });
      },
    };
  });
})();
