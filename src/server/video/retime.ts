// Re-time a film to its real voice, in code (no agent). Pure helpers + the ffmpeg measurements.
// Line boundaries come from the pauses in the voice; the film's WARP (output s -> design s) is then
// re-mapped so each scene starts in the pause before its line, and the cues follow their scenes.
import { spawnEnv } from "./bin";
import type { Spec } from "./timeline";

export type Pause = { start: number; end: number };
export type Speech = { dur: number; start: number; end: number; pauses: Pause[] };

const r3 = (x: number) => Math.round(x * 1000) / 1000;

async function run(args: string[]) {
  const p = Bun.spawn(args, { env: spawnEnv(), stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
}

export async function duration(file: string): Promise<number> {
  const r = await run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  const d = Number(r.out.trim());
  if (!(d > 0)) throw new Error(`ffprobe could not read ${file}: ${r.err.slice(0, 200)}`);
  return d;
}

// Speech span and the pauses inside it (silences touching the start or the end are not pauses).
export async function measure(file: string, noise = -35, d = 0.15): Promise<Speech> {
  const dur = await duration(file);
  const r = await run(["ffmpeg", "-hide_banner", "-i", file, "-af", `silencedetect=noise=${noise}dB:d=${d}`, "-f", "null", "-"]);
  const sil: Pause[] = [];
  for (const m of r.err.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    const t = Math.max(0, Number(m[2]));
    if (m[1] === "start") sil.push({ start: t, end: dur });
    else if (sil.length) sil[sil.length - 1]!.end = t;
  }
  return speechOf(dur, sil);
}


export function speechOf(dur: number, sil: Pause[]): Speech {
  let start = 0;
  let end = dur;
  const pauses = [...sil];
  if (pauses.length && pauses[0]!.start <= 0.05) start = pauses.shift()!.end;
  if (pauses.length && pauses[pauses.length - 1]!.end >= dur - 0.1) end = pauses.pop()!.start;
  return { dur, start, end, pauses: pauses.filter((p) => p.start > start && p.end < end) };
}

// Spoken text without ElevenLabs audio tags ([excited], [warm] ...).
export const spoken = (line: string) => line.replace(/\[[^\]\n]{1,40}\]/g, "").replace(/\s+/g, " ").trim();
// Expected relative length of a line: letters and digits.
const weight = (line: string) => Math.max(1, (spoken(line).match(/[\p{L}\p{N}]/gu) ?? []).length);

// Pick the n-1 pauses that split the speech into the n lines: long pauses, line lengths close to the
// lengths their text predicts (a comma inside a long line is a pause too, so "the longest" is not enough).
export function pickPauses(s: Speech, lines: string[]): Pause[] | null {
  const n = lines.length;
  const k = n - 1;
  const P = s.pauses;
  if (k === 0) return [];
  if (P.length < k) return null;
  const w = lines.map(weight);
  const total = w.reduce((a, b) => a + b, 0);
  const L = s.end - s.start;
  const exp = w.map((x) => (L * x) / total);
  const A = 0.35; // cost of a line 2.7x off its expected length = 0.35 s of pause
  const lineCost = (i: number, from: number, to: number) => {
    const d = to - from;
    return d <= 0.05 ? Infinity : A * Math.abs(Math.log(d / exp[i]!));
  };
  // best[b][j]: boundary b (0-based) at pause j
  const best: number[][] = [];
  const from: number[][] = [];
  for (let b = 0; b < k; b++) {
    best.push(new Array(P.length).fill(Infinity));
    from.push(new Array(P.length).fill(-1));
    for (let j = b; j <= P.length - (k - b); j++) {
      const gain = P[j]!.end - P[j]!.start;
      if (b === 0) {
        best[b]![j] = lineCost(0, s.start, P[j]!.start) - gain;
        continue;
      }
      for (let q = b - 1; q < j; q++) {
        const c = best[b - 1]![q]! + lineCost(b, P[q]!.end, P[j]!.start) - gain;
        if (c < best[b]![j]!) {
          best[b]![j] = c;
          from[b]![j] = q;
        }
      }
    }
  }
  let bj = -1;
  let bc = Infinity;
  for (let j = 0; j < P.length; j++) {
    const c = best[k - 1]![j]! + lineCost(n - 1, P[j]!.end, s.end);
    if (c < bc) {
      bc = c;
      bj = j;
    }
  }
  if (bj < 0 || !Number.isFinite(bc)) return null;
  const out: Pause[] = [];
  for (let b = k - 1, j = bj; b >= 0; j = from[b]![j]!, b--) out.unshift(P[j]!);
  return out;
}

// null = every line's length is plausible for its text; else why not (a missed or extra split).
export function lineFit(s: Speech, picked: Pause[], lines: string[]): string | null {
  const w = lines.map(weight);
  const total = w.reduce((a, b) => a + b, 0);
  const spans = lineSpans(s, picked);
  const L = s.end - s.start;
  for (let i = 0; i < lines.length; i++) {
    const r = (spans[i]!.end - spans[i]!.start) / ((L * w[i]!) / total);
    if (r < 0.3 || r > 3.5) return `line ${i + 1} is ${r3(spans[i]!.end - spans[i]!.start)} s in the voice, far from its text length: the pauses don't match the lines`;
  }
  return null;
}

// Line spans in output seconds: line i from the end of pause i-1 to the start of pause i.
export function lineSpans(s: Speech, picked: Pause[]) {
  const starts = [s.start, ...picked.map((p) => p.end)];
  const ends = [...picked.map((p) => p.start), s.end];
  return starts.map((a, i) => ({ start: a, end: ends[i]! }));
}

// WARP: output -> design, piecewise linear, flat after the last point (as the films' warp()).
export function warpAt(W: [number, number][], t: number) {
  for (let i = 1; i < W.length; i++) {
    const [a, x] = W[i - 1]!;
    const [b, y] = W[i]!;
    if (t <= b) return b > a ? x + ((y - x) * Math.min(1, Math.max(0, (t - a) / (b - a)))) : y;
  }
  return W[W.length - 1]![1];
}

// First output time where the design reaches y (null = past the end of the WARP).
export function inverseWarp(W: [number, number][], y: number): number | null {
  if (y <= W[0]![1]) return W[0]![0];
  for (let i = 1; i < W.length; i++) {
    const [a, x] = W[i - 1]!;
    const [b, z] = W[i]!;
    if (y <= z) return z > x ? a + ((b - a) * (y - x)) / (z - x) : a;
  }
  return null;
}

// Monotone piecewise-linear map through the knots, slope 1 outside them.
export function knotMap(K: [number, number][]) {
  return (x: number) => {
    if (x <= K[0]![0]) return K[0]![1] + (x - K[0]![0]);
    for (let i = 1; i < K.length; i++) {
      const [a, p] = K[i - 1]!;
      const [b, q] = K[i]!;
      if (x <= b) return p + ((q - p) * (x - a)) / (b - a);
    }
    const [a, p] = K[K.length - 1]!;
    return p + (x - a);
  };
}

export type Retime = { spec: Spec; knots: [number, number][]; spans: { start: number; end: number }[]; note: string };

// New SPEC for the voice. n = spoken lines; SPEC.lines = n scene starts (+ an optional end marker).
// oldSpeechEnd: where the voice the film was timed to stopped talking (old output s), when known.
// Cue times are design seconds (the renderer maps them through WARP): they stay as they are and follow their scenes.
export function retimeSpec(spec: Spec, n: number, s: Speech, picked: Pause[], oldSpeechEnd: number | null): Retime {
  const lines = spec.lines as number[];
  const W = spec.WARP;
  const oldT = spec.T;
  const oldStarts = lines.slice(0, n).map((y) => inverseWarp(W, y));
  if (oldStarts.some((x) => x == null)) throw new Error("a scene starts after the end of the WARP");
  const lastOut = W[W.length - 1]![0];
  const oldEnd = lines.length > n ? (inverseWarp(W, lines[n]!) ?? lastOut) : lastOut;
  // scene i starts in the middle of the pause before its line (the films the agent timed do the same)
  const newStarts = picked.map((p) => (p.start + p.end) / 2);
  const lastSpeech = s.end - (newStarts.at(-1) ?? 0);
  let newEnd: number;
  let note: string;
  if (oldSpeechEnd != null && oldSpeechEnd > oldStarts[n - 1]! && oldSpeechEnd <= oldEnd + 0.01) {
    newEnd = s.end + (oldEnd - oldSpeechEnd); // keep the end card's hold after the voice
    note = `end hold ${r3(oldEnd - oldSpeechEnd)} s kept`;
  } else {
    // not timed to a voice yet: the last scene keeps its length, between 0.6 s and 2.5 s after the voice
    const oldLast = oldEnd - oldStarts[n - 1]!;
    newEnd = (newStarts.at(-1) ?? 0) + Math.min(lastSpeech + 2.5, Math.max(lastSpeech + 0.6, oldLast));
    note = `end hold ${r3(newEnd - s.end)} s`;
  }
  const knots: [number, number][] = [[0, 0]];
  for (let i = 1; i < n; i++) knots.push([oldStarts[i]!, newStarts[i - 1]!]);
  knots.push([oldEnd, newEnd]);
  const tail = Math.max(0, oldT - oldEnd);
  let newT = Math.max(newEnd + Math.max(tail, oldT > oldEnd ? 0.05 : 0), s.dur);
  if (oldT > oldEnd + 1e-6) knots.push([oldT, newT]);
  for (let i = 1; i < knots.length; i++) {
    if (!(knots[i]![0] > knots[i - 1]![0] + 1e-6)) throw new Error(`scene ${i + 1} does not start after scene ${i} in the current WARP`);
    if (!(knots[i]![1] > knots[i - 1]![1] + 1e-6)) throw new Error(`line ${i + 1} does not start after line ${i} in the voice`);
  }
  const f = knotMap(knots);
  newT = r3(newT);
  const WARP = W.map(([x, y]) => [Math.min(newT, r3(f(x))), y] as [number, number]);
  WARP[0]![0] = 0;
  return { spec: { ...spec, T: newT, WARP }, knots, spans: lineSpans(s, picked), note };
}

const ts = (s: number) => {
  const ms = Math.max(0, Math.round(s * 1000));
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

// Same format as the agent's .srt: numbered blocks, the first starting at 0.
export function srt(lines: string[], spans: { start: number; end: number }[]) {
  return `${lines.map((l, i) => `${i + 1}\n${ts(i === 0 ? 0 : spans[i]!.start)} --> ${ts(spans[i]!.end)}\n${spoken(l)}\n`).join("\n")}`;
}
