// Film audio: music from DROP_SONG - DROP_FILM with fades, voice, music ducked ~9 dB under the voice,
// SFX from SPEC.cues (design time, mapped through WARP): synthesized kinds, or recorded library sounds
// ("sfx:<id>", pipeline/render/sfx.ts) placed so their peak lands on the cue time; two-pass loudnorm to -14 LUFS / TP -1.3.
// A line-by-line port of the audio.py every film carried (numpy). Same math in the same order;
// the one difference: whoosh noise comes from a seeded xorshift PRNG (numpy's PCG64 stream is not reproduced).
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { bin, CUE_KINDS, warpOut, type Film } from "./film";
import { decode, findSfx, isLibraryCue, measureSfx, SFX_PREFIX } from "./sfx";

export const SR = 48000;
const f32 = Math.fround;

async function run(args: string[], opts: { stdout?: boolean; stderr?: boolean } = {}) {
  const p = Bun.spawn([bin("ffmpeg"), ...args], { stdout: opts.stdout ? "pipe" : "ignore", stderr: "pipe" });
  const [out, err, code] = await Promise.all([opts.stdout ? new Response(p.stdout).arrayBuffer() : Promise.resolve(new ArrayBuffer(0)), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
}

// Decoded stereo 48 kHz float32, interleaved (same ffmpeg call as audio.py load()).
async function load(path: string, start: number, dur: number) {
  const r = await run(["-v", "quiet", "-ss", String(start), "-t", String(dur), "-i", path, "-ac", "2", "-ar", String(SR), "-f", "f32le", "-"], { stdout: true });
  if (r.code !== 0) throw new Error(`ffmpeg could not read ${path}`);
  return new Float32Array(r.out.slice(0, r.out.byteLength - (r.out.byteLength % 8)));
}

// numpy.linspace(a, b, num): i * step + start, last = stop
function linspace(a: number, b: number, num: number) {
  const y = new Float64Array(num);
  if (num === 1) {
    y[0] = a;
    return y;
  }
  const step = (b - a) / (num - 1);
  for (let i = 0; i < num; i++) y[i] = i * step + a;
  if (num > 1) y[num - 1] = b;
  return y;
}

// numpy.convolve(x, ones(k)/k, "same"): mean over [i - k//2, i + k - 1 - k//2], zeros outside
function boxSame(x: ArrayLike<number>, k: number) {
  const n = x.length;
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i]! + x[i]!;
  const out = new Float64Array(n);
  const left = Math.floor(k / 2);
  const right = k - 1 - left;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - left);
    const b = Math.min(n - 1, i + right);
    out[i] = (pre[b + 1]! - pre[a]!) / k;
  }
  return out;
}

// seeded normal noise: xorshift128+ -> Box-Muller (seed 7, as audio.py's default_rng(7))
function rng(seed: number) {
  let s0 = BigInt(seed) ^ 0x9e3779b97f4a7c15n;
  let s1 = (BigInt(seed) * 0xbf58476d1ce4e5b9n + 0x94d049bb133111ebn) & 0xffffffffffffffffn;
  const M = 0xffffffffffffffffn;
  const next = () => {
    let x = s0;
    const y = s1;
    s0 = y;
    x ^= (x << 23n) & M;
    s1 = x ^ y ^ (x >> 17n) ^ (y >> 26n);
    return Number(((s1 + y) & M) >> 11n) / 2 ** 53;
  };
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const v = spare;
      spare = null;
      return v;
    }
    let u = 0;
    while (u === 0) u = next();
    const v = next();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
}

const tt = (d: number) => {
  const len = Math.trunc(d * SR);
  const x = new Float64Array(len);
  for (let i = 0; i < len; i++) x[i] = i / SR;
  return x;
};

function chirp(f0: number, f1: number, d: number, decay: number) {
  const x = tt(d);
  const f = linspace(f0, f1, x.length);
  const out = new Float64Array(x.length);
  let cum = 0;
  for (let i = 0; i < x.length; i++) {
    cum += f[i]!;
    out[i] = Math.sin((2 * Math.PI * cum) / SR) * Math.exp(-x[i]! * decay);
  }
  return out;
}

