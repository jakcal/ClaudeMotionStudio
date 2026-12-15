/* VFX camera-rig: the film's camera. One transform on a world container from keys [t, zoom, x, y]
   (x, y = world point to centre). Segments ease cubic in-out with the zoom interpolated in log space
   (a 1x -> 4x push feels even all the way). Optional music punches (+0.012 zoom per beat, +0.03 per
   bar after the drop, fast attack, exponential decay) and a subtle handheld drift (sub-degree roll).
   API: const cam = VFX["camera-rig"](world, { keys, W?, H?, bpm?, offset?, drop?, punch?, bar?, drift?, ease? })
        cam.seek(t); cam.at(t) -> { z, x, y, r } (the raw camera, before nothing else)
   world: the container that holds everything the camera sees (same size as the stage, inside it).
   keys: [[t, zoom, x, y], ...] sorted by t; zoom 1 = world at 1:1. Times in design s. */
(function () {
  const { seg, lerp, io, drift: noise } = VFX.util;
  VFX.register("camera-rig", (world, o = {}) => {
    const W = o.W ?? world.offsetWidth;
    const H = o.H ?? world.offsetHeight;
    const ks = (o.keys ?? [[0, 1, W / 2, H / 2]]).map((k) => [k[0], k[1] ?? 1, k[2] ?? W / 2, k[3] ?? H / 2]);
    const ease = o.ease ?? io;
    const beat = o.bpm ? 60 / o.bpm : 0;
    const off = o.offset ?? 0; // time of beat 0
    const drop = o.drop ?? null; // after this time, bars punch harder
    const pb = o.punch ?? 0.012; // per beat
    const pbar = o.bar ?? 0.03; // per bar after the drop
    const dr = o.drift ?? 0; // handheld amount: 1 = ~6 px sway and 0.15 deg roll at zoom 1
    world.style.transformOrigin = "0 0";
    // one punch shape: 25 ms attack, 140 ms decay
    const env = (dt) => (dt < 0 ? 0 : (1 - Math.exp(-dt / 0.025)) * Math.exp(-dt / 0.14));
    const punchAt = (t) => {
      if (!beat || t < off) return 0;
      const n = Math.floor((t - off) / beat);
      let p = 0;
      for (let i = Math.max(0, n - 2); i <= n; i++) {
        const tb = off + i * beat;
        const dt = t - tb;
        p += pb * env(dt);
        if (drop != null && tb >= drop - 1e-6 && i % 4 === Math.round((drop - off) / beat) % 4) p += pbar * env(dt);
      }
      return p;
    };
    const base = (t) => {
      if (t <= ks[0][0]) return ks[0];
      for (let i = 1; i < ks.length; i++) {
        if (t <= ks[i][0]) {
          const a = ks[i - 1];
          const b = ks[i];
          const e = ease(seg(t, a[0], b[0]));
          const z = Math.exp(lerp(Math.log(a[1]), Math.log(b[1]), e));
          // the centred point follows the zoom fraction so a push lands on its subject without a swing
          const k = Math.abs(b[1] - a[1]) > 1e-6 ? (z - a[1]) / (b[1] - a[1]) : e;
          return [t, z, lerp(a[2], b[2], k), lerp(a[3], b[3], k)];
        }
      }
      return ks[ks.length - 1];
    };
    const at = (t) => {
      const [, z0, x0, y0] = base(t);
      const z = z0 * (1 + punchAt(t));
      // drift is in screen px, so it is divided by the zoom (a 4x close-up does not shake 4x harder)
      const x = x0 + (dr * 6 * noise(t, 11, 0.9)) / z;
      const y = y0 + (dr * 6 * noise(t, 23, 0.8)) / z;
      const r = dr * 0.15 * noise(t, 37, 0.6);
      return { z, x, y, r };
    };
    return {
      at,
      seek(t) {
        const { z, x, y, r } = at(t);
        world.style.transform = `translate(${(W / 2).toFixed(2)}px,${(H / 2).toFixed(2)}px) rotate(${r.toFixed(4)}deg) scale(${z.toFixed(5)}) translate(${(-x).toFixed(2)}px,${(-y).toFixed(2)}px)`;
      },
    };
  });
})();
