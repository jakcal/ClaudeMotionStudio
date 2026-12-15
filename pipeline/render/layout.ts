// Layout check for a film folder (read-only, not a render). Port of pipeline/scripts/layout.py.
//
//   bun pipeline/render/layout.ts <film dir> [--times t1 t2 ...] [--step 0.5] [--json <path>] [--top 12]
//   layoutMain(["<film dir>", ...flags])  (the full argument list, film dir included, any order like argparse)
//
// Opens film.html like the renderer (own static server, Chromium, viewport W x H from SPEC), waits for
// window.ready, then at every checked output time calls window.seek(t) and measures the DOM:
//   caption_ui    a caption line on top of (or under) a UI box: phone screen, toast, card (21 points on its ink)
//   overlap       two visible text elements (not nested, not the same caption) on top of each other
//   clipped       settled text cut by an overflow box: its own (text too long) = error, mostly out of a parent's
//                 box (a carousel peek) = warning; a one-sample mask reveal is ignored
//   offstage      settled text partly outside #stage (less than 30% inside = entering, ignored)
//   font_size     median effective size (font-size x every transform scale) < 28 px = error; caption < 40 px = warning
//   safe_zone     settled text outside the shape's safe zone (prompt B); captions and text >= 40 px = error, small UI = warning
//   caption_time  a caption line fully readable for less than max(1 s, 0.3 s per word) (0.1 s scan) = warning
// "Caption" = inside .cap, .caption, .line, h1, h2, [data-caption], or a word-rise mask (.w).
// Default times: every --step s from 0 to T, plus each WARP point and scene start (SPEC.lines) + 0.4 s.
// "Settled" = rect moved < 12 px, scale < 4%, opacity < 0.15 and still visible between t and t + 0.12 s.
// Text hidden under an opaque box (alpha >= 0.85, gradients sampled per point) does not count as visible.
// Thresholds scale with the canvas short side / 1080. Mark decorative text with data-lint="skip" to exclude it.
// Report: <film>/out/layout.json (or --json). Exit 1 when there are errors.
//
// The report and the printed lines match the old layout script byte for byte (the `seconds` timing aside):
// py-style int/float distinction, float repr, round() and format specs are reproduced below.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { chromium } from "playwright";
import { parseSpec } from "./film";
import { serve } from "./browser";

const SAFE: Record<string, [number, number, number, number]> = {
  // aspect -> (top, right, bottom, left) clear px at a 1080 short side (prompt B, Shape table)
  "9:16": [300, 140, 350, 40], // left not in the table: 40 px so nothing kisses the edge
  "4:5": [60, 60, 120, 60],
  "1:1": [60, 60, 60, 60],
  "16:9": [64, 96, 140, 96],
};
const RATIOS: [string, number][] = [["9:16", 9 / 16], ["4:5", 4 / 5], ["1:1", 1.0], ["16:9", 16 / 9]];

