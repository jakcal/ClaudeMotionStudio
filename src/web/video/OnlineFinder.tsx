// "Find online" panel for the Music and Sounds pages: browse Mixkit by category (music and sounds,
// no key) or search Freesound (sounds, CC0 only, FREESOUND_API_KEY), preview, and add to the library.
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { btn, btnGhost } from "./shared";

type Item = { source: "mixkit" | "freesound"; id: number; name: string; author: string | null; tags: string[]; duration: number; preview: string; license: string; inLibrary: boolean };
type Category = { path: string; label: string; group: string };

const field = "rounded-md border border-line bg-panel px-2 py-1 text-[13px] text-fg placeholder:text-faint focus:border-dim focus:outline-none";
const GROUP: Record<string, string> = { genre: "Genres", mood: "Moods", instrument: "Instruments" };
const time = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : `${s.toFixed(s < 10 ? 1 : 0)} s`);

export function OnlineFinder({ kind, onAdded, onMsg }: { kind: "music" | "sfx"; onAdded: () => void; onMsg: (m: string) => void }) {
  const [source, setSource] = useState<"mixkit" | "freesound">("mixkit");
  const [cats, setCats] = useState<Category[]>([]);
  const [freesound, setFreesound] = useState(false);
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState(""); // submitted Freesound search
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const base = kind === "music" ? "/video/music" : "/video/sfx";

  useEffect(() => {
    if (kind === "music") api<Category[]>("/video/music/categories").then(setCats).catch((e) => setErr((e as Error).message));
    else api<{ freesound: boolean; categories: Category[] }>("/video/sfx/sources").then((r) => { setCats(r.categories); setFreesound(r.freesound); }).catch((e) => setErr((e as Error).message));
    return () => audio.current?.pause();
  }, [kind]);

  const load = () => {
    if (source === "freesound" && !query) return setItems([]);
    setItems(null);
    setErr(null);
    const qs = source === "freesound" ? `source=freesound&q=${encodeURIComponent(query)}&page=${page}` : `category=${encodeURIComponent(category)}&page=${page}`;
    api<Item[]>(`${base}/browse?${qs}`).then(setItems).catch((e) => { setErr((e as Error).message); setItems([]); });
  };
  useEffect(load, [source, category, query, page]);

  const play = (it: Item) => {
    audio.current?.pause();
    if (playing === it.id) return setPlaying(null);
    const a = new Audio(it.preview);
    a.volume = 0.8;
    a.onended = () => setPlaying(null);
    a.play().catch(() => setPlaying(null));
    audio.current = a;
    setPlaying(it.id);
  };

  const add = async (it: Item) => {
    setAdding(it.id);
    try {
      const body = kind === "music"
        ? { id: it.id, name: it.name, mood: it.tags.slice(0, 6).join(", "), author: it.author }
        : { source: it.source, id: it.id, name: it.name, tags: it.tags.slice(0, 6).join(", ") };
      const r = await api<{ id: string; name: string; bpm?: number | null; drop?: number; peak?: number }>(`${base}/import`, { method: "POST", json: body });
      onMsg(kind === "music"
        ? `Added ${r.name}${r.bpm ? `, ~${r.bpm} BPM` : ""}, drop guessed at ${r.drop} s: play it from the drop and fix it if it's off.`
        : `Added ${r.name} as sfx:${r.id}, hit at ${r.peak} s.`);
      setItems((xs) => xs?.map((x) => (x.id === it.id && x.source === it.source ? { ...x, inLibrary: true } : x)) ?? xs);
      onAdded();
    } catch (e) {
      onMsg((e as Error).message);
    } finally {
      setAdding(null);
    }
  };

  const groups = [...new Set(cats.map((c) => c.group))];
  return (
    <section className="grid gap-3 rounded-xl border border-line bg-panel p-4 shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-[14px] font-semibold text-fg">Find online</h2>
        {kind === "sfx" && (
          <span className="inline-flex rounded-lg bg-raise p-0.5 text-[12.5px]">
            {(["mixkit", "freesound"] as const).map((s) => (
              <button key={s} onClick={() => { setSource(s); setPage(1); }} className={`rounded-md px-2.5 py-1 ${source === s ? "bg-panel font-medium text-fg shadow-sm" : "text-dim hover:text-fg"}`}>
                {s === "mixkit" ? "Mixkit" : "Freesound"}
              </button>
            ))}
          </span>
        )}
      </div>

      {source === "mixkit" ? (
        <div className="flex flex-wrap items-center gap-2">
          <select className={`${field} max-w-full`} value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} aria-label="Category">
            <option value="">{kind === "music" ? "Featured" : "Popular"}</option>
            {groups.map((g) => (
              <optgroup key={g} label={GROUP[g] ?? "Categories"}>
                {cats.filter((c) => c.group === g).map((c) => <option key={c.path} value={c.path}>{c.label}</option>)}
              </optgroup>
            ))}
          </select>
          <span className="text-[12px] text-faint">Mixkit, free licence for commercial use, no attribution.</span>
        </div>
      ) : freesound ? (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); setPage(1); setQuery(q.trim()); }}>
          <input className={`${field} w-64`} placeholder="cash register, ui click, swoosh…" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className={btn} disabled={!q.trim()}>Search</button>
          <span className="text-[12px] text-faint">Freesound, CC0 only (no attribution), under 12 s.</span>
        </form>
      ) : (
        <p className="text-[12.5px] text-dim">
          Freesound search needs a free API key: create one at <a className="text-info hover:underline" href="https://freesound.org/apiv2/apply" target="_blank" rel="noreferrer">freesound.org/apiv2/apply</a>, add <code className="text-[12px]">FREESOUND_API_KEY=…</code> to the studio's <code className="text-[12px]">.env</code>, then <code className="text-[12px]">make restart</code>.
        </p>
      )}

      {err && <p className="text-[12.5px] text-warn">{err}</p>}
      <div className="max-h-[28rem] divide-y divide-line overflow-y-auto rounded-lg border border-line">
        {items?.map((it) => (
          <div key={`${it.source}-${it.id}`} className="flex items-center gap-3 px-3 py-2">
            <button onClick={() => play(it)} className={`grid size-8 shrink-0 place-items-center rounded-full ${playing === it.id ? "bg-fg text-white" : "bg-raise text-fg hover:bg-line"}`} aria-label={playing === it.id ? `Stop ${it.name}` : `Play ${it.name}`}>
              {playing === it.id ? <span className="size-2.5 rounded-sm bg-white" /> : <svg viewBox="0 0 20 20" className="ml-0.5 size-3.5" fill="currentColor" aria-hidden><path d="M6 4.5v11l9-5.5z" /></svg>}
            </button>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium text-fg">{it.name}{it.author && <span className="font-normal text-faint"> · {it.author}</span>}</div>
              <div className="truncate text-[11.5px] text-faint">{[time(it.duration), ...it.tags.slice(0, 6)].join(" · ")}</div>
            </div>
            {it.inLibrary ? (
              <span className="shrink-0 text-[12px] text-go">In library</span>
            ) : (
              <button className={btn} disabled={adding !== null} onClick={() => add(it)}>{adding === it.id ? "Adding…" : "Add"}</button>
            )}
          </div>
        ))}
        {items && !items.length && !err && <p className="px-3 py-5 text-[13px] text-faint">{source === "freesound" && !query ? "Search for a sound." : "Nothing here."}</p>}
        {!items && <div className="h-32 animate-pulse" />}
      </div>
      {(source === "mixkit" || query) && (
        <div className="flex items-center gap-2 text-[12.5px] text-dim">
          <button className={btnGhost} disabled={page <= 1 || !items} onClick={() => setPage(page - 1)}>← Prev</button>
          <span className="tnum">Page {page}</span>
          <button className={btnGhost} disabled={!items || items.length < 10} onClick={() => setPage(page + 1)}>Next →</button>
        </div>
      )}
    </section>
  );
}
