import { useEffect, useState } from "react";
import { Link, Redirect, Route, Switch, useLocation } from "wouter";
import { usePoll } from "./api";
import VideoPage from "./pages/Video";
import VideoDetail from "./pages/VideoDetail";
import VideoEditor from "./pages/VideoEditor";
import VideoProject from "./pages/VideoProject";
import VideoLanguages from "./pages/VideoLanguages";
import VideoMusic from "./pages/VideoMusic";
import VideoSfx from "./pages/VideoSfx";
import VideoEffects from "./pages/VideoEffects";
import VideoSettings, { fmtBytes } from "./pages/VideoSettings";
import { ProjectDot } from "./video/shared";
import { AgentCard } from "./video/AgentCard";
import { RunDetail, RunsList } from "./pages/Runs";

export type NavProject = { id: string; name: string; accent: string | null; enabled: boolean; perDay: number; made: number; videos: number; needsVoice: number; ready: number; ideas: number };
type Nav = { running: boolean; runStartedAt: number | null; enabled: boolean; paused: boolean; total: number; storage: { total: number; capBytes: number | null; work: number } | null; projects: NavProject[] };

function Mark() {
  return (
    <svg viewBox="0 0 64 64" className="size-7 shrink-0" aria-hidden>
      <rect width="64" height="64" rx="15" fill="#26251f" />
      <path d="M11 24h10" stroke="#e8825f" strokeWidth="3.4" strokeLinecap="round" opacity=".55" />
      <path d="M6 32h15" stroke="#e8825f" strokeWidth="3.4" strokeLinecap="round" />
      <path d="M13 40h8" stroke="#e8825f" strokeWidth="3.4" strokeLinecap="round" opacity=".35" />
      <path d="M27.5 19.6c0-2 2.2-3.2 3.9-2.2l17.6 10.9c1.6 1 1.6 3.4 0 4.4L31.4 43.6c-1.7 1-3.9-.2-3.9-2.2z" fill="#fff" />
    </svg>
  );
}

const ICONS: Record<string, React.ReactNode> = {
  home: <path d="M4 9.5 10 4l6 5.5V16H4z" />,
  langs: <><circle cx="10" cy="10" r="6.5" /><path d="M3.5 10h13M10 3.5c2 2 2.8 4.2 2.8 6.5S12 14.5 10 16.5M10 3.5C8 5.5 7.2 7.7 7.2 10S8 14.5 10 16.5" /></>,
  plus: <path d="M10 5v10M5 10h10" />,
  music: <><path d="M8 14.5V5l8-1.5V13" /><circle cx="6" cy="14.5" r="2" /><circle cx="14" cy="13" r="2" /></>,
  sounds: <><path d="M4 8v4h3l4 3.5v-11L7 8z" /><path d="M14 7.5c.9.8 1.4 1.6 1.4 2.5s-.5 1.7-1.4 2.5" /></>,
  effects: <><path d="M10 3.5l1.6 4.9 4.9 1.6-4.9 1.6L10 16.5l-1.6-4.9L3.5 10l4.9-1.6z" /></>,
  runs: <><path d="M4 5h12M4 10h8M4 15h10" /><circle cx="15.5" cy="10" r="1.2" /></>,
  // cog (Lucide "settings", ISC), drawn on 24 and scaled to the 20 grid; stroke 1.92 x 0.833 = 1.6
  gear: <g transform="scale(0.8333)" strokeWidth={1.92}><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></g>,
};

function Icon({ name, className = "size-[18px]" }: { name: string; className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={`${className} shrink-0`} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {ICONS[name]}
    </svg>
  );
}

const row = (active: boolean) =>
  `flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[14px] transition-colors ${active ? "bg-black/[0.06] font-medium text-fg" : "text-dim hover:bg-black/[0.04] hover:text-fg"}`;

function Count({ n, tone = "text-faint" }: { n: number; tone?: string }) {
  return n ? <span className={`ml-auto text-[12px] tnum ${tone}`}>{n}</span> : null;
}

