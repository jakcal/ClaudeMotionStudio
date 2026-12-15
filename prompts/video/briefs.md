## L. Briefs and ideas (prompts from the studio)

`bun scripts/video/ledger.ts briefs` lists pending prompts, oldest first: `id`, `projectId`, `kind`, `text`, `count`, `langs` (null = the project's), `length` and `pace` (null = the project's). Text that names a duration ("a 60 s explainer") wins over the fields.

**`make`**: the user wants this video (or `count` videos) now.
1. Turn the text into the idea (pillar, mode, feature, angle, hooks). Fill gaps from the brief; if the text asks for something the brief forbids or that does not exist in the product, reject.
2. Make it fully: C (rules), D, E (direction, build, critique), F, in that order, same gates. Not blocked by quota or `MAX_WAITING_VOICE`, but counts toward `MAX_NEW_FILMS_PER_RUN`: if `count` is more, make the rest on the next runs and close the brief only when all are made.
3. `ledger.ts brief-done <id> "<video ids made>"` or `brief-reject <id> "<why>"`.

**`brainstorm`**: the user wants ideas to choose from.
1. Propose `count` distinct ideas for the project that follow the text, the brief and C, and that are not repeats (B). Mix pillars.
2. Size each idea to the prompt's format (it carries over to the idea). Save each: `ledger.ts idea-add '{"projectId":"…","briefId":<id>,"title":"…","hook":"…","angle":"…","pillar":n,"why":"one line: why it should work"}'` (hook in English, ≤ 8 words).
3. `ledger.ts brief-done <id> "<n> ideas proposed"`; ntfy once (priority 3, tags `bulb`, title `💡 {n} ideas · {project name}`, click `/#/video/p/{project_id}`). The titles are on the studio page.

**Approved ideas** (`ledger.ts ideas --status approved`): the user said yes. Make each like a `make` brief from its title/hook/angle/pillar, then `ledger.ts idea-set <idea_id> made <video_id>`. If it cannot be made, `idea-set <idea_id> dismissed` and say why in the run result.