export function makeSfx(seed = 7) {
  const normal = rng(seed);
  const pop = (f0 = 500, f1 = 1100, d = 0.09) => chirp(f0, f1, d, 38);
  const thump = (d = 0.45) => chirp(140, 42, d, 7);
  const tick = (d = 0.025) => {
    const x = tt(d);
    return x.map((v) => Math.sin(2 * Math.PI * 2200 * v) * Math.exp(-v * 260));
  };
  const whoosh = (d = 0.4, rise = true) => {
    const x = tt(d);
    const M = x.length;
    const w = new Float64Array(M);
    if (rise) {
      const l = linspace(0, 1, M);
      for (let i = 0; i < M; i++) w[i] = l[i]! ** 2;
    } else if (M === 1) w[0] = 1;
    else for (let i = 0; i < M; i++) w[i] = 0.5 + 0.5 * Math.cos((Math.PI * (1 - M + 2 * i)) / (M - 1)); // numpy.hanning
    const noise = new Float64Array(M);
    for (let i = 0; i < M; i++) noise[i] = normal();
    const dark = boxSame(noise, 40); // darker
    for (let i = 0; i < M; i++) dark[i] = dark[i]! * w[i]! * 3;
    return dark;
  };
  return {
    whoosh: () => whoosh(0.3, false),
    rise: () => whoosh(0.28, true),
    pop: (args: number[]) => (pop as (...a: number[]) => Float64Array)(...(args.length ? args : [500, 1100])),
    tick: () => tick(),
    thump: () => thump(),
  };
}

