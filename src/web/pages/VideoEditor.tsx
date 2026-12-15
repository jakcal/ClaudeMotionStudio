import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { api, usePoll } from "../api";
import Player, { type PlayerHandle } from "../video/Player";
import Timeline, { eGhost } from "../video/Timeline";
import { ASPECTS, LABEL, LANG_NAME, type Lang, type Video } from "../video/shared";

type LangInfo = { voice: boolean; film: boolean; seconds: number | null; filmVoice?: boolean };
type Detail = { video: Video; langs: Record<Lang, LangInfo>; project: { id: string; name: string } | null };

// The playhead clock shared by the player and the timeline (no page re-render per frame).
function useClock() {
  return useMemo(() => {
    let t = 0;
    let p = false;
    const subs = new Set<() => void>();
    const emit = () => subs.forEach((f) => f());
    return {
      get: () => t,
      playing: () => p,
      subscribe: (f: () => void) => {
        subs.add(f);
        return () => void subs.delete(f);
      },
      setTime: (x: number) => {
        t = x;
        emit();
      },
      setPlaying: (x: boolean) => {
        p = x;
        emit();
      },
    };
  }, []);
}

// Full-screen editor for one video: film, timeline, inspector. Reached from the video page's "Edit video".
export default function VideoEditor({ id, initialLang }: { id: string; initialLang?: string }) {
  const { data, error, reload } = usePoll<Detail>(`/video/${id}`, 30000);
  const [, go] = useLocation();
  const [lang, setLang] = useState<Lang | null>(initialLang ?? null);
  const playerRef = useRef<PlayerHandle>(null);
  const clock = useClock();
  const [rev, setRev] = useState(0); // bumps after a save: the player reloads the film
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ text: string; n: number } | null>(null);
  const say = (text: string) => setMsg((m) => ({ text, n: (m?.n ?? 0) + 1 }));
  const [insp, setInsp] = useState<HTMLElement | null>(null);
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 600, h: 600 });

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [data != null]);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 5000);
    return () => clearTimeout(t);
  }, [msg?.n]);
  useEffect(() => clock.setPlaying(false), [lang, rev]);
  useEffect(() => {
    if (!dirty) return;
    const on = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", on);
    return () => removeEventListener("beforeunload", on);
  }, [dirty]);
  const leave = (to: string) => (!dirty || confirm("Leave without saving your timeline changes?")) && go(to);

  if (!data) return <div className="dark-ui fixed inset-0 grid place-items-center text-[13px] text-faint">{error ?? "Loading editor…"}</div>;
  const v = data.video;
  const l: Lang = lang && v.langs.includes(lang) ? lang : v.langs[0]!;
  const info = data.langs[l];
  const base = `/api/video/${v.id}/film/${l}/`;
  const dim = ASPECTS[v.aspect ?? "9:16"];
  const shown = Math.max(200, Math.round(Math.min(box.h - 40, ((box.w - 48) * dim.h) / dim.w)));
  const hook = v.hooks?.[l] || v.hook_en;
  const switchLang = (x: Lang) => {
    if (x === l || (dirty && !confirm("Switch language without saving your timeline changes?"))) return;
    setLang(x);
    history.replaceState(null, "", `/video/${v.id}/edit/${x}`);
  };

  return (
    <div className="dark-ui fixed inset-0 flex flex-col overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[52px_minmax(0,1fr)_280px] lg:overflow-hidden">
      {/* top bar */}
      <header className="flex h-[52px] shrink-0 items-center gap-3 border-b border-line bg-ink px-3 lg:col-span-2">
        <Link
          href={`/video/${v.id}`}
          onClick={(e) => {
            e.preventDefault();
            leave(`/video/${v.id}`);
          }}
          className={eGhost}
        >
          <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 4.5 6.5 10l5.5 5.5" /></svg>
          Done
        </Link>
        <span className="h-5 w-px bg-line" />
        <div className="grid min-w-0 leading-tight">
          <span className="truncate text-[11px] text-faint">{data.project ? `${data.project.name} · ` : ""}Editing {LANG_NAME[l]}</span>
          <span dir="auto" className="truncate text-[13.5px] font-semibold text-fg" title={hook}>{hook}</span>
        </div>
        {v.langs.length > 1 && (
          <div className="inline-flex shrink-0 rounded-md bg-panel p-0.5 ring-1 ring-line">
            {v.langs.map((x) => (
              <button
                key={x}
                onClick={() => switchLang(x)}
                disabled={!data.langs[x]?.film}
                className={`rounded px-2.5 py-1 text-[12px] font-medium transition-colors disabled:opacity-35 ${x === l ? "bg-raise text-fg" : "text-dim hover:text-fg"}`}
                title={data.langs[x]?.film ? LANG_NAME[x] : `${LANG_NAME[x]}: no film yet`}
              >
                {LABEL[x]}
              </button>
            ))}
          </div>
        )}
        <div ref={setActions} className="ml-auto flex min-w-0 items-center gap-2" />
      </header>

      {/* stage */}
      <div ref={stage} className="relative grid min-h-[420px] place-items-center bg-[#09090a] p-5 lg:col-start-1 lg:row-start-2 lg:min-h-0">
        {info?.film && info.seconds ? (
          <Player
            key={`${v.id}-${l}-${rev}`}
            ref={playerRef}
            onTime={clock.setTime}
            onPlaying={clock.setPlaying}
            src={`${base}film.html?r=${rev}`}
            seconds={info.seconds}
            height={shown}
            filmW={dim.w}
            filmH={dim.h}
            voiceSrc={info.filmVoice ? `${base}assets/vo.mp3?r=${rev}` : info.voice ? `/api/video/${v.id}/voice/${l}?t=${v.updated_at}` : null}
          />
        ) : (
          <div className="grid max-w-sm gap-3 text-center text-[13px] text-dim">
            <p>{info?.film ? "This film has no length in its SPEC, so it can't be edited here." : `No ${LANG_NAME[l]} film yet. The agent builds it on its next run.`}</p>
            <Link href={`/video/${v.id}`} className="text-accent hover:underline">Back to the video</Link>
          </div>
        )}
      </div>

      {/* inspector */}
      <aside ref={setInsp} className="min-h-0 overflow-y-auto border-line bg-panel thin-scroll max-lg:border-t lg:col-start-2 lg:row-start-2 lg:border-l" />

      {/* timeline */}
      {info?.film && (
        <div className="h-[280px] shrink-0 border-t border-line lg:col-span-2 lg:row-start-3">
          <Timeline
            videoId={v.id}
            lang={l}
            player={playerRef}
            clock={clock}
            inspector={insp}
            actions={actions}
            onDirty={setDirty}
            onMsg={say}
            onSaved={() => {
              setRev((r) => r + 1);
              reload();
            }}
            onNote={async (text, opts) => {
              try {
                const r = await api<{ run: { started: boolean } | null }>(`/video/${v.id}/requests`, {
                  method: "POST",
                  json: opts?.extend ? { text, scope: "extend", voiceMode: opts.extend, lang: null } : { text, scope: "any", lang: l },
                });
                say(r.run?.started ? "Note sent. The agent is on it now." : "Note sent. The agent picks it up when the current run ends.");
              } catch (e) {
                say((e as Error).message);
              }
            }}
          />
        </div>
      )}

      {msg && (
        <div key={msg.n} role="status" className="rise fixed bottom-[296px] left-1/2 z-50 max-w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 rounded-lg bg-[#2a2a2e] px-4 py-2.5 text-[13px] text-fg shadow-[0_12px_40px_-8px_rgb(0_0_0/0.7)] ring-1 ring-white/10">
          {msg.text}
        </div>
      )}
    </div>
  );
}