// The in-page measuring code, verbatim from layout.py (only escaped for a template literal).
export const JS = `
(() => {
const stage = document.getElementById('stage') || document.body;
const CAP = '[data-caption],.cap,.caption,.line,h1,h2';
let opC, opqC, sr;
const cs = e => getComputedStyle(e);
function alpha(c) {
  if (!c || c === 'transparent') return 0;
  const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return 1;
  const p = m[1].split(/[\\s,\\/]+/).filter(Boolean);
  return p.length >= 4 ? parseFloat(p[3]) * (p[3].endsWith('%') ? .01 : 1) : 1;
}
function op(e) {  // opacity product up to the root
  if (!e || e.nodeType !== 1) return 1;
  if (opC.has(e)) return opC.get(e);
  const v = parseFloat(cs(e).opacity) * op(e.parentElement); opC.set(e, v); return v;
}
function split(str) {  // split at top-level commas
  const o = []; let d = 0, cur = '';
  for (const ch of str) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && !d) { o.push(cur.trim()); cur = ''; } else cur += ch; }
  if (cur.trim()) o.push(cur.trim()); return o;
}
function gradAlpha(img, b, x, y) {  // max alpha of the linear-gradient layers at (x, y); b = the element's box
  let best = 0;
  for (const layer of split(img)) {
    const m = layer.match(/^linear-gradient\\((.*)\\)$/); if (!m) continue;
    const args = split(m[1]); let ang = 180;
    if (/^to |deg$|turn$|rad$/.test(args[0])) {
      const a = args.shift(), D = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270 };
      ang = a in D ? D[a] : a.endsWith('deg') ? parseFloat(a) : a.endsWith('turn') ? parseFloat(a) * 360 : a.endsWith('rad') ? parseFloat(a) * 180 / Math.PI : 180;
    }
    const r = ang * Math.PI / 180, dx = Math.sin(r), dy = -Math.cos(r), len = Math.abs(b.w * dx) + Math.abs(b.h * dy) || 1;
    const pos = ((x - b.x - b.w / 2) * dx + (y - b.y - b.h / 2) * dy) / len + .5;
    const st = args.map(a => { const q = a.match(/^(rgba?\\([^)]*\\)|\\S+)\\s*(.*)$/); const v = q[2].split(/\\s+/)[0];
      return { a: alpha(q[1]), p: !v ? null : v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v) / len }; });
    if (!st.length) continue;
    if (st[0].p === null) st[0].p = 0; if (st[st.length - 1].p === null) st[st.length - 1].p = 1;
    for (let i = 1; i < st.length; i++) if (st[i].p === null) { let j = i; while (st[j].p === null) j++;
      for (let k = i; k < j; k++) st[k].p = st[i - 1].p + (st[j].p - st[i - 1].p) * (k - i + 1) / (j - i + 1); }
    let v = pos <= st[0].p ? st[0].a : st[st.length - 1].a;
    for (let i = 1; i < st.length; i++) if (pos >= st[i - 1].p && pos <= st[i].p) {
      const f = st[i].p > st[i - 1].p ? (pos - st[i - 1].p) / (st[i].p - st[i - 1].p) : 1; v = st[i - 1].a + (st[i].a - st[i - 1].a) * f; break; }
    best = Math.max(best, v);
  }
  return best;
}
function boxOf(e) { const b = e.getBoundingClientRect(); return { x: b.left - sr.left, y: b.top - sr.top, w: b.width, h: b.height }; }
function paint(e) {  // static part of "does e hide what is below": null = never
  if (opqC.has(e)) return opqC.get(e);
  let v = null;
  if (e !== stage && stage.contains(e) && !(e instanceof SVGElement)) {
    const s = cs(e), o = op(e);
    if (s.visibility === 'visible' && o >= .85) {
      const b = boxOf(e);
      v = { o, b, solid: alpha(s.backgroundColor) * o >= .85 || /^(IMG|VIDEO|CANVAS)$/.test(e.tagName),
        img: s.backgroundImage !== 'none' && /^(auto|auto auto)$/.test(s.backgroundSize) ? s.backgroundImage : null,
        big: b.w >= .9 * SW && b.h >= .9 * SH };  // full-bleed ground or a flood, not a UI box
    }
  }
  opqC.set(e, v); return v;
}
function opaqueAt(e, x, y) { const p = paint(e); return !!p && (p.solid || (!!p.img && gradAlpha(p.img, p.b, x, y) * p.o >= .85)); }  // >= .85: a 70% veil still lets the box read through }
const isUI = e => { const p = paint(e); return !!p && p.solid && !p.big; };
const cvs = document.createElement('canvas').getContext('2d');
function inkRect(s, txt, r, sc) {  // trim the font's ascent/descent padding off the text rect (the glyph ink box)
  cvs.font = \`\${s.fontStyle} \${s.fontWeight} \${s.fontSize} \${s.fontFamily}\`;
  const m = cvs.measureText(txt.trim() || 'x');
  const top = Math.max(0, (m.fontBoundingBoxAscent - m.actualBoundingBoxAscent) * sc), bot = Math.max(0, (m.fontBoundingBoxDescent - m.actualBoundingBoxDescent) * sc);
  return top + bot < r.h - 1 ? { x: r.x, y: r.y + top, w: r.w, h: r.h - top - bot } : r;
}
function path(el) {
  const parts = [];
  for (let e = el; e && e !== stage && parts.length < 6; e = e.parentElement) {
    if (e.id) { parts.unshift('#' + e.id); break; }
    let s = e.tagName.toLowerCase();
    if (e.classList.length) s += '.' + [...e.classList].slice(0, 2).join('.');
    const p = e.parentElement;
    if (p) { const sib = [...p.children].filter(c => c.tagName === e.tagName); if (sib.length > 1) s += \`:nth-of-type(\${sib.indexOf(e) + 1})\`; }
    parts.unshift(s);
  }
  return parts.join(' > ');
}
function scaleOf(el) {
  if (el instanceof SVGElement && el.getScreenCTM) { const m = el.getScreenCTM(); if (m) return Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)); }
  let s = 1;
  for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
    const c = cs(e);
    if (c.transform && c.transform !== 'none') { const m = new DOMMatrix(c.transform); s *= Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)); }
    if (c.scale && c.scale !== 'none') { const p = c.scale.split(' ').map(parseFloat); s *= p.length > 1 ? Math.sqrt(Math.abs(p[0] * p[1])) : Math.abs(p[0]); }
    const z = parseFloat(c.zoom); if (z && z !== 1) s *= z;
  }
  return s;
}
const inter = (a, b) => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  return x2 > x && y2 > y ? { x, y, w: x2 - x, h: y2 - y } : null; };
const area = r => r ? r.w * r.h : 0;
function texts() {  // elements with direct non-whitespace text, inside the stage
  const m = new Map(), tw = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
  for (let n; (n = tw.nextNode());) {
    if (!/\\S/.test(n.nodeValue)) continue;
    const e = n.parentElement; if (!e || /^(SCRIPT|STYLE|TITLE)$/.test(e.tagName) || e.closest('[data-lint~="skip"]')) continue;
    if (!m.has(e)) m.set(e, []); m.get(e).push(n);
  }
  return m;
}
function textRect(nodes) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; const r = document.createRange();
  for (const n of nodes) { r.selectNodeContents(n); for (const q of r.getClientRects()) {
    if (q.width < .5 || q.height < .5) continue;
    x0 = Math.min(x0, q.left); y0 = Math.min(y0, q.top); x1 = Math.max(x1, q.right); y1 = Math.max(y1, q.bottom); } }
  return x1 > x0 ? { x: x0 - sr.left, y: y0 - sr.top, w: x1 - x0, h: y1 - y0 } : null;
}
function clipBox(el) {  // intersection of every overflow-clipping box from el up to (not incl.) the stage
  let c = null;
  for (let e = el; e && e !== stage; e = e.parentElement) {
    const s = cs(e);
    if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
      const b = e.getBoundingClientRect(), r = { x: b.left - sr.left, y: b.top - sr.top, w: b.width, h: b.height };
      c = c ? (inter(c, r) || { x: 0, y: 0, w: 0, h: 0 }) : r;
    }
  }
  return c;
}
const stack = (x, y) => document.elementsFromPoint(x + sr.left, y + sr.top);
const rel = (a, e) => a === e || a.contains(e);
function coveredAt(el, x, y) {  // true = an opaque element sits above el at this point
  for (const e of stack(x, y)) { if (rel(el, e)) return false; if (e.contains(el)) continue; if (opaqueAt(e, x, y)) return true; }
  return false;
}
function both(a, b, x, y) {  // both a and b show at this point (nothing opaque above the lower one)
  const s = stack(x, y); let ia = -1, ib = -1;
  s.forEach((e, i) => { if (ia < 0 && rel(a, e)) ia = i; if (ib < 0 && rel(b, e)) ib = i; });
  if (ia < 0 || ib < 0) return false;
  const lo = ia > ib ? a : b, k = Math.max(ia, ib);
  for (let i = 0; i < k; i++) { const e = s[i]; if (rel(lo, e) || e.contains(lo) || e === a || e === b || a.contains(e) || b.contains(e)) continue; if (opaqueAt(e, x, y)) return false; }
  return true;
}
function reset() { opC = new Map(); opqC = new Map(); const b = stage.getBoundingClientRect(); sr = { left: b.left, top: b.top }; }
const SW = stage.offsetWidth, SH = stage.offsetHeight, ST = { x: 0, y: 0, w: SW, h: SH };
function ink(e, ns, s) { const r = textRect(ns); return r && inkRect(s || cs(e), ns.map(n => n.nodeValue).join(' '), r, scaleOf(e)); }
function light() {  // rect + opacity + scale + visibility per path (for the "settled" test)
  reset(); const o = {};
  for (const [e, ns] of texts()) { const r = textRect(ns); if (r) o[path(e)] = { r, op: op(e), sc: scaleOf(e), vis: cs(e).visibility === 'visible' }; }
  return o;
}
function capUI(e, vr) {  // sample the caption's ink: the first opaque box above or below it, if it is a UI box
  const cnt = new Map(); let n = 0, under = 0;
  for (const fx of [.08, .22, .36, .5, .64, .78, .92]) for (const fy of [.2, .5, .8]) {
    const x = vr.x + vr.w * fx, y = vr.y + vr.h * fy; let found = false;
    for (const q of stack(x, y)) {
      if (rel(e, q) || q.contains(e)) { found = true; continue; }  // the word, its mask or the caption block
      if (!opaqueAt(q, x, y)) continue;
      if (isUI(q)) { n++; if (!found) under++; cnt.set(q, (cnt.get(q) || 0) + 1); }
      break;
    }
  }
  if (!n) return null;
  const top = [...cnt].sort((a, b) => b[1] - a[1])[0][0];
  return { n, of: 21, under, ui: path(top) };
}
function full() {
  reset(); const out = [], capui = [];
  for (const [e, ns] of texts()) {
    const s = cs(e); if (s.visibility !== 'visible') continue;
    const o = op(e); if (o < .05) continue;
    const fill = s.webkitTextFillColor, clipText = s.backgroundClip === 'text' || s.webkitBackgroundClip === 'text';
    if (alpha(s.color) < .05 && !clipText) continue;
    if (fill && alpha(fill) < .05 && !clipText && !parseFloat(s.webkitTextStrokeWidth)) continue;
    const r = ink(e, ns, s); if (!r) continue;
    const a = area(r) || 1, inS = inter(r, ST), sf = area(inS) / a; if (sf <= 0) continue;
    const cb = clipBox(e), vr0 = cb ? inter(r, cb) : r, cf = area(vr0) / a; if (cf < .02) continue;
    const vr = inter(vr0, ST); if (!vr) continue;
    const capEl = e.closest(CAP), cap = !!(capEl || e.closest('.w')), pth = path(e);
    const text = ns.map(n => n.nodeValue).join(' ').replace(/\\s+/g, ' ').trim().slice(0, 60);
    const grp = capEl ? path(capEl) : pth, gtext = capEl ? capEl.textContent.replace(/\\s+/g, ' ').trim().slice(0, 60) : text;
    if (cap && o > .3) { const u = capUI(e, vr); if (u) capui.push({ path: pth, grp, gtext, rect: vr, ...u }); }
    let cov = 0; const pts = [[.5, .5], [.25, .3], [.75, .3], [.25, .7], [.75, .7]];
    for (const [px, py] of pts) if (coveredAt(e, vr.x + vr.w * px, vr.y + vr.h * py)) cov++;
    if (cov >= 3) continue;
    const fs = parseFloat(s.fontSize), sc = scaleOf(e);
    const own = (s.overflowX !== 'visible' || s.overflowY !== 'visible') && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1);
    out.push({ e, path: pth, text, grp, gtext, cap, own, capBlock: capEl ? path(capEl) : null, fs, eff: fs * sc, sc, op: o, r, vr, cf, sf });
  }
  const pairs = [];
  const vis = out.filter(x => x.op > .3);
  for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
    const A = vis[i], B = vis[j];
    if (A.e.contains(B.e) || B.e.contains(A.e)) continue;
    if (A.capBlock && A.capBlock === B.capBlock) continue;
    const I = inter(A.vr, B.vr); if (!I) continue;
    const ratio = area(I) / Math.max(1, Math.min(area(A.vr), area(B.vr))); if (ratio < .12) continue;
    let n = 0; for (const px of [.5, .25, .75]) if (both(A.e, B.e, I.x + I.w * px, I.y + I.h / 2)) n++;
    if (n >= 2) pairs.push({ a: A.grp, b: B.grp, ta: A.gtext, tb: B.gtext, capA: A.cap, capB: B.cap, rect: I, ratio });
  }
  out.forEach(x => delete x.e);
  return { els: out, pairs, capui };
}
function caps() {  // caption blocks: fully visible or not
  reset(); const o = []; const all = texts();
  const blocks = [...stage.querySelectorAll(CAP)].filter(b => !b.parentElement.closest(CAP) && !b.closest('[data-lint~="skip"]'));
  for (const b of blocks) {
    const tx = [...all.keys()].filter(e => b.contains(e)); if (!tx.length) continue;
    const text = tx.map(e => all.get(e).map(n => n.nodeValue).join(' ')).join(' ').replace(/\\s+/g, ' ').trim();
    let full = cs(b).visibility === 'visible' || tx.some(e => cs(e).visibility === 'visible');
    for (const e of tx) { if (!full) break;
      const r = ink(e, all.get(e)); if (!r || cs(e).visibility !== 'visible' || op(e) < .9) { full = false; break; }
      const cb = clipBox(e), a = area(r) || 1;
      if ((cb ? area(inter(r, cb)) : a) / a < .97 || area(inter(r, ST)) / a < .97) { full = false; break; }
      if (coveredAt(e, r.x + r.w / 2, r.y + r.h / 2)) { full = false; break; } }
    o.push({ path: path(b), text, full });
  }
  return o;
}
window.__lint = {
  async run(ts, dt) { const res = [];
    for (const t of ts) { await window.seek(t); const f = full(); await window.seek(t + dt); res.push({ t, ...f, b: light() }); }
    return res; },
  async caps(ts) { const res = []; for (const t of ts) { await window.seek(t); res.push({ t, c: caps() }); } return res; },
  size: [SW, SH],
};
})()
`;

