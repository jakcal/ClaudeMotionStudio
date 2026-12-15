// Video ledger CLI (prompts/video/core.md, section B). The only way the agent touches the studio DB.
//   bun scripts/video/ledger.ts list [--status s] [--day YYYY-MM-DD] [--since YYYY-MM-DD] [--project id]
//   bun scripts/video/ledger.ts get <id>
//   bun scripts/video/ledger.ts upsert '<json>'          (snake_case columns; renders/notified as objects)
//   bun scripts/video/ledger.ts set-status <id> <status> [reason]
//   bun scripts/video/ledger.ts alert-once <key>         exit 0 = new (recorded), 1 = sent in the last 24 h
//   bun scripts/video/ledger.ts stats                    today's counts (day in TIMEZONE)
//   bun scripts/video/ledger.ts requests [--video id]   pending edit requests from the Video page (oldest first)
//   bun scripts/video/ledger.ts request-done <req_id> <note…>      applied; note is shown to the user
//   bun scripts/video/ledger.ts request-reject <req_id> <reason…>  not applied (breaks a rule, unclear…)
//   bun scripts/video/ledger.ts request-wait <req_id> '<{"lang":["new line",…]}>' [note…]  extend + part voice: wait for the user's recording of just these lines
//   bun scripts/video/ledger.ts projects                 enabled projects (brief, sources, brand, langs, per_day)
//   bun scripts/video/ledger.ts project <id>             one project
//   bun scripts/video/ledger.ts project-save '<json>'    update a project (setup briefs): name, brief, sources, brand, langs, perDay
//   bun scripts/video/ledger.ts briefs                   pending studio prompts (make / brainstorm), oldest first
//   bun scripts/video/ledger.ts brief-done <id> <note…>  /  brief-reject <id> <reason…>
//   bun scripts/video/ledger.ts ideas [--status s] [--project id]
//   bun scripts/video/ledger.ts idea-add '<json>'        {"projectId","briefId","title","hook","angle","pillar","why"}
//   bun scripts/video/ledger.ts idea-set <id> <proposed|approved|dismissed|made> [video_id]
//   bun scripts/video/ledger.ts languages                the language registry: code, name, label (script heading), rtl, wordsPerSec, voice, guide
//   bun scripts/video/ledger.ts langs                    languages for NEW videos (video_langs, set on the Video page)
//   bun scripts/video/ledger.ts music                    the music library: id, name, mood, bpm, drop (s), duration, enabled, file
//   bun scripts/video/ledger.ts music-add <file> '<json>' add a track: {"name","mood","bpm","drop","source"} (drop omitted = guessed)
//   bun scripts/video/ledger.ts sfx                      the SFX library: recorded sounds for cues ["sfx:<id>", design s, gain] (enabled ones)
//   bun scripts/video/ledger.ts sfx-add <file> '<json>'  add a sound: {"name","tags","source","peak","gain"} (peak omitted = measured)
//   bun scripts/video/ledger.ts music-find [category] [page]   Mixkit tracks (free licence): category = genre or mood path ("mood/happy", "hip-hop"); no category = list categories
//   bun scripts/video/ledger.ts music-get <mixkit id> '<json>'  download a Mixkit track into the library ({"name","mood"}; BPM measured, drop guessed)
//   bun scripts/video/ledger.ts sfx-find <words…> | sfx-find --mixkit [category] [page]   Freesound CC0 search (needs FREESOUND_API_KEY) or Mixkit sound categories
//   bun scripts/video/ledger.ts sfx-get <mixkit|freesound> <id> '<json>'   download a sound into the library ({"name","tags","as"}: as = the cue id)
//   bun scripts/video/ledger.ts vfx [--project id]       the VFX catalog: id, type, purpose, shapes, api, usage (+ the project's pins and recent treatments)
//   bun scripts/video/ledger.ts vfx-show <id>            one effect: meta, params, usage snippet, effect.js path
//   bun scripts/video/ledger.ts vfx-check <video_id> [lang]   rotation check of the film's SPEC.vfx / hookFx / hookForm vs the project's previous films (exit 1 = fix it)
//   bun scripts/video/ledger.ts vfx-propose <film dir> <id>   propose <film>/vfx/<id>/{effect.js,meta.json,preview.html} for the catalog (the user approves it)
//   bun scripts/video/ledger.ts renders <video_id>       the studio's render jobs for a video (why a language was handed to you)
import { desc, eq } from "drizzle-orm";
import { db, schema } from "../../src/server/db/client";
import { getSettings } from "../../src/server/settings";
import { listLanguages } from "../../src/server/video/languages";
import { addIdea, finishBrief, finishRequest, getProject, saveProject, listBriefs, listIdeas, listProjects, listRequests, setIdea, IDEA_STATUSES } from "../../src/server/video/ledger";
import { alertOnce, getVideo, listVideos, setVideoStatus, todayStats, upsertVideo, type VideoStatus } from "../../src/server/video/ledger";

