/* VFX toast-stack: notifications spring in from the top (or bottom); older ones sink behind with depth
   (scale down, peek out under the newest, dim), at most 3 visible. Each card: icon, app, title, body, time.
   API: const fx = VFX["toast-stack"](null, { container, items:[{t, title, body, icon, tone, app, time}], from, inset, top, theme, gap });
        fx.seek(t); fx.cards (the card elements, in items order)
   container: positioned element the stack lives in (default #stage); cards are as wide as it minus 2*inset.
   icon: a short glyph or inline SVG markup; tone: css colour of the icon tile. Times: design s. */
(function () {
  const { clamp, step } = VFX.util;
  VFX.css(
    "toast-stack",
    `.vfx-ts-c{position:absolute;box-sizing:border-box;font-family:-apple-system,"Helvetica Neue",Arial,sans-serif}
.vfx-ts-p{position:absolute;inset:0;border-radius:38px;-webkit-backdrop-filter:blur(30px) saturate(170%);backdrop-filter:blur(30px) saturate(170%)}
.vfx-ts-x{position:relative;display:flex;gap:26px;align-items:flex-start;padding:28px 30px}
.vfx-ts-light{color:#0f172a}.vfx-ts-light .vfx-ts-p{background:rgba(250,250,248,.86);box-shadow:0 1px 0 rgba(255,255,255,.7) inset,0 18px 50px rgba(15,23,42,.22)}
.vfx-ts-dark{color:#f8fafc}.vfx-ts-dark .vfx-ts-p{background:rgba(30,32,38,.78);box-shadow:0 1px 0 rgba(255,255,255,.08) inset,0 18px 50px rgba(0,0,0,.4)}
.vfx-ts-i{flex:none;width:78px;height:78px;border-radius:20px;display:flex;align-items:center;justify-content:center;color:#fff;font-size:40px;font-weight:700}
.vfx-ts-i svg{width:44px;height:44px}
.vfx-ts-m{flex:1;min-width:0}
.vfx-ts-h{display:flex;justify-content:space-between;font-size:26px;opacity:.6;margin:2px 0 6px;letter-spacing:.01em;text-transform:uppercase}
.vfx-ts-tt{font-size:34px;font-weight:700;letter-spacing:-.01em;line-height:1.2}
.vfx-ts-b{font-size:30px;line-height:1.3;opacity:.82;margin-top:4px}
.vfx-ts-dim{position:absolute;inset:0;border-radius:inherit;background:#000;pointer-events:none}`,
  );
  VFX.register("toast-stack", (_el, o = {}) => {
    const box = o.container || o.stage || document.getElementById("stage");
    const inset = o.inset ?? 40;
    const top = o.top ?? 120;
    const fromBottom = o.from === "bottom";
    const gap = o.gap ?? 26; // how far each older card peeks out
    const theme = o.theme === "dark" ? "vfx-ts-dark" : "vfx-ts-light";
    const W = box.offsetWidth;
    const H = box.offsetHeight;
    const items = (o.items || []).slice().sort((a, b) => a.t - b.t);
    const cards = items.map((it, i) => {
      const c = document.createElement("div");
      c.className = `vfx-ts-c ${theme}`;
      c.style.left = `${inset}px`;
      c.style.width = `${W - inset * 2}px`;
      c.style.zIndex = String(100 + i);
      c.innerHTML =
        `<div class="vfx-ts-p"><div class="vfx-ts-dim"></div></div><div class="vfx-ts-x"><div class="vfx-ts-i" style="background:${it.tone || "#0f172a"}">${it.icon ?? ""}</div>` +
        `<div class="vfx-ts-m"><div class="vfx-ts-h"><span>${it.app ?? ""}</span><span>${it.time ?? "now"}</span></div>` +
        `<div class="vfx-ts-tt">${it.title ?? ""}</div>${it.body ? `<div class="vfx-ts-b">${it.body}</div>` : ""}</div></div>`;
      box.appendChild(c);
      return c;
    });
    const hs = cards.map((c) => c.offsetHeight);
    cards.forEach((c, i) => {
      c.style.top = fromBottom ? `${H - top - hs[i]}px` : `${top}px`;
    });
    // only the plate scales (text under a changing scale re-rasters glyphs differently by seek order);
    // the content fades as the card sinks behind the newer one
    const plates = cards.map((c) => c.querySelector(".vfx-ts-p"));
    plates.forEach((p) => (p.style.transformOrigin = fromBottom ? "50% 0" : "50% 100%"));
    const conts = cards.map((c) => c.querySelector(".vfx-ts-x"));
    const dims = cards.map((c) => c.querySelector(".vfx-ts-dim"));
    return {
      cards,
      seek(t) {
        items.forEach((it, i) => {
          const c = cards[i];
          let d = 0;
          for (let j = i + 1; j < items.length; j++) d += clamp(step(t - items[j].t, 1.5, 0.8), 0, 1.05);
          const e = step(t - it.t, 1.55, 0.76);
          const off = (1 - e) * (top + hs[i] + 60); // enters from beyond the edge
          const sc = (1 - 0.055 * d) * (0.96 + 0.04 * Math.min(1, e));
          const y = (fromBottom ? 1 : -1) * off + (fromBottom ? -1 : 1) * gap * d;
          const op = clamp(e * 2.2) * clamp(3 - d); // max 3 visible: the 4th fades as it reaches depth 3
          c.style.opacity = op.toFixed(3);
          c.style.transform = `translateY(${y.toFixed(2)}px)`;
          plates[i].style.transform = `scale(${sc.toFixed(4)})`;
          conts[i].style.opacity = clamp(1 - d * 1.15).toFixed(3);
          dims[i].style.opacity = (0.07 * Math.min(d, 2.5)).toFixed(3);
        });
      },
    };
  });
})();