// ---------- py-style number / string semantics ----------

// A py-style float (prints 1.0, not 1). Plain numbers are py-style ints when integral (that is what
// Playwright handed the old script for an integral JS number), floats otherwise.
class F {
  constructor(public v: number) {}
}
type Num = number | F;
const nv = (x: Num) => (x instanceof F ? x.v : x);

// repr(float)
export function pyFloatRepr(v: number): string {
  if (Number.isNaN(v)) return "NaN"; // json.dumps spelling (repr would say nan)
  if (!Number.isFinite(v)) return v > 0 ? "Infinity" : "-Infinity";
  if (v === 0) return Object.is(v, -0) ? "-0.0" : "0.0";
  const [mant, ex] = Math.abs(v).toExponential().split("e") as [string, string];
  const digits = mant.replace(".", "");
  const e = Number(ex);
  const sign = v < 0 ? "-" : "";
  if (e < -4 || e >= 16) {
    const m = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    return `${sign}${m}e${e < 0 ? "-" : "+"}${String(Math.abs(e)).padStart(2, "0")}`;
  }
  if (e < 0) return `${sign}0.${"0".repeat(-e - 1)}${digits}`;
  if (digits.length <= e + 1) return `${sign}${digits}${"0".repeat(e + 1 - digits.length)}.0`;
  return `${sign}${digits.slice(0, e + 1)}.${digits.slice(e + 1)}`;
}

