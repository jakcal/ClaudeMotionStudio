import { resolve } from "node:path";
import { mkdirSync } from "node:fs";

const root = resolve(import.meta.dir, "../..");

export const env = {
  root,
  port: Number(process.env.PORT ?? 4322),
  host: process.env.HOST ?? "0.0.0.0",
  dbPath: resolve(root, process.env.DB_PATH ?? "./data/studio.db"),
  claudeBin: process.env.CLAUDE_BIN || "claude",
  prod: process.env.NODE_ENV === "production",
  // access token for addresses outside loopback and Tailscale (empty = those get 403)
  studioToken: (process.env.STUDIO_TOKEN ?? "").trim(),
  // extra trusted networks, comma-separated CIDRs (e.g. 192.168.1.0/24)
  studioAllow: (process.env.STUDIO_ALLOW ?? "").split(",").map((x) => x.trim()).filter(Boolean),
};

mkdirSync(resolve(env.dbPath, ".."), { recursive: true });
