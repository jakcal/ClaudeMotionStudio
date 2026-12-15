// Access rule for every route. Loopback and Tailscale (plus STUDIO_ALLOW) are trusted by socket address.
// Anything else needs STUDIO_TOKEN (cookie from /login?token=…, or Authorization: Bearer).
// Writes from a browser must be same-origin (CSRF), and address-trusted requests must use a known Host (DNS rebinding).
import type { Context, MiddlewareHandler } from "hono";
import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { env } from "./env";
import { getSettings } from "./settings";

const COOKIE = "studio_token";
const MAX_AGE = 400 * 24 * 3600; // browsers cap cookies at 400 days

// ---- addresses: every IP as 16 bytes (IPv4 as ::ffff:a.b.c.d) ----
function v4Bytes(ip: string) {
  const p = ip.split(".").map(Number);
  return p.length === 4 && p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? p : null;
}

export function ipBytes(raw: string): Uint8Array | null {
  const ip = raw.trim().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const kind = isIP(ip);
  if (kind === 4) return new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, ...v4Bytes(ip)!]);
  if (kind !== 6) return null;
  let s = ip;
  const tail: number[] = [];
  const m = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (m) {
    const v4 = v4Bytes(m[2]!)!;
    tail.push((v4[0]! << 8) | v4[1]!, (v4[2]! << 8) | v4[3]!);
    s = m[1]!.endsWith("::") ? m[1]! : m[1]!.slice(0, -1);
  }
  const [a, b] = s.split("::") as [string, string | undefined];
  const head = a ? a.split(":").map((h) => parseInt(h, 16)) : [];
  const rest = b !== undefined ? (b ? b.split(":").map((h) => parseInt(h, 16)) : []) : null;
  const groups = rest ? [...head, ...Array(8 - head.length - rest.length - tail.length).fill(0), ...rest, ...tail] : [...head, ...tail];
  if (groups.length !== 8) return null;
  const out = new Uint8Array(16);
  groups.forEach((g, i) => ((out[i * 2] = g >> 8), (out[i * 2 + 1] = g & 0xff)));
  return out;
}

type Cidr = { bytes: Uint8Array; bits: number };
export function parseCidr(c: string): Cidr | null {
  const [ip, len] = c.trim().split("/");
  const bytes = ipBytes(ip ?? "");
  if (!bytes) return null;
  const v4 = isIP(ip!.replace(/^\[|\]$/g, "")) === 4;
  const max = v4 ? 32 : 128;
  const n = len === undefined ? max : Number(len);
  if (!Number.isInteger(n) || n < 0 || n > max) return null;
  return { bytes, bits: v4 ? 96 + n : n };
}

function inCidr(b: Uint8Array, c: Cidr) {
  for (let i = 0; i < c.bits; i++) {
    const bit = 7 - (i % 8);
    if (((b[i >> 3]! >> bit) & 1) !== ((c.bytes[i >> 3]! >> bit) & 1)) return false;
  }
  return true;
}

const LOOPBACK = ["127.0.0.0/8", "::1/128"].map((c) => parseCidr(c)!);
const TAILSCALE = ["100.64.0.0/10", "fd7a:115c:a1e0::/48"].map((c) => parseCidr(c)!);
const extraOk = env.studioAllow.filter((c) => parseCidr(c) || void console.error(`STUDIO_ALLOW: ignoring "${c}" (not a CIDR)`));
const EXTRA = extraOk.map((c) => parseCidr(c)!);

export const isLoopback = (ip: string) => { const b = ipBytes(ip); return !!b && LOOPBACK.some((c) => inCidr(b, c)); };
export function isTrustedIp(ip: string) {
  const b = ipBytes(ip);
  return !!b && [...LOOPBACK, ...TAILSCALE, ...EXTRA].some((c) => inCidr(b, c));
}

// The client address: the socket address. A request that came through a local proxy (socket = loopback with
// forwarding headers: Tailscale Serve/Funnel, Cloudflare tunnel, nginx…) is treated as remote and needs the token,
// since a proxy may pass a client's own X-Forwarded-For through. STUDIO_TRUST_PROXY=1 = trust the last
// X-Forwarded-For entry (only for a proxy you run that appends it); Funnel/Cloudflare requests are never trusted.
export function clientIp(socketIp: string, h: (k: string) => string | undefined): string {
  if (!isLoopback(socketIp)) return socketIp;
  if (h("tailscale-funnel-request") || h("cf-connecting-ip")) return "public";
  const xff = h("x-forwarded-for");
  const proxied = xff || h("forwarded") || h("x-real-ip");
  if (!proxied) return socketIp;
  if (xff && process.env.STUDIO_TRUST_PROXY === "1") return xff.split(",").pop()!.trim();
  return "public";
}

