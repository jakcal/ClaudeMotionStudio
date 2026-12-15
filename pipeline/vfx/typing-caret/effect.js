/* VFX typing-caret: text typed into an element with a human per-key rhythm (seeded jitter, longer
   pauses after spaces and punctuation), a caret that stays solid while typing and blinks only when idle,
   an optional typo that is deleted and fixed, and an optional delete-everything-and-retype.
   API: const fx = VFX["typing-caret"](el, { text, t0, cps, seed, caretColor, typo, retype, placeholder, caretOff });
        fx.seek(t); fx.keyTimes (design s of every keystroke, backspaces included: one sfx:key each);
        fx.done (time of the last keystroke); fx.textAt(t) (the string shown at t)
   el: an inline or block text element (font, size and colour come from the film's CSS). Times: design s. */
(function () {
  const { clamp, prng } = VFX.util;
  VFX.css(
    "typing-caret",
    `.vfx-tc-t{white-space:pre-wrap}
.vfx-tc-ph{position:absolute;left:0;top:0;white-space:pre;opacity:.42;pointer-events:none}
.vfx-tc-w{position:relative;display:inline}
.vfx-tc-c{display:inline-block;width:max(3px,.075em);height:1.08em;margin-left:.04em;margin-right:-.11em;vertical-align:-.17em;border-radius:2px;will-change:opacity}`,
  );
  VFX.register("typing-caret", (el, o = {}) => {
    const text = String(o.text ?? el.textContent);
    const t0 = o.t0 ?? 0;
    const cps = o.cps ?? 14;
    const rnd = prng(o.seed ?? 11);
    const base = 1 / cps;
    const ev = []; // [{t, s}]
    let t = t0;
    let s = "";
    const gapFor = (c) => {
      let g = base * (0.55 + 0.9 * rnd());
      if (c === " ") g += base * 0.5 * rnd();
      if (/[,.;:!?]/.test(c)) g += base * 1.6;
      if (rnd() < 0.08) g += base * 1.8; // the odd hesitation
      return g;
    };
    const type = (str) => {
      for (const c of str) {
        s += c;
        ev.push({ t, s });
        t += gapFor(c);
      }
    };
    const back = (n, speed = 0.55) => {
      for (let i = 0; i < n && s.length; i++) {
        s = s.slice(0, -1);
        ev.push({ t, s });
        t += base * speed * (0.8 + 0.4 * rnd());
      }
    };
    const typo = o.typo; // {at: index in text, wrong: "chars typed by mistake"}
    if (typo && typo.at >= 0 && typo.at <= text.length) {
      type(text.slice(0, typo.at));
      type(typo.wrong);
      t += 0.32; // notices the mistake
      back(typo.wrong.length);
      t += 0.12;
      type(text.slice(typo.at));
    } else type(text);
    if (o.retype && o.retype.text != null) {
      t = Math.max(t, o.retype.at ?? t + 0.8);
      // backspace held: accelerates
      const n = s.length;
      for (let i = 0; i < n; i++) {
        s = s.slice(0, -1);
        ev.push({ t, s });
        t += base * clamp(0.7 - i * 0.05, 0.22, 0.7);
      }
      t += 0.22;
      type(String(o.retype.text));
    }
    const keyTimes = ev.map((e) => +e.t.toFixed(4));
    const done = ev.length ? ev[ev.length - 1].t : t0;

    el.textContent = "";
    const wrap = document.createElement("span");
    wrap.className = "vfx-tc-w";
    const tx = document.createElement("span");
    tx.className = "vfx-tc-t";
    const caret = document.createElement("span");
    caret.className = "vfx-tc-c";
    caret.style.background = o.caretColor ?? "currentColor";
    let ph = null;
    if (o.placeholder) {
      ph = document.createElement("span");
      ph.className = "vfx-tc-ph";
      ph.textContent = o.placeholder;
      wrap.appendChild(ph);
    }
    wrap.appendChild(tx);
    wrap.appendChild(caret);
    el.appendChild(wrap);

    const idx = (t) => {
      let lo = -1;
      for (let i = 0; i < ev.length; i++) {
        if (ev[i].t <= t) lo = i;
        else break;
      }
      return lo;
    };
    const textAt = (t) => {
      const i = idx(t);
      return i < 0 ? "" : ev[i].s;
    };
    return {
      el,
      keyTimes,
      done,
      textAt,
      seek(t) {
        const i = idx(t);
        const str = i < 0 ? "" : ev[i].s;
        if (tx.textContent !== str) tx.textContent = str;
        if (ph) ph.style.visibility = str ? "hidden" : "inherit";
        // solid while keys are flowing, then a soft blink (1.05 s period) from t alone
        const last = i < 0 ? t0 - 10 : ev[i].t;
        const next = i + 1 < ev.length ? ev[i + 1].t : Infinity;
        const typing = t - last < 0.5 || (next - last < 0.6 && i >= 0);
        let a = 1;
        if (!typing) {
          const ph2 = (((t - last - 0.5) / 1.05) % 1 + 1) % 1;
          a = clamp(0.5 + 2.4 * Math.cos(ph2 * 2 * Math.PI));
        }
        if (o.caretOff != null) a *= 1 - clamp((t - o.caretOff) / 0.15);
        caret.style.opacity = a.toFixed(3);
      },
    };
  });
})();
