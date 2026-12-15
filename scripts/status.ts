// `make status`: one-line summary of the running studio.
const url = `http://localhost:${process.env.PORT ?? 4322}/api/video`;
const d = await fetch(url, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => null);
if (!d) {
  console.log("not running");
  process.exit(0);
}
const min = (ms: number) => `${Math.round(ms / 60000)}m`;
console.log(`${d.running ? `agent running for ${min(Date.now() - d.runStartedAt)}` : "idle"} · quota ${d.enabled ? "on" : "off"}${d.paused ? " · PAUSED" : ""} · ${d.model}`);
console.log(`last check: ${d.lastCheck ?? "-"}`);
if (d.lastRun && !d.running) console.log(`last run: ${d.lastRun.ok ? "ok" : "failed"}${d.lastRun.costUsd != null ? ` $${d.lastRun.costUsd.toFixed(2)}` : ""} · ${String(d.lastRun.result ?? d.lastRun.error ?? "").slice(0, 200)}`);
export {};
