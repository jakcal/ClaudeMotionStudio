/* VFX glass-card: frosted glass card over a coloured background: backdrop blur + saturate, a lit top edge
   (inner highlight), a soft deep shadow, a specular glow that slides with the tilt, a sheen band sweeping
   across at a time, a spring entrance and a gentle 3D tilt drift so it is never frozen.
   API: const fx = VFX["glass-card"](el, { t0, sheenAt, sheenDur, tilt, blur, tint, radius, rise, dark });
        fx.seek(t)
   el: the card itself (size, padding and content from the film; it needs something colourful behind it).
   The effect adds the glass look, a sheen layer and a specular layer inside el. Times: design s. */
(function () {
  const { clamp, seg, io, o5, step, drift } = VFX.util;
  VFX.css(
    "glass-card",
    `.vfx-gc{position:relative;isolation:isolate;will-change:transform,opacity;-webkit-backdrop-filter:blur(var(--vfx-gc-b)) saturate(180%);backdrop-filter:blur(var(--vfx-gc-b)) saturate(180%);
border:1.5px solid rgba(255,255,255,.38);box-shadow:inset 0 1.5px 0 rgba(255,255,255,.65),inset 0 -1px 0 rgba(255,255,255,.12),0 40px 90px -20px rgba(8,10,30,.45),0 12px 30px -10px rgba(8,10,30,.25)}
.vfx-gc-l{background:linear-gradient(140deg,rgba(255,255,255,.34),rgba(255,255,255,.12) 55%,rgba(255,255,255,.18))}
.vfx-gc-d{background:linear-gradient(140deg,rgba(30,32,48,.55),rgba(20,22,34,.38) 60%,rgba(30,32,48,.46));border-color:rgba(255,255,255,.18)}
.vfx-gc-clip{position:absolute;inset:0;border-radius:inherit;overflow:hidden;pointer-events:none;z-index:-1}
.vfx-gc-sh{position:absolute;top:-20%;left:0;height:140%;will-change:transform;background:linear-gradient(100deg,rgba(255,255,255,0) 0,rgba(255,255,255,.08) 30%,rgba(255,255,255,.42) 50%,rgba(255,255,255,.08) 70%,rgba(255,255,255,0) 100%)}
.vfx-gc-sp{position:absolute;left:0;top:0;border-radius:50%;will-change:transform;background:radial-gradient(circle,rgba(255,255,255,.38) 0,rgba(255,255,255,.12) 35%,rgba(255,255,255,0) 70%)}`,
  );
  VFX.register("glass-card", (el, o = {}) => {
    const t0 = o.t0 ?? 0;
    const sheenAt = o.sheenAt ?? t0 + 0.9;
    const sheenDur = o.sheenDur ?? 1.0;
    const tilt = o.tilt ?? 5; // degrees of idle drift
    const rise = o.rise ?? 80;
    el.classList.add("vfx-gc", o.dark ? "vfx-gc-d" : "vfx-gc-l");
    el.style.setProperty("--vfx-gc-b", `${o.blur ?? 28}px`);
    if (o.tint) el.style.background = o.tint;
    if (o.radius != null || !parseFloat(getComputedStyle(el).borderTopLeftRadius)) el.style.borderRadius = `${o.radius ?? 40}px`;
    const W = el.offsetWidth;
    const H = el.offsetHeight;
    const clip = document.createElement("div");
    clip.className = "vfx-gc-clip";
    const sp = document.createElement("div");
    sp.className = "vfx-gc-sp";
    const D = Math.max(W, H) * 1.1;
    sp.style.width = sp.style.height = `${D}px`;
    const sh = document.createElement("div");
    sh.className = "vfx-gc-sh";
    const SW = Math.max(W * 0.55, 220);
    sh.style.width = `${SW}px`;
    clip.appendChild(sp);
    clip.appendChild(sh);
    el.insertBefore(clip, el.firstChild);
    return {
      el,
      seek(t) {
        const e = step(t - t0, 1.25, 0.78);
        const a = clamp((t - t0) / 0.35);
        const rx0 = (1 - e) * 16;
        const rx = rx0 + drift(t, 1.3, 0.55) * tilt;
        const ry = drift(t, 4.7, 0.45) * tilt * 1.25;
        el.style.opacity = o5(a).toFixed(3);
        el.style.transform = `perspective(1800px) translateY(${((1 - e) * rise).toFixed(2)}px) rotateX(${rx.toFixed(3)}deg) rotateY(${ry.toFixed(3)}deg)`;
        // specular glow sits opposite the tilt, like a fixed light above-left
        sp.style.transform = `translate(${(-D * 0.45 - ry * W * 0.02).toFixed(2)}px,${(-D * 0.55 + rx * H * 0.02).toFixed(2)}px)`;
        const p = io(seg(t, sheenAt, sheenAt + sheenDur));
        const x = -SW * 1.1 + p * (W + SW * 2.2);
        sh.style.transform = `translateX(${x.toFixed(2)}px) skewX(-12deg)`;
        sh.style.opacity = p > 0 && p < 1 ? "1" : "0";
      },
    };
  });
})();
