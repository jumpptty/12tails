# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Claude Code specifics

AGENTS.md above is the source of truth; this section only maps it onto Claude Code.

- **Scratch dir:** wherever AGENTS.md / GEMINI.md say `<appDataDir>/brain/<conversation-id>/scratch/`, use the session scratchpad directory instead. Never put one-off scripts in `scripts/` or anywhere in the repo.
- **No browser checks for small changes:** AGENTS.md's "Strict Ban on Routine Visual Checks" (written for Gemini's `browser_subagent`) covers Playwright and Claude in Chrome too. Verify data, formula, text and small fixes with `node scripts/validate_skills.js` and the diff only; open a browser only for a major layout / CSS redesign or when the user asks (user 2026-10-06: too time-consuming).
- **Edit guard:** `.claude/hooks/guard-decompiled-and-data.sh` denies Edit/Write on any `*.cs` file and anything under `RippedAssets/` or `12TailsOnline_Data/`. A denial there is intended, so don't work around it.
- **Root `index.html`** is only a redirect to `12t_projects/bible/`. The real hub is `12t_projects/bible/index.html` (multi-MB). Patch it out-of-process per [12t_projects/bible/CLAUDE.md §1](12t_projects/bible/CLAUDE.md), not with the Edit tool.
- **Bible rulebook:** `12t_projects/bible/CLAUDE.md` holds the core rules (loaded when working in that folder); the topic rules are the `bible-*` project skills below. When a convention changes, update the skill that owns the topic. `GEMINI.md` there is only an index for Gemini / Antigravity, the user's fallback agent (Claude is used ~95% of the time); never put rules in it.
- **No Artifact publishing:** this project is never published as an Artifact (user rule, 2026-10-06). "Push" means `git push` only.
- **Parallel agents on one file (user 2026-11-18):** never run agents one at a time just because they all edit `index.html`. Each stages its edit in its own git worktree (validator passing there), and one central applier 3-way merges the worktrees into the main checkout (`git merge-file`, base = the worktrees' HEAD), resolves conflicts and runs the validator. The harness's own `isolation: 'worktree'` refuses this repo (git reports `C:/…`, the session `c:\…`), so make the worktrees yourself (`git worktree add --detach C:/tmp/<job>/<group> HEAD`, outside the repo), hand each agent its absolute path (`git -C`, `node <wt>/scripts/…`), and `git worktree remove` them after the merge.
- **Git guard:** `.claude/hooks/guard-index-git.sh` denies `git checkout` / `restore` / `reset --hard` / `stash` commands that would touch `12t_projects/bible/index.html` or its `assets.js` (recover from the scratch-dir backup instead).

### Commands

```sh
node scripts/validate_skills.js                         # the only "test suite": formulas, icons, rank arrays, field loss, doc backlog (no changelog check since 2026-10-20; the entry is still added by habit)
node scripts/validate_skills.js --full                  # also runs the slow range-vs-simulator check (+~35 s); skipped by default unless the index.html diff touches damage code. Run it before `git push` only when the commit touches damage code, formulas, ranges or the Test simulator; text, CSS, UI and small card fixes push after the plain validator (user 2026-10-24: too slow). The plain run auto-detects damage code in the *uncommitted* `index.html` diff (by changed words since 2026-11-03, so a text edit on a one-line card does not trigger it), so validate before committing, not after. `add_guide.js replace|delete` runs the plain validator too (user 2026-10-23)
node scripts/validate_skills.js --list-doc-backlog      # also name every app skill missing from its <class>-skill-reference.md
node scripts/validate_skills.js --index <copy>/index.html   # validate another copy of the page (its assets.js beside it)

node scripts/bible_assets.js stamp                      # after any change to 12t_projects/bible/assets.js: re-stamp index.html's assets.js?v= (also: split, --selftest)
node scripts/validate_skills.js --allow-field-loss=<cardId:field,...>   # only for deliberate field removals

node scripts/card_edit.js set-field <cardId> <key> <js-source> [--dry-run]   # also: add-field, add-compat [--both], replace
node scripts/card_edit.js --selftest

python scripts/decode_skilldata.py DecompiledSource/<Class>Skill.cs   # decode cd/castTime/MP/SP/reqLv per skill
node scripts/guide_code.js decode <code | file>                # turn a submitted class guide short code (TG3, TG2. or 12TG1.) into the JSON object to embed (also: encode <json> -> TG3, --selftest)
node scripts/guide_draft.js layout <class> [server]            # a class's skill-sim rows with cell ids (also: build <draft.json> [out.json] -> checked guide + TG3 code, --selftest)
node scripts/guide_views.js                                     # refresh CLASS_GUIDE_VIEWS (guide readers for ad-blocked browsers) from GoatCounter, the guides in the page plus the ✅'d live ones from the Worker (--selftest checks the live-list filter); by hand only, NOT before commits since 2026-10-20 (user: the live API does the work) (--dry-run: print only)
node scripts/add_guide.js replace <N> <code> | delete <N>  [--dry-run | --no-push | --yes | --modes pve,pvp]   # Claude only: replace or remove an embedded class guide (changelog, plain validator, one commit, push); `add` refuses (new guides: the Bible editor's ส่งไกด์ + the owner's ✅ in Discord). The guide manager page and its phone workflow were retired 2026-11-13 (CLASS-GUIDES.md)
node scripts/add_guide.js --selftest                            # the pipeline on throwaway repos

node 12t_projects/donate-worker/test.mjs                        # the ☕ slip Worker (fake Discord fetch + fake rate limiter); setup steps in 12t_projects/donate-worker/README.md
node scripts/donors.js --selftest                               # the shared ☕ donation rules (scripts/donors.js)
cd 12t_projects/donate-worker && npx wrangler deploy            # deploy the Worker (user only: needs their Cloudflare login; secret DISCORD_WEBHOOK_URL via `npx wrangler secret put`)
```

### Project skills and agents

- `/sd`: skill-detail research and implementation workflow (`.claude/commands/sd.md`).
- `decode-character-stats`: hex-decodes monster/unit base stats from the binary game data.
- `guide-draft`: drafts a class guide (build, description, skill notes, TG3 code) from a Skill Simulator screenshot and the author's post.
- `mechanics-researcher` agent: read-only tracing of formulas in `DecompiledSource/`.
- Bible topic skills (auto-loaded by task): `bible-desc-writing`, `bible-card-fields`, `bible-damage-model`, `bible-skill-page-ui`, `bible-hub-tools`, `bible-skill-research`.
