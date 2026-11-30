# Class guide page breaks on phones: a page-number divider (short design)

## Why

On a phone the guide description is one column, and an author's page breaks vanish (0 high), so the sections run together
(user 2026-11-30: "on phone the page breaks vanish so sections run together"). Authors also point readers to pages by number:
guide #83 opens with "หน้าที่ 2 จะพูดถึงข้อดีและข้อเสีย…", which means nothing on a phone today.

## Goal

Wherever the description is one column (`.cg-desc-ref:not(.is-paged)`: phones, a narrowed window, the side panel), each page
break between two sections shows a thin fading gold line with a small "หน้า N" pill in the middle. N is the page that section
starts on, so it matches the desktop pager (checked 2026-11-30: #83 and #99, sections after the breaks start on desktop pages
2, 3, 4).

## Non-goals

- No pager or swipe on phones, no cards per section.
- Column breaks and column sections stay as they are (in #83 they only split three summary lines; the 2-column ข้อดี / ข้อเสีย
  section has its own headings).
- The editor's own "ขึ้นหน้าใหม่" mark and the desktop reference page are unchanged.

## Approaches

| | Approach | Trade-off | |
|---|---|---|---|
| A | A divider where the page break was, one scroll | cheapest, keeps the reading flow | **picked** |
| B | Real pages on phones with ‹ › and n / N | matches desktop, but a page can be taller than the screen (scroll, then flip) | |
| C | One card per section | strong separation, but stacks boxes against the "one level of boxes" look | |

Divider look, mocked on guide #83 at 390 px (A diamond line, B hairline, C three diamonds, D page number): the user picked **D**.

## Design

- CSS only, next to the existing page-break rules (`.cg-desc-ref:not(.is-paged) > .cg-para.is-pagebreak`, today `height:0 !important`):
  a break that is neither the first nor the last line becomes 30 px tall with `margin:6px 0`, a 1 px gold line fading at both
  ends with a gap in the middle, and `::before` = the pill: `content:"หน้า " counter(cgpg)`, Prompt 600 12/16 px in `--gold`,
  1 px border of `--gold` 55 %, `border-radius:999px`, `padding:1px 10px`.
- The counter: `counter-reset:cgpg 1` on the description's parent (`.cg-desc-ref` is `display:contents` there, so it has no box
  to hold a counter), `counter-increment:cgpg` on each shown break, so the first break reads "หน้า 2".
- Colours from the theme tokens, so every server look keeps its own gold.

## Known limit (the builder's call to note in code)

N counts the author's page breaks. If a section ever runs past one desktop page, the desktop pager counts that overflow page too
and the phone numbers after it would be one lower. Not the case in either guide today. Upgrade path: lay the reference page out
off-screen on phones and number by where each section starts.

## Checks

- The validator: one source check that the rule, the counter reset on the parent and the pill content are in place.
- Phone screenshots of #83 and #99 (390 and 360 px) and a narrowed desktop window: the pills read หน้า 2 / 3 / 4, nothing
  overlaps, no page errors.
- The `bible-hub-tools` rule for the guide description gets the phone divider.
