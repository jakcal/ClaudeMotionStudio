import { Hono } from "hono";
import { getSettings } from "../settings";
import { applyPlan, busyReason, cleanupHistory, getScan, GB, makePlan, storageCheck, type PlanInput, type Tier } from "./storage";

// /api/storage: usage report, cleanup preview (dry run) and apply.
export const storage = new Hono();

storage.get("/", async (c) => {
  const sc = await getScan(c.req.query("refresh") === "1" ? 0 : 60_000);
  const s = getSettings();
  const capBytes = s.storage_cap_gb > 0 ? s.storage_cap_gb * GB : null;
  return c.json({
    ...sc.report,
    capBytes,
    over: capBytes != null && sc.report.total > capBytes,
    busy: busyReason(),
    lastCheck: storageCheck.lastAt ? { at: storageCheck.lastAt, result: storageCheck.last } : null,
    history: await cleanupHistory(),
  });
});

storage.post("/plan", async (c) => {
  const b = await c.req.json<{ videoId?: string; action?: string; tiers?: number[] }>().catch(() => ({}) as { videoId?: string; action?: string; tiers?: number[] });
  let input: PlanInput;
  if (b.videoId) {
    if (b.action !== "work" && b.action !== "renders" && b.action !== "all") return c.json({ error: "action: work, renders or all" }, 400);
    input = { scope: "video", videoId: b.videoId, action: b.action };
  } else {
    const tiers = (b.tiers ?? [1, 2, 3]).filter((t): t is Tier => t === 1 || t === 2 || t === 3);
    if (!tiers.length) return c.json({ error: "no tiers" }, 400);
    input = { scope: "policy", tiers };
  }
  return c.json(await makePlan(input));
});

storage.post("/apply", async (c) => {
  const b = await c.req.json<{ planId?: string; confirm?: string }>().catch(() => ({}) as { planId?: string; confirm?: string });
  if (!b.planId) return c.json({ error: "planId missing" }, 400);
  try {
    return c.json(await applyPlan(b.planId, { confirm: b.confirm }));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 409);
  }
});
