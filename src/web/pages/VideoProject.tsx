import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { api } from "../api";
import { EffectPins } from "../video/library";
import { AspectPicker, btn, btnGhost, btnPrimary, FormatPicker, type Aspect, LANG_NAME, useLanguages, type Lang, type Length, type Pace } from "../video/shared";

type Brand = {
  base_url?: string;
  landing?: Partial<Record<Lang, string>>;
  utm_campaign?: string;
  whatsapp_url?: string;
  accent?: string;
  accent2?: string;
  ground?: string;
  ink?: string;
  font?: string;
  logo?: string;
};
type Setup = { id: number; status: string; note: string | null; createdAt: string; doneAt: string | null } | null;
type RepoCheck = { url: string; ok: boolean; error?: string; name: string };

// "Set up with agent": describe it, paste the repos, the agent writes the brief and the brand.
function AgentSetup() {
  const [, go] = useLocation();
  const ALL_LANGS = useLanguages().map((l) => l.code);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [repoText, setRepoText] = useState("");
  const [site, setSite] = useState("");
  const [langs, setLangs] = useState<Lang[]>(["en", "fr"]);
  const [checks, setChecks] = useState<RepoCheck[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urls = repoText.split(/[\s,]+/).map((u) => u.trim()).filter(Boolean);

  const check = async () => {
    if (!urls.length) return;
    setChecking(true);
    try {
      setChecks((await api<{ repos: RepoCheck[] }>("/video/repos/check", { method: "POST", json: { urls } })).repos);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setChecking(false);
    }
  };
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ project: { id: string }; repos: RepoCheck[] }>("/video/projects/setup", { method: "POST", json: { name, description, repos: urls, site, langs } });
      go(`/video/projects/${r.project.id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const status = (u: string) => checks?.find((c) => c.url === u);

  return (
    <Section title="Set up with the agent" hint="Tell it what the product is and where the code lives. It clones the repos, reads the docs, landing copy, pricing and theme, then writes the brief and the brand. You review it after.">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={label}>Name<input className={field} value={name} placeholder="Optional: taken from the repo" onChange={(e) => setName(e.target.value)} /></label>
        <label className={label}>Site<input className={field} value={site} placeholder="https://example.com (optional)" onChange={(e) => setSite(e.target.value)} /></label>
      </div>
      <label className={label}>
        About it
        <textarea
          rows={5}
          className={`${field} resize-y leading-relaxed`}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What it is, who buys it, what makes it different, the tone you want, anything the agent must never say (prices, claims, old names)…"
        />
      </label>
      <label className={label}>
        GitHub repos (one per line)
        <textarea
          rows={3}
          spellCheck={false}
          className={`${field} resize-y font-mono text-[13px]`}
          value={repoText}
          onChange={(e) => {
            setRepoText(e.target.value);
            setChecks(null);
          }}
          onBlur={check}
          placeholder={"https://github.com/you/landing.git\nhttps://github.com/you/app.git"}
        />
      </label>
      {urls.length > 0 && (
        <div className="grid gap-1.5">
          {urls.map((u) => {
            const c = status(u);
            return (
              <div key={u} className="flex items-center gap-2 text-[12.5px]">
                <span className={`grid size-4 shrink-0 place-items-center rounded-full text-[10px] ${!c ? "bg-raise text-faint" : c.ok ? "bg-go text-white" : "bg-warn text-white"}`}>{!c ? (checking ? "…" : "?") : c.ok ? "✓" : "!"}</span>
                <span className="truncate font-mono text-fg">{u}</span>
                {c && !c.ok && <span className="shrink-0 text-warn">{c.error}</span>}
              </div>
            );
          })}
          <button className={`${btnGhost} w-fit`} disabled={checking} onClick={check}>{checking ? "Checking access…" : "Check access"}</button>
        </div>
      )}
      <div className={label}>
        Languages
        <div className="flex gap-1.5">
          {ALL_LANGS.map((l) => {
            const on = langs.includes(l);
            return (
              <button key={l} disabled={on && langs.length === 1} onClick={() => setLangs(on ? langs.filter((x) => x !== l) : ALL_LANGS.filter((x) => x === l || langs.includes(x)))} className={`rounded-lg border px-3 py-1.5 text-[13px] font-medium ${on ? "border-info/50 bg-info/15 text-fg" : "border-line text-faint hover:text-fg"}`}>
                {LANG_NAME[l]}
              </button>
            );
          })}
        </div>
      </div>
      {error && <div className="rounded-xl border border-warn/30 bg-warn/10 px-4 py-2.5 text-[13px] text-warn">{error}</div>}
      <div className="flex items-center gap-3">
        <span className="text-[12px] text-faint">Repos that this Mac can't read are skipped.</span>
        <button className={`${btnPrimary} ml-auto px-5`} disabled={busy || (!description.trim() && !urls.length) || (checks != null && urls.length > 0 && !checks.some((c) => c.ok))} onClick={create}>
          {busy ? "Checking repos and creating…" : "Create and set up"}
        </button>
      </div>
    </Section>
  );
}

type Project = { id: string; name: string; prefix: string; brief: string; sources: { name: string; url: string }[]; brand: Brand; langs: Lang[]; perDay: number; enabled: boolean; length: Length; pace: Pace; music?: string | null; aspect?: Aspect; vfx?: string[] };

const BRIEF_TEMPLATE = `# {name}

## Product
- What it is, for whom, in one or two lines.
- Plans and prices (exact), or "never mention prices".
- What it does NOT do (never claim these).

## Source files (re-read every run; under SOURCES_DIR)
| What | File |
|---|---|
| Product facts | repo/README.md |

## Audience and tone
- Who watches, what they care about, words to avoid.

## Pillars (what each means here)
1. pain point → 2. before/after → 3. demo → 4. use case → 5. build in public → 6. tip

## Look
- Video mode values and their colours, logo, font, mockup style, fake data style.

## CTAs
- Allowed calls to action and the site.

## Extra gates
1. The product name is spelled exactly "{name}".
`;

const field = "w-full rounded-lg border border-line bg-panel px-3 py-2 text-[14px] text-fg placeholder:text-faint focus:border-dim focus:outline-none";
const label = "grid gap-1.5 text-[12.5px] text-dim";

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-4 rounded-2xl border border-line p-5">
      <div>
        <h2 className="text-[15px] font-semibold text-fg">{title}</h2>
        {hint && <p className="mt-0.5 text-[12.5px] text-faint">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function Color({ value, onChange, name }: { value?: string; onChange: (v: string) => void; name: string }) {
  return (
    <label className={label}>
      {name}
      <span className="flex items-center gap-2">
        <input type="color" value={value || "#000000"} onChange={(e) => onChange(e.target.value)} className="h-9 w-10 cursor-pointer rounded-md border border-line bg-ink p-0.5" />
        <input value={value ?? ""} onChange={(e) => onChange(e.target.value)} placeholder="#hex" className={`${field} font-mono`} />
      </span>
    </label>
  );
}

export default function VideoProject({ id }: { id: string }) {
  const isNew = id === "new";
  const [, go] = useLocation();
  const ALL_LANGS = useLanguages().map((l) => l.code);
  const [tracks, setTracks] = useState<{ id: string; name: string; mood: string; enabled: boolean }[]>([]);
  useEffect(() => {
    api<{ id: string; name: string; mood: string; enabled: boolean }[]>("/video/music").then((t) => setTracks(t.filter((x) => x.enabled))).catch(() => {});
  }, []);
  const [p, setP] = useState<Project | null>(isNew ? { id: "", name: "", prefix: "", brief: "", sources: [], brand: {}, langs: ["en", "fr"], perDay: 0, enabled: true, length: "standard", pace: "balanced" } : null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [logoV, setLogoV] = useState(0);
  const [mode, setMode] = useState<"agent" | "hand">("agent");
  const [setup, setSetup] = useState<Setup>(null);
  const [running, setRunning] = useState(false);
  const logoInput = useRef<HTMLInputElement>(null);

  const load = () =>
    api<{ project: Project; setup: Setup; running: boolean }>(`/video/projects/${id}`)
      .then((r) => {
        setP(r.project);
        setSetup(r.setup);
        setRunning(r.running);
      })
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    if (isNew) return;
    load();
  }, [id]);
  // while the agent sets the project up, poll and refresh the form when it is done
  useEffect(() => {
    if (setup?.status !== "pending") return;
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [setup?.status]);

  if (error) return <div className="py-10 text-warn">{error}</div>;
  if (!p) return <div className="py-10 text-faint">Loading…</div>;
  const set = (patch: Partial<Project>) => setP({ ...p, ...patch });
  const brand = (patch: Partial<Brand>) => setP({ ...p, brand: { ...p.brand, ...patch } });

  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const body = { ...p, sources: p.sources.filter((s) => s.name.trim() && s.url.trim()) };
      if (isNew) {
        const r = await api<Project>("/video/projects", { method: "POST", json: body });
        go(`/video/projects/${r.id}`);
        return;
      }
      setP(await api<Project>(`/video/projects/${p.id}`, { method: "PUT", json: body }));
      setMsg({ ok: true, text: "Saved. The agent uses it from its next run." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const uploadLogo = async (file: File | undefined) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`/api/video/projects/${p.id}/logo`, { method: "POST", body: fd });
    const b = await res.json().catch(() => ({}));
    if (!res.ok) return setMsg({ ok: false, text: b.error ?? `HTTP ${res.status}` });
    setP(b as Project);
    setLogoV(Date.now());
    setMsg({ ok: true, text: "Logo saved." });
  };

  const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);

  return (
    <div className="grid gap-5 pb-28">
      <div className="flex items-center gap-2">
        <Link href="/video" className={btnGhost}>← All videos</Link>
        <span className="text-faint">/</span>
        <span className="text-[13px] text-dim">{isNew ? "New project" : p.name}</span>
      </div>
      <header className="flex flex-wrap items-end gap-4">
        <div className="mr-auto">
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-fg">{isNew ? "New video project" : p.name}</h1>
          <p className="text-[13.5px] text-dim">The brief is what the agent knows about the product. Everything it says must trace back to it.</p>
        </div>
        {!isNew && (
          <label className="flex items-center gap-2 text-[13.5px] text-fg">
            <input type="checkbox" checked={p.enabled} onChange={(e) => set({ enabled: e.target.checked })} className="size-4 accent-[#6fd6a0]" />
            Enabled
          </label>
        )}
      </header>

      {isNew && (
        <div className="inline-flex w-fit rounded-xl bg-panel p-1 ring-1 ring-line">
          {(["agent", "hand"] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)} className={`rounded-lg px-4 py-1.5 text-[13.5px] font-medium ${mode === m ? "bg-raise text-fg shadow-sm" : "text-dim hover:text-fg"}`}>
              {m === "agent" ? "Set up with agent" : "Fill in by hand"}
            </button>
          ))}
        </div>
      )}
      {isNew && mode === "agent" ? <AgentSetup /> : <>

      {setup?.status === "pending" && (
        <div className="flex items-center gap-3 rounded-2xl border border-info/40 bg-info/10 px-5 py-4">
          <span className="size-2.5 animate-pulse rounded-full bg-info" />
          <div>
            <div className="text-[14px] font-medium text-fg">{running ? "The agent is setting this project up…" : "Setup is queued"}</div>
            <div className="text-[12.5px] text-dim">It clones the repos, reads them and writes the brief and brand below. This page updates on its own; you get a ping when it's done.</div>
          </div>
        </div>
      )}
      {setup && setup.status !== "pending" && setup.note && (
        <div className={`rounded-2xl border px-5 py-3 text-[13px] ${setup.status === "done" ? "border-go/30 bg-go/10 text-go" : "border-warn/30 bg-warn/10 text-warn"}`}>
          {setup.status === "done" ? "Set up by the agent: " : "Setup failed: "}{setup.note} Check the brief, especially "Open questions".
        </div>
      )}

      <Section title="Basics">
        <div className="grid gap-4 sm:grid-cols-3">
          <label className={`${label} sm:col-span-1`}>
            Name
            <input
              className={field}
              value={p.name}
              placeholder="Project name"
              onChange={(e) => set(isNew ? { name: e.target.value, id: slug(e.target.value), prefix: slug(e.target.value).replace(/-/g, "").slice(0, 3) } : { name: e.target.value })}
            />
          </label>
          <label className={label}>
            ID {isNew ? "" : "(fixed)"}
            <input className={`${field} font-mono`} value={p.id} disabled={!isNew} onChange={(e) => set({ id: slug(e.target.value) })} />
          </label>
          <label className={label}>
            Video ID prefix {isNew ? "" : "(fixed)"}
            <input className={`${field} font-mono`} value={p.prefix} disabled={!isNew} maxLength={6} onChange={(e) => set({ prefix: e.target.value.toLowerCase().replace(/[^a-z0-9]/g, "") })} />
            <span className="text-[11.5px] text-faint">Videos are named {p.prefix || "xx"}-20261213-01</span>
          </label>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className={label}>
            <span className="flex items-center gap-2">Languages <Link href="/video/languages" className="text-info hover:underline">Manage languages</Link></span>
            <div className="flex flex-wrap gap-1.5">
              {ALL_LANGS.map((l) => {
                const on = p.langs.includes(l);
                return (
                  <button
                    key={l}
                    disabled={on && p.langs.length === 1}
                    onClick={() => set({ langs: on ? p.langs.filter((x) => x !== l) : ALL_LANGS.filter((x) => x === l || p.langs.includes(x)) })}
                    className={`rounded-lg border px-3 py-1.5 text-[13px] font-medium ${on ? "border-info/50 bg-info/15 text-fg" : "border-line text-faint hover:text-fg"}`}
                  >
                    {LANG_NAME[l]}
                  </button>
                );
              })}
            </div>
          </div>
          <label className={label}>
            Videos per day, made on its own
            <input type="number" min={0} max={50} className={`${field} w-28`} value={p.perDay} onChange={(e) => set({ perDay: Math.max(0, Math.min(50, Number(e.target.value) || 0)) })} />
            <span className="text-[11.5px] text-faint">0 = only the videos you ask for in the studio.</span>
          </label>
        </div>
        <div className={label}>
          Default video format
          <FormatPicker length={p.length ?? "standard"} pace={p.pace ?? "balanced"} onChange={(f) => set(f)} />
          <span className="text-[11.5px] text-faint">Used for quota videos and for prompts that don't pick their own. Calm and longer = more story and longer holds, not slower talking.</span>
        </div>
        <div className={label}>
          Default shape
          <AspectPicker value={p.aspect ?? "9:16"} onChange={(a) => set({ aspect: a })} />
          <span className="text-[11.5px] text-faint">Any video can also be made in other shapes later from its page.</span>
        </div>
        <label className={label}>
          Music
          <select value={p.music ?? ""} onChange={(e) => set({ music: e.target.value || null })} className={`${field} w-fit`}>
            <option value="">The agent picks per video (by mood and pace, rotating)</option>
            {tracks.map((t) => <option key={t.id} value={t.id}>Always {t.name}{t.mood ? ` · ${t.mood}` : ""}</option>)}
          </select>
          <span className="text-[11.5px] text-faint">Manage tracks on the <Link href="/video/music" className="text-info hover:underline">Music</Link> page.</span>
        </label>
        <div className={label}>
          Pinned effects
          <EffectPins value={p.vfx ?? []} onChange={(vfx) => set({ vfx })} shape={p.aspect ?? "9:16"} label="Pin effects" />
          <span className="text-[11.5px] text-faint">Optional. Effects from the <Link href="/video/effects" className="text-info hover:underline">Effects</Link> catalog every film of this project should use (a signature transition, a layout). The agent still rotates the rest.</span>
        </div>
      </Section>

      <Section title="Brief" hint="Markdown. Product facts, prices, what it never does, audience, tone, the source files to read, pillars, look, CTAs, extra checks.">
        {!p.brief && (
          <button className={`${btn} w-fit`} onClick={() => set({ brief: BRIEF_TEMPLATE.replaceAll("{name}", p.name || "Product") })}>Start from the template</button>
        )}
        <textarea
          rows={22}
          value={p.brief}
          onChange={(e) => set({ brief: e.target.value })}
          spellCheck={false}
          className={`${field} resize-y font-mono text-[13px] leading-relaxed`}
          placeholder="# Product name&#10;&#10;## Product&#10;- …"
        />
      </Section>

      <Section title="Source repos" hint="Git repos the agent mirrors read-only and re-reads every run. The brief says which files in them matter.">
        <div className="grid gap-2">
          {p.sources.map((s, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)_auto]">
              <input className={`${field} font-mono`} placeholder="folder name" value={s.name} onChange={(e) => set({ sources: p.sources.map((x, j) => (j === i ? { ...x, name: e.target.value.replace(/[^A-Za-z0-9._-]/g, "") } : x)) })} />
              <input className={`${field} font-mono`} placeholder="https://github.com/you/repo.git" value={s.url} onChange={(e) => set({ sources: p.sources.map((x, j) => (j === i ? { ...x, url: e.target.value.trim() } : x)) })} />
              <button className={btnGhost} onClick={() => set({ sources: p.sources.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          ))}
          <button className={`${btn} w-fit`} onClick={() => set({ sources: [...p.sources, { name: "", url: "" }] })}>+ Add repo</button>
        </div>
      </Section>

      <Section title="Brand and links" hint="Used for the film template, captions and UTM links. The brief wins if they disagree.">
        <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
          <div className="grid content-start justify-items-start gap-2">
            <div className="grid size-28 place-items-center overflow-hidden rounded-2xl bg-[repeating-conic-gradient(#2e2b28_0_25%,#23211f_0_50%)] bg-[length:16px_16px] ring-1 ring-line">
              {!isNew && p.brand.logo ? <img src={`/api/video/projects/${p.id}/logo?v=${logoV}`} alt="logo" className="max-h-20 max-w-20 object-contain" onError={(e) => (e.currentTarget.style.display = "none")} /> : <span className="text-[12px] text-faint">No logo</span>}
            </div>
            <button className={btn} disabled={isNew} title={isNew ? "Save the project first" : ""} onClick={() => logoInput.current?.click()}>Upload logo</button>
            <input ref={logoInput} type="file" accept=".svg,.png,.webp,.jpg,.jpeg" className="hidden" onChange={(e) => uploadLogo(e.target.files?.[0])} />
            {p.brand.logo && <span className="max-w-28 truncate text-[11.5px] text-faint" title={p.brand.logo}>{p.brand.logo}</span>}
          </div>
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-4">
              <Color name="Accent" value={p.brand.accent} onChange={(v) => brand({ accent: v })} />
              <Color name="Accent 2" value={p.brand.accent2} onChange={(v) => brand({ accent2: v })} />
              <Color name="Background" value={p.brand.ground} onChange={(v) => brand({ ground: v })} />
              <Color name="Text" value={p.brand.ink} onChange={(v) => brand({ ink: v })} />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <label className={label}>Font<input className={field} value={p.brand.font ?? ""} placeholder="Geist" onChange={(e) => brand({ font: e.target.value })} /></label>
              <label className={label}>Site<input className={field} value={p.brand.base_url ?? ""} placeholder="https://example.com" onChange={(e) => brand({ base_url: e.target.value.trim() })} /></label>
              <label className={label}>UTM campaign<input className={`${field} font-mono`} value={p.brand.utm_campaign ?? ""} placeholder="shorts" onChange={(e) => brand({ utm_campaign: e.target.value.trim() })} /></label>
            </div>
            <div className="grid gap-4 sm:grid-cols-4">
              {p.langs.map((l) => (
                <label key={l} className={label}>
                  Landing path, {LANG_NAME[l]}
                  <input className={`${field} font-mono`} value={p.brand.landing?.[l] ?? ""} placeholder="/" onChange={(e) => brand({ landing: { ...p.brand.landing, [l]: e.target.value.trim() } })} />
                </label>
              ))}
              <label className={label}>WhatsApp link<input className={field} value={p.brand.whatsapp_url ?? ""} placeholder="empty = never mention it" onChange={(e) => brand({ whatsapp_url: e.target.value.trim() })} /></label>
            </div>
          </div>
        </div>
      </Section>

      </>}

      {!(isNew && mode === "agent") && <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-ink/95 backdrop-blur lg:left-64">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          {msg && <span className={`text-[13px] ${msg.ok ? "text-go" : "text-warn"}`}>{msg.text}</span>}
          <button className={`${btnPrimary} ml-auto px-5`} disabled={saving || !p.name || !p.id || !p.prefix} onClick={save}>
            {saving ? "Saving…" : isNew ? "Create project" : "Save"}
          </button>
        </div>
      </div>}
    </div>
  );
}
