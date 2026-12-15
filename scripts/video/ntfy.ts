// bun scripts/video/ntfy.ts --title "…" [--click <url or /#/path>] [--priority n] [--tags a,b] [--message-file <path>]
// Radar's own notifier only (sendNtfy). A push is a short title + a link, nothing else: ntfy topics are public.
// --message-file is still accepted for old callers and ignored. --click defaults to the studio home;
// a value starting with "/" is relative to the app URL (e.g. /#/video/<id>).
import { getSettings } from "../../src/server/settings";
import { appUrl, sendNtfy } from "../../src/server/notify";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const title = flag("title");
if (!title) {
  console.error("usage: ntfy.ts --title … [--click url|/#/path] [--priority n] [--tags a,b]");
  process.exit(2);
}
const s = getSettings();
const click = flag("click");
const r = await sendNtfy(s, {
  title,
  click: click?.startsWith("/") ? `${appUrl(s)}${click}` : click,
  priority: flag("priority") ? Number(flag("priority")) : undefined,
  tags: flag("tags")?.split(",").map((t) => t.trim()).filter(Boolean),
});
if (!r.ok) {
  console.error(r.error);
  process.exit(1);
}
console.log("sent");