function Sidebar({ onGo }: { onGo?: () => void }) {
  const [loc] = useLocation();
  const { data } = usePoll<Nav>("/video/nav", 15000);
  const projectOf = loc.match(/^\/video\/(?:p|projects)\/([^/]+)/)?.[1] ?? null;
  const isHome = loc === "/video";

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto px-3 py-4">
      <Link href="/video" onClick={onGo} className="flex items-center gap-2.5 px-1.5" aria-label="ClaudeMotionStudio home">
        <Mark />
        <span className="text-[15px] font-semibold tracking-tight text-fg">Claude<span className="text-[#d9653b]">Motion</span>Studio</span>
      </Link>

      <nav className="grid gap-px">
        <Link href="/video" onClick={onGo} className={row(isHome)}>
          <Icon name="home" />
          All videos
          <Count n={data?.total ?? 0} />
        </Link>
        <Link href="/video/languages" onClick={onGo} className={row(loc.startsWith("/video/languages"))}>
          <Icon name="langs" />
          Languages
        </Link>
        <Link href="/video/music" onClick={onGo} className={row(loc.startsWith("/video/music"))}>
          <Icon name="music" />
          Music
        </Link>
        <Link href="/video/sounds" onClick={onGo} className={row(loc.startsWith("/video/sounds"))}>
          <Icon name="sounds" />
          Sounds
        </Link>
        <Link href="/video/effects" onClick={onGo} className={row(loc.startsWith("/video/effects"))}>
          <Icon name="effects" />
          Effects
        </Link>
        <Link href="/video/runs" onClick={onGo} className={row(loc.startsWith("/video/runs"))}>
          <Icon name="runs" />
          Agent runs
          {data?.running && <span className="ml-auto size-2 animate-pulse rounded-full bg-info" title="The agent is working" />}
        </Link>
        <Link href="/video/settings" onClick={onGo} className={row(loc.startsWith("/video/settings"))}>
          <Icon name="gear" />
          Settings
          {data?.storage?.capBytes != null && data.storage.total > data.storage.capBytes && <span className="ml-auto size-2 rounded-full bg-warn" title="Over the storage cap" />}
        </Link>
      </nav>

      <div className="grid gap-px">
        <div className="flex h-7 items-center px-2.5 text-[12px] font-medium text-faint">
          Projects
          <Link href="/video/projects/new" onClick={onGo} className="-mr-1 ml-auto grid size-6 place-items-center rounded-md hover:bg-black/[0.05] hover:text-fg" title="New project" aria-label="New project">
            <Icon name="plus" className="size-4" />
          </Link>
        </div>
        {data?.projects.map((p) => (
          <div key={p.id} className="group relative">
            <Link
              href={`/video/p/${p.id}`}
              onClick={onGo}
              className={`${row(projectOf === p.id)} pr-9 ${p.enabled ? "" : "opacity-55"}`}
              title={p.perDay ? `${p.made}/${p.perDay} made today` : "Only on request"}
            >
              <ProjectDot accent={p.accent} className="size-2.5" />
              <span className="truncate">{p.name}</span>
              {p.needsVoice ? <Count n={p.needsVoice} tone="font-medium text-hot" /> : <Count n={p.videos} />}
            </Link>
            <Link
              href={`/video/projects/${p.id}`}
              onClick={onGo}
              className="absolute right-1 top-1 grid size-6 place-items-center rounded-md text-faint hover:bg-raise hover:text-fg"
              title={`${p.name} settings`}
              aria-label={`${p.name} settings`}
            >
              <Icon name="gear" className="size-4" />
            </Link>
          </div>
        ))}
        {data && !data.projects.length && (
          <Link href="/video/projects/new" onClick={onGo} className="px-2.5 py-1 text-[13px] text-info hover:underline">Add your first project</Link>
        )}
      </div>

      <div className="mt-auto grid gap-2">
      {data?.storage && <StorageMeter s={data.storage} onGo={onGo} />}
      {data && <AgentCard running={data.running} paused={data.paused} enabled={data.enabled} onGo={onGo} />}
      </div>
    </div>
  );
}