// str() of a value that is a py-style int when integral (from the page), float otherwise
const pyNumStr = (x: Num) => (x instanceof F ? pyFloatRepr(x.v) : Number.isInteger(x) && Math.abs(x) < 1e21 ? String(x) : pyFloatRepr(x));

// exact ties of x * 10^n (x is a double, so only dyadic values can tie): the integer below the tie, or null
function tieFloor(x: number, n: number): bigint | null {
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, Math.abs(x));
  const hi = buf.getUint32(0),
    lo = buf.getUint32(4);
  const bexp = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e: number;
  if (bexp === 0) e = -1074;
  else {
    mant |= 1n << 52n;
    e = bexp - 1075;
  }
  if (e >= 0 || mant === 0n) return null;
  const q = mant * 10n ** BigInt(n) * 2n,
    d = 1n << BigInt(-e);
  if (q % d !== 0n) return null;
  const k = q / d;
  return k % 2n === 1n ? (k - 1n) / 2n : null;
}

// f"{x:.{n}f}": correctly rounded on the exact binary value, exact ties to even (toFixed rounds them up)
export function pyFixed(x: number, n: number): string {
  if (!Number.isFinite(x)) return Number.isNaN(x) ? "nan" : x > 0 ? "inf" : "-inf";
  const k = tieFloor(x, n);
  if (k === null) {
    const s = x.toFixed(n);
    return Object.is(x, -0) ? `-${s}` : s;
  }
  const r = k % 2n === 0n ? k : k + 1n;
  let s = r.toString().padStart(n + 1, "0");
  if (n > 0) s = `${s.slice(0, -n)}.${s.slice(-n)}`;
  return (x < 0 ? "-" : "") + s;
}

// round(x, n) on a py-style float (returns a float)
export const pyRoundN = (x: number, n: number) => (Number.isFinite(x) ? Number(pyFixed(x, n)) : x);

// round(x) (returns an int): half to even
export function pyRound(x: number) {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

// round(x, n) where x may be a py-style int (integral page value: round keeps it an int)
const pyRoundNum = (x: Num, n: number): Num => (x instanceof F ? new F(pyRoundN(x.v, n)) : Number.isInteger(x) ? x : new F(pyRoundN(x, n)));

// f"{x:g}"
export function pyG(x: number, p = 6): string {
  if (!Number.isFinite(x)) return Number.isNaN(x) ? "nan" : x > 0 ? "inf" : "-inf";
  if (x === 0) return Object.is(x, -0) ? "-0" : "0";
  const [m, ex] = x.toExponential(p - 1).split("e") as [string, string];
  const e = Number(ex);
  const strip = (s: string) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);
  if (e >= -4 && e < p) return strip(pyFixed(x, p - 1 - e));
  return `${strip(m)}e${e < 0 ? "-" : "+"}${String(Math.abs(e)).padStart(2, "0")}`;
}

// py-style strings are code points, JS strings UTF-16 units
const cps = (s: string) => Array.from(s);
const pySlice = (s: string, n: number) => cps(s).slice(0, n).join("");
const pyLeft = (s: string, w: number) => s + " ".repeat(Math.max(0, w - cps(s).length));
const pyRight = (s: string, w: number) => " ".repeat(Math.max(0, w - cps(s).length)) + s;

// str.split() with no argument (py-style whitespace set)
const PY_WS = /[\t\n\x0b\x0c\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/u;
const pyWords = (s: string) => s.split(PY_WS).filter(Boolean);

// repr(str)
function pyStrRepr(s: string): string {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  let o = q;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === "\\") o += "\\\\";
    else if (ch === q) o += `\\${q}`;
    else if (ch === "\n") o += "\\n";
    else if (ch === "\r") o += "\\r";
    else if (ch === "\t") o += "\\t";
    else if (c < 0x20 || c === 0x7f) o += `\\x${c.toString(16).padStart(2, "0")}`;
    else if (/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u.test(ch) || (/\p{Zs}/u.test(ch) && ch !== " "))
      o += c <= 0xff ? `\\x${c.toString(16).padStart(2, "0")}` : c <= 0xffff ? `\\u${c.toString(16).padStart(4, "0")}` : `\\U${c.toString(16).padStart(8, "0")}`;
    else o += ch;
  }
  return o + q;
}

