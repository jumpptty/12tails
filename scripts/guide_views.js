#!/usr/bin/env node
// Class guide reader snapshot (user 2026-10-17; by hand only since 2026-10-20, no longer run on commits): refreshes CLASS_GUIDE_VIEWS in 12t_projects/bible/index.html with each guide's
// current GoatCounter visitor count, read from the public counter (no token): the guides written into the page (CLASS_GUIDES, #1-106) and, since
// 2026-11-30, the ✅'d live guides (#107 on, CLASS-GUIDES.md), read from the Worker's public GET /api/guides like one page visit (it posts nothing to
// Discord; if it cannot be read, nothing is written, so no count is dropped). The page shows the live count when GoatCounter answers and this
// snapshot when an ad / tracker blocker stops it, so blocked browsers still see the numbers as of the last push.
//
//   node scripts/guide_views.js            fetch every guide's count and rewrite the CLASS_GUIDE_VIEWS line (by hand, when the snapshot should catch up)
//   node scripts/guide_views.js --dry-run  print the counts, write nothing
//   node scripts/guide_views.js --selftest check the live-list filter
"use strict";
const fs = require("fs");
const path = require("path");

const INDEX = path.join(__dirname, "..", "12t_projects", "bible", "index.html");
const SITE = "https://jumpptty.goatcounter.com";
// GoatCounter caches each counter URL for up to 4 hours (Cache-Control public, Expires +4 h; checked 2026-10-17: a cached answer was 3 h 55 min old and one
// reader behind). The cache key includes the query and an unknown parameter is ignored, but `end` must be a date, so every run asks with its own far-future
// end date (2100-01-01 plus the minutes since 1970, modulo 100 years): always a fresh count (Age 0) that still covers all time.
const FRESH_END = new Date(Date.UTC(2100, 0, 1) + (Math.floor(Date.now() / 60000) % 36500) * 86400000).toISOString().slice(0, 10);
const LINE = /^const CLASS_GUIDE_VIEWS = [^\r\n]*/m;   // the line body only: its CRLF ending stays untouched (index.html is CRLF)

async function count(id){
  const url = SITE + "/counter/" + encodeURIComponent("/bible/#class-guide/" + id) + ".json?start=2020-01-01&end=" + FRESH_END;   // without start the counter answers 404 / 0 for every path (only TOTAL works); 2020 = all time
  const r = await fetch(url);
  if (r.status === 404) return 0;                              // no visit recorded yet
  if (!r.ok) throw new Error(url + " answered " + r.status);  // 403 = "Allow adding visitor counts" switched off in the GoatCounter settings
  const j = await r.json();
  return Number(String(j.count).replace(/[^\d]/g, "")) || 0;
}

// The live guide numbers the page would show (classGuideMergeLive): a whole number from 1, once; one up to the floor only as an embedded guide's update.
function liveNums(ans, embedded){
  if (!ans || !Array.isArray(ans.guides)) throw new Error("the Worker's /api/guides answer has no guide list");
  const floor = Number(ans.floor) || 0, have = new Set(embedded);
  return [...new Set(ans.guides.map(x => x && x.num).filter(n => Number.isInteger(n) && n >= 1 && (n > floor || have.has(n))))];
}

(async () => {
  if (process.argv.includes("--selftest")){
    const assert = require("assert");
    assert.deepStrictEqual(liveNums({ floor: 106, guides: [{ num: 107 }, { num: 107 }, { num: 5 }, { num: 33 }, { num: 0 }, { num: "9" }, null, { num: 140 }] }, [1, 5, 106]), [107, 5, 140]);
    assert.throws(() => liveNums({ floor: 106 }, [1]));
    console.log("guide_views selftest ok"); return;
  }
  const s = fs.readFileSync(INDEX, "utf8");
  const a = s.indexOf("const CLASS_GUIDES = ["), b = s.indexOf("\n];", a);
  if (a < 0 || b < 0) throw new Error("CLASS_GUIDES not found");
  const embedded = [...s.slice(a, b).matchAll(/^\s*\{"id":(\d+),/gm)].map(m => +m[1]);
  const worker = (s.match(/^const DONATE_WORKER_URL = "([^"]+)"/m) || [])[1];
  if (!worker) throw new Error("DONATE_WORKER_URL not found in index.html");
  const r = await fetch(worker.replace(/\/slip$/, "") + "/api/guides", { headers: { Origin: "null" } });   // the Worker answers its own origins only; "null" = a local copy of the page, which is what this reads
  if (!r.ok) throw new Error("the live guide list answered " + r.status + " (nothing written)");
  const live = liveNums(await r.json(), embedded).filter(n => !embedded.includes(n));
  const ids = [...embedded, ...live].sort((x, y) => x - y);
  const counts = {};
  for (const id of ids) counts[id] = await count(id);
  const snap = "const CLASS_GUIDE_VIEWS = " + JSON.stringify({ at: new Date().toISOString(), counts }) + ";   // GoatCounter visitors per guide at the last push (scripts/guide_views.js); the page's fallback when the live counter is blocked";
  console.log(ids.length + " guides (" + embedded.length + " in the page, " + live.length + " live): " + ids.map(id => id + "=" + counts[id]).join(" "));
  if (process.argv.includes("--dry-run")) return;
  if (!LINE.test(s)) throw new Error("the CLASS_GUIDE_VIEWS line is missing from index.html");
  fs.writeFileSync(INDEX, s.replace(LINE, () => snap));
  console.log("CLASS_GUIDE_VIEWS updated");
})().catch(e => { console.error("guide_views: " + e.message); process.exit(1); });
