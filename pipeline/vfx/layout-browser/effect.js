/* VFX layout-browser: a browser window (traffic lights, tabs, URL bar) or a laptop holding one, with an
   optional caption beside it (16:9: caption column left, window right; 1:1 / 4:5: window high, caption
   under it). Enters with a perspective tilt (rotateX ~30deg, lifted, smaller) that springs flat, then idles
   with a slow sway.
   API: const L = VFX["layout-browser"](stage, { W, H, url?, title?, tabs?, device?, caption?, t0?, accent? });
        L.slots.screen (page area under the URL bar), L.slots.caption (null when caption: false);
        L.device (the transformed element); L.seek(t) */
(function () {
  const { clamp, lerp, step, drift, el } = VFX.util;
  VFX.css(
    "layout-browser",
    `.vfx-br-root{position:absolute;inset:0;overflow:hidden}
.vfx-br-wrap{position:absolute}
.vfx-br-dev{position:absolute;left:0;top:0;transform-origin:50% 100%}
.vfx-br-win{position:relative;overflow:hidden;background:#fff;box-sizing:border-box}
.vfx-br-tabs{display:flex;align-items:flex-end;background:#e6e3dd;box-sizing:border-box;position:relative}
.vfx-br-lights{display:flex;align-self:center}
.vfx-br-lights i{display:block;border-radius:50%}
.vfx-br-tab{display:flex;align-items:center;white-space:nowrap;color:#77736b;box-sizing:border-box}
.vfx-br-tab.on{background:#f7f6f3;color:#1d1f23;font-weight:600}
.vfx-br-fav{flex:none}
.vfx-br-url{display:flex;align-items:center;background:#f7f6f3;box-sizing:border-box;border-bottom:1px solid #e4e1db}
.vfx-br-nav{display:flex;align-items:center;flex:none}
.vfx-br-chev{display:block;border-left:3px solid #9b978f;border-bottom:3px solid #9b978f;transform:rotate(45deg)}
.vfx-br-pill{flex:1;display:flex;align-items:center;background:#fff;color:#3a3d43;white-space:nowrap;overflow:hidden;box-sizing:border-box;box-shadow:inset 0 0 0 1px #e4e1db}
.vfx-br-lock{flex:none;position:relative;box-sizing:border-box}
.vfx-br-lock:before{content:"";position:absolute;left:18%;right:18%;bottom:58%;height:50%;border:2.5px solid #8b877f;border-bottom:0;border-radius:99px 99px 0 0}
.vfx-br-lock:after{content:"";position:absolute;left:0;right:0;bottom:0;height:58%;background:#8b877f;border-radius:3px}
.vfx-br-host{color:#1d1f23}
.vfx-br-av{flex:none;border-radius:50%}
.vfx-br-screen{position:relative;overflow:hidden}
.vfx-br-bezel{background:linear-gradient(180deg,#1f2124,#111214);box-sizing:border-box;position:relative;box-shadow:inset 0 0 0 2px rgba(255,255,255,.06)}
.vfx-br-cam{position:absolute;left:50%;border-radius:50%;background:#2c2e33;transform:translateX(-50%)}
.vfx-br-base{position:relative;margin:0 auto;background:linear-gradient(180deg,#d9d8d5,#b4b3b0 60%,#8f8e8b);box-sizing:border-box}
.vfx-br-notch{position:absolute;left:50%;top:0;transform:translateX(-50%);background:#a3a29f}
.vfx-br-cap{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center}`,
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
  const esc = (x) => String(x).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  VFX.register("layout-browser", (stage, o = {}) => {
    const W = o.W ?? stage.offsetWidth;
    const H = o.H ?? stage.offsetHeight;
    const z = safe(W, H);
    const s = z.s;
    const wide = W / H > 1.3;
    const laptop = o.device === "laptop";
    const withCap = o.caption ?? true;
    const t0 = o.t0 ?? 0;
    const accent = o.accent ?? "#ff6a2a";
    const url = o.url ?? "app.example.com/orders";
    const tabs = o.tabs ?? [o.title ?? "Orders", "Stock", "Reports"];

    // device box (stage px) and caption box
    const aw = W - z.l - z.r;
    const ah = H - z.t - z.b;
    let box;
    let capBox = null;
    if (withCap && wide) {
      const cw = Math.round(aw * 0.3);
      capBox = { x: z.l, y: z.t, w: cw, h: ah };
      box = { x: z.l + cw + 72 * s, y: z.t, w: aw - cw - 72 * s, h: ah };
    } else if (withCap) {
      const ch = Math.round(ah * 0.27);
      box = { x: z.l, y: z.t, w: aw, h: ah - ch - 40 * s };
      capBox = { x: z.l, y: z.t + box.h + 40 * s, w: aw, h: ch };
    } else box = { x: z.l, y: z.t, w: aw, h: ah };

    // chrome metrics
    const tabH = 72 * s;
    const urlH = 78 * s;
    const chromeH = tabH + urlH;
    const fs = 28 * s;
    const ar = o.aspect ?? 1.6; // page area width / height
    // laptop parts
    const bzS = 20 * s; // bezel side / top
    const bzB = 34 * s; // chin
    const baseH = 30 * s;
    const baseX = 1.12; // base width / screen width
    let winW;
    if (laptop) {
      // total w = (winW + 2 bzS) * baseX ; total h = bzS + chromeH + winW/ar + bzB + baseH
      winW = Math.min(box.w / baseX - 2 * bzS, (box.h - bzS - chromeH - bzB - baseH) * ar);
    } else winW = Math.min(box.w, (box.h - chromeH) * ar);
    const pageH = winW / ar;
    const winH = chromeH + pageH;
    const devW = laptop ? (winW + 2 * bzS) * baseX : winW;
    const devH = laptop ? bzS + winH + bzB + baseH : winH;

    const root = el("div", "vfx-br-root", stage);
    const ground = o.ground ?? "rgba(128,128,128,.004)";
    root.style.backgroundImage = `linear-gradient(${ground},${ground})`;
    const wrap = el("div", "vfx-br-wrap", root);
    // device sits centred in its box (caption side: hugs the caption)
    const dx = box.x + (capBox && wide ? box.w - devW : (box.w - devW) / 2);
    const dy = box.y + (box.h - devH) / 2;
    Object.assign(wrap.style, { left: px(dx), top: px(dy), width: px(devW), height: px(devH), perspective: px(2400 * s) });
    const dev = el("div", "vfx-br-dev", wrap);
    Object.assign(dev.style, { width: px(devW), height: px(devH) });

    let host = dev;
    if (laptop) {
      const bez = el("div", "vfx-br-bezel", dev);
      Object.assign(bez.style, { width: px(winW + 2 * bzS), padding: `${px(bzS)} ${px(bzS)} ${px(bzB)}`, margin: "0 auto", borderRadius: `${px(30 * s)} ${px(30 * s)} ${px(8 * s)} ${px(8 * s)}` });
      const cam = el("div", "vfx-br-cam", bez);
      Object.assign(cam.style, { top: px(bzS * 0.3), width: px(bzS * 0.4), height: px(bzS * 0.4) });
      host = bez;
    }
    const win = el("div", "vfx-br-win", host);
    Object.assign(win.style, { width: px(winW), height: px(winH), borderRadius: px((laptop ? 8 : 22) * s) });
    if (!laptop) win.style.boxShadow = `0 0 0 ${px(1.5 * s)} rgba(20,22,26,.12),0 ${px(50 * s)} ${px(110 * s)} ${px(-30 * s)} rgba(15,17,25,.45),0 ${px(14 * s)} ${px(30 * s)} ${px(-10 * s)} rgba(15,17,25,.2)`;
    if (laptop) {
      const base = el("div", "vfx-br-base", dev);
      Object.assign(base.style, { width: px(devW), height: px(baseH), borderRadius: `${px(4 * s)} ${px(4 * s)} ${px(baseH * 0.9)} ${px(baseH * 0.9)}`, boxShadow: `0 ${px(36 * s)} ${px(60 * s)} ${px(-20 * s)} rgba(15,17,25,.5)` });
      const notch = el("div", "vfx-br-notch", base);
      Object.assign(notch.style, { width: px(devW * 0.16), height: px(baseH * 0.32), borderRadius: `0 0 ${px(10 * s)} ${px(10 * s)}` });
    }

    // tab strip
    const tb = el("div", "vfx-br-tabs", win);
    Object.assign(tb.style, { height: px(tabH), paddingLeft: px(26 * s), fontSize: px(fs) });
    const lights = el("div", "vfx-br-lights", tb);
    lights.style.gap = px(12 * s);
    lights.style.marginRight = px(28 * s);
    ["#ff5f57", "#febc2e", "#28c840"].forEach((c) => {
      const i = el("i", "", lights);
      Object.assign(i.style, { width: px(20 * s), height: px(20 * s), background: c });
    });
    tabs.forEach((name, i) => {
      const tab = el("div", `vfx-br-tab${i === 0 ? " on" : ""}`, tb);
      Object.assign(tab.style, { height: px(tabH - 14 * s), padding: `0 ${px(26 * s)}`, borderRadius: `${px(16 * s)} ${px(16 * s)} 0 0`, gap: px(14 * s), maxWidth: px(i === 0 ? 360 * s : 230 * s) });
      const f = el("i", "vfx-br-fav", tab);
      Object.assign(f.style, { width: px(22 * s), height: px(22 * s), borderRadius: px(6 * s), background: i === 0 ? accent : "#bdb9b1", display: "block" });
      el("span", "", tab, esc(name));
    });
    // url row
    const ur = el("div", "vfx-br-url", win);
    Object.assign(ur.style, { height: px(urlH), padding: `0 ${px(24 * s)}`, gap: px(22 * s), fontSize: px(fs) });
    const nav = el("div", "vfx-br-nav", ur);
    nav.style.gap = px(26 * s);
    [0, 1].forEach((k) => {
      const c = el("i", "vfx-br-chev", nav);
      Object.assign(c.style, { width: px(14 * s), height: px(14 * s), transform: `rotate(${k ? 225 : 45}deg)`, opacity: k ? 0.45 : 1 });
    });
    const pill = el("div", "vfx-br-pill", ur);
    Object.assign(pill.style, { height: px(urlH - 22 * s), borderRadius: px(99), padding: `0 ${px(24 * s)}`, gap: px(14 * s) });
    const lock = el("i", "vfx-br-lock", pill);
    Object.assign(lock.style, { width: px(18 * s), height: px(24 * s), display: "block" });
    const slash = url.indexOf("/");
    const hostName = slash < 0 ? url : url.slice(0, slash);
    const path = slash < 0 ? "" : url.slice(slash);
    el("span", "", pill, `<span class="vfx-br-host">${esc(hostName)}</span>${esc(path)}`);
    const av = el("i", "vfx-br-av", ur);
    Object.assign(av.style, { width: px(40 * s), height: px(40 * s), background: `linear-gradient(135deg,${accent},#ffc49e)`, display: "block" });
    // page
    const screen = el("div", "vfx-br-screen", win);
    screen.style.height = px(pageH);

    let caption = null;
    if (capBox) {
      caption = el("div", "vfx-br-cap", root);
      Object.assign(caption.style, { left: px(capBox.x), top: px(capBox.y), width: px(capBox.w), height: px(capBox.h), justifyContent: wide ? "center" : "flex-start" });
    }

    return {
      root,
      device: dev,
      slots: { screen, caption },
      seek(t) {
        root.style.backgroundPosition = `${Math.round(t * 1000) % 7}px 0`; // full repaint: frames independent of seek order
        const idle = t - t0;
        const p = step(t - t0, 1.05, 0.8);
        const k = clamp(p);
        const rx = (1 - p) * 34 + drift(idle, 3, 0.45) * 1.1 * k;
        const ry = (1 - k) * (wide && capBox ? -10 : 0) + drift(idle, 5, 0.4) * 2.2 * k;
        const ty = (1 - p) * 220 * s + drift(idle, 7, 0.5) * 6 * s;
        const sc = lerp(0.86, 1, p);
        dev.style.transform = `translateY(${ty.toFixed(1)}px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) scale(${sc.toFixed(4)})`;
        dev.style.opacity = clamp(p * 2.4).toFixed(3);
        if (caption) {
          const pc = step(t - t0 - 0.3, 1.8, 0.8);
          caption.style.transform = `translateY(${((1 - pc) * 60 * s).toFixed(1)}px)`;
          caption.style.opacity = clamp(pc * 1.6).toFixed(3);
        }
      },
    };
  });
})();
