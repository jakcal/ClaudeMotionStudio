// Cut a product shot out of its white background. Port of pipeline/scripts/cutout.py (Pillow + numpy),
// with images decoded / encoded by ffmpeg (raw RGBA) and Pillow's filters reproduced in code:
//   background = flood fill from the border over pixels with 255 - min(r, g, b) <= 26 (4-connected)
//   alpha      = 0 on the background, 255 elsewhere, then MinFilter(3), then GaussianBlur(1.2)
//   output     = the source RGB + that alpha, cropped to the alpha's bounding box, saved as PNG
//   bun pipeline/render/cutout.ts in.png out.png
import { bin } from "./film";

async function run(cmd: string[], input?: Uint8Array): Promise<Uint8Array> {
  const p = Bun.spawn(cmd, { stdin: input ? "pipe" : "ignore", stdout: "pipe", stderr: "pipe" });
  if (input) {
    p.stdin!.write(input);
    await p.stdin!.end();
  }
  const [out, err, code] = await Promise.all([new Response(p.stdout).arrayBuffer(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`${cmd[0]} exited ${code}: ${err.trim()}`);
  return new Uint8Array(out);
}

// libjpeg (what Pillow decodes JPEG with): fancy (triangle) chroma upsampling, edge rows / columns replicated
function upsampleH2(c: Uint8Array, cw: number, ch: number): Uint8Array {
  // h2v1_fancy_upsample, per row
  const o = new Uint8Array(cw * 2 * ch);
  for (let y = 0; y < ch; y++) {
    const i = y * cw,
      q = y * cw * 2;
    if (cw <= 2) {
      for (let x = 0; x < cw * 2; x++) o[q + x] = c[i + (x >> 1)]!;
      continue;
    }
    o[q] = c[i]!;
    o[q + 1] = (c[i]! * 3 + c[i + 1]! + 2) >> 2;
    for (let x = 1; x < cw - 1; x++) {
      const v = c[i + x]! * 3;
      o[q + 2 * x] = (v + c[i + x - 1]! + 1) >> 2;
      o[q + 2 * x + 1] = (v + c[i + x + 1]! + 2) >> 2;
    }
    o[q + 2 * cw - 2] = (c[i + cw - 1]! * 3 + c[i + cw - 2]! + 1) >> 2;
    o[q + 2 * cw - 1] = c[i + cw - 1]!;
  }
  return o;
}

function upsampleH2V2(c: Uint8Array, cw: number, ch: number): Uint8Array {
  // h2v2_fancy_upsample: 3/4 nearer row + 1/4 further row, then 3/4 + 1/4 across columns
  const o = new Uint8Array(cw * 2 * ch * 2);
  for (let y = 0; y < ch; y++)
    for (let v = 0; v < 2; v++) {
      const r0 = y * cw,
        r1 = Math.min(ch - 1, Math.max(0, v ? y + 1 : y - 1)) * cw,
        q = (2 * y + v) * cw * 2;
      if (cw <= 2) {
        for (let x = 0; x < cw * 2; x++) o[q + x] = c[r0 + (x >> 1)]!;
        continue;
      }
      const col = (x: number) => c[r0 + x]! * 3 + c[r1 + x]!;
      let last = col(0),
        cur = last,
        next = col(1);
      o[q] = (cur * 4 + 8) >> 4;
      o[q + 1] = (cur * 3 + next + 7) >> 4;
      last = cur;
      cur = next;
      for (let x = 1; x < cw - 1; x++) {
        next = col(x + 1);
        o[q + 2 * x] = (cur * 3 + last + 8) >> 4;
        o[q + 2 * x + 1] = (cur * 3 + next + 7) >> 4;
        last = cur;
        cur = next;
      }
      o[q + 2 * cw - 2] = (cur * 3 + last + 8) >> 4;
      o[q + 2 * cw - 1] = (cur * 4 + 7) >> 4;
    }
  return o;
}

// jdcolor.c ycc_rgb_convert tables (16-bit fixed point)
const FIX = (x: number) => Math.trunc(x * 65536 + 0.5);
const CR_R = Int32Array.from({ length: 256 }, (_, i) => (FIX(1.402) * (i - 128) + 32768) >> 16);
const CB_B = Int32Array.from({ length: 256 }, (_, i) => (FIX(1.772) * (i - 128) + 32768) >> 16);
const CR_G = Int32Array.from({ length: 256 }, (_, i) => -FIX(0.71414) * (i - 128));
const CB_G = Int32Array.from({ length: 256 }, (_, i) => -FIX(0.34414) * (i - 128) + 32768);
const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

// a baseline YCbCr JPEG through libjpeg's upsampling + colour conversion; null = not a layout we handle
async function readJpeg(src: string, w: number, h: number, pixFmt: string): Promise<Uint8Array | null> {
  const sub = { yuvj420p: [2, 2], yuvj422p: [2, 1], yuvj444p: [1, 1] }[pixFmt];
  if (!sub) return null;
  const [sx, sy] = sub as [number, number];
  const cw = Math.ceil(w / sx),
    ch = Math.ceil(h / sy);
  const raw = await run([bin("ffmpeg"), "-v", "error", "-idct", "int", "-noautorotate", "-i", src, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", pixFmt, "-"]);
  if (raw.length !== w * h + 2 * cw * ch) return null;
  const Y = raw.subarray(0, w * h);
  let Cb = raw.subarray(w * h, w * h + cw * ch),
    Cr = raw.subarray(w * h + cw * ch);
  let uw = cw;
  if (sx === 2 && sy === 2) (Cb = upsampleH2V2(Cb, cw, ch)), (Cr = upsampleH2V2(Cr, cw, ch)), (uw = cw * 2);
  else if (sx === 2) (Cb = upsampleH2(Cb, cw, ch)), (Cr = upsampleH2(Cr, cw, ch)), (uw = cw * 2);
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const yy = Y[y * w + x]!,
        cb = Cb[y * uw + x]!,
        cr = Cr[y * uw + x]!,
        o = (y * w + x) * 4;
      px[o] = clamp8(yy + CR_R[cr]!);
      px[o + 1] = clamp8(yy + ((CB_G[cb]! + CR_G[cr]!) >> 16));
      px[o + 2] = clamp8(yy + CB_B[cb]!);
      px[o + 3] = 255;
    }
  return px;
}

// first frame as straight RGBA. -noautorotate: Pillow ignores the EXIF orientation too.
export async function readRgba(src: string) {
  const probe = new TextDecoder().decode(
    await run([bin("ffprobe"), "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height,pix_fmt", "-of", "csv=p=0:s=x", src]),
  );
  const m = probe.trim().match(/^([^x\n]+)x(\d+)x(\d+)x([^x\n]*)/);
  if (!m) throw new Error(`${src}: no image size (${probe.trim()})`);
  const w = Number(m[2]),
    h = Number(m[3]);
  if (m[1] === "mjpeg") {
    const px = await readJpeg(src, w, h, m[4]!);
    if (px) return { w, h, px };
  }
  const px = await run([bin("ffmpeg"), "-v", "error", ...(m[1] === "mjpeg" ? ["-idct", "int"] : []), "-noautorotate", "-i", src, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "-"]);
  if (px.length !== w * h * 4) throw new Error(`${src}: decoded ${px.length} bytes, expected ${w * h * 4}`);
  return { w, h, px };
}

export async function writePng(dst: string, w: number, h: number, px: Uint8Array) {
  await run([bin("ffmpeg"), "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${w}x${h}`, "-i", "-", "-frames:v", "1", "-update", "1", "-pix_fmt", "rgba", dst], px);
}

// ImageFilter.MinFilter(size): Pillow expands the image by size // 2 with copies of the edge pixels, then rank 0
export function minFilter(a: Uint8Array, w: number, h: number, size = 3): Uint8Array {
  const r = size >> 1,
    tmp = new Uint8Array(w * h),
    out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = 255;
      for (let k = -r; k <= r; k++) m = Math.min(m, a[y * w + Math.min(w - 1, Math.max(0, x + k))]!);
      tmp[y * w + x] = m;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = 255;
      for (let k = -r; k <= r; k++) m = Math.min(m, tmp[Math.min(h - 1, Math.max(0, y + k)) * w + x]!);
      out[y * w + x] = m;
    }
  return out;
}

const f32 = Math.fround;

// Pillow BoxBlur.c _gaussian_blur_radius (C float math; sqrt / floor in double)
export function gaussianBoxRadius(radius: number, passes = 3): number {
  const r = f32(radius);
  const sigma2 = f32(f32(r * r) / passes);
  const L = f32(Math.sqrt(12.0 * sigma2 + 1.0));
  const l = f32(Math.floor((L - 1.0) / 2.0));
  let a = f32(f32(f32(2 * l) + 1) * f32(f32(l * f32(l + 1)) - f32(3 * sigma2)));
  a = f32(a / f32(6 * f32(sigma2 - f32(f32(l + 1) * f32(l + 1)))));
  return f32(l + a);
}

// Pillow BoxBlur.c ImagingLineBoxBlur8 (fixed point, 24 fractional bits)
function lineBoxBlur8(out: Uint8Array, line: Uint8Array, lastx: number, radius: number, edgeA: number, edgeB: number, ww: number, fw: number) {
  let acc = line[0]! * (radius + 1);
  for (let x = 0; x < edgeA - 1; x++) acc += line[x]!;
  acc += line[lastx]! * (radius - edgeA + 1);
  const save = (x: number, l: number, r: number) => {
    out[x] = Math.floor((acc * ww + (line[l]! + line[r]!) * fw + 8388608) / 16777216);
  };
  if (edgeA <= edgeB) {
    for (let x = 0; x < edgeA; x++) {
      acc += line[x + radius]! - line[0]!;
      save(x, 0, x + radius + 1);
    }
    for (let x = edgeA; x < edgeB; x++) {
      acc += line[x + radius]! - line[x - radius - 1]!;
      save(x, x - radius - 1, x + radius + 1);
    }
    for (let x = edgeB; x <= lastx; x++) {
      acc += line[lastx]! - line[x - radius - 1]!;
      save(x, x - radius - 1, lastx);
    }
  } else {
    for (let x = 0; x < edgeB; x++) {
      acc += line[x + radius]! - line[0]!;
      save(x, 0, x + radius + 1);
    }
    for (let x = edgeB; x < edgeA; x++) {
      acc += line[lastx]! - line[0]!;
      save(x, 0, lastx);
    }
    for (let x = edgeA; x <= lastx; x++) {
      acc += line[lastx]! - line[x - radius - 1]!;
      save(x, x - radius - 1, lastx);
    }
  }
}

// one horizontal box blur pass over every row of a (w x h, 8-bit), in place
function hBoxBlur(a: Uint8Array, w: number, h: number, floatRadius: number) {
  const radius = Math.trunc(floatRadius);
  const ww = Math.trunc(f32(16777216 / f32(f32(floatRadius * 2) + 1)));
  const fw = Math.floor((16777216 - (radius * 2 + 1) * ww) / 2);
  const edgeA = Math.min(radius + 1, w),
    edgeB = Math.max(w - radius - 1, 0);
  const out = new Uint8Array(w);
  for (let y = 0; y < h; y++) {
    const line = a.subarray(y * w, y * w + w);
    lineBoxBlur8(out, line, w - 1, radius, edgeA, edgeB, ww, fw);
    line.set(out);
  }
}

function transpose(a: Uint8Array, w: number, h: number) {
  const t = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) t[x * h + y] = a[y * w + x]!;
  return t;
}

// ImageFilter.GaussianBlur(radius) on an L image: Pillow's extended box blur, 3 passes per axis
export function gaussianBlur(a: Uint8Array, w: number, h: number, radius: number, passes = 3): Uint8Array {
  const r = gaussianBoxRadius(radius, passes);
  if (r === 0) return a.slice();
  const o = a.slice();
  for (let i = 0; i < passes; i++) hBoxBlur(o, w, h, r);
  const t = transpose(o, w, h);
  for (let i = 0; i < passes; i++) hBoxBlur(t, h, w, r);
  return transpose(t, h, w);
}

export async function cutout(src: string, dst: string, thr = 26): Promise<void> {
  const { w, h, px } = await readRgba(src);
  const n = w * h;
  const d = new Uint8Array(n); // distance from white
  for (let i = 0; i < n; i++) d[i] = 255 - Math.min(px[i * 4]!, px[i * 4 + 1]!, px[i * 4 + 2]!);
  const bg = new Uint8Array(n);
  const stack = new Int32Array(4 * n + 2 * (w + h)); // every pixel is pushed at most 4 times (once per neighbour) + the border seeds
  let sp = 0;
  for (let x = 0; x < w; x++) (stack[sp++] = x), (stack[sp++] = (h - 1) * w + x);
  for (let y = 0; y < h; y++) (stack[sp++] = y * w), (stack[sp++] = y * w + w - 1);
  while (sp) {
    const i = stack[--sp]!;
    if (bg[i] || d[i]! > thr) continue;
    bg[i] = 1;
    const x = i % w;
    if (i >= w) stack[sp++] = i - w;
    if (i < n - w) stack[sp++] = i + w;
    if (x > 0) stack[sp++] = i - 1;
    if (x < w - 1) stack[sp++] = i + 1;
  }
  let alpha: Uint8Array = new Uint8Array(n);
  for (let i = 0; i < n; i++) alpha[i] = bg[i] ? 0 : 255;
  alpha = gaussianBlur(minFilter(alpha, w, h, 3), w, h, 1.2);
  // getbbox(): the alpha's non-zero box; none = keep the whole image (crop(None))
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (alpha[y * w + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) (x0 = 0), (y0 = 0), (x1 = w - 1), (y1 = h - 1);
  const cw = x1 - x0 + 1,
    ch = y1 - y0 + 1;
  const out = new Uint8Array(cw * ch * 4);
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      const si = (y + y0) * w + x + x0,
        o = (y * cw + x) * 4;
      out[o] = px[si * 4]!;
      out[o + 1] = px[si * 4 + 1]!;
      out[o + 2] = px[si * 4 + 2]!;
      out[o + 3] = alpha[si]!;
    }
  await writePng(dst, cw, ch, out);
  console.log(dst, `(${cw}, ${ch})`);
}

if (import.meta.main) {
  const [src, dst] = process.argv.slice(2);
  if (!src || !dst) {
    console.error("usage: bun pipeline/render/cutout.ts <in.png> <out.png>");
    process.exit(2);
  }
  await cutout(src, dst);
}