export async function mixAudio(film: Film, log = console.log) {
  const A = film.audio;
  const T = A.T;
  const n = Math.trunc(T * SR);
  const L = new Float32Array(n);
  const R = new Float32Array(n);

  // music from DROP_SONG - DROP_FILM, 0.15 s fade in, 0.9 s fade out (power 1.5)
  const mAll = await load(resolve(film.dir, "assets/music.mp3"), A.dropSong - A.dropFilm, T);
  const mlen = Math.min(n, mAll.length / 2);
  const m = mAll.subarray(0, mlen * 2);
  const fadeIn = Math.trunc(0.15 * SR);
  const fadeOut = Math.trunc(0.9 * SR);
  const fi = linspace(0, 1, fadeIn);
  for (let i = 0; i < Math.min(fadeIn, mlen); i++) {
    m[2 * i] = f32(m[2 * i]! * fi[i]!);
    m[2 * i + 1] = f32(m[2 * i + 1]! * fi[i]!);
  }
  const fo = linspace(1, 0, fadeOut);
  const fl = Math.min(fadeOut, mlen);
  for (let j = 0; j < fl; j++) {
    const i = mlen - fl + j;
    const g = fo[fadeOut - fl + j]! ** 1.5;
    m[2 * i] = f32(m[2 * i]! * g);
    m[2 * i + 1] = f32(m[2 * i + 1]! * g);
  }

  // voice, padded to the film; its envelope (0.25 s mean, normalised to 15% of its peak) ducks the music
  const vAll = await load(resolve(film.dir, "assets/vo.mp3"), 0, T);
  const vlen = Math.min(n, vAll.length / 2);
  const env0 = new Float32Array(n);
  for (let i = 0; i < vlen; i++) env0[i] = f32(f32(Math.abs(vAll[2 * i]!) + Math.abs(vAll[2 * i + 1]!)) / 2);
  const env = boxSame(env0, Math.trunc(0.25 * SR));
  let max = 0;
  for (let i = 0; i < n; i++) if (env[i]! > max) max = env[i]!;
  const lvl = f32(A.musicLevel);
  const vg = f32(A.voiceGain);
  for (let i = 0; i < n; i++) {
    const e = Math.min(1, Math.max(0, env[i]! / (max * 0.15)));
    const duck = 1 - A.duck * e; // ~ -9 dB under the voice
    if (i < mlen) {
      L[i] = f32(L[i]! + f32(m[2 * i]! * lvl) * duck);
      R[i] = f32(R[i]! + f32(m[2 * i + 1]! * lvl) * duck);
    }
  }
  for (let i = 0; i < n; i++) {
    const vl = i < vlen ? vAll[2 * i]! : 0;
    const vr = i < vlen ? vAll[2 * i + 1]! : 0;
    L[i] = f32(L[i]! + f32(vl * vg));
    R[i] = f32(R[i]! + f32(vr * vg));
  }

  // SFX: cue = [kind, design s, gain, ...args]
  const sfx = makeSfx(7);
  const lib = new Map<string, { x: Float32Array; peak: number }>();
  for (const c of A.cues) {
    const [kind, at0, g] = c;
    if (isLibraryCue(kind)) {
      // recorded sound: stereo, its peak on the cue time (never touches the synth noise stream)
      const id = kind.slice(SFX_PREFIX.length);
      let s = lib.get(id);
      if (!s) {
        const f = findSfx(id, film.dir);
        if (!f) throw new Error(`unknown library sound "${kind}" (bun scripts/video/ledger.ts sfx lists them)`);
        s = { x: await decode(f.file, SR), peak: f.peak ?? (await measureSfx(f.file, SR)).peak };
        lib.set(id, s);
      }
      const i = Math.trunc((warpOut(A.WARP, at0) - s.peak) * SR);
      const len = s.x.length / 2;
      const j = Math.min(n, i + len);
      for (let k = Math.max(0, i); k < j; k++) {
        L[k] = f32(L[k]! + s.x[2 * (k - i)]! * g);
        R[k] = f32(R[k]! + s.x[2 * (k - i) + 1]! * g);
      }
      continue;
    }
    const args = c.slice(3) as number[];
    if (!(CUE_KINDS as readonly string[]).includes(kind)) throw new Error(`unknown sound "${kind}" (kinds: ${CUE_KINDS.join(", ")}, or sfx:<library id>)`);
    const sig = kind === "pop" ? sfx.pop(args) : sfx[kind as Exclude<(typeof CUE_KINDS)[number], "pop">]();
    const at = warpOut(A.WARP, at0);
    const i = Math.trunc(at * SR);
    const j = Math.min(n, i + sig.length);
    for (let k = Math.max(0, i); k < j; k++) {
      const v = sig[k - i]! * g;
      L[k] = f32(L[k]! + v);
      R[k] = f32(R[k]! + v);
    }
  }

  const out = resolve(film.dir, "out");
  mkdirSync(out, { recursive: true });
  const raw = resolve(out, "raw.f32");
  const inter = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    inter[2 * i] = L[i]!;
    inter[2 * i + 1] = R[i]!;
  }
  writeFileSync(raw, new Uint8Array(inter.buffer));
  try {
    const src = ["-f", "f32le", "-ar", String(SR), "-ac", "2", "-i", raw];
    const p1 = (await run(["-hide_banner", ...src, "-af", "loudnorm=I=-14:TP=-1.3:LRA=11:print_format=json", "-f", "null", "-"])).err;
    const st = JSON.parse(p1.slice(p1.lastIndexOf("{"), p1.lastIndexOf("}") + 1)) as Record<string, string>;
    const af =
      `loudnorm=I=-14:TP=-1.3:LRA=11:measured_I=${st.input_i}:measured_TP=${st.input_tp}:` +
      `measured_LRA=${st.input_lra}:measured_thresh=${st.input_thresh}:offset=${st.target_offset}:linear=true`;
    const p2 = await run(["-v", "error", "-y", ...src, "-af", af, "-ar", String(SR), resolve(out, "audio.wav")]);
    if (p2.code !== 0) throw new Error(`loudnorm failed: ${p2.err.trim().slice(-300)}`);
    log(`audio -> ${resolve(out, "audio.wav")} | input ${st.input_i} LUFS`);
  } finally {
    if (!process.env.KEEP_RAW) rmSync(raw, { force: true }); // KEEP_RAW=1: keep the pre-loudnorm mix (parity tests)
  }
}