// Disk use in the sidebar footer, links to Settings > Storage.
function StorageMeter({ s, onGo }: { s: NonNullable<Nav["storage"]>; onGo?: () => void }) {
  const over = s.capBytes != null && s.total > s.capBytes;
  const pct = s.capBytes ? Math.min(100, (s.total / s.capBytes) * 100) : null;
  return (
    <Link href="/video/settings" onClick={onGo} className="block rounded-lg px-2.5 py-1.5 text-[12px] text-faint transition-colors hover:bg-black/[0.04] hover:text-dim" aria-label={`Storage: ${fmtBytes(s.total)} used${s.capBytes ? ` of ${fmtBytes(s.capBytes)}` : ""}${over ? ", over the cap" : ""}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span>Storage</span>
        <span className={`tnum ${over ? "font-medium text-warn" : "text-dim"}`}>{fmtBytes(s.total)}{s.capBytes ? ` / ${fmtBytes(s.capBytes)}` : ""}</span>
      </div>
      {pct != null && (
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-black/[0.07]" aria-hidden>
          <div className={`h-full rounded-full ${over ? "bg-warn" : pct > 85 ? "bg-hot" : "bg-fg/60"}`} style={{ width: `${pct}%` }} />
        </div>
      )}
    </Link>
  );
}

// Desktop: fixed sidebar. Mobile: top bar + slide-in drawer.
function Shell() {
  const [open, setOpen] = useState(false);
  const [loc] = useLocation();
  useEffect(() => setOpen(false), [loc]);
  return (
    <>
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-64 border-r border-line bg-side lg:block">
        <Sidebar />
      </aside>
      <header className="sticky top-0 z-20 border-b border-line bg-side pt-[env(safe-area-inset-top)] lg:hidden">
        <div className="flex h-12 items-center gap-3 px-3">
          <button onClick={() => setOpen(true)} className="-ml-1 rounded-md p-2 text-dim hover:bg-black/[0.05] hover:text-fg" aria-label="Open menu">
            <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
              <path d="M3 6h14M3 10h14M3 14h14" />
            </svg>
          </button>
          <Link href="/video" className="flex items-center gap-2" aria-label="ClaudeMotionStudio home">
            <Mark />
            <span className="text-[15px] font-semibold tracking-tight text-fg">Claude<span className="text-[#d9653b]">Motion</span>Studio</span>
          </Link>
        </div>
      </header>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <aside className="drawer absolute inset-y-0 left-0 w-72 border-r border-line bg-side pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]" onClick={(e) => e.stopPropagation()}>
            <Sidebar onGo={() => setOpen(false)} />
          </aside>
        </div>
      )}
    </>
  );
}

const wide = "mx-auto max-w-6xl px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-3 lg:px-8 lg:pt-8";

export default function App() {
  const [loc] = useLocation();
  // the editor is full screen: no sidebar
  const edit = loc.match(/^\/video\/([^/]+)\/edit(?:\/([^/]+))?\/?$/);
  if (edit) return <VideoEditor key={edit[1]} id={edit[1]!} initialLang={edit[2]} />;
  return (
    <>
      <Shell />
      <div className="lg:pl-64">
        <Switch>
          <Route path="/"><Redirect to="/video" /></Route>
          <Route path="/video/languages"><main className="mx-auto max-w-4xl px-4 pt-3 lg:px-8 lg:pt-8"><VideoLanguages /></main></Route>
          <Route path="/video/settings"><main className="mx-auto max-w-4xl px-4 pt-3 lg:px-8 lg:pt-8"><VideoSettings /></main></Route>
          <Route path="/video/music"><main className="mx-auto max-w-4xl px-4 pt-3 lg:px-8 lg:pt-8"><VideoMusic /></main></Route>
          <Route path="/video/sounds"><main className="mx-auto max-w-4xl px-4 pt-3 lg:px-8 lg:pt-8"><VideoSfx /></main></Route>
          <Route path="/video/effects"><main className="mx-auto max-w-6xl px-4 pt-3 lg:px-8 lg:pt-8"><VideoEffects /></main></Route>
          <Route path="/video/runs/:id">{(p) => <main className="mx-auto max-w-4xl px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-3 lg:px-8 lg:pt-8"><RunDetail key={p.id} id={p.id} /></main>}</Route>
          <Route path="/video/runs"><main className="mx-auto max-w-5xl px-4 pb-16 pt-3 lg:px-8 lg:pt-8"><RunsList /></main></Route>
          <Route path="/video/projects/:id">{(p) => <main className="mx-auto max-w-6xl px-4 pt-3 lg:px-8 lg:pt-8"><VideoProject id={p.id} /></main>}</Route>
          <Route path="/video/p/:pid">{(p) => <main className={wide}><VideoPage key={p.pid} projectId={p.pid} /></main>}</Route>
          <Route path="/video/:id/:lang">{(p) => <main className={wide}><VideoDetail id={p.id} initialLang={p.lang} /></main>}</Route>
          <Route path="/video/:id">{(p) => <main className={wide}><VideoDetail id={p.id} /></main>}</Route>
          <Route path="/video"><main className={wide}><VideoPage projectId={null} /></main></Route>
          <Route>
            <main className={wide}>
              <p className="py-10 text-dim">This page doesn't exist. <Link href="/video" className="text-fg underline">Back to the studio</Link></p>
            </main>
          </Route>
        </Switch>
      </div>
    </>
  );
}
