# Guide Page Breaks on Phones: Page-Number Divider Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Where the class guide description is one column, each page break between two sections shows a fading gold line with a "หน้า N" pill.

**Architecture:** CSS only, beside the existing page-break rules in `12t_projects/bible/index.html`; a CSS counter on the description's parent numbers the breaks. One validator source check pins it.

**Tech Stack:** the Bible's single HTML page (CSS), `scripts/validate_skills.js`, Playwright 1.65.1 for the screenshots (scratch only).

**Spec:** `docs/superpowers/specs/2026-11-30-guide-phone-page-numbers-design.md`

## Global Constraints

- Edit `index.html` only through a scratch Node patch script (CRLF anchors, backup first; `12t_projects/bible/CLAUDE.md` §1). No Edit tool on it.
- Fonts: Prompt only for the pill. Colours from tokens (`--gold`), so every server look keeps its own gold.
- No browser `prefers-reduced-motion` gates; no `backdrop-filter`.
- Keep the existing rule `.cg-desc-ref:not(.is-paged) > .cg-para.is-pagebreak{height:0 !important}` (the validator pins it at `scripts/validate_skills.js:3984`); the new rule overrides it for middle breaks only.
- Commit and push only when the user says so; the commit then gets a `CHANGELOG_DATA` entry with the exact subject.

## Review Focus

- A break that is the first or last line of the description (no section on one side): no pill, 0 high, as today.
- Two breaks in a row (an empty page): two pills, numbered like the desktop pager counts them.
- The desktop reference page (`.cg-desc-ref.is-paged`) and the editor (`.cg-rich-editor`): unchanged.
- Long Thai text next to the pill: the pill never wraps (`white-space:nowrap`) and never overlaps text (30 px block of its own).
- Every server look (BB, ToT, TTO, Reborn): the line and pill take that look's `--gold`.

---

### Task 1: The divider, its check and its rule text

**Files:**
- Modify: `12t_projects/bible/index.html` (the page-break CSS block, after line 2225 `.cg-desc-ref:not(.is-paged) > .cg-para.is-pagebreak{height:0 !important}`)
- Test: `scripts/validate_skills.js` (beside line 3984)
- Modify: `.claude/skills/bible-hub-tools/SKILL.md` (the guide description / page break rule)

**Interfaces:**
- Consumes: the existing markup: page breaks are `span.cg-para.is-pagebreak`, direct children of `.cg-desc-ref`, which is `display:contents` when not paged.
- Produces: counter `cgpg`; selector `PB` = `.cg-desc-ref:not(.is-paged) > .cg-para.is-pagebreak:not(:first-child):not(:last-child)`.

- [ ] **Step 1: Add the failing validator check** beside line 3984:

```js
ok(html.includes(":has(> .cg-desc-ref:not(.is-paged)){counter-reset:cgpg 1}")
  && html.includes(".cg-desc-ref:not(.is-paged) > .cg-para.is-pagebreak:not(:first-child):not(:last-child){counter-increment:cgpg;")
  && html.includes("content:\"หน้า \" counter(cgpg)"),
  "on phones a page break between two sections shows a หน้า N divider (user 2026-11-30, design 2026-11-30-guide-phone-page-numbers)");
```

- [ ] **Step 2: Run** `node scripts/validate_skills.js` — expected: fails on that message.

- [ ] **Step 3: Add the CSS** (scratch patch script), values from the approved mock D:
  - `:has(> .cg-desc-ref:not(.is-paged)){counter-reset:cgpg 1}` (the parent, because `.cg-desc-ref` has no box there)
  - `PB{counter-increment:cgpg; position:relative; height:30px !important; margin:6px 0; overflow:visible; background:<gold 55 % line fading at both ends, gap 40-60 %> center/100% 1px no-repeat}`
  - `PB::before{content:"หน้า " counter(cgpg); position:absolute; left:50%; top:50%; transform:translate(-50%,-50%); padding:1px 10px; border:1px solid color-mix(in srgb,var(--gold) 55%,transparent); border-radius:999px; font:600 12px/16px 'Prompt',sans-serif; color:var(--gold); white-space:nowrap}`
  - a comment with the user quote and the known limit: "N counts the author's page breaks; a section that overflows a desktop page would put the desktop pager one ahead (upgrade: lay the reference page out off-screen and number by where each section starts)".

- [ ] **Step 4: Run** `node scripts/validate_skills.js` — expected: SUCCESS line, no `[...ERROR]`.

- [ ] **Step 5: Screenshot check** (scratch Playwright, GoatCounter blocked): `#class-guide/83` and `#class-guide/99` at 390 × 844 and 360 × 800, plus 1920 × 1080 (must stay paged, no pill). Expected: pills read หน้า 2, หน้า 3, หน้า 4 in both guides on phones; none on desktop; no page errors.

- [ ] **Step 6: Rule text:** in `bible-hub-tools/SKILL.md`, where the description's page breaks are described, add: on one column (phones, a narrowed window, the side panel) a break between two sections shows a fading gold line with a "หน้า N" pill (CSS counter `cgpg`, reset on the description's parent), N = the page that section starts on; first / last breaks stay hidden; column breaks unchanged.

- [ ] **Step 7: Stop for the user's commit go-ahead.** On "commit": prepend the `CHANGELOG_DATA` entry, `node scripts/validate_skills.js`, commit `index.html`, the validator, the skill, the spec and this plan; push on "push".
