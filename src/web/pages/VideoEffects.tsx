import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { btn, btnGhost, btnPrimary, CopyButton } from "../video/shared";
import { EffectPreview, TYPE_LABEL, useCatalog, type Effect } from "../video/library";

const SHAPE_LABEL: Record<string, string> = { "9:16": "9:16", "4:5": "4:5", "1:1": "1:1", "16:9": "16:9" };

function Card({ e, onOpen }: { e: Effect; onOpen: () => void }) {
  return (
    <div className="group overflow-hidden rounded-xl border border-line bg-panel shadow-[var(--shadow-card)]">
      <EffectPreview e={e} className="max-h-72 w-full" />
      <button onClick={onOpen} className="grid w-full gap-1 px-3 py-2.5 text-left hover:bg-raise">
        <span className="flex items-baseline gap-2">
          <span className="truncate font-medium text-fg">{e.name}</span>
          <span className="ml-auto shrink-0 text-[11.5px] text-faint">{TYPE_LABEL[e.type] ?? e.type}</span>
        </span>
        <span className="line-clamp-2 text-[12.5px] text-dim">{e.purpose}</span>
        <span className="flex flex-wrap items-center gap-1 pt-0.5 text-[11.5px] text-faint">
          {e.shapes.map((s) => <span key={s} className="rounded bg-raise px-1.5 text-dim">{s}</span>)}
          {e.hook && <span className="rounded bg-raise px-1.5 text-dim">hook</span>}
          <span className="ml-auto">{e.draft ? "draft" : e.used?.videos ? `in ${e.used.videos} film${e.used.videos > 1 ? "s" : ""}` : "unused"}</span>
        </span>
      </button>
    </div>
  );
}