const [cmd, ...args] = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const print = (v: unknown) => console.log(JSON.stringify(v, null, 2));

try {
  switch (cmd) {
    case "list":
      print(listVideos({ status: flag("status"), day: flag("day"), sinceDay: flag("since") }).filter((v) => !flag("project") || v.project_id === flag("project")));
      break;
    case "get": {
      const v = getVideo(args[0] ?? "");
      if (!v) {
        console.error(`no video ${args[0]}`);
        process.exit(2);
      }
      print(v);
      break;
    }
    case "upsert":
      print(upsertVideo(JSON.parse(args[0] ?? "")));
      break;
    case "set-status":
      print(setVideoStatus(args[0] ?? "", args[1] as VideoStatus, args.slice(2).join(" ") || null));
      break;
    case "alert-once": {
      if (!args[0]) throw new Error("alert-once needs a key");
      const fresh = alertOnce(args[0]);
      console.log(fresh ? "new" : "sent in the last 24 h");
      process.exit(fresh ? 0 : 1);
    }
    case "projects":
      print(listProjects({ enabled: true }));
      break;
    case "project": {
      const p = getProject(args[0] ?? "");
      if (!p) throw new Error(`no project ${args[0]}`);
      print(p);
      break;
    }
    case "project-save": {
      const b = JSON.parse(args[0] ?? "");
      if (!b.id || !getProject(b.id)) throw new Error(`no project ${b.id}`);
      const { prefix: _p, createdAt: _c, updatedAt: _u, enabled: _e, ...patch } = b;
      if (patch.vfx != null) patch.vfx = (await import("../../src/server/video/vfx")).checkVfxIds(patch.vfx);
      print(saveProject(patch));
      break;
    }
    case "briefs":
      print(listBriefs({ status: "pending" }).reverse());
      break;
    case "brief-done":
    case "brief-reject":
      print(finishBrief(Number(args[0]), cmd === "brief-done" ? "done" : "rejected", args.slice(1).join(" ") || null));
      break;
    case "ideas":
      print(listIdeas({ status: flag("status"), projectId: flag("project") }).reverse());
      break;
    case "idea-add":
      print(addIdea(JSON.parse(args[0] ?? "")));
      break;
    case "idea-set":
      print(setIdea(Number(args[0]), args[1] as (typeof IDEA_STATUSES)[number], args[2]));
      break;
    case "requests":
      print(listRequests({ status: "pending", videoId: flag("video") }));
      break;
    case "request-wait": {
      const { waitRequest } = await import("../../src/server/video/ledger");
      print(waitRequest(Number(args[0]), JSON.parse(args[1] ?? "{}"), args.slice(2).join(" ") || null));
      break;
    }
    case "request-done":
    case "request-reject":
      print(finishRequest(Number(args[0]), cmd === "request-done" ? "done" : "rejected", args.slice(1).join(" ") || null));
      break;
    case "langs":
      print(getSettings().video_langs);
      break;
    case "music": {
      const { listMusic, trackFile } = await import("../../src/server/video/music");
      print(listMusic().map((t) => ({ ...t, file: trackFile(t.id) })));
      break;
    }
    case "music-add": {
      const { addMusic } = await import("../../src/server/video/music");
      if (!args[0]) throw new Error("music-add <file> '<json>'");
      print(await addMusic(args[0], JSON.parse(args[1] ?? "{}")));
      break;
    }
    case "sfx": {
      const { ensureSfx, listSfx, sfxFile } = await import("../../src/server/video/sfx");
      await ensureSfx();
      print(listSfx().filter((s) => s.enabled || args.includes("--all")).map((s) => ({ cue: `sfx:${s.id}`, name: s.name, tags: s.tags, duration: s.duration, peak: s.peak, gain: s.gain, enabled: s.enabled, file: sfxFile(s.id) })));
      break;
    }
    case "sfx-add": {
      const { addSfx } = await import("../../src/server/video/sfx");
      if (!args[0]) throw new Error("sfx-add <file> '<json>'");
      const s = await addSfx(args[0], JSON.parse(args[1] ?? "{}"));
      print({ cue: `sfx:${s.id}`, ...s });
      break;
    }
    case "music-find": {
      const { mixkitBrowse, mixkitCategories } = await import("../../src/server/video/sources");
      if (!args[0]) print((await mixkitCategories("music")).filter((c) => c.group !== "instrument").map((c) => c.path));
      else print((await mixkitBrowse("music", args[0], Number(args[1] ?? 1))).map(({ id, name, author, tags, duration }) => ({ id, name, author, tags: tags.join(", "), duration })));
      break;
    }
    case "music-get": {
      const { importMusic } = await import("../../src/server/video/sources");
      if (!args[0]) throw new Error("music-get <mixkit id> '<json>'");
      print(await importMusic({ id: Number(args[0]), ...JSON.parse(args[1] ?? "{}") }));
      break;
    }
    case "sfx-find": {
      const { freesoundSearch, mixkitBrowse, mixkitCategories } = await import("../../src/server/video/sources");
      const row = ({ source, id, name, tags, duration }: { source: string; id: number; name: string; tags: string[]; duration: number }) => ({ source, id, name, tags: tags.join(", "), duration });
      if (args[0] === "--mixkit") {
        if (!args[1]) print((await mixkitCategories("sfx")).map((c) => c.path));
        else print((await mixkitBrowse("sfx", args[1], Number(args[2] ?? 1))).map(row));
      } else {
        if (!args.length) throw new Error("sfx-find <words…> | sfx-find --mixkit [category] [page]");
        print((await freesoundSearch(args.join(" "))).map(row));
      }
      break;
    }
    case "sfx-get": {
      const { importSfx } = await import("../../src/server/video/sources");
      if (!["mixkit", "freesound"].includes(args[0] ?? "") || !args[1]) throw new Error("sfx-get <mixkit|freesound> <id> '<json>'");
      const s = await importSfx({ source: args[0] as "mixkit" | "freesound", id: Number(args[1]), ...JSON.parse(args[2] ?? "{}") });
      print({ cue: `sfx:${s.id}`, ...s });
      break;
    }
    case "vfx": {
      const { catalog, recentTreatments, vfxUsage } = await import("../../src/server/video/vfx");
      const pid = flag("project");
      const used = vfxUsage();
      const effects = catalog().map((m) => ({ id: m.id, name: m.name, type: m.type, purpose: m.purpose, shapes: m.shapes, hook: !!m.hook, api: m.api, films: used[m.id]?.videos ?? 0, ...(pid ? { inProject: used[m.id]?.projects[pid] ?? 0 } : {}) }));
      if (!pid) {
        print(effects);
        break;
      }
      const p = getProject(pid);
      if (!p) throw new Error(`no project ${pid}`);
      print({ pinned: p.vfx ?? [], recent: recentTreatments(pid, 5), effects });
      break;
    }
    case "vfx-show": {
      const { catalog } = await import("../../src/server/video/vfx");
      const { VFX_DIR } = await import("../../pipeline/render/vfx");
      const m = catalog().find((x) => x.id === args[0]);
      if (!m) throw new Error(`no effect ${args[0]} (ledger.ts vfx lists them)`);
      print({ ...m, file: `${VFX_DIR}/${m.id}/effect.js` });
      break;
    }
    case "vfx-check": {
      const { rotationProblems } = await import("../../src/server/video/vfx");
      const { videoConfig } = await import("../../src/server/video/config");
      const { parseSpec } = await import("../../pipeline/render/film");
      const v = getVideo(args[0] ?? "");
      if (!v) throw new Error(`no video ${args[0]}`);
      const lang = args[1] ?? v.langs[0]!;
      const { readFileSync } = await import("node:fs");
      const spec = parseSpec(readFileSync(`${videoConfig().workDir}/${v.id}/${lang}/film.html`, "utf8"));
      if (!spec) throw new Error("no SPEC block in the film");
      const errs = rotationProblems(v.project_id, v.id, spec);
      for (const e of errs) console.log(`FAIL ${e}`);
      console.log(errs.length ? `VFX ROTATION FAIL: ${errs.length}` : `VFX ROTATION PASS (${(spec.vfx as string[]).join(", ")}; hook ${spec.hookForm} via ${spec.hookFx})`);
      process.exit(errs.length ? 1 : 0);
    }
    case "vfx-propose": {
      const { proposeDraft } = await import("../../src/server/video/vfx");
      const { resolve } = await import("node:path");
      if (!args[0] || !args[1]) throw new Error("vfx-propose <film dir> <id>");
      print(proposeDraft(resolve(args[0]), args[1]));
      break;
    }
    case "languages":
      print(listLanguages());
      break;
    case "stats":
      print(todayStats());
      break;
    case "renders": {
      if (!args[0]) throw new Error("usage: renders <video_id>");
      const rows = db.select().from(schema.renderJobs).where(eq(schema.renderJobs.videoId, args[0])).orderBy(desc(schema.renderJobs.id)).limit(20).all();
      print(rows.map((r) => ({ id: r.id, lang: r.lang, kind: r.kind, state: r.state, reason: r.reason, error: r.error, log: r.log?.slice(-1500) ?? null, at: new Date(r.createdAt).toISOString() })));
      break;
    }
    default:
      console.error("usage: ledger.ts list|get|upsert|set-status|alert-once|stats|renders|langs|requests|request-done|request-reject|languages|projects|project|project-save|briefs|brief-done|brief-reject|ideas|idea-add|idea-set|music|music-add|music-find|music-get|sfx|sfx-add|sfx-find|sfx-get|vfx|vfx-show|vfx-check|vfx-propose");
      process.exit(2);
  }
} catch (e) {
  console.error((e as Error).message);
  process.exit(2);
}