// json.dumps(x, indent=1, ensure_ascii=False)
function pyJson(x: unknown, ind = ""): string {
  if (x === null || x === undefined) return "null";
  if (x instanceof F) return pyFloatRepr(x.v);
  if (typeof x === "number") return pyNumStr(x);
  if (typeof x === "boolean") return x ? "true" : "false";
  if (typeof x === "string") return JSON.stringify(x);
  const inner = ind + " ";
  if (Array.isArray(x)) return x.length ? `[\n${x.map((v) => inner + pyJson(v, inner)).join(",\n")}\n${ind}]` : "[]";
  const ent = Object.entries(x as object);
  return ent.length ? `{\n${ent.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${pyJson(v, inner)}`).join(",\n")}\n${ind}}` : "{}";
}

// str(Path(p)): collapse "//" and "/./", drop a trailing "/" (".." is kept)
function pyPath(p: string): string {
  if (!p) return ".";
  const lead = p.startsWith("//") && !p.startsWith("///") ? "//" : p.startsWith("/") ? "/" : "";
  const parts = p.split("/").filter((x) => x && x !== ".");
  return lead + parts.join("/") || (lead ? lead : ".");
}

// ---------- argparse ----------

type Args = { film: string; times: number[] | null; step: number; json: string | null; top: number };
// argparse's own text (as the old script printed it at 80 columns)
const USAGE = "usage: layout.py [-h] [--times TIMES [TIMES ...]] [--step STEP] [--json JSON]\n                 [--top TOP]\n                 film";
const HELP = `${USAGE}\n\npositional arguments:\n  film\n\noptions:\n  -h, --help            show this help message and exit\n  --times TIMES [TIMES ...]\n  --step STEP\n  --json JSON\n  --top TOP`;
class ArgError extends Error {}

function pyFloat(s: string): number {
  const t = s.trim().replace(/(\d)_(?=\d)/g, "$1");
  if (/^[+-]?(inf|infinity)$/i.test(t)) return t.startsWith("-") ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(t)) return NaN;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) throw new ArgError(`argument: invalid float value: '${s}'`);
  return Number(t);
}

function parseArgs(argv: string[]): Args {
  const opts = ["--times", "--step", "--json", "--top"];
  const a: Args = { film: "", times: null, step: 0.5, json: null, top: 12 };
  const pos: string[] = [];
  const isOpt = (s: string) => s.startsWith("-") && s.length > 1 && !/^-\d|^-\.\d/.test(s);
  for (let i = 0; i < argv.length; i++) {
    let s = argv[i]!;
    if (s === "--") {
      pos.push(...argv.slice(i + 1));
      break;
    }
    if (!isOpt(s)) {
      pos.push(s);
      continue;
    }
    if (s === "-h" || s === "--help") throw new ArgError("help");
    let val: string | undefined;
    const eq = s.indexOf("=");
    if (s.startsWith("--") && eq > 0) {
      val = s.slice(eq + 1);
      s = s.slice(0, eq);
    }
    const m = opts.filter((o) => o.startsWith(s));
    if (m.length !== 1) throw new ArgError(m.length ? `ambiguous option: ${s} could match ${m.join(", ")}` : `unrecognized arguments: ${argv[i]}`);
    const name = m[0]!;
    if (name === "--times") {
      const vals: string[] = val !== undefined ? [val] : [];
      if (val === undefined) while (i + 1 < argv.length && !isOpt(argv[i + 1]!) && argv[i + 1] !== "--") vals.push(argv[++i]!);
      if (!vals.length) throw new ArgError("argument --times: expected at least one argument");
      a.times = vals.map((v) => {
        try {
          return pyFloat(v);
        } catch {
          throw new ArgError(`argument --times: invalid float value: '${v}'`);
        }
      });
      continue;
    }
    if (val === undefined) {
      if (i + 1 >= argv.length || isOpt(argv[i + 1]!)) throw new ArgError(`argument ${name}: expected one argument`);
      val = argv[++i]!;
    }
    if (name === "--step") {
      try {
        a.step = pyFloat(val);
      } catch {
        throw new ArgError(`argument --step: invalid float value: '${val}'`);
      }
    } else if (name === "--top") {
      if (!/^\s*[+-]?\d+(_\d+)*\s*$/.test(val)) throw new ArgError(`argument --top: invalid int value: '${val}'`);
      a.top = Number(val.replace(/_/g, ""));
    } else a.json = val;
  }
  if (!pos.length) throw new ArgError("the following arguments are required: film");
  if (pos.length > 1) throw new ArgError(`unrecognized arguments: ${pos.slice(1).join(" ")}`);
  a.film = pos[0]!;
  return a;
}

// ---------- helpers from layout.py ----------

function aspectOf(W: number, H: number) {
  let best = RATIOS[0]!;
  for (const r of RATIOS) if (Math.abs(r[1] - W / H) < Math.abs(best[1] - W / H)) best = r;
  return best[0];
}

function invWarp(warp: number[][], d: number): number | null {
  // design time -> output time
  for (let i = 0; i + 1 < warp.length; i++) {
    const [a, x] = warp[i] as [number, number];
    const [b, y] = warp[i + 1] as [number, number];
    if (x <= d && d <= y) return a + (b - a) * (y > x ? (d - x) / (y - x) : 0);
  }
  return null;
}

type Sample = Record<string, unknown> & { metric: Num; sev: string; moving?: boolean };
type Finding = Record<string, unknown> & { kind: string; severity: string; metric: Num; t: Num[]; path: string; text: string; detail: string; count?: number };

// hits: (kind, key) -> {time index: worst sample} -> one finding per run of consecutive checked times
function group(hits: Map<string, { kind: string; d: Map<number, Sample> }>, times: number[]): Finding[] {
  const out: Finding[] = [];
  for (const { kind, d } of hits.values()) {
    const lst = [...d.entries()].sort((a, b) => a[0] - b[0]);
    let run = [lst[0]!];
    for (const it of [...lst.slice(1), null]) {
      if (it && it[0] === run[run.length - 1]![0] + 1) {
        run.push(it);
        continue;
      }
      let worst = run[0]![1];
      for (const x of run) if (nv(x[1].metric) > nv(worst.metric)) worst = x[1];
      let sev = run.some(([, s]) => s.sev === "error") ? "error" : "warning";
      if ((kind === "overlap" || kind === "caption_ui") && run.length === 1 && run[0]![1].moving) sev = "warning"; // one passing frame
      if (kind === "clipped" && run.length === 1 && nv(worst.metric) > 0.5) {
        // mostly hidden for one sample: a mask reveal
        run = it ? [it] : [];
        continue;
      }
      const f: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(worst)) if (k !== "sev" && k !== "moving") f[k] = v;
      out.push({ kind, severity: sev, ...f, t: [times[run[0]![0]]!, times[run[run.length - 1]![0]]!], samples: run.length } as unknown as Finding);
      run = it ? [it] : [];
    }
  }
  return out;
}

function patchErrorMessage(m: string) {
  // what the old Playwright client does to an error message (str(e) in layout.py)
  const mm = m.match(/^(\w+)(: expected [^\n]*)/);
  if (mm) m = mm[1]!.replace(/(?<=[a-z0-9])[A-Z]|(?!^)[A-Z](?=[a-z])/g, "_$&").toLowerCase() + mm[2]! + m.slice(mm[0].length);
  return m.replace("Pass { acceptDownloads: true }", "Pass 'accept_downloads=True'");
}

type R = { x: number; y: number; w: number; h: number };
type El = { path: string; text: string; grp: string; gtext: string; cap: boolean; own: boolean; capBlock: string | null; fs: number; eff: number; sc: number; op: number; r: R; vr: R; cf: number; sf: number };
type Frame = { t: number; els: El[]; pairs: { a: string; b: string; ta: string; tb: string; capA: boolean; capB: boolean; rect: R; ratio: number }[]; capui: { path: string; grp: string; gtext: string; rect: R; n: number; of: number; under: number; ui: string }[]; b: Record<string, { r: R; op: number; sc: number; vis: boolean }> };
type CapFrame = { t: number; c: { path: string; text: string; full: boolean }[] };

// ---------- main ----------

// argv: the full argument list, film dir included (e.g. ["<film dir>", "--step", "0.25"]). Returns the exit code.
export async function layoutMain(argv: string[]): Promise<number> {
  let a: Args;
  try {
    a = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof ArgError)) throw e;
    if (e.message === "help") {
      console.log(HELP);
      return 0;
    }
    console.error(`${USAGE}\nlayout.py: error: ${e.message}`);
    return 2;
  }
  const film = realpathSync(resolve(a.film));
  const html = readFileSync(resolve(film, "film.html"), "utf8").replace(/\r\n?/g, "\n");
  const spec = (parseSpec(html) ?? {}) as Record<string, unknown>;
  let W = spec.W as number,
    H = spec.H as number;
  if (!(W && H)) {
    const m = html.match(/#stage\{[^}]*?width:(\d+)px;height:(\d+)px/);
    [W, H] = m ? [Number(m[1]), Number(m[2])] : [1080, 1920];
  }
  W = Math.trunc(W);
  H = Math.trunc(H);
  const s = Math.min(W, H) / 1080;
  const aspect = aspectOf(W, H);
  const t0 = Date.now();
  const srv = serve(film);
  let T!: number, times!: number[], res!: Frame[], capres: CapFrame[] | null = null;
  const errs: string[] = [];
  const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  try {
    const pg = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    pg.on("pageerror", (e: unknown) => errs.push(e && typeof e === "object" && "message" in e ? patchErrorMessage(String((e as Error).message)) : String(e)));
    await pg.goto(srv.url);
    await pg.waitForFunction("window.ready === true", null, { timeout: 120000 });
    await pg.evaluate("document.fonts.ready");
    await pg.addStyleTag({ content: "*,*::before,*::after{transition:none!important;caret-color:transparent!important}#stage,#stage *{pointer-events:auto!important}" });
    await pg.evaluate("document.getAnimations().forEach(a => a.pause())");
    T = Number((spec.T as number) || (await pg.evaluate("typeof T!=='undefined'?T:null")) || 15.0);
    const sw = spec.WARP as number[][] | undefined;
    const warp = sw && (!Array.isArray(sw) || sw.length) ? sw : [[0, 0], [T, T]]; // py-style `or`: an empty list is falsy
    if (a.times) times = [...new Set(a.times.filter((t) => 0 <= t && t <= T).map((t) => pyRoundN(t, 3)))].sort((x, y) => x - y);
    else {
      const ts = new Set<number>();
      for (let i = 0; i < Math.trunc(T / a.step) + 1; i++) ts.add(pyRoundN(i * a.step, 3));
      for (const [o] of warp) ts.add(pyRoundN(o! + 0.4, 3));
      for (const d of (spec.lines as number[]) || []) {
        const o = invWarp(warp, d);
        if (o !== null) ts.add(pyRoundN(o + 0.4, 3));
      }
      times = [...ts].filter((t) => t < T - 0.02).sort((x, y) => x - y);
    }
    await pg.evaluate(JS);
    res = (await pg.evaluate(([ts, dt]) => (window as any).__lint.run(ts, dt), [times, 0.12] as [number[], number])) as Frame[];
    capres = null;
    if (!a.times) {
      const n = Math.trunc(T / 0.1);
      const cts = Array.from({ length: n + 1 }, (_, i) => pyRoundN(i * 0.1, 2));
      capres = (await pg.evaluate((ts) => (window as any).__lint.caps(ts), cts)) as CapFrame[];
    }
  } finally {
    await b.close();
    srv.stop();
  }

  const hits = new Map<string, { kind: string; d: Map<number, Sample> }>();
  const sizes = new Map<string, [number, number, number, boolean, string][]>();
  const hit = (kind: string, key: string, i: number, f: Sample) => {
    // keep the worst sample per finding and time
    const hk = JSON.stringify([kind, key]);
    if (!hits.has(hk)) hits.set(hk, { kind, d: new Map() });
    const d = hits.get(hk)!.d;
    if (!d.has(i) || nv(f.metric) > nv(d.get(i)!.metric)) d.set(i, f);
  };
  const [top, right, bottom, left] = SAFE[aspect]!.map((v) => v * s) as [number, number, number, number];
  const safe = [left, top, W - right, H - bottom] as const;
  const rnd = (r: R) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, pyRound(v)]));
  res.forEach((fr, i) => {
    const bl = fr.b;
    const moving = (e: El) => {
      const q = bl[e.path];
      if (!q || !(q.vis ?? true)) return true;
      const r = e.r,
        r2 = q.r;
      const d = Math.max(Math.abs(r.x + r.w / 2 - r2.x - r2.w / 2), Math.abs(r.y + r.h / 2 - r2.y - r2.h / 2));
      return d > 12 * s || Math.abs(q.sc / Math.max(e.sc, 1e-6) - 1) > 0.04 || Math.abs(q.op - e.op) > 0.15;
    };
    const mv = new Map<string, boolean>();
    for (const e of fr.els) {
      const m = moving(e);
      mv.set(e.path, m);
      const g = e.grp; // a caption line is one finding, not one per word
      const base = { path: g, text: e.gtext, rect: rnd(e.vr) };
      if (e.op >= 0.3 && e.sf >= 0.5) {
        if (!sizes.has(g)) sizes.set(g, []);
        sizes.get(g)!.push([fr.t, e.eff, e.fs, e.cap, e.gtext]);
      }
      if (m || e.op < 0.3) continue;
      if (e.cf < 0.97) {
        const lost = e.r.w >= e.r.h ? (1 - e.cf) * Math.max(e.r.h, 1) : (1 - e.cf) * e.r.w;
        if (lost >= 3 * s) {
          const own = e.own; // text longer than its own box = truncated; mostly out of a parent's box = a carousel peek
          hit("clipped", g, i, { ...base, sev: own || e.cf >= 0.5 ? "error" : "warning", metric: 1 - e.cf,
            detail: `${pyRound(100 * (1 - e.cf))}% of the text cut by ` + (own ? "its own box (text too long)" : "a parent's overflow box") });
        }
      }
      if (0.3 <= e.sf && e.sf < 0.98)
        hit("offstage", g, i, { ...base, sev: "error", metric: 1 - e.sf, detail: `${pyRound(100 * (1 - e.sf))}% of the text outside the ${W}x${H} frame` });
      if (e.op >= 0.5 && e.sf >= 0.5) {
        const r = e.vr;
        const d = Math.max(safe[0] - r.x, r.x + r.w - safe[2], safe[1] - r.y, r.y + r.h - safe[3]);
        if (d > 10 * s) {
          const sides = (
            [["left", safe[0] - r.x], ["right", r.x + r.w - safe[2]], ["top", safe[1] - r.y], ["bottom", r.y + r.h - safe[3]]] as [string, number][]
          ).filter(([, v]) => v > 10 * s).map(([n]) => n);
          let keyText = e.cap || e.eff >= 40 * s;
          if (aspect === "9:16" && sides.length === 1 && sides[0] === "right" && r.y + r.h < 0.36 * H) keyText = false; // the action rail sits lower
          hit("safe_zone", g, i, { ...base, sev: keyText ? "error" : "warning", metric: new F(d),
            detail: `${pyRound(d)} px into the ${sides.join("/")} unsafe band (${aspect}: top ${pyRound(top)}, right ${pyRound(right)}, ` +
              `bottom ${pyRound(bottom)}, left ${pyRound(left)} px)` });
        }
      }
    }
    for (const u of fr.capui) {
      if (u.n < 3) continue; // under 3 of 21 ink points = grazing an edge
      const m = mv.get(u.path) ?? true; // moving: keyed by the word's own path
      hit("caption_ui", u.grp + "|" + u.ui, i, { path: u.grp, text: u.gtext, rect: rnd(u.rect), sev: "error", metric: new F(u.n / u.of), moving: m, ui: u.ui,
        detail: `caption ${u.under * 2 > u.n ? "under" : "over"} UI box ${u.ui} on ${pyRound((100 * u.n) / u.of)}% of a word` });
    }
    for (const pr of fr.pairs) {
      const m = (mv.get(pr.a) ?? true) && (mv.get(pr.b) ?? true);
      const k = [pr.a, pr.b].sort(cmpStr).join("|");
      const cap = pr.capA || pr.capB;
      hit("overlap", k, i, { path: `${pr.a}  x  ${pr.b}`, text: `${pr.ta}  x  ${pr.tb}`, rect: rnd(pr.rect), sev: "error", metric: pr.ratio, moving: m,
        detail: `${cap ? "caption over text" : "text over text"}: ${pyRound(100 * pr.ratio)}% of the smaller one covered` });
    }
  });
  const timesOut = res.map((fr) => fr.t);
  let findings: Finding[] = hits.size ? group(hits, timesOut) : [];

  for (const [pth, lst] of sizes) {
    // median effective size over the samples where the text shows
    const effs = lst.map((x) => x[1]).sort((x, y) => x - y);
    const med = effs[Math.trunc(effs.length / 2)]!;
    const cap = lst.some((x) => x[3]);
    const sev = med < 28 * s - 0.5 ? "error" : cap && med < 40 * s - 0.5 ? "warning" : null;
    if (!sev) continue;
    const r1 = (v: number) => pyNumStr(pyRoundNum(v, 1));
    findings.push({ kind: "font_size", severity: sev, path: pth, text: lst[0]![4], t: [lst[0]![0], lst[lst.length - 1]![0]], samples: lst.length,
      metric: new F(pyRoundN((sev === "warning" ? 40 : 28) * s - med, 1)), rect: null,
      detail: `${cap ? "caption" : "UI"} text ${r1(med)} px effective (min ${r1(effs[0]!)}, max ` +
        `${r1(effs[effs.length - 1]!)}; font-size ${pyG(lst[0]![2])} px); needs >= ${pyRound((cap ? 40 : 28) * s)} px` });
  }

  let capNote = "skipped (--times given)";
  const capLines: Record<string, unknown>[] = [];
  if (capres && capres.length) {
    const runs = new Map<string, { path: string; text: string; cur: number | null; best: number; at: number | null }>(); // longest fully-readable stretch
    for (const fr of capres)
      for (const c of fr.c) {
        const rk = JSON.stringify([c.path, c.text]);
        if (!runs.has(rk)) runs.set(rk, { path: c.path, text: c.text, cur: null, best: 0.0, at: null });
        const r = runs.get(rk)!;
        if (!c.full) {
          r.cur = null;
          continue;
        }
        if (r.cur === null) r.cur = fr.t;
        const d = Math.min(fr.t + 0.1, T) - r.cur;
        if (d > r.best) [r.best, r.at] = [d, r.cur];
      }
    for (const { path: pth, text, best, at } of runs.values()) {
      if (at === null) continue;
      const words = pyWords(text).length,
        need = Math.max(1.0, 0.3 * words);
      const end = at + best >= T - 0.15; // held to the end (end card)
      const tt = [pyRoundNum(at, 2), new F(pyRoundN(at + best, 2))];
      capLines.push({ text: pySlice(text, 60), t: tt, readable_s: new F(pyRoundN(best, 1)), need_s: new F(pyRoundN(need, 1)), to_end: end });
      if (best < need && !end)
        findings.push({ kind: "caption_time", severity: "warning", path: pth, text: pySlice(text, 60), t: tt, samples: null,
          metric: new F(pyRoundN(need - best, 2)), rect: null, detail: `fully readable ${pyFixed(best, 1)} s, needs ${pyFixed(need, 1)} s (${words} words)` });
    }
    capNote = `${capLines.length} caption lines scanned at 0.1 s`;
  }

  const merged = new Map<unknown, Finding>(); // one finding per repeated element (same path without :nth-of-type, same kind and severity)
  for (const f of findings) {
    if (f.kind !== "font_size" && f.kind !== "clipped") {
      merged.set(Symbol(), f);
      continue;
    }
    const k = JSON.stringify([f.kind, f.severity, f.path.replace(/:nth-of-type\(\d+\)/g, "")]);
    const m = merged.get(k);
    if (!m) {
      merged.set(k, { ...f, count: 1 });
      continue;
    }
    m.count! += 1;
    m.t = [nv(f.t[0]!) < nv(m.t[0]!) ? f.t[0]! : m.t[0]!, nv(f.t[1]!) > nv(m.t[1]!) ? f.t[1]! : m.t[1]!]; // min()/max() keep the first on ties
    if (nv(f.metric) > nv(m.metric)) merged.set(k, { ...f, count: m.count, t: m.t });
  }
  findings = [...merged.values()];
  for (const f of findings) if ((f.count ?? 1) > 1) f.detail += ` (${f.count} like it, worst shown)`;
  const order: Record<string, number> = { caption_ui: 0, overlap: 0, clipped: 1, offstage: 2, font_size: 3, safe_zone: 4, caption_time: 5 };
  findings.sort((x, y) => order[x.kind]! - order[y.kind]! || -nv(x.metric) - -nv(y.metric));
  const errors = findings.filter((f) => f.severity === "error");
  const warnings = findings.filter((f) => f.severity === "warning");
  const summ: Record<string, { error: number; warning: number }> = {};
  for (const f of findings) (summ[f.kind] ??= { error: 0, warning: 0 })[f.severity as "error" | "warning"] += 1;
  const seconds = new F(pyRoundN((Date.now() - t0) / 1000, 1));
  const rep = { film, W, H, aspect, T: new F(T), times_checked: timesOut, captions: capNote, caption_lines: capLines, page_errors: errs.slice(0, 8), seconds,
    errors, warnings, summary: { errors: errors.length, warnings: warnings.length, by_kind: summ } };
  const jpArg = a.json ? a.json : resolve(film, "out", "layout.json");
  const jp = pyPath(jpArg);
  mkdirSync(dirname(resolve(jpArg)), { recursive: true });
  writeFileSync(jpArg, pyJson(rep));

  console.log(`layout: ${basename(film)} ${W}x${H} ${aspect}, ${timesOut.length} times, ${pyFloatRepr(seconds.v)} s -> ${jp}`);
  for (const [lab, lst] of [["ERROR", errors], ["warn", warnings]] as const) {
    for (const f of lst.slice(0, a.top))
      console.log(`  ${pyLeft(lab, 5)} ${pyLeft(f.kind, 12)} ${pyRight(pyFixed(nv(f.t[0]!), 2), 5)}-${pyRight(pyFixed(nv(f.t[1]!), 2), 5)}s  ${pySlice(f.path, 70)}  "${pySlice(f.text, 40)}"  ${f.detail}`);
    if (lst.length > a.top) console.log(`  ... ${lst.length - a.top} more ${lab.toLowerCase()}s in the JSON`);
  }
  if (errs.length) console.log("  page errors:", `[${errs.slice(0, 3).map(pyStrRepr).join(", ")}]`);
  const by = Object.entries(summ).map(([k, v]) => `${k} ${v.error}e/${v.warning}w`).join(", ") || "clean";
  console.log(`LAYOUT ${errors.length ? "FAIL" : "PASS"}: ${errors.length} errors, ${warnings.length} warnings (${by}); captions: ${capNote}`);
  return errors.length ? 1 : 0;
}

// py-style sorted() on str: code point order (JS < compares UTF-16 units)
function cmpStr(x: string, y: string) {
  const a = cps(x),
    b = cps(y);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const d = a[i]!.codePointAt(0)! - b[i]!.codePointAt(0)!;
    if (d) return d;
  }
  return a.length - b.length;
}

if (import.meta.main) process.exit(await layoutMain(process.argv.slice(2)));
