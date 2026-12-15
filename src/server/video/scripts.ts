import type { Lang } from "./ledger";

// Parses the agent's SCRIPTS_OUT/{id}.md (format in prompts/video/scripts.md, section D) for the Video page.
// Tolerant: anything it can't read comes back empty and the page falls back to the raw file.

export type Post = { platform: string; caption: string; url: string | null };
export type LangScript = {
  words: number | null;
  seconds: number | null;
  lines: string[];
  gloss: { line: string; gloss: string }[];
  onscreen: string[];
  hashtags: string[];
  posts: Post[];
};
export type ParsedScripts = { langs: Partial<Record<Lang, LangScript>>; eleven: string | null };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function sections(md: string, level: "##" | "###") {
  const out: { title: string; body: string[] }[] = [];
  for (const line of md.split("\n")) {
    if (line.startsWith(`${level} `)) out.push({ title: line.slice(level.length + 1).trim(), body: [] });
    else if (level === "##" && line.startsWith("# ")) out.push({ title: "", body: [] });
    else if (level === "###" && line.startsWith("## ")) out.push({ title: "", body: [] });
    else out.at(-1)?.body.push(line);
  }
  return out;
}

const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const isTable = (l: string) => /^\s*\|/.test(l);
const isRule = (l: string) => /^\s*\|[\s:|-]+\|\s*$/.test(l);

// heads: language code -> heading label (from the registry), e.g. { en: "EN", dar: "DARIJA", ar: "AR" }
export function parseScripts(md: string, heads: Record<string, string>): ParsedScripts {
  const HEAD = Object.fromEntries(Object.entries(heads).map(([k, v]) => [k, esc(v)]));
  const top = sections(md, "##");
  const langs: Partial<Record<Lang, LangScript>> = {};
  const blank = (): LangScript => ({ words: null, seconds: null, lines: [], gloss: [], onscreen: [], hashtags: [], posts: [] });

  for (const l of Object.keys(HEAD) as Lang[]) {
    const s = top.find((x) => new RegExp(`^${HEAD[l]}\\b`).test(x.title));
    if (!s) continue;
    const ls = blank();
    ls.words = Number(s.title.match(/(\d+)\s*words/)?.[1]) || null;
    ls.seconds = Number(s.title.match(/~\s*([\d.]+)\s*s/)?.[1]) || null;
    let inGloss = false;
    for (const raw of s.body) {
      const line = raw.trim();
      if (!line) continue;
      if (/gloss/i.test(line) && !isTable(line)) {
        inGloss = true;
        continue;
      }
      if (isTable(line)) {
        if (isRule(line)) continue;
        const c = cells(line);
        if (c[0] === "#" || /^line$/i.test(c[1] ?? "")) continue;
        if (c.length >= 3) ls.gloss.push({ line: c[1]!, gloss: c[2]! });
        continue;
      }
      if (!inGloss) ls.lines.push(line);
    }
    langs[l] = ls;
  }

  // On-screen text: one table, a column per language.
  const on = top.find((x) => /^On-screen/i.test(x.title));
  if (on) {
    const rows = on.body.filter((l) => isTable(l) && !isRule(l)).map(cells);
    const header = rows.shift() ?? [];
    for (const l of Object.keys(HEAD) as Lang[]) {
      const col = header.findIndex((h) => new RegExp(`^${HEAD[l]}\\b`, "i").test(h));
      if (col >= 0 && langs[l]) langs[l]!.onscreen = rows.map((r) => r[col] ?? "");
    }
  }

  // Captions: "### EN" blocks with "Hashtags: …", "**platform**: caption" and the UTM link on the next line.
  const cap = top.find((x) => /^Captions/i.test(x.title));
  if (cap) {
    for (const sub of sections(`## x\n${cap.body.join("\n")}`, "###")) {
      const l = (Object.keys(HEAD) as Lang[]).find((k) => new RegExp(`^${HEAD[k]}\\b`).test(sub.title));
      if (!l || !langs[l]) continue;
      const body = sub.body.map((x) => x.trim()).filter(Boolean);
      for (let i = 0; i < body.length; i++) {
        const b = body[i]!;
        const tags = b.match(/^Hashtags?:\s*(.*)$/i);
        if (tags) langs[l]!.hashtags = tags[1]!.split(/\s+/).filter((t) => t.startsWith("#"));
        const post = b.match(/^\*\*([^*]+)\*\*:\s*(.*)$/);
        if (post) {
          const next = body[i + 1];
          const url = next && /^https?:\/\//.test(next) ? next : (post[2]!.match(/https?:\/\/\S+/)?.[0] ?? null);
          langs[l]!.posts.push({ platform: post[1]!.trim().toLowerCase(), caption: post[2]!.replace(url ?? "\u0000", "").trim(), url });
        }
      }
    }
  }

  const el = top.find((x) => /^ElevenLabs/i.test(x.title));
  return { langs, eleven: el ? el.body.join("\n").trim() || null : null };
}
