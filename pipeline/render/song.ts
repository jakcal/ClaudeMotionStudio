// Song analysis (port of the motion-design engine's analyze_song.py): BPM estimate from onset
// autocorrelation, then a 1-second energy profile (full band / low band, dB) to find the drop.
import { bin } from "./film";

const SR = 22050;

async function decode(file: string) {
  const p = Bun.spawn([bin("ffmpeg"), "-v", "quiet", "-i", file, "-ac", "1", "-ar", String(SR), "-f", "f32le", "-"], { stdout: "pipe" });
  const buf = await new Response(p.stdout).arrayBuffer();
  await p.exited;
  return new Float32Array(buf, 0, Math.floor(buf.byteLength / 4));
}

// BPM estimate: onset envelope autocorrelation, beat period 0.33-1.0 s (60-180 BPM).
function bpmOf(x: Float32Array) {
  const hop = 256;
  const fr = Math.floor(x.length / hop);
  const env = new Float64Array(fr);
  for (let i = 0; i < fr; i++) {
    let s = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++) s += x[j]! * x[j]!;
    env[i] = Math.sqrt(s / hop);
  }
  const on: number[] = [];
  for (let i = 0; i + 1 < fr; i++) on.push(Math.max(0, Math.log(env[i + 1]! + 1e-6) - Math.log(env[i]! + 1e-6)));
  const mean = on.reduce((a, b) => a + b, 0) / (on.length || 1);
  const o = on.slice(0, 6000).map((v) => v - mean);
  const fps = SR / hop;
  let best: [number, number] = [0, -Infinity];
  for (let lag = 0; lag < o.length; lag++) {
    const l = lag / fps;
    if (!(l > 0.33 && l < 1.0)) continue;
    let ac = 0;
    for (let i = 0; i + lag < o.length; i++) ac += o[i]! * o[i + lag]!;
    if (ac > best[1]) best = [60 / l, ac];
  }
  return best[0];
}

export async function estimateBpm(file: string) {
  return bpmOf(await decode(file)) || null;
}

export async function analyzeSong(file: string) {
  const x = await decode(file);
  const best = [bpmOf(x)];
  console.log(`\n== ${file.split("/").pop()}  dur ${(x.length / SR).toFixed(1)}s  BPM~${best[0].toFixed(1)}`);
  // low band: 60-sample moving average
  const pre = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) pre[i + 1] = pre[i]! + x[i]!;
  const lp = (i: number) => (pre[Math.min(x.length, i + 30)]! - pre[Math.max(0, i - 30)]!) / 60;
  const row: string[] = [];
  const db = (v: number) => (10 * Math.log10(v + 1e-12)).toFixed(1).padStart(5);
  for (let s = 0; s < Math.floor(x.length / SR); s++) {
    let a = 0;
    let b = 0;
    for (let i = s * SR; i < (s + 1) * SR; i++) {
      a += x[i]! * x[i]!;
      b += lp(i) ** 2;
    }
    row.push(`${String(s).padStart(3)}:${db(a / SR)}/${db(b / SR)}`);
  }
  for (let i = 0; i < Math.min(row.length, 48); i += 6) console.log(`  ${row.slice(i, i + 6).join("  ")}`);
}
