// bun scripts/login-link.ts (make login-link): prints the one-time login links for devices outside this Mac and Tailscale.
// Reads STUDIO_TOKEN from .env. Prints to this terminal only: do not paste the output anywhere public.
import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const envFile = resolve(root, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!.trim();
  }
}
const token = (process.env.STUDIO_TOKEN ?? "").trim();
if (!token) {
  console.error("No STUDIO_TOKEN in .env. Run ./setup (it adds one), restart the server (make restart), then run this again.");
  process.exit(1);
}

const { env } = await import("../src/server/env");
const { getSettings } = await import("../src/server/settings");

const urls = new Set<string>();
const app = getSettings().app_url.replace(/\/$/, "");
if (app) urls.add(app);
for (const list of Object.values(networkInterfaces())) {
  for (const a of list ?? []) {
    if (a.family === "IPv4" && !a.internal) urls.add(`http://${a.address}:${env.port}`);
  }
}

const q = `/login?token=${encodeURIComponent(token)}`;
console.log("Open one of these once on the device (it keeps a cookie for 400 days):");
for (const u of urls) console.log(`  ${u}${q}`);
console.log("This Mac and Tailscale devices need no login. Keep these links private.");
