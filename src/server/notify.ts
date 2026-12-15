import { networkInterfaces } from "node:os";
import { env } from "./env";
import type { Settings } from "./settings";

function lanUrl() {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === "IPv4" && !a.internal) return `http://${a.address}:${env.port}`;
    }
  }
  return `http://localhost:${env.port}`;
}

export const appUrl = (s: Settings) => (s.app_url || lanUrl()).replace(/\/$/, "");

// ntfy topics on a public server can be read by anyone who knows the name, so a push carries
// a short title and a link only. `message` is ignored: details live on the studio page.
export const NTFY_BODY = "Open the studio";
export type NtfyMsg = { title: string; message?: string; click?: string; priority?: number; tags?: string[] };

export function ntfyPayload(s: Settings, msg: NtfyMsg) {
  const title = msg.title.replace(/\s+/g, " ").trim();
  return {
    topic: s.ntfy_topic,
    title: title.length > 100 ? `${title.slice(0, 99)}…` : title,
    message: NTFY_BODY,
    click: msg.click || `${appUrl(s)}/#/`,
    ...(msg.priority ? { priority: msg.priority } : {}),
    ...(msg.tags?.length ? { tags: msg.tags } : {}),
  };
}

export async function sendNtfy(s: Settings, msg: NtfyMsg) {
  if (!s.notify_enabled || !s.ntfy_topic) return { ok: false as const, error: "notifications off" };
  try {
    const res = await fetch(s.ntfy_server.replace(/\/$/, ""), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(ntfyPayload(s, msg)),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { ok: false as const, error: `ntfy HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: `ntfy failed: ${(e as Error).message}` };
  }
}