// ---- token ----
const digest = (s: string) => createHash("sha256").update(s).digest();
export function tokenOk(given: string | undefined | null) {
  if (!env.studioToken || !given) return false;
  return timingSafeEqual(digest(given), digest(env.studioToken));
}

function cookie(header: string | undefined, name: string) {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

// ---- Host check (DNS rebinding): only for requests trusted by address ----
// IP literals, single-label names (MagicDNS short names, plain hostnames), localhost, *.local, *.ts.net, settings.app_url.
export function hostOk(hostHeader: string | undefined, appUrl: string) {
  if (!hostHeader) return true; // HTTP/1.0 clients, no browser omits it
  const host = hostHeader.replace(/:\d+$/, "").replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (isIP(host) || !host.includes(".")) return true;
  if (/(^|\.)localhost$/.test(host) || host.endsWith(".local") || host.endsWith(".ts.net")) return true;
  try {
    return !!appUrl && new URL(appUrl).hostname.toLowerCase() === host;
  } catch {
    return false;
  }
}

// ---- CSRF: browser writes must come from this origin ----
export function crossSite(method: string, h: (k: string) => string | undefined) {
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return false;
  const origin = h("origin");
  if (origin && origin !== "null") {
    try {
      return new URL(origin).host.toLowerCase() !== (h("host") ?? "").toLowerCase();
    } catch {
      return true;
    }
  }
  if (origin === "null") return true;
  const site = h("sec-fetch-site");
  return site === "cross-site" || site === "same-site"; // same-site = another port or subdomain
}

const isApi = (path: string) => path.startsWith("/api/");
function deny(c: Context, status: 401 | 403, text: string) {
  if (isApi(c.req.path)) return c.json({ error: text }, status);
  return c.text(text, status, { "cache-control": "no-store" });
}

function setCookie(c: Context) {
  const https = c.req.url.startsWith("https:") || c.req.header("x-forwarded-proto") === "https";
  c.header("set-cookie", `${COOKIE}=${encodeURIComponent(env.studioToken)}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; SameSite=Lax${https ? "; Secure" : ""}`);
}

export const access: MiddlewareHandler = async (c, next) => {
  const h = (k: string) => c.req.header(k);
  if (crossSite(c.req.method, h)) return deny(c, 403, "Blocked: cross-site request.");

  if (c.req.path === "/login") {
    if (!tokenOk(c.req.query("token"))) return c.text("Wrong or missing token. Run make login-link on the studio Mac for the right link.", 403);
    setCookie(c);
    c.header("cache-control", "no-store");
    c.header("referrer-policy", "no-referrer");
    return c.redirect("/", 302);
  }

  const server = c.env as { requestIP?: (r: Request) => { address: string } | null } | undefined;
  const socketIp = server?.requestIP?.(c.req.raw)?.address ?? "";
  const ip = clientIp(socketIp, h);
  if (isTrustedIp(ip)) {
    if (!hostOk(h("host"), getSettings().app_url)) return deny(c, 403, "Blocked: unknown Host header. Use the IP, localhost, the Tailscale name, or set App URL in Settings.");
    return next();
  }

  const bearer = h("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (tokenOk(bearer) || tokenOk(cookie(h("cookie"), COOKIE))) return next();

  if (!env.studioToken)
    return deny(c, 403, "This address is not allowed. The studio only answers on this Mac and over Tailscale. To open it from elsewhere: set STUDIO_TOKEN in .env (./setup adds one), restart, then open the link from make login-link.");
  return deny(c, 401, "Not signed in. Open the login link from make login-link (run it on the studio Mac).");
};

export function describeAccess() {
  const nets = ["loopback", "Tailscale", ...extraOk].join(", ");
  return env.studioToken ? `access: ${nets} by address; others need the token (make login-link)` : `access: ${nets} only (no STUDIO_TOKEN set: others get 403)`;
}