function Detail({ e, projects, onClose, onChanged, onMsg }: { e: Effect; projects: { id: string; name: string }[]; onClose: () => void; onChanged: () => void; onMsg: (m: string) => void }) {
  const [code, setCode] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const draft = !!e.draft;
  useEffect(() => {
    setCode(null);
    setShowCode(false);
  }, [e.id]);
  const loadCode = async () => {
    setShowCode(!showCode);
    if (code == null) setCode(await fetch(`/api/video/vfx/${e.id}/source${draft ? "?draft=1" : ""}`).then((r) => r.text()));
  };
  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      onMsg(done);
      onChanged();
      onClose();
    } catch (err) {
      onMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const perProject = Object.entries(e.used?.projects ?? {}).map(([id, n]) => `${projects.find((p) => p.id === id)?.name ?? id} ${n}`);
  return (
    <section className="grid gap-4 rounded-xl border border-line bg-panel p-4 shadow-[var(--shadow-card)] lg:grid-cols-[minmax(0,22rem)_1fr]">
      <EffectPreview e={e} live className="w-full rounded-lg" />
      <div className="grid min-w-0 content-start gap-3">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-[18px] font-semibold text-fg">{e.name}</h2>
          <code className="text-[12px] text-faint">{e.id}</code>
          <span className="text-[12px] text-faint">{TYPE_LABEL[e.type] ?? e.type} · {e.shapes.join(" · ")}</span>
          <button className={`${btnGhost} ml-auto`} onClick={onClose}>Close</button>
        </div>
        <p className="text-[13.5px] text-dim">{e.purpose}</p>
        {draft ? (
          <div className="grid gap-2 rounded-lg bg-raise px-3 py-2 text-[12.5px] text-dim">
            <span>Proposed by the agent{e.draft!.film ? ` from ${e.draft!.film}` : ""}. Approving runs the effect check (loads in Chromium, deterministic) and adds it to the catalog in <code>pipeline/vfx/{e.id}/</code> (commit it to keep it).</span>
            {e.draft!.problems.map((p) => <span key={p} className="text-warn">{p}</span>)}
            <span className="flex gap-2">
              <button className={btnPrimary} disabled={busy} onClick={() => act(() => api(`/video/vfx/drafts/${e.id}/approve`, { method: "POST" }), `${e.name} is in the catalog.`)}>{busy ? "Checking…" : "Approve"}</button>
              <button className={`${btnGhost} text-warn`} disabled={busy} onClick={() => confirm(`Discard the draft ${e.id}?`) && act(() => api(`/video/vfx/drafts/${e.id}`, { method: "DELETE" }), "Draft discarded.")}>Discard</button>
            </span>
          </div>
        ) : (
          <p className="text-[12.5px] text-faint">
            {e.used?.videos ? `Used in ${e.used.videos} film${e.used.videos > 1 ? "s" : ""}${perProject.length ? ` (${perProject.join(", ")})` : ""}.` : "Not used in a film yet."}
            {e.pinnedBy?.length ? ` Pinned by ${e.pinnedBy.join(", ")}.` : ""}
          </p>
        )}
        <div className="grid gap-1">
          <span className="text-[11.5px] font-medium uppercase tracking-wide text-faint">API</span>
          <pre className="overflow-x-auto rounded-lg bg-raise px-3 py-2 text-[12px] text-fg">{e.api}</pre>
        </div>
        {e.params.length > 0 && (
          <table className="w-full text-left text-[12.5px]">
            <thead className="text-[11.5px] text-faint">
              <tr><th className="py-1 pr-3 font-medium">Param</th><th className="py-1 pr-3 font-medium">Type</th><th className="py-1 pr-3 font-medium">Default</th><th className="py-1 font-medium">What it does</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {e.params.map((p) => (
                <tr key={p.name} className="align-top">
                  <td className="py-1 pr-3"><code className="text-fg">{p.name}</code></td>
                  <td className="py-1 pr-3 text-faint">{p.type}</td>
                  <td className="py-1 pr-3 text-faint">{p.default === undefined ? "" : JSON.stringify(p.default)}</td>
                  <td className="py-1 text-dim">{p.doc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="grid gap-1">
          <span className="flex items-center gap-2 text-[11.5px] font-medium uppercase tracking-wide text-faint">
            Usage in a film
            <CopyButton text={e.usage} className={`${btnGhost} normal-case`} />
          </span>
          <pre className="overflow-x-auto rounded-lg bg-raise px-3 py-2 text-[12px] text-fg">{e.usage}</pre>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-faint">
          <button className={btn} onClick={loadCode}>{showCode ? "Hide code" : "Show effect.js"}</button>
          {e.source && <span>{e.source}</span>}
        </div>
        {showCode && <pre className="max-h-96 overflow-auto rounded-lg bg-raise px-3 py-2 text-[11.5px] text-fg">{code ?? "…"}</pre>}
      </div>
    </section>
  );
}

export default function VideoEffects() {
  const [refresh, setRefresh] = useState(0);
  const cat = useCatalog(refresh);
  const [type, setType] = useState("all");
  const [shape, setShape] = useState("any");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const all = useMemo(() => [...(cat?.drafts ?? []), ...(cat?.effects ?? [])], [cat]);
  const list = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return (cat?.effects ?? []).filter((e) => (type === "all" || e.type === type) && (shape === "any" || e.shapes.includes(shape)) && (!ql || `${e.id} ${e.name} ${e.purpose}`.toLowerCase().includes(ql)));
  }, [cat, type, shape, q]);
  const current = all.find((e) => e.id === open) ?? null;
  const chip = (on: boolean) => `rounded-full px-2.5 py-1 text-[12.5px] ${on ? "bg-fg text-white" : "bg-raise text-dim hover:text-fg"}`;
  const counts = useMemo(() => Object.fromEntries((cat?.types ?? []).map((t) => [t, (cat?.effects ?? []).filter((e) => e.type === t).length])), [cat]);

  return (
    <div className="grid gap-5 pb-24">
      <header>
        <h1 className="text-[26px] font-semibold leading-tight text-fg">Effects</h1>
        <p className="mt-0.5 text-[13.5px] text-dim">
          Reusable motion the agent builds films from: kinetic text, transitions, UI motion, depth, camera moves and layout templates. Each one is driven by the film's own clock, so it renders frame-exact. Pin effects on a project, a prompt or a scene; the agent rotates layouts and hook treatments so films stop looking alike.
        </p>
      </header>

      {msg && <div className="rounded-lg border border-line bg-panel px-3 py-2 text-[13px] text-fg">{msg}</div>}

      {!!cat?.drafts.length && (
        <section className="grid gap-2">
          <h2 className="text-[14px] font-semibold text-fg">Proposed by the agent <span className="font-normal text-faint">· approve to add to the catalog</span></h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {cat.drafts.map((e) => <Card key={`d-${e.id}`} e={e} onOpen={() => setOpen(e.id)} />)}
          </div>
        </section>
      )}

      {current && <Detail e={current} projects={cat?.projects ?? []} onClose={() => setOpen(null)} onChanged={() => setRefresh((n) => n + 1)} onMsg={setMsg} />}

      <div className="flex flex-wrap items-center gap-1.5">
        <button className={chip(type === "all")} onClick={() => setType("all")}>All {cat ? cat.effects.length : ""}</button>
        {(cat?.types ?? []).map((t) => (
          <button key={t} className={chip(type === t)} onClick={() => setType(t)}>{TYPE_LABEL[t] ?? t} {counts[t] || ""}</button>
        ))}
        <span className="mx-1 h-5 w-px bg-line" />
        {["any", ...(cat?.shapes ?? [])].map((s) => (
          <button key={s} className={chip(shape === s)} onClick={() => setShape(s)}>{s === "any" ? "Any shape" : SHAPE_LABEL[s] ?? s}</button>
        ))}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search effects" className="ml-auto w-48 rounded-md border border-line bg-panel px-2 py-1 text-[13px] text-fg placeholder:text-faint focus:border-dim focus:outline-none" />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {list.map((e) => <Card key={e.id} e={e} onOpen={() => { setOpen(e.id); window.scrollTo({ top: 0, behavior: "smooth" }); }} />)}
        {!cat && Array.from({ length: 8 }, (_, i) => <div key={i} className="aspect-square animate-pulse rounded-xl bg-raise" />)}
        {cat && !list.length && <p className="col-span-full py-6 text-[13px] text-faint">No effect matches.</p>}
      </div>
    </div>
  );
}
