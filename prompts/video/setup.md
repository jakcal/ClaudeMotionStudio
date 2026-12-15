## M. Project setup (a new project created "with the agent")

A `setup` brief belongs to a project that has only a name, a prefix, its repos (`sources`, already checked reachable) and maybe a site. Its `text` has what the user said about the product. Your job: give it a brief and a brand good enough to make videos from. You make no videos in this step.

1. `ledger.ts project <id>`; clone every source (A.1).
2. Read, in this order, only what tells you what the product is and how it looks: README / SPEC / PRODUCT / docs folders, the landing page and its copy files (translations, page components), pricing or plans config, the theme / design tokens (CSS variables, Tailwind config), the logo files (favicon.svg, logo components, public/ images), any brand or design doc. Skip source code that says nothing about the product. Note the exact file paths you used.
3. Write the brief (markdown) with exactly these sections, every line traceable to a file you read or to the user's text, nothing invented:
   - `# {name}`
   - `## Product` (what it is, for whom, main features; plans and prices only if a file states them, quoted exactly; what it does NOT do or have, when a file says so; old names never to use)
   - `## Source files (re-read every run; under SOURCES_DIR)` (a table `| What | File |` of the files from step 2, paths starting with the source folder name)
   - `## Audience and tone` (from the landing copy and the user's text; markets and languages)
   - `## Pillars (what each means here)` (the six pillars of C made concrete for this product)
   - `## Look` (video `mode` values and their colours, logo path and how it is used, font, mockup style, fake-data style for its market)
   - `## CTAs` (what the site actually offers: demo, sign up, buy, download… exactly as the site says)
   - `## Extra gates` (name spelled exactly; prices only from the plans file; any banned claims you found)
   - `## Open questions` (what you could not find and the user should answer; empty section if none)
4. Brand: `accent`, `accent2`, `ground`, `ink` from the theme files (hex), `font` (the family the product uses), `logo` = the best logo file as `{source folder}/{path}` (prefer SVG), `base_url` (keep the user's site; else the one the repo names), `landing` per language (paths that exist on the site; else `/`), `utm_campaign` = `{id}_shorts`, `whatsapp_url` only if the site shows one.
5. Save: `ledger.ts project-save '{"id":"<id>","brief":"…","brand":{…}}'` (JSON-escape the markdown). Do not change `langs`, `perDay`, `sources` or `name` unless the user's text asks.
6. `ledger.ts brief-done <brief id> "<one line: what you read, and the open questions count>"`; ntfy once (priority 3, tags `sparkles`, title `✨ {name} is set up`, click `/#/video/projects/{project_id}`). The brief and the open questions are on the studio page. If nothing in the repos says what the product is and the user's text is empty, write what you can, list the gaps under Open questions, and still close it.
