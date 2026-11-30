/**
 * Automated Skill Integrity & Mechanics Linter for 12Tails Reference Tools
 *
 * Verifies:
 * 1. Formula validity & evaluation across all rank (1..maxRank) and dependency toggle (0..maxRank) permutations.
 * 2. Icon existence in SKILL_ICONS and PNG header validity (89 50 4E 47 0D 0A 1A 0A).
 * 3. Array bounds for per-rank properties (cd, castTime, duration).
 * 4. Effect damage / penetrating damage flag alignment.
 * 5. LCK-invariant floor: the Raw chip ("ดาเมจดิบ", formerly "รวมการแกว่งค่า LCK")'s own
 *    minimum, computed by the REAL index.html `calcRangeFor` (exposed via a debug
 *    hook, not re-derived here to avoid drifting out of sync with it), must never
 *    move when the player's LCK stat changes -- LCK is a swing ABOVE a fixed floor,
 *    never a reduction of it. Checked by calling the real function once at a
 *    realistic LCK and once with LCK forced to 0 and diffing the two minimums,
 *    for every skill/rank whose damage text is an actual computable formula
 *    (same talAdjust/flat-literal/dmgGroups gate index.html itself uses to decide
 *    whether to show this chip at all -- opaque prose skills like Soul Eater/Nova
 *    Flare/Backpack correctly have no chip and are skipped here too).
 */

const fs = require('fs');
const vm = require('vm');
const path = require('path');
const { execFileSync } = require('child_process');

// --index <path> validates another copy of the page (with its assets.js beside it), e.g. a split made in the scratchpad
const indexArg = process.argv.indexOf('--index');
const targetPath = indexArg > 0 ? path.resolve(process.argv[indexArg + 1]) : path.resolve(__dirname, '../12t_projects/bible/index.html');
if (!fs.existsSync(targetPath)) {
  console.error("Target index.html not found at:", targetPath);
  process.exit(1);
}

const html = fs.readFileSync(targetPath, 'utf8');

// Whether index.html has pending changes (the rulebook reminder below and the --full auto-run read it). The changelog gate that sat here
// was removed at the user's request (2026-10-20: it hindered work in progress); a CHANGELOG_DATA entry is still added by habit with each
// commit that touches index.html (12t_projects/bible/CLAUDE.md §1), just no longer enforced.
const repoRoot = path.resolve(__dirname, '..');
const INDEX_REL = '12t_projects/bible/index.html';
let indexDirty = false;
try { execFileSync('git', ['diff', '--quiet', 'HEAD', '--', INDEX_REL], { cwd: repoRoot, stdio: 'ignore' }); } catch (error) { indexDirty = true; }

// Soft reminder (non-blocking): index.html
// changing without the rulebook changing alongside it isn't necessarily wrong --
// most edits (desc text, a new card following existing patterns) don't touch
// any documented convention -- but it's exactly the case that let the
// Status Keyword Rendering section silently drift out of date behind the
// real implementation earlier in this project's history. This only nudges;
// it never exits non-zero. Checks the working tree diff when dirty, or the
// most recent commit's own diff when clean, so it fires at the same two
// checkpoints: before commit, before push.
try {
  const repoRoot = path.resolve(__dirname, '..');
  const changedFiles = indexDirty
    ? execFileSync('git', ['diff', '--name-only', 'HEAD', '--'], { cwd: repoRoot, encoding: 'utf8' })
    : execFileSync('git', ['diff', '--name-only', 'HEAD~1', 'HEAD', '--'], { cwd: repoRoot, encoding: 'utf8' });
  const files = changedFiles.split('\n').filter(Boolean);
  const touchedIndex = files.some(f => f.endsWith('12t_projects/bible/index.html'));
  // The rulebook is 12t_projects/bible/CLAUDE.md (core) + .claude/skills/bible-*/SKILL.md (topics) since 2026-10-05.
  const touchedRules = files.some(f => f.endsWith('12t_projects/bible/CLAUDE.md') || /\.claude\/skills\/bible-[^/]+\/SKILL\.md$/.test(f));
  if (touchedIndex && !touchedRules) {
    console.log(`[RULEBOOK REMINDER] index.html changed without the Bible rulebook (12t_projects/bible/CLAUDE.md or a .claude/skills/bible-* skill) changing in the same ${indexDirty ? 'working tree diff' : 'commit'} -- if this introduced or changed a convention (new desc markdown, a new schema field, a new chip/layout mechanism), document it in the skill that owns the topic before ${indexDirty ? 'committing' : 'pushing'}. If it's just desc text or a new card following existing patterns, no action needed.`);
  }
} catch (error) {
  // Best-effort only (e.g. HEAD~1 doesn't exist yet on a repo's first commit) --
  // never block validation over this.
}

// Extract script content
const scriptStart = html.indexOf('<script>');
const scriptEnd = html.lastIndexOf('</script>');
let scriptCode = html.slice(scriptStart + 8, scriptEnd);

// Expose internal functions and variables to window
scriptCode = scriptCode.replace('const SKILLS =', 'window.SKILLS =');
scriptCode = scriptCode.replace('const SKILL_ICONS =', 'window.SKILL_ICONS =');
scriptCode = scriptCode.replace('const CLASS_HERO_ICONS =', 'window.CLASS_HERO_ICONS =');

// assets.js (2026-10-20): the images, 3D previews and sounds live in a versioned assets.js beside index.html (scripts/bible_assets.js).
// When index.html loads it, check its stamp, that it holds data only, and that index.html stays light, then run it ahead of the page.
const bibleAssets = require('./bible_assets.js');
let assetErrors = 0;
const assetTag = html.match(bibleAssets.TAG_RE);
if (assetTag) {
  const assetsPath = path.join(path.dirname(targetPath), 'assets.js');
  let assets;
  try { assets = bibleAssets.loadAssets(assetsPath); } catch (e) {
    console.error(`[ASSET FORMAT ERROR] ${assetsPath}: ${e.message}`);
    process.exit(1);
  }
  const assetsBuf = fs.readFileSync(assetsPath), have = bibleAssets.stampOf(assetsBuf);
  if (have !== assetTag[1]) { assetErrors++; console.error(`[ASSET VERSION ERROR] index.html asks for assets.js?v=${assetTag[1]} but the file is ${have}; run node scripts/bible_assets.js stamp`); }
  const uriBytes = bibleAssets.dataUriBytes(html);
  if (uriBytes > bibleAssets.ASSET_BUDGET) { assetErrors++; console.error(`[ASSET BUDGET ERROR] index.html embeds ${Math.round(uriBytes / 1024)} KB of data: URIs (limit ${bibleAssets.ASSET_BUDGET / 1024} KB); move them into assets.js (scripts/bible_assets.js)`); }
  scriptCode = assetsBuf.toString('utf8') + '\n' + scriptCode;
  console.log(`Verified assets.js: ${Object.keys(assets).length} containers, stamp ${have}`);
}

const exposeInjection = `
  window._getDmgText = getDmgText;
  window._substituteDmgVars = substituteDmgVars;
  window._renderOneDmgFormula = renderOneDmgFormula;
  window._renderShieldFormula = renderShieldFormula;
  window._rollOneHit = rollOneHit;
  window._resolveGroupAtkCoeff = resolveGroupAtkCoeff;
  window._resolveGroupHitCount = resolveGroupHitCount;
  window._rollHitCount = rollHitCount; window._dmgModeSkill = dmgModeSkill;   // a duration-driven dmgModes card (TTO Medic Turret) rolls its hit count per row
  window._getKOValue = getKOValue;
  window._reachNormalize = reachNormalize; window._reachPartsWith = reachPartsWith; window._reachBadgeText = reachBadgeText; window._reachMesh = reachMesh; window._reachDims = reachDims; window._reachProject = reachProject; window._reachColorMap = reachColorMap; window._reachOnEnemy = reachOnEnemy; window._reachSeqPlan = reachSeqPlan; window._reachSeqVis = reachSeqVis;
  window._depRanks = depRanks;
  window._skillRanks = skillRanks;
  window._selectSkill = selectSkill;
  window._getAvailableServers = getAvailableServers; window._getActiveSkill = getActiveSkill;
  window._getUsedPlayerStatKeys = getUsedPlayerStatKeys;
  window._monsterStats = MONSTER_STATS; window._mountMonsterStats = mountMonsterStats;
  window._getRenderedHeroHtml = () => displayEl.innerHTML;
  window._relOpen = typeof relOpen !== "undefined" ? relOpen : new Set();   // the side panel's opened related lists (2026-10-29)
  window._statInputs = { atk: atkEl, tal: talEl, agi: agiEl, int: intEl, cha: chaEl, lck: lckEl, enemyLck: enemyLckEl, enemyDef: enemyDefEl, lv: lvEl };
  window._defInput = defEl;   // the player's DEF, kept out of _statInputs so the loops that reset every _statInputs key stay as they are (Whale Leviathan Breach worked numbers)
  window._ttoMagic = { ids: TTO_MAGIC_DMG };
  window._credits = { list: CONTRIBUTORS, render: renderRichText };
  window._statVal = statVal;
  window._selectEnemyPreset = selectEnemyPreset;
  window._enemyPresets = ENEMY_PRESETS;
  window._undoEnemyChange = undoEnemyChange;
  window._renderEnemyPicker = renderEnemyPicker;
  window._enemyPickerHtml = () => enemyPickerEl.innerHTML;
  window._selectedEnemyId = () => selectedEnemyId;
  window._setServer = (s) => { currentServer = s; };
  window._activeSimSkill = activeSimSkill;
  window._renderDmgToggle = renderDmgToggle;
  window._usesTdlRoll = usesTdlRoll;
  window._finalMult = { count: finalMultCountCalc, active: activeFinalMultMods, customBd: customBd, activeCustom: activeCustom, setServer: (s) => { bdServer = s; } };
  window._effectProc = { chance: effectProcChance, bonus: effectProcBonus, hitOk: effectProcHitOk, lastPurple: () => lastRollPurple, lastCrit: () => lastRollCrit, hasMix: skillHasPurpleMix };
  window._critView = { set: (v) => { critFormulaView = v; } };
  window._chameleonCritBase = chameleonCritBase;
  window._pandaSp = { set: (v) => { pandaCurrentSp = v; }, get: () => pandaCurrentSp };
  window._bisonStun = { set: (v) => { bisonStunDistance = v; }, get: () => bisonStunDistance, setHate: (v) => { bisonHate = v; }, getHate: () => bisonHate, setWeight: (v) => { bisonWeight = v; }, getWeight: () => bisonWeight };
  window._sheepCharge = { set: (t) => { sheepChargeTime = t; }, get: () => sheepChargeTime, seconds: sheepChargeSeconds, maxTime: sheepChargeMaxTime };
  window._rabbit = { setDistance: (kind, v) => { if (kind === "charge") rabbitChargeDistance = v; else rabbitComboDistance = v; }, setAim: (v) => { rabbitAimTime = v; }, getAim: () => rabbitAimTime, getDistance: (kind) => kind === "charge" ? rabbitChargeDistance : rabbitComboDistance, depExclusive: DEP_EXCLUSIVE };
`;
scriptCode = scriptCode.replace('function onSearchInput(){', exposeInjection + '\nfunction onSearchInput(){');

function makeEl() {
  return {
    innerHTML: "",
    innerText: "",
    value: "0",
    style: { setProperty: ()=>{} },
    dataset: {},
    classList: { add: ()=>{}, remove: ()=>{}, toggle: ()=>{}, contains: ()=>false },
    appendChild: ()=>{}, insertAdjacentHTML: ()=>{}, insertBefore: (n) => n,
    addEventListener: ()=>{},
    removeEventListener: ()=>{},
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
    closest: () => null,
    // .parentElement/.parentNode are read (renderHero's stat-signature-glow
    // pass, `el.parentElement.className = ...`) by code paths this suite
    // didn't exercise until the LCK-invariance check below started calling
    // the real selectSkill()/renderHero() -- a plain object is enough, since
    // nothing ever reads these classNames back in this sandbox.
    parentElement: { className: "", style: {}, classList: { add: ()=>{}, remove: ()=>{}, toggle: ()=>{}, contains: ()=>false }, querySelector: () => null, insertAdjacentHTML: ()=>{} },
    getClientRects: () => [],
    parentNode: { className: "", style: {} },
    remove: ()=>{}, focus: ()=>{}, blur: ()=>{}, click: ()=>{},
    setAttribute: ()=>{}, getAttribute: () => null, removeAttribute: ()=>{},
    hidden: false,
    getBoundingClientRect: () => ({ top: 0, left: 0, bottom: 0, right: 0, width: 100, height: 100 })
  };
}

// Realistic seed values for the mount's own stat inputs, matching the
// defaults literally declared on each <input value="..."> in index.html's
// own template -- needed so calcRangeFor's LCK-driven roll is actually
// non-zero in this sandbox (a blank makeEl() stub reads back as "0" for
// every field, which would make the LCK-invariance check below vacuously
// true no matter what calcRangeFor does, since a 0 LCK roll is always 0
// regardless of any bug).
const DATA_ROLE_DEFAULTS = {
  atk:"128", def:"128", tal:"128", agi:"128", vit:"128", cha:"128", int:"128", lck:"128", lv:"100",
  enemyAtk:"128", enemyDef:"128", enemyTal:"128", enemyAgi:"128", enemyVit:"128", enemyCha:"128", enemyInt:"128", enemyLck:"128"
};
// $(sel, root) in index.html always calls root.querySelector(sel) fresh --
// a plain makeEl() stub returns a NEW blank object every call, so mutating
// one query result (e.g. to force LCK to 0) would never be visible to a
// later query for the same selector. This registry makes querySelector
// selector-stable (same object back every time), matching how the real
// mount caches each `const xEl = $(...)` once at mount time and keeps
// reading that same element's `.value` on every render.
const elementRegistry = new Map();
function makeSmartRoot() {
  const root = makeEl();
  root.querySelector = (sel) => {
    if (!elementRegistry.has(sel)) {
      const m = sel.match(/data-role="([^"]+)"/);
      const role = m ? m[1] : null;
      const el = makeEl();
      el.value = (role && DATA_ROLE_DEFAULTS[role] !== undefined) ? DATA_ROLE_DEFAULTS[role] : "0";
      elementRegistry.set(sel, el);
    }
    return elementRegistry.get(sel);
  };
  return root;
}

const sandbox = {
  console: console,
  Math: Math,
  parseFloat: parseFloat,
  parseInt: parseInt,
  String: String,
  Array: Array,
  Function: Function,
  Set: Set,
  Map: Map,
  makeEl: makeEl,
  makeSmartRoot: makeSmartRoot,
  requestAnimationFrame: (cb) => cb(),
  document: {
    documentElement: makeEl(),
    body: makeEl(),
    head: makeEl(),
    createElement: () => makeEl(),
    getElementById: (id) => makeEl(),
    querySelectorAll: () => [],
    querySelector: () => makeEl(),
    addEventListener: () => {}
  },
  location: { hash: "skill-details" },
  history: { replaceState: () => {} },
  setTimeout: () => {},
  clearTimeout: () => {},
  addEventListener: () => {}
};
sandbox.window = sandbox;

scriptCode += `
window._root = makeSmartRoot();
mountSkillCooldownLookup(window._root);
`;

try {
  vm.runInNewContext(scriptCode, sandbox);
} catch (e) {
  console.error("FATAL: Failed to execute index.html in sandbox:", e);
  process.exit(1);
}

const SKILLS = sandbox.SKILLS;
// Formula brackets are CSS-drawn spans since 2026-10-07 (.dmg-br-floor-l …); checks below read them back as the glyphs.
const BR_GLYPH = { "floor-l": "⌊", "floor-r": "⌋", "ceil-l": "⌈", "ceil-r": "⌉", "paren-l": "(", "paren-r": ")" };
const brToGlyph = (html) => String(html).replace(/<span class="dmg-br dmg-br-([a-z]+-[lr])"[^>]*><\/span>/g, (_, k) => BR_GLYPH[k] || "");
// A setter, because sections that re-mount the page assign these functions again.
for (const fn of ["_renderOneDmgFormula", "_getRenderedHeroHtml"]) {
  let wrapped = null;
  const wrap = (f) => { wrapped = typeof f === "function" ? (...args) => brToGlyph(f(...args)) : f; };
  wrap(sandbox[fn]);
  Object.defineProperty(sandbox, fn, { configurable: true, get: () => wrapped, set: wrap });
}
const SKILL_ICONS = sandbox.SKILL_ICONS;

if (!Array.isArray(SKILLS) || !SKILL_ICONS) {
  console.error("FATAL: SKILLS or SKILL_ICONS not exported correctly.");
  process.exit(1);
}

console.log(`Auditing ${SKILLS.length} skills and ${Object.keys(SKILL_ICONS).length} icons...\n`);

let errorCount = assetErrors;
let checkedFormulas = 0;
let checkedLckFloors = 0;
const lckEl = sandbox._root.querySelector('[data-role="lck"]');

// 1. Audit Icons
const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function checkIcon(key, context) {
  if (!key) return;
  if (!(key in SKILL_ICONS)) {
    console.error(`[ICON ERROR] Missing icon '${key}' referenced in ${context}`);
    errorCount++;
    return;
  }
  const data = SKILL_ICONS[key];
  const isWebp = data.startsWith('data:image/webp;base64,');   // upscaled icons ship as WebP (Penguin first, 2026-10-25)
  if (!isWebp && !data.startsWith('data:image/png;base64,')) {
    console.error(`[ICON ERROR] Icon '${key}' in ${context} does not have valid PNG or WebP data URI prefix`);
    errorCount++;
    return;
  }
  const buf = Buffer.from(data.replace(/^data:image\/(png|webp);base64,/, ''), 'base64');
  if (isWebp ? (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') : (buf.length < 8 || !buf.subarray(0, 8).equals(pngHeader))) {
    console.error(`[ICON ERROR] Icon '${key}' in ${context} has a corrupted ${isWebp ? 'WebP' : 'PNG'} header`);
    errorCount++;
  }
}

// 2. Audit Each Skill
SKILLS.forEach(sk => {
  const ctx = `${sk.class} > ${sk.name} (${sk.id})`;
  
  // Icon check
  checkIcon(sk.icon, `${ctx} [main icon]`);
  if (sk.cdDep) checkIcon(sk.cdDep.icon, `${ctx} [cdDep icon]`);
  if (sk.castDep) checkIcon(sk.castDep.icon, `${ctx} [castDep icon]`);
  if (sk.castDep2) checkIcon(sk.castDep2.icon, `${ctx} [castDep2 icon]`);
  if (sk.dmgDep) checkIcon(sk.dmgDep.icon, `${ctx} [dmgDep icon]`);
  if (sk.dmgRankDep) checkIcon(sk.dmgRankDep.icon, `${ctx} [dmgRankDep icon]`);
  if (sk.dmgMultDep) checkIcon(sk.dmgMultDep.icon, `${ctx} [dmgMultDep icon]`);
  if (sk.hitCountDep) checkIcon(sk.hitCountDep.icon, `${ctx} [hitCountDep icon]`);
  if (sk.dep) checkIcon(sk.dep.icon, `${ctx} [dep icon]`);
  if (sk.descDep) checkIcon(sk.descDep.icon, `${ctx} [descDep icon]`);
  if (sk.lckDiffDep) checkIcon(sk.lckDiffDep.icon, `${ctx} [lckDiffDep icon]`);
  if (sk.lckProc && sk.lckProc.dep) checkIcon(sk.lckProc.dep.icon, `${ctx} [lckProc dep icon]`);

  // Max Rank check
  const maxRank = sk.maxRank || 1;

  // Prohibited/Abolished properties check
  if ('dmgNote' in sk || sk.dmgNote !== undefined) {
    console.error(`[SCHEMA ERROR] ${ctx}: 'dmgNote' is permanently abolished and must not be present`);
    errorCount++;
  }

  // Passive skill schema check
  // Note: cd/castTime/cost/duration are allowed on a passive when it genuinely has one
  // (e.g. an internal proc cooldown, a real MP/SP-gated active it grants) per AGENTS.md
  // Section 5.B's revised (2026-09-15) exclusion rule -- this is rare, so authors should
  // still default to omitting them for a plain stat-modifier/dependency passive.
  if (sk.passive) {
    if (!sk.desc) {
      console.error(`[PASSIVE ERROR] ${ctx}: passive skills must provide a descriptive 'desc'`);
      errorCount++;
    }
  }

  // dmgGroups requires a top-level dmg/atkCoeff/ko mirroring the primary group
  // (AGENTS.md Section 4) -- omitting it makes getDmgText() return undefined,
  // which crashes renderHero() mid-render (this happened once already, with
  // Planet Breaker's original stub->card upgrade, 2026-09-15).
  if (sk.dmgGroups && sk.dmg === undefined) {
    console.error(`[DMGGROUPS ERROR] ${ctx}: dmgGroups present but no top-level 'dmg' -- this crashes renderHero() (see AGENTS.md Section 4)`);
    errorCount++;
  }

  // dmgGroups hit counts must sum to the top-level hitCount for every dep on/off
  // combination: rollHitCount() (Simulate) uses the top-level value and
  // resolveHitDmgText() walks the groups by hit index, so a mismatch silently
  // drops or repeats hits (Tiger Toss once simulated 1 hit instead of 2).
  // dmgModes cards (alternative modes/zones, not sequential hits) are exempt.
  // Mirrors resolveGroupValue(): a group's depOn is its own dep, else hitCountDep, else dep.
  if (sk.dmgGroups && !sk.dmgModes && typeof sk.hitCount === 'function' && !sk.hitCountDuration
      && sk.dmgGroups.every(g => g.hitCount !== undefined)) {
    const deps = [];
    const addDep = d => { if (d && !deps.includes(d)) deps.push(d); };
    sk.dmgGroups.forEach(g => addDep(g.dep || sk.hitCountDep || sk.dep));
    addDep(sk.hitCountDep); addDep(sk.dmgDep);
    for (let r = 1; r <= maxRank; r++) {
      for (let mask = 0; mask < (1 << deps.length); mask++) {
        const on = d => !!d && (mask & (1 << deps.indexOf(d))) !== 0;
        // groupVariant groups count only in their own outcome (validated in the base outcome here).
        const alt = sandbox.groupVariantIsAlt ? sandbox.groupVariantIsAlt(sk, r) : false;
        const groupSum = sk.dmgGroups.reduce((s, g) => {
          if (g.variant && (g.variant === "alt") !== alt) return s;
          const hc = g.hitCount;
          return s + (typeof hc === 'function' ? hc(r, on(g.dep || sk.hitCountDep || sk.dep)) : hc);
        }, 0);
        const top = sk.hitCount(r, on(sk.dmgDep), on(sk.hitCountDep));
        if (groupSum !== top) {
          const state = deps.map(d => `${d.id}=${on(d) ? 'on' : 'off'}`).join(', ');
          console.error(`[DMGGROUPS HITCOUNT ERROR] ${ctx} Rank ${r} (${state}): dmgGroups hit counts sum to ${groupSum} but top-level hitCount is ${top} -- Simulate would roll the wrong number of hits`);
          errorCount++;
        }
      }
    }
  }

  // Cast Time array check
  if (Array.isArray(sk.castTime) && sk.castTime.length !== maxRank) {
    console.error(`[CAST TIME ERROR] ${ctx}: castTime array length (${sk.castTime.length}) does not match maxRank (${maxRank})`);
    errorCount++;
  }

  // CD array check
  if (Array.isArray(sk.cd) && sk.cd.length !== maxRank) {
    console.error(`[CD ERROR] ${ctx}: cd array length (${sk.cd.length}) does not match maxRank (${maxRank})`);
    errorCount++;
  }

  // Duration array check
  if (Array.isArray(sk.duration) && sk.duration.length !== maxRank) {
    console.error(`[DURATION ERROR] ${ctx}: duration array length (${sk.duration.length}) does not match maxRank (${maxRank})`);
    errorCount++;
  }

  // Cost check
  if (sk.cost) {
    if (Array.isArray(sk.cost.mp) && sk.cost.mp.length !== maxRank) {
      console.error(`[COST ERROR] ${ctx}: cost.mp array length (${sk.cost.mp.length}) does not match maxRank (${maxRank})`);
      errorCount++;
    }
    if (Array.isArray(sk.cost.sp) && sk.cost.sp.length !== maxRank) {
      console.error(`[COST ERROR] ${ctx}: cost.sp array length (${sk.cost.sp.length}) does not match maxRank (${maxRank})`);
      errorCount++;
    }
    if ((sk.cost.sp || Array.isArray(sk.cost.sp)) && !['red', 'blue'].includes(sk.cost.spType)) {
      console.error(`[COST ERROR] ${ctx}: sp cost defined without valid spType ('red' | 'blue')`);
      errorCount++;
    }
    // No Free pill (user 2026-10-26): a card with no cost pills already says it costs nothing, so a skill without a cost omits `cost`.
    if (sk.cost.free !== undefined) {
      console.error(`[COST ERROR] ${ctx}: cost.free is gone (no Free pill since 2026-10-26); omit cost for a skill that costs nothing`);
      errorCount++;
    }
  }

  // Status Effect Profile check
  if (sk.status) {
    const statuses = Array.isArray(sk.status) ? sk.status : [sk.status];
    statuses.forEach((st, idx) => {
      if (!st.name || typeof st.name !== 'string') {
        console.error(`[STATUS ERROR] ${ctx}: status[${idx}] missing valid string name`);
        errorCount++;
      }
      if (!st.class || typeof st.class !== 'string') {
        console.error(`[STATUS ERROR] ${ctx}: status[${idx}] missing valid string classification ('class')`);
        errorCount++;
      }
      if (Array.isArray(st.sLv) && st.sLv.length !== maxRank) {
        console.error(`[STATUS ERROR] ${ctx}: status[${idx}].sLv array length (${st.sLv.length}) does not match maxRank (${maxRank})`);
        errorCount++;
      }
      for (let r = 1; r <= maxRank; r++) {
        try {
          const sLvVal = typeof st.sLv === 'function' ? st.sLv(r, 0) : (Array.isArray(st.sLv) ? st.sLv[r - 1] : (st.sLv !== undefined ? st.sLv : r));
          if (sLvVal === null || sLvVal === undefined || isNaN(sLvVal)) {
            console.error(`[STATUS ERROR] ${ctx} Rank ${r}: evaluated to invalid sLv -> ${sLvVal}`);
            errorCount++;
          }
        } catch (e) {
          console.error(`[STATUS EXCEPTION] ${ctx} Rank ${r}: ${e.message}`);
          errorCount++;
        }
      }
    });
  }

  // Formula and KO evaluation check across all permutations
  for (let r = 1; r <= maxRank; r++) {
    if (sk.ko !== undefined) {
      try {
        const koVal = sandbox._getKOValue(sk, r);
        if (koVal === null || koVal === undefined || koVal === "" || String(koVal).includes("NaN")) {
          console.error(`[KO ERROR] ${ctx} Rank ${r}: evaluated to invalid KO value -> ${koVal}`);
          errorCount++;
        }
      } catch (e) {
        console.error(`[KO EXCEPTION] ${ctx} Rank ${r}: ${e.message}`);
        errorCount++;
      }
    }

    if (sk.dmg) {
      const depMax = sk.dmgRankDep ? (sk.dmgRankDep.maxRank || 1) : 0;
      for (let depLv = 0; depLv <= depMax; depLv++) {
        if (sk.dmgRankDep) sandbox._depRanks[sk.dmgRankDep.id] = depLv;
        
        try {
          const rawText = sandbox._getDmgText(sk, r);
          const htmlOut = sandbox._renderOneDmgFormula(sk, r, rawText);
          checkedFormulas++;

          if (!htmlOut || htmlOut.includes("NaN") || htmlOut.includes("undefined")) {
            console.error(`[FORMULA ERROR] ${ctx} Rank ${r} (dep ${depLv}): formula evaluated to invalid output -> ${htmlOut}`);
            errorCount++;
          }
        } catch (e) {
          console.error(`[FORMULA EXCEPTION] ${ctx} Rank ${r} (dep ${depLv}): ${e.message}`);
          errorCount++;
        }

        // LCK-invariant floor check (see file header, item 5). Same gate
        // index.html itself uses to decide whether the "Total LCK Variance"
        // chip is shown at all -- opaque prose (Soul Eater's "x39 (max
        // 1333)", Backpack's "InventoryWeight", ...) isn't a real formula
        // and correctly gets no chip / no check here.
        try {
          const rawText = sandbox._getDmgText(sk, r);
          const subText = sandbox._substituteDmgVars(rawText, sk, r);
          const isComputable = /talAdjust\(([^()]+)\)/.test(subText)
            || /^[\d\s×*+\-().]+$/.test(subText)
            || !!sk.dmgGroups;
          if (isComputable) {
            sandbox._skillRanks[sk.id] = r;

            // A skill with `lckDiffDep` (Lucky Card + Joker) has a DETERMINISTIC
            // 0.5*(LCK - targetLCK) term that legitimately moves the minimum with
            // LCK when the dep is on (and deps default to ON). This invariant is
            // about the random spread, so check that skill with the dep off; the
            // dep's own behavior is covered by section 3e.
            const floorJokerId = sk.lckDiffDep ? sk.lckDiffDep.id : null;
            const floorJokerSaved = floorJokerId ? sandbox._depRanks[floorJokerId] : undefined;
            if (floorJokerId) sandbox._depRanks[floorJokerId] = 0;

            lckEl.value = DATA_ROLE_DEFAULTS.lck;
            sandbox._selectSkill(sk);
            const normalRange = sandbox._calcRangeFor(rawText);

            lckEl.value = "0";
            sandbox._selectSkill(sk);
            const zeroLckRange = sandbox._calcRangeFor(rawText);
            lckEl.value = DATA_ROLE_DEFAULTS.lck; // restore before any later check reads it
            if (floorJokerId) {
              if (floorJokerSaved === undefined) delete sandbox._depRanks[floorJokerId]; else sandbox._depRanks[floorJokerId] = floorJokerSaved;
            }

            checkedLckFloors++;
            // a card whose damage is a function of LCK itself (rawModel usedStats lists lck: TTO Royal Flush since 1.6.2.4, TTO1109:Cat::RoyalFlushHit) moves its minimum on purpose
            const lckScaled = !!(sk.rawModel && sk.rawModel.usedStats && sk.rawModel.usedStats().includes("lck"));
            if (normalRange[0] !== zeroLckRange[0] && !lckScaled) {
              console.error(`[LCK FLOOR ERROR] ${ctx} Rank ${r} (dep ${depLv}): minimum moved with LCK -> LCK=${DATA_ROLE_DEFAULTS.lck} min=${normalRange[0]} vs LCK=0 min=${zeroLckRange[0]}`);
              errorCount++;
            }
          }
        } catch (e) {
          console.error(`[LCK FLOOR EXCEPTION] ${ctx} Rank ${r} (dep ${depLv}): ${e.message}`);
          errorCount++;
        }
      }
    }

    if (sk.shield) {
      const depMax = sk.shieldRankDep ? (sk.shieldRankDep.maxRank || 1) : (sk.shieldDep ? (sk.shieldDep.maxRank || 1) : 0);
      for (let depLv = 0; depLv <= depMax; depLv++) {
        if (sk.shieldRankDep) sandbox._depRanks[sk.shieldRankDep.id] = depLv;
        if (sk.shieldDep) sandbox._depRanks[sk.shieldDep.id] = depLv;
        
        try {
          const htmlOut = sandbox._renderShieldFormula(sk, r);
          checkedFormulas++;
          
          if (!htmlOut || htmlOut.includes("NaN") || htmlOut.includes("undefined")) {
            console.error(`[SHIELD FORMULA ERROR] ${ctx} Rank ${r} (dep ${depLv}): formula evaluated to invalid output -> ${htmlOut}`);
            errorCount++;
          }
        } catch (e) {
          console.error(`[SHIELD FORMULA EXCEPTION] ${ctx} Rank ${r} (dep ${depLv}): ${e.message}`);
          errorCount++;
        }
      }
    }
  }
});

// 3. Gaos child moves must render entirely from Gaos's own CharacterControl
// stats. The LCK-floor check above exercises calcRangeFor()/rollOneHit(), but
// the visible aggregate LCK chip and simulation are assembled separately in
// renderHero(). Compare the rendered hero with deliberately changed Monkey
// attack/talent/luck inputs so a missing renderHero own-stat override cannot
// pass unnoticed again. Rabbit's Contract mercenary moves (ownStatsMerc) get
// the same check: they attack through the mercenary's own stats.
let checkedGaosHeroRouting = 0;
SKILLS.filter(sk => (sk.ownStatsGaos && sk.id !== "monkey_summonGaos") || (sk.ownStatsMerc && !sk.mercParent)).forEach(sk => {
  const ctx = `${sk.class} > ${sk.name} (${sk.id})`;
  for (let r = 1; r <= (sk.maxRank || 1); r++) {
    try {
      const { atk, tal, lck } = sandbox._statInputs;
      sandbox._skillRanks[sk.id] = r;
      atk.value = DATA_ROLE_DEFAULTS.atk;
      tal.value = DATA_ROLE_DEFAULTS.tal;
      lck.value = DATA_ROLE_DEFAULTS.lck;
      sandbox._selectSkill(sk);
      const gaosBaseline = sandbox._getRenderedHeroHtml();

      atk.value = "7";
      tal.value = "13";
      lck.value = "19";
      sandbox._selectSkill(sk);
      const monkeyMutated = sandbox._getRenderedHeroHtml();

      atk.value = DATA_ROLE_DEFAULTS.atk;
      tal.value = DATA_ROLE_DEFAULTS.tal;
      lck.value = DATA_ROLE_DEFAULTS.lck;
      checkedGaosHeroRouting++;
      if (gaosBaseline !== monkeyMutated) {
        console.error(`[GAOS OWN-STATS ERROR] ${ctx} Rank ${r}: rendered formula/simulation changed when the player's ATK/TAL/LCK changed`);
        errorCount++;
      }
    } catch (e) {
      console.error(`[GAOS OWN-STATS EXCEPTION] ${ctx} Rank ${r}: ${e.message}`);
      errorCount++;
    }
  }
});

// 3b. Deep links: #skill-details/<skillId>[?server=tot|tto]. Drives the real
// route() in the sandbox. selectSkill() rewrites the hash to its canonical form
// through history.replaceState, so a deliberately non-canonical start hash makes
// that rewrite observable. Also: unknown ids must not throw, and GoatCounter's
// path must stay at tool level (never one path per skill).
let checkedDeepLinks = 0;
{
  const calls = [];
  sandbox.history.replaceState = (a, b, h) => { calls.push(h); sandbox.location.hash = h; };
  const drive = (hash) => { calls.length = 0; sandbox.location.hash = hash; sandbox.route(); return calls.slice(); };
  const expect = (label, got, want) => {
    checkedDeepLinks++;
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      console.error(`[DEEP LINK ERROR] ${label}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
      errorCount++;
    }
  };
  try {
    expect("opens card + keeps valid server", drive("#skill-details/penguin_frozenBlast?server=tot&x=1"), ["#skill-details/penguin_frozenBlast?server=tot"]);
    expect("drops a server the skill does not have", drive("#skill-details/penguin_frozenBlast?server=zzz"), ["#skill-details/penguin_frozenBlast"]);
    expect("plain id, no server", drive("#skill-details/penguin_iceShield?x=1"), ["#skill-details/penguin_iceShield"]);
    expect("unknown id neither throws nor rewrites", drive("#skill-details/no_such_skill"), []);
    expect("legacy #skill-cooldown-lookup alias with a skill", drive("#skill-cooldown-lookup/penguin_blizzard?x=1"), ["#skill-details/penguin_blizzard"]);
    expect("GoatCounter path ignores skill + server", (sandbox.location.hash = "#skill-details/penguin_frozenBlast?server=tot", sandbox.getGoatPath()), "/bible/#skill-details");
  } catch (e) {
    console.error(`[DEEP LINK EXCEPTION] ${e.message}`);
    errorCount++;
  }
  sandbox.location.hash = "skill-details";
}

// 3c. Status keyword sanity: every card `status:{name}` must resolve to a
// classification (STATUS_CLASS_MAP or its own status.class), and a mapped status
// must render its [name] shorthand with that classification in the popup.
let checkedStatusKeywords = 0;
SKILLS.forEach(sk => {
  const list = sk.status ? (Array.isArray(sk.status) ? sk.status : [sk.status]) : [];
  list.forEach(st => {
    checkedStatusKeywords++;
    if (!st.name || !(st.class || sandbox.STATUS_CLASS_MAP[String(st.name).toLowerCase()])) {
      console.error(`[STATUS ERROR] ${sk.id}: status "${st.name}" has no classification (add it to STATUS_CLASS_MAP after checking StatusData.cs, or give status.class).`);
      errorCount++;
    }
  });
});
[["[focusIntellect5]", "0.01"], ["[cosmicRift5]", "KO"], ["[cosmicFriday5]", "KO"]].forEach(([tag, mustContain]) => {
  checkedStatusKeywords++;
  const html = sandbox.renderStatusKeywords(tag);
  if (!html.includes("Buff, State") || !html.includes(mustContain)) {
    console.error(`[STATUS ERROR] ${tag} did not render its class + description: ${html.slice(0, 160)}`);
    errorCount++;
  }
});
// Status descriptions can cite other statuses. darkEdge -> holyWolf ->
// darkEdge is a real cycle: both mentions should be styled, with only the
// first visit to each status expanding into a popup.
{
  checkedStatusKeywords++;
  const html = sandbox.renderStatusKeywords("[darkEdge]");
  const nested = /class="sk-status"[^>]*>\[holyWolf5\]<span class="sk-status-tip"/.test(html);
  const popupCount = (html.match(/class="sk-status-tip"/g) || []).length;
  const cycleLeaf = /class="sk-status">\[darkEdge\]<\/span>/.test(html);
  if (!nested || popupCount < 2 || popupCount > 10 || !cycleLeaf) {
    console.error(`[STATUS ERROR] Nested status rendering or cycle guard failed (nested=${nested}, popups=${popupCount}, cycleLeaf=${cycleLeaf}): ${html.slice(0, 300)}`);
    errorCount++;
  }
}

// 3e. lckDiffCoeff / lckDiffDep (Cat Lucky Card + Joker, Cat.cs:20845-20856):
// raw damage = int(0.5*ATK + Random(0, coef*max(LCK - targetLCK, 0))), and Joker
// adds an UNCLAMPED 0.5*(LCK - targetLCK). Driven through the real range code
// with explicit player/enemy LCK values (the app's default enemy is Carron, LCK 2).
let checkedLckDiff = 0;
{
  const sk = SKILLS.find(s => s.id === "cat_luckyCard");
  const inputs = sandbox._statInputs;
  const saved = { atk: inputs.atk.value, lck: inputs.lck.value, enemy: inputs.enemyLck.value, joker: sandbox._depRanks[sk.lckDiffDep.id] };
  const rangeAt = (rank, atk, lck, eLck, joker) => {
    inputs.atk.value = String(atk); inputs.lck.value = String(lck); inputs.enemyLck.value = String(eLck);
    sandbox._depRanks[sk.lckDiffDep.id] = joker ? 1 : 0;
    sandbox._skillRanks[sk.id] = rank;
    sandbox._selectSkill(sk);
    return sandbox._calcRangeFor(sandbox._getDmgText(sk, rank));
  };
  const expect = (label, got, want) => {
    checkedLckDiff++;
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      console.error(`[LCK-DIFF ERROR] ${label}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
      errorCount++;
    }
  };
  try {
    const base = rangeAt(4, 200, 102, 102, false);        // diff 0: only the 0.5*ATK base (+ the engine's own LCK spread)
    const lead = rangeAt(4, 200, 102, 2, false);           // diff +100, coef 2.5 -> random ceiling +250 on the max only
    expect("min never moves with the LCK lead (Joker off)", lead[0], base[0]);
    expect("random ceiling = floor(coef * diff) added to the max", lead[1] - base[1], 250);
    expect("rank 1 coefficient is 1.0", rangeAt(1, 200, 102, 2, false)[1] - rangeAt(1, 200, 102, 102, false)[1], 100);
    const jokerLead = rangeAt(4, 200, 102, 2, true);       // + trunc(0.5*100) = +50 on BOTH ends
    expect("Joker shifts min by +0.5*diff", jokerLead[0] - lead[0], 50);
    expect("Joker shifts max by +0.5*diff", jokerLead[1] - lead[1], 50);
    const behind = rangeAt(4, 200, 102, 202, false);       // diff -100: the random part is CLAMPED at 0
    expect("negative diff: random term clamped to 0", behind[1] - base[1], 0);
    const jokerBehind = rangeAt(4, 200, 102, 202, true);    // Joker is NOT clamped: -50 on both ends
    expect("negative diff + Joker reduces the min", jokerBehind[0] - behind[0], -50);
    expect("negative diff + Joker reduces the max", jokerBehind[1] - behind[1], -50);
    // Consistency: the Final Damage RANGE shown on the card must contain every simulated roll
    // (the hero range and the Test/Simulate popup share the same pipeline stages).
    const finalRangeAt = (rank, atk, lck, eLck, joker) => {
      inputs.atk.value = String(atk); inputs.lck.value = String(lck); inputs.enemyLck.value = String(eLck);
      sandbox._depRanks[sk.lckDiffDep.id] = joker ? 1 : 0;
      sandbox._skillRanks[sk.id] = rank;
      sandbox._selectSkill(sk);
      const raw = sandbox._calcRangeFor(sandbox._getDmgText(sk, rank));
      const fin = sandbox._finalRangeForRange(raw);
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < 1500; i++) { const r = sandbox._rollOneHit(sk, rank); lo = Math.min(lo, r); hi = Math.max(hi, r); }
      return { fin, lo, hi };
    };
    [[4, 200, 102, 2, false], [4, 200, 102, 2, true], [1, 200, 102, 2, false], [4, 200, 102, 102, false], [4, 200, 102, 202, true]].forEach(([rk, atk, lck, eLck, jk]) => {
      const { fin, lo, hi } = finalRangeAt(rk, atk, lck, eLck, jk);
      const tag = `rank ${rk}, ATK ${atk}, LCK ${lck} vs ${eLck}, Joker ${jk ? "on" : "off"}`;
      expect(`final range contains every roll (${tag}) [range ${fin[0]}-${fin[1]}, rolled ${lo}-${hi}]`, lo >= fin[0] && hi <= fin[1], true);
    });
    sandbox._depRanks[sk.lckDiffDep.id] = 1;
    inputs.atk.value = "200"; inputs.lck.value = "102"; inputs.enemyLck.value = "2";
    sandbox._selectSkill(sk);
    const withJoker = sandbox._renderOneDmgFormula(sk, 4, sandbox._getDmgText(sk, 4));
    sandbox._depRanks[sk.lckDiffDep.id] = 0;
    const withoutJoker = sandbox._renderOneDmgFormula(sk, 4, sandbox._getDmgText(sk, 4));
    expect("formula shows the Joker term only when Joker is on", [withJoker.includes("Joker"), withoutJoker.includes("Joker")], [true, false]);
    expect("formula always shows the random LCK term", withoutJoker.includes("ΔLCK"), true);
    expect("formula shows the random term as a 0~max range (rank 4, LCK lead 100 -> 0~250)", withoutJoker.includes("0~250"), true);
    inputs.lck.value = "2"; sandbox._selectSkill(sk);
    const noLead = sandbox._renderOneDmgFormula(sk, 4, sandbox._getDmgText(sk, 4));
    expect("no LCK lead: the random term shows a plain 0, not 0~0", [noLead.includes("0~"), noLead.includes(">0<")], [false, true]);
    inputs.lck.value = "102"; inputs.enemyLck.value = "202"; sandbox._depRanks[sk.lckDiffDep.id] = 1; sandbox._selectSkill(sk);
    const behindJoker = sandbox._renderOneDmgFormula(sk, 4, sandbox._getDmgText(sk, 4));
    expect("behind on LCK with Joker: shown as a minus term, not \"+ -n\"", [behindJoker.includes("−"), behindJoker.includes("-50")], [true, false]);
    // Reborn build 2026.10.27.1936-bible3: the Joker term is Mathf.Max(0, 0.5 x (LCK - target LCK)) (Reborn1027:Cat.cs:1508, card flag lckDiffDepFloor),
    // and Joker's Doom is contested the normal way, Damage.getDebuff(30, cat CHA, target CHA) (Reborn1027:Cat.cs:1514).
    sandbox._setServer("reborn");
    try {
      const rbBehind = rangeAt(4, 200, 102, 202, false), rbJokerBehind = rangeAt(4, 200, 102, 202, true);
      expect("Reborn: behind on LCK, Joker leaves the min alone", rbJokerBehind[0] - rbBehind[0], 0);
      expect("Reborn: behind on LCK, Joker leaves the max alone", rbJokerBehind[1] - rbBehind[1], 0);
      expect("Reborn: ahead on LCK, Joker still adds +0.5*diff", rangeAt(4, 200, 102, 2, true)[0] - rangeAt(4, 200, 102, 2, false)[0], 50);
      rangeAt(4, 200, 102, 202, true);
      const rs = sandbox._getActiveSkill(sk, "reborn"), rbFin = sandbox._finalRangeForRange(sandbox._calcRangeFor(sandbox._getDmgText(sk, 4)));
      let rLo = Infinity, rHi = -Infinity;
      for (let i = 0; i < 1500; i++) { const r = sandbox._rollOneHit(rs, 4); rLo = Math.min(rLo, r); rHi = Math.max(rHi, r); }
      expect(`Reborn: final range contains every roll behind on LCK with Joker [range ${rbFin[0]}-${rbFin[1]}, rolled ${rLo}-${rHi}]`, rLo >= rbFin[0] && rHi <= rbFin[1], true);
      expect("Reborn: behind on LCK, the Joker term is not a minus", sandbox._renderOneDmgFormula(rs, 4, sandbox._getDmgText(rs, 4)).includes("−"), false);
      const jk = SKILLS.find(s => s.id === "cat_joker");
      sandbox._skillRanks[jk.id] = 1; sandbox._selectSkill(jk); const jkRb = sandbox._getRenderedHeroHtml();
      sandbox._setServer("og"); sandbox._selectSkill(jk); const jkBb = sandbox._getRenderedHeroHtml();
      expect("Joker Doom: inverted CHA contest on BB, the normal one on Reborn", [jkBb.includes("contested base (inverted)"), jkRb.includes("contested base"), jkRb.includes("contested base (inverted)")], [true, true, false]);
    } finally { sandbox._setServer("og"); }
  } catch (e) {
    console.error(`[LCK-DIFF EXCEPTION] ${e.message}`);
    errorCount++;
  }
  inputs.atk.value = saved.atk; inputs.lck.value = saved.lck; inputs.enemyLck.value = saved.enemy;
  if (saved.joker === undefined) delete sandbox._depRanks[sk.lckDiffDep.id]; else sandbox._depRanks[sk.lckDiffDep.id] = saved.joker;
}

// 3e-ii. lckDiffOwn / lckDiffExclusive + Roll the Dice (Cat Lucky Dice, Cat.cs:23939):
// raw damage = Random.Range(0, sLv*LCK) [+ LCK with Roll the Dice], reading the caster's OWN
// LCK (the Enemy Stats LCK is never subtracted) and excluding the upper bound (max = sLv*LCK - 1).
{
  const sk = SKILLS.find(s => s.id === "cat_luckyDice");
  const inputs = sandbox._statInputs;
  const saved = { lck: inputs.lck.value, enemy: inputs.enemyLck.value, dep: sandbox._depRanks[sk.lckDiffDep.id] };
  const setup = (rank, lck, eLck, dep) => {
    inputs.lck.value = String(lck); inputs.enemyLck.value = String(eLck);
    sandbox._depRanks[sk.lckDiffDep.id] = dep ? 1 : 0;
    sandbox._skillRanks[sk.id] = rank;
    sandbox._selectSkill(sk);
  };
  const rangeAt = (rank, lck, eLck, dep) => { setup(rank, lck, eLck, dep); return sandbox._calcRangeFor(sandbox._getDmgText(sk, rank)); };
  const expect = (label, got, want) => {
    checkedLckDiff++;
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      console.error(`[LCK-DIFF ERROR] Lucky Dice: ${label}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
      errorCount++;
    }
  };
  try {
    expect("rank 2, LCK 128: raw range 0 .. 2*128-1", rangeAt(2, 128, 2, false), [0, 255]);
    expect("rank 1, LCK 128: raw range 0 .. 128-1", rangeAt(1, 128, 2, false), [0, 127]);
    expect("enemy LCK is ignored (own-LCK roll)", rangeAt(2, 128, 500, false), [0, 255]);
    expect("Roll the Dice rank 2: LCK .. 3*LCK-1", rangeAt(2, 128, 2, true), [128, 383]);
    expect("Roll the Dice rank 1: LCK .. 2*LCK-1", rangeAt(1, 128, 2, true), [128, 255]);
    expect("Roll the Dice ignores enemy LCK too", rangeAt(2, 128, 500, true), [128, 383]);
    expect("LCK 0 rolls exactly 0", rangeAt(2, 0, 2, false), [0, 0]);
    expect("LCK 0 + Roll the Dice is still 0", rangeAt(2, 0, 2, true), [0, 0]);
    [[2, 128, false], [2, 128, true], [1, 77, false], [1, 77, true], [2, 1, false]].forEach(([rk, lck, dep]) => {
      setup(rk, lck, 2, dep);
      const raw = sandbox._calcRangeFor(sandbox._getDmgText(sk, rk));
      const fin = sandbox._finalRangeForRange(raw);
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < 1500; i++) { const r = sandbox._rollOneHit(sk, rk); lo = Math.min(lo, r); hi = Math.max(hi, r); }
      const tag = `rank ${rk}, LCK ${lck}, Roll the Dice ${dep ? "on" : "off"}`;
      expect(`final range contains every roll (${tag}) [range ${fin[0]}-${fin[1]}, rolled ${lo}-${hi}]`, lo >= fin[0] && hi <= fin[1], true);
    });
    setup(2, 128, 2, false);
    const off = sandbox._renderOneDmgFormula(sk, 2, sandbox._getDmgText(sk, 2));
    expect("formula shows the roll as a 0~max range on own LCK", [off.includes("0~255"), off.includes("×LCK"), off.includes("ΔLCK")], [true, true, false]);
    expect("formula shows no Roll the Dice term while it is off", off.includes("Roll the Dice"), false);
    expect("formula has no plain base number, it starts with the LCK term", [off.includes("dmg-num"), off.includes("dmg-lck")], [false, true]);
    setup(2, 128, 2, true);
    const on = sandbox._renderOneDmgFormula(sk, 2, sandbox._getDmgText(sk, 2));
    expect("formula shows the Roll the Dice term when on", on.includes("Roll the Dice"), true);
  } catch (e) {
    console.error(`[LCK-DIFF EXCEPTION] Lucky Dice: ${e.message}`);
    errorCount++;
  }
  inputs.lck.value = saved.lck; inputs.enemyLck.value = saved.enemy;
  if (saved.dep === undefined) delete sandbox._depRanks[sk.lckDiffDep.id]; else sandbox._depRanks[sk.lckDiffDep.id] = saved.dep;
}

// 3f. Range-vs-simulator consistency, EVERY single-hit skill with a computable damage
// formula: every roll of the real Test/Simulate path (rollOneHit) must fall inside the
// Final Damage range the card displays (finalRangeForRange(calcRangeFor(...))). Run twice
// per skill rank, once with every dependency at its default and once with every dependency
// switched off. dmgGroups skills are checked group by group: each active group is rolled with
// rollOneHit(..., groupIndex) against its own range (dmgModes cards and prose text are skipped).
// (Found 2026-09-19: Lucky Card's LCK-difference roll was missing from the displayed max.)
let checkedConsistency = 0;
// Slow damage checks (range-vs-simulator, Wolf Combo, Rabbit shots, ~35 s): run only with --full (use it before git push) or when the uncommitted diff of index.html touches damage code.
// Word level (user 2026-11-03): only the changed words count, so a text edit on a one-line card (every field on one line) no longer runs them.
const DAMAGE_CODE_TOUCHED = /\b(dmg\w*|rollOneHit|calcRangeFor|finalRange\w*|substituteDmgVars|talAdjust|atkCoeff|hitCount\w*|lckDiff\w*|effectProc|critProc|rawModel|power)\b/;
const RUN_DAMAGE_CHECKS = process.argv.includes("--full") || (() => {
  try {
    const diff = execFileSync("git", ["diff", "HEAD", "-U0", "--word-diff=porcelain", "--", "12t_projects/bible/index.html"], { encoding: "utf8", maxBuffer: 1 << 28 });
    return diff.split(/\r?\n/).some(l => /^[-+][^-+]/.test(l) && DAMAGE_CODE_TOUCHED.test(l));
  } catch (e) { return true; }
})();
if (RUN_DAMAGE_CHECKS) {
  // Pre-existing mismatches found by this very check, NOT yet resolved. Each needs a decision
  // about which path (roll or range) matches the game; do not "fix" by widening the range.
  // Remove an entry once the skill is consistent again.
  const KNOWN_RANGE_SIM_MISMATCH = {
    // (none right now -- add "skillId: reason" only for a mismatch found by this scan and not yet resolved)
  };
  const DEP_FIELD_NAMES = ["hitOutDep", "dmgDep", "dmgMultDep", "dmgRankDep", "dmgFlagDep", "dmgReplaceDep", "hitCountDep", "lckDiffDep", "cdDep", "castDep", "koDep"];
  const inputs = sandbox._statInputs;
  const N = 1000;   // an overshoot can be a rare tail event (a few in 6000 rolls); only runs under --full / damage-code changes
  const failures = new Map();
  // Every server the card overrides is rolled against its own range (the original server always).
  SKILLS.forEach(card => ["og", "tot", "tto", "reborn"].forEach(srv => {   // reborn: user 2026-10-25
    const over = srv === "og" ? null : (card.servers && card.servers[srv]) || (srv === "tot" ? card.ps : null);
    if (srv !== "og" && !over) return;
    const sk = over ? Object.assign({}, card, over) : card, fid = sk.id + (srv === "og" ? "" : "@" + srv);
    sandbox._setServer(srv);
    if (sk.dmgGroups && sk.dmgModes) return;   // alternative modes/zones, not per-hit groups
    const depIds = [];
    DEP_FIELD_NAMES.forEach(f => { if (sk[f] && sk[f].id) depIds.push([sk[f].id, sk[f].minRank !== undefined ? sk[f].minRank : 0, sk[f].maxRank !== undefined ? sk[f].maxRank : 1]); });
    if (sk.dmgFocusIntellect) depIds.push(["focusIntellect", 0, 1]);
    // Two stat profiles: the sandbox defaults (player LCK/ATK/TAL 0) AND a high-stat profile.
    // Only the high profile gives LCK-difference skills (Lucky Card) a real LCK lead over the
    // enemy, so a range/roll gap in that term can't hide behind all-zero stats.
    [null, { atk: "200", tal: "200", lck: "150" }].forEach(profile => {
    const savedStats = profile ? { atk: inputs.atk.value, tal: inputs.tal.value, lck: inputs.lck.value } : null;
    if (profile) { inputs.atk.value = profile.atk; inputs.tal.value = profile.tal; inputs.lck.value = profile.lck; }
    [false, true].forEach(depsOff => {
      if (depsOff && depIds.length === 0) return;   // nothing to switch off
      const saved = depIds.map(([id]) => [id, sandbox._depRanks[id]]);
      depIds.forEach(([id, min, max]) => { sandbox._depRanks[id] = depsOff ? min : max; });   // every dependency starts off in the app: the passes are "all off" and "all on", never "default"
      for (let r = 1; r <= Math.max(1, sk.maxRank || 1); r++) {
        try {
          const computable = text => {
            const s = sandbox._substituteDmgVars(text, sk, r);
            return /talAdjust\(([^()]+)\)/.test(s) || /^[\d\s×*+\-().]+$/.test(s);
          };
          const rawText = sandbox._getDmgText(sk, r);
          if (!sk.dmgGroups && !computable(rawText)) continue;
          sandbox._skillRanks[sk.id] = r;
          if (sk.rankDep) sandbox._depRanks[sk.rankDep.id] = r;   // a summon move's level is its summon's toggle (rankDep, 90db6e00): the render reads the toggle, so roll that same rank
          sandbox._calcRangeFor = undefined; sandbox._finalRangeForRange = undefined;
          sandbox._selectSkill(card);
          if (!sandbox._calcRangeFor || !sandbox._finalRangeForRange) continue;
          // One unit per active group (rolled with rollOneHit's groupIndex), or the whole skill.
          const units = sk.dmgGroups
            ? sk.dmgGroups.map((g, gi) => ({ g, gi })).filter(({ g }) => sandbox._resolveGroupHitCount(sk, g) > 0 && computable(g.dmg))
            : [{ g: null, gi: undefined }];
          units.forEach(({ g, gi }) => {
            const fin = g
              ? sandbox._finalRangeForRange(sandbox._calcRangeFor(g.dmg, sandbox._resolveGroupAtkCoeff(sk, g), g))
              : sandbox._finalRangeForRange(sandbox._calcRangeFor(rawText));
            let lo = Infinity, hi = -Infinity;
            for (let i = 0; i < N; i++) { const x = sandbox._rollOneHit(sk, r, undefined, false, gi); lo = Math.min(lo, x); hi = Math.max(hi, x); }
            checkedConsistency++;
            if (lo < fin[0] || hi > fin[1]) {
              const where = g ? ` group ${gi}${g.label ? ` "${g.label}"` : ""}` : "";
              if (!failures.has(fid)) failures.set(fid, `rank ${r}${where}${depsOff ? " (deps off)" : " (deps on)"}${profile ? " (high stats)" : ""}: displayed ${fin[0]}-${fin[1]} but rolled ${lo}-${hi}`);
            }
          });
        } catch (e) {
          if (!failures.has(fid)) failures.set(fid, `rank ${r}: EXCEPTION ${e.message}`);
        }
      }
      depIds.forEach(([id]) => { delete sandbox._depRanks[id]; });
      if (sk.rankDep) delete sandbox._depRanks[sk.rankDep.id];   // back to the summon level's default
      saved.forEach(([id, val]) => { if (val !== undefined) sandbox._depRanks[id] = val; });
    });
    if (profile) { inputs.atk.value = savedStats.atk; inputs.tal.value = savedStats.tal; inputs.lck.value = savedStats.lck; }
    });
  }));
  sandbox._setServer("og");
  const known = [];
  failures.forEach((msg, id) => {
    if (KNOWN_RANGE_SIM_MISMATCH[id]) { known.push(id); return; }
    console.error(`[RANGE/SIM ERROR] ${id} ${msg}`);
    errorCount++;
  });
  if (known.length) console.log(`[RANGE/SIM KNOWN ISSUES] ${known.length} skill(s) still inconsistent, tracked in KNOWN_RANGE_SIM_MISMATCH: ${known.join(", ")}`);
}
// 3g. Sheep Benediction (Sheep.cs:22284/23284/26334/26864): talAdjust((int)((1f + 0.15f*lv) * base)) --
// the multiplier is INSIDE talAdjust, on the integer-truncated 32-bit-float product. Checked with a
// zero LCK spread (deterministic) at TAL 100, where talAdjust(p) = ceil(p * 3), so the expected raw
// damage is exact: overHeal r2 lv3 = talAdjust(int(1.45f*80)=116) = 348; revive r2 lv1 = talAdjust(int(1.15f*100)=115) = 345
// (plain double arithmetic would give 114 -> 342).
let checkedBenediction = 0;
{
  const inputs = sandbox._statInputs;
  const saved = { tal: inputs.tal.value, lck: inputs.lck.value, ben: sandbox._depRanks.benediction };
  const expectEq = (label, got, want) => {
    checkedBenediction++;
    if (got !== want) { console.error(`[BENEDICTION ERROR] ${label}: expected ${want}, got ${got}`); errorCount++; }
  };
  try {
    inputs.tal.value = "100"; inputs.lck.value = "0";
    [["sheep_overHeal", 2, 3, 348], ["sheep_overHeal", 1, 1, 171], ["sheep_revive", 2, 1, 345], ["sheep_heal", 4, 3, 303]].forEach(([id, rank, lv, want]) => {
      const sk = SKILLS.find(x => x.id === id);
      sandbox._depRanks[sk.dmgRankDep.id] = lv;
      sandbox._skillRanks[sk.id] = rank;
      sandbox._calcRangeFor = undefined;
      sandbox._selectSkill(sk);
      const raw = sandbox._calcRangeFor(sandbox._getDmgText(sk, rank));
      expectEq(`${id} r${rank} Benediction ${lv}: raw range (min)`, raw[0], want);
      expectEq(`${id} r${rank} Benediction ${lv}: raw range (max)`, raw[1], want);
      if (sk.isHeal) expectEq(`${id} r${rank} Benediction ${lv}: simulated heal`, sandbox._rollOneHit(sk, rank), want);
    });
  } catch (e) {
    console.error(`[BENEDICTION EXCEPTION] ${e.message}`);
    errorCount++;
  }
  inputs.tal.value = saved.tal; inputs.lck.value = saved.lck;
  if (saved.ben === undefined) delete sandbox._depRanks.benediction; else sandbox._depRanks.benediction = saved.ben;
}
// 3h. MULTI-RANK ICON COMPLETENESS (GEMINI.md §3: "for maxRank > 1, extract every rank variant icon
// from RippedAssets/. Zero placeholders."). The hero icon swaps to `<base><rank>` for a multi-rank skill
// and SILENTLY falls back to the max-rank icon when that key is missing, so a gap never shows up as an
// error anywhere else -- Lucky Card shipped with only rank 4 because nothing checked this.
let checkedRankIcons = 0;
SKILLS.forEach(sk => {
  if (!(sk.maxRank > 1) || !sk.icon) return;
  if (/^mv_/.test(sk.icon) && !(sk.icon + "1" in SKILL_ICONS)) return;   // a sub-move symbol (scripts/build_move_icons.py) has no game rank art: the header keeps the one picture unless the script drew rank variants (Gadina)
  const base = sk.icon.replace(/\d+$/, "");
  const absent = [];
  for (let r = 1; r <= sk.maxRank; r++) { checkedRankIcons++; if (!(base + r in SKILL_ICONS)) absent.push(r); }
  if (absent.length) {
    console.error(`[ICON RANK ERROR] ${sk.id} (maxRank ${sk.maxRank}) is missing rank icon(s) ${absent.map(r => base + r).join(", ")} -- extract them from RippedAssets/.../gamegui/icons/skills/<class>/`);
    errorCount++;
  }
});
// 3i2. LCK PROC LABEL COMPLETENESS (GEMINI.md: every lckProc/secondaryLckProc chip must name what the
// chance is for -- the chip used to silently show a generic "โอกาส" for any card missing this, so a
// missing label never surfaced anywhere else until this check existed).
let checkedLckLabels = 0;
SKILLS.forEach(sk => {
  for (const field of ["lckProc", "secondaryLckProc", "tertiaryLckProc", "quaternaryLckProc"]) {
    if (!sk[field]) continue;
    checkedLckLabels++;
    if (!sk[field].label) {
      console.error(`[LCK LABEL ERROR] ${sk.id}.${field} has no label -- add one naming what the chance is for (e.g. "โอกาส Frost").`);
      errorCount++;
    }
  }
});
// 3i3. DURATION LABEL FORMAT & COMPLETENESS (GEMINI.md: duration chip labels must use "ระยะเวลา XXX")
let checkedDurLabels = 0;
SKILLS.forEach(sk => {
  if (sk.durLabel) {
    checkedDurLabels++;
    if (!sk.durLabel.startsWith("ระยะเวลา")) {
      console.error(`[DURATION LABEL ERROR] ${sk.id}.durLabel "${sk.durLabel}" must start with "ระยะเวลา" (e.g. "ระยะเวลา Frost").`);
      errorCount++;
    }
  }
  if (sk.secondaryDuration) {
    checkedDurLabels++;
    if (!sk.secondaryDuration.label || !sk.secondaryDuration.label.startsWith("ระยะเวลา")) {
      console.error(`[DURATION LABEL ERROR] ${sk.id}.secondaryDuration.label "${sk.secondaryDuration ? sk.secondaryDuration.label : undefined}" must start with "ระยะเวลา" (e.g. "ระยะเวลา Ice").`);
      errorCount++;
    }
  }
});
// 3i. Round class faces (CLASS_HERO_ICONS, user 2026-10-18: the stat panel badge, the TTO magic tabs, the class
// buttons, the roster heading, the guide gallery and the note pages): every class a skill belongs to (other than
// shared "Common" skills, which have no character art) needs a valid WebP face.
let checkedPortraits = 0;
{
  const portraits = sandbox.CLASS_HERO_ICONS;
  if (!portraits) { console.error("[PORTRAIT ERROR] CLASS_HERO_ICONS is not defined"); errorCount++; }
  else {
    [...new Set(SKILLS.map(sk => sk.class))].filter(c => c && c !== "Common").forEach(cls => {
      checkedPortraits++;
      const data = portraits[cls];
      if (!data) { console.error(`[PORTRAIT ERROR] class "${cls}" has no CLASS_HERO_ICONS entry`); errorCount++; return; }
      const buf = Buffer.from(String(data).replace("data:image/webp;base64,", ""), "base64");
      if (!String(data).startsWith("data:image/webp;base64,") || buf.length < 12 || buf.toString("latin1", 0, 4) !== "RIFF" || buf.toString("latin1", 8, 12) !== "WEBP") {
        console.error(`[PORTRAIT ERROR] class "${cls}" face is not a valid WebP data URI`); errorCount++;
      }
    });
  }
}
// 3j. Stat panel structure (2026-09-19): both badges present, Revised Art lives INSIDE the player badge,
// and the enemy show/hide toggle + the old button row are gone for good.
let checkedPanelMarkup = 0;
{
  const startIdx = html.indexOf('<div class="sk-stats-panel"');
  const endIdx = html.indexOf('<div class="sk-multihit-layer"', startIdx);
  const panel = startIdx === -1 || endIdx === -1 ? "" : html.slice(startIdx, endIdx);
  const check = (label, ok) => { checkedPanelMarkup++; if (!ok) { console.error(`[PANEL ERROR] ${label}`); errorCount++; } };
  check("stats panel template not found", panel.length > 0);
  const count = (needle) => panel.split(needle).length - 1;
  check("the player caption was replaced by the PRESET button (2026-10-05) and must stay removed", count("ค่าสถานะตัวละครของคุณ") === 0);
  check("enemy caption should appear exactly once", count("ค่าสถานะตัวละครเป้าหมาย") === 1);
  check("the old whole-panel enemy show/hide toggle (enemystat-toggle, removed 2026-09-19) stays removed; since 2026-10-29 each panel collapses its dials from its header", count("enemystat-toggle") === 0);
  check("the old .sk-controls-actions button row must stay removed", count("sk-controls-actions") === 0);
  const playerBadgeStart = panel.indexOf('class="sk-class-badge"');
  const playerBadgeEnd = panel.indexOf('<div class="sk-controls">', playerBadgeStart);
  const playerBadge = playerBadgeStart === -1 ? "" : panel.slice(playerBadgeStart, playerBadgeEnd);
  check("Revised Art button must be inside the player badge", playerBadge.includes('data-role="revisedart"'));
  const enemyBadgeStart = panel.indexOf('class="sk-class-badge sk-enemy-badge"');
  const enemyStatsStart = panel.indexOf('<div class="sk-controls">', enemyBadgeStart);
  const enemyBadge = enemyBadgeStart === -1 ? "" : panel.slice(enemyBadgeStart, enemyStatsStart);
  ["enemy-cycle-display", "enemy-name-label", "enemy-info-btn"].forEach(role =>
    check(`enemy badge is missing data-role="${role}"`, enemyBadge.includes(`data-role="${role}"`)));
  check("enemy badge must be its own card: the enemy stat inputs must not be inside it", !enemyBadge.includes('data-role="enemyAtk"') && enemyStatsStart > enemyBadgeStart);
  check("the enemy icon must be a button (click = opens the preset picker)", enemyBadge.includes('<button type="button" class="sk-enemy-cycle-icon-wrap" data-role="enemy-cycle-display"'));
  check("the enemy preset picker must live inside the enemy badge", enemyBadge.includes('data-role="enemy-picker"'));
  check("the enemy prev/next arrows must stay removed", count("enemy-prev") === 0 && count("enemy-next") === 0);
  // Stat presets (2026-10-05): a PRESET n button in the player badge opens the 5-card window; no slot bar, no save / clear buttons.
  check("the PRESET button must be inside the player badge", playerBadge.includes('data-role="preset-open"'));
  // One-click presets (user 2026-11-18): the badge holds five number buttons (data-preset-slot 0-4); the number in use or the class face opens the window
  check("the player badge must hold the 5 one-click preset numbers and the face button", (playerBadge.match(/data-preset-slot="[0-4]"/g) || []).length === 5 && playerBadge.includes('data-role="preset-face"'));
  check("the old stat preset slot bar must stay removed (presets live in the PRESET window)", count("preset-row") === 0 && count("preset-slots") === 0);
  check("stat presets autosave: no save / clear buttons", count("preset-save") === 0 && count("preset-clear") === 0);
  {
    const storyArt = vm.runInContext("CLASS_STORY_ART", sandbox);
    ["Bat", "Bison", "Cat", "Chameleon", "Mole", "Monkey", "Panda", "Penguin", "Rabbit", "Sheep", "Whale", "Wolf"].forEach(c =>
      check(`CLASS_STORY_ART needs 5 colour portraits for ${c} (one per PRESET card)`,
        Array.isArray(storyArt[c]) && storyArt[c].length === 5 && storyArt[c].every(s => /^data:image\/webp;base64,/.test(s))));
    // PRESET tabs and swap pop-up faces (user 2026-11-17): the game's round hero icon in each preset's colour, gamegui/icons/heroes/<Class>1..5.png
    const heroColors = vm.runInContext("CLASS_HERO_COLORS", sandbox);
    ["Bat", "Bison", "Cat", "Chameleon", "Mole", "Monkey", "Panda", "Penguin", "Rabbit", "Sheep", "Whale", "Wolf"].forEach(c =>
      check(`CLASS_HERO_COLORS needs the game's 5 round hero icons for ${c} (PRESET tabs and swap pop-up)`,
        Array.isArray(heroColors[c]) && heroColors[c].length === 5 && heroColors[c].every(s => /^data:image\/webp;base64,/.test(s)) && new Set(heroColors[c]).size === 5));
    check("the PRESET tabs and the swap pop-up show the round hero icon in the preset's colour (CLASS_HERO_COLORS), not a crop of the story portrait",
      html.includes(`<span class="sk-pw-face" style="background-image:url('\${face(k)}')"></span>`) && html.includes("(faces && faces[en.colors[k]])")
      && !/\.sk-(?:pw|ps)-face\{[^}]*background-size:250%/.test(html));
    // class gates (user 2026-11-18): the round hero icon in a random game colour on every opening, in the game's Character Select ring, no tile;
    // the server gate keeps its tiles
    const gateIcon = vm.runInContext("classGateIcon", sandbox), gateColor = vm.runInContext("classGateColor", sandbox), gateFrame = vm.runInContext("CLASS_GATE_FRAME", sandbox);
    const picks = new Set(Array.from({ length: 60 }, () => gateColor()));
    check("the class gates pick one of the 5 game colours at random per opening and draw every class in it (classGateColor, classGateIcon) inside the game's ring (CLASS_GATE_FRAME), tile-less .is-hero, while the server gate keeps its tiles",
      [...picks].every((k) => [0, 3, 4].includes(k)) && picks.size > 1 && [0, 1, 2, 3, 4].every((k) => ["Bat", "Whale", "Wolf"].every((c) => gateIcon(c, k) === heroColors[c][k]))
      && /^data:image\/webp;base64,/.test(gateFrame.ring || "") && /^data:image\/webp;base64,/.test(gateFrame.hover || "")
      && (html.match(/const gateColor = classGateColor\(\);/g) || []).length === 2
      && html.includes("b.className = 'sg-gate-btn is-hero'") && html.includes('<span class="sg-gate-ring"><img class="sg-gate-icon" src="${classGateIcon(name, gateColor)}"') && html.includes("const iconUrl = classGateIcon(name, gateColor);")
      && html.includes('<span class="sg-gate-ring"><img class="sg-gate-icon" src="${iconUrl}"') && html.includes('class="sg-gate-btn is-hero" data-class="${name}"') && html.includes('".sg-gate-btn:not(.is-hero)"')
      && /\.sg-gate-btn\.is-hero::before\{display:none\}/.test(html) && /\.sg-gate-ring\{[^}]*var\(--gate-ring\)/.test(html) && /\.sg-gate-ring::after\{[^}]*var\(--gate-hover\)/.test(html)
      && html.includes('<div class="sg-gate-card is-bare">') && html.includes('".sg-gate-card:not(.is-bare)"') && /\.sg-gate-card\.is-bare\{background:none;/.test(html)
      && html.includes('b.type = "button"; b.className = "sg-gate-btn" + (k === current'));
  }
  check("stat presets must keep their localStorage key (renaming it would drop every saved preset)", html.includes('"12t-bible-stat-presets"'));
  // Stat panel collapse (2026-10-29): a click on the header box itself folds it (user 2026-10-29, no chevron); the hidden button keeps the
  // keyboard and screen readers; a collapsed ring's light leaves from its header.
  check("the player badge needs its collapse button", playerBadge.includes('data-role="stats-collapse" data-panel="player"'));
  check("the enemy badge needs its collapse button", enemyBadge.includes('data-role="stats-collapse" data-panel="enemy"'));
  check("no chevron: the collapse buttons hold no icon", !/class="sk-stats-collapse"[^>]*>\s*<svg/.test(html));
  check("the collapse button is visually hidden (the box is the click target)", html.includes(".sk-stats-collapse{position:absolute; width:1px; height:1px;"));
  check("a click on the header box, not on its own controls, folds it", html.includes(`box = t.closest && t.closest(".sk-class-badge");`) && html.includes(`box && statsPanelEl.contains(box) && !t.closest("button, input, .sk-enemy-picker-wrap, .sk-enemy-info-wrap") && !box.querySelector(".sk-enemy-picker-wrap.active, .sk-enemy-info-wrap.active")`));
  check("the header box shows a hover look and the hidden button's focus ring", html.includes(".sk-stats-panel .sk-class-badge:hover:not(:has(button:hover, .sk-enemy-picker-wrap:hover, .sk-enemy-info-wrap:hover))") && html.includes(".sk-stats-panel .sk-class-badge:has(.sk-stats-collapse:focus-visible){outline:"));
  check("a click on a header box is not a light-ball source", html.includes('if (!e.target.closest("button") && e.target.closest(".sk-stats-panel .sk-class-badge")) return;'));
  check("a collapsed panel hides only its dial grid", html.includes('.sk-stats-panel.is-player-collapsed > .sk-controls, .sk-stats-panel.is-enemy-collapsed .sk-enemystat-controls > .sk-controls{display:none}'));
  check("the collapse state keeps its localStorage key", html.includes('"12t-bible-stat-collapse"'));
  check("a chevron click is not a light-ball source", html.includes("[data-role='stats-collapse']"));
  check("a collapsed stat ring sends its light from its panel header", html.includes("getClientRects().length ? el : (idx >= 9 ? enemyBadgeEl : classBadgeEl)"));
}
// 3k. Summon stat-feed glow (getSummonFeedPlayerStatKeys, 2026-09-19): a character stat glows in the player
// panel when a dependency feeds it into a summon stat AND the selected skill's chips read that summon stat.
let checkedSummonFeed = 0;
{
  const byId = id => SKILLS.find(x => x.id === id);
  const DEP_IDS = ["doubleBot", "synchroMole", "hiddenTurret", "fireSoul", "earthSoul", "aegisOfEarth"];
  const saved = DEP_IDS.map(id => [id, sandbox._depRanks[id]]);
  const glow = (id, deps) => {
    DEP_IDS.forEach(d => { sandbox._depRanks[d] = deps[d] !== undefined ? deps[d] : 0; });
    return sandbox.getUsedPlayerStatKeys(byId(id));
  };
  const expectKey = (label, set, key, want) => {
    checkedSummonFeed++;
    if (set.has(key) !== want) { console.error(`[SUMMON FEED ERROR] ${label}: "${key}" should ${want ? "" : "NOT "}glow, keys = ${[...set].sort().join(",")}`); errorCount++; }
  };
  try {
    // Barrel Bot: Double Bot feeds LV, Synchro Mole feeds TAL (into ATK/DEF)
    const bb = "mole_barrelBot_punch";
    expectKey("Barrel Bot, both deps on", glow(bb, { doubleBot: 1, synchroMole: 2 }), "lv", true);
    expectKey("Barrel Bot, both deps on", glow(bb, { doubleBot: 1, synchroMole: 2 }), "tal", true);
    expectKey("Barrel Bot, Double Bot only", glow(bb, { doubleBot: 1 }), "lv", true);
    expectKey("Barrel Bot, Double Bot only", glow(bb, { doubleBot: 1 }), "tal", false);
    expectKey("Barrel Bot, Synchro Mole only", glow(bb, { synchroMole: 2 }), "tal", true);
    expectKey("Barrel Bot, Synchro Mole only", glow(bb, { synchroMole: 2 }), "lv", false);
    expectKey("Barrel Bot, deps off", glow(bb, {}), "lv", false);
    expectKey("Barrel Bot, deps off", glow(bb, {}), "tal", false);
    // Auto Gyro Gun: Hidden Turret feeds LV
    expectKey("Auto Gyro Gun, Hidden Turret on", glow("mole_autoGyroGun_nAttack", { hiddenTurret: 1 }), "lv", true);
    expectKey("Auto Gyro Gun, Hidden Turret off", glow("mole_autoGyroGun_nAttack", {}), "lv", false);
    // Phoenix: Fire Soul feeds each stat the chips read (Instant Blaze reads the Phoenix's TAL only)
    expectKey("Phoenix Instant Blaze, Fire Soul on", glow("monkey_instantBlaze", { fireSoul: 1 }), "tal", true);
    expectKey("Phoenix Instant Blaze, Fire Soul on: DEF is not read", glow("monkey_instantBlaze", { fireSoul: 1 }), "def", false);
    expectKey("Phoenix Instant Blaze, Fire Soul on: VIT is not read", glow("monkey_instantBlaze", { fireSoul: 1 }), "vit", false);
    expectKey("Phoenix Instant Blaze, Fire Soul off", glow("monkey_instantBlaze", {}), "tal", false);
    // Gadina: Aegis of Earth feeds VIT into the MHP that Titanic Earth Pulse reads
    expectKey("Titanic Earth Pulse, Aegis of Earth on", glow("monkey_titanicEarthPulse", { aegisOfEarth: 2 }), "vit", true);
    expectKey("Titanic Earth Pulse, no VIT feed", glow("monkey_titanicEarthPulse", {}), "vit", false);
    // A skill with no summon is unaffected however the deps are set
    const plainOn = glow("penguin_frozenBlast", { doubleBot: 1, synchroMole: 2, hiddenTurret: 1, fireSoul: 1, earthSoul: 1, aegisOfEarth: 3 });
    const plainOff = glow("penguin_frozenBlast", {});
    checkedSummonFeed++;
    if ([...plainOn].sort().join() !== [...plainOff].sort().join()) { console.error("[SUMMON FEED ERROR] a non-summon skill's glow changed with summon dependencies"); errorCount++; }
  } catch (e) {
    console.error(`[SUMMON FEED EXCEPTION] ${e.message}`);
    errorCount++;
  }
  saved.forEach(([id, val]) => { if (val === undefined) delete sandbox._depRanks[id]; else sandbox._depRanks[id] = val; });
}
// 3l. Enemy preset picker (2026-09-24): the icon opens a grid of every preset; choosing one applies its stats,
// and Ctrl+Z (undoEnemyChange) restores the previous enemy, including hand-edited field values.
let checkedEnemyCycle = 0;
{
  const presets = sandbox._enemyPresets || [];
  const check = (label, ok) => { checkedEnemyCycle++; if (!ok) { console.error(`[ENEMY PICKER ERROR] ${label}`); errorCount++; } };
  const startId = sandbox._selectedEnemyId();
  sandbox._renderEnemyPicker();
  const pickerHtml = sandbox._enemyPickerHtml();
  check("picker lists every preset once", presets.length >= 2 && presets.every(p => pickerHtml.split(`data-enemy-id="${p.id}"`).length === 2));
  check("picker marks the current preset", pickerHtml.includes(`is-current" data-enemy-id="${startId}"`));
  const other = presets.find(p => p.id !== startId);
  sandbox._selectEnemyPreset(other.id);
  check("choosing a preset selects it", sandbox._selectedEnemyId() === other.id);
  check("choosing a preset writes its LCK into the enemy stats", String(sandbox._statInputs.enemyLck.value) === String(other.lck));
  sandbox._statInputs.enemyLck.value = "777";
  sandbox._selectEnemyPreset(startId);
  check("undo restores the previous preset", sandbox._undoEnemyChange() && sandbox._selectedEnemyId() === other.id);
  check("undo restores a hand-edited field value", String(sandbox._statInputs.enemyLck.value) === "777");
  sandbox._undoEnemyChange();
  check("second undo goes back to the start", sandbox._selectedEnemyId() === startId);
  check("undo with an empty stack does nothing", sandbox._undoEnemyChange() === false);
  // Monster search (2026-10-06): any MONSTER_STATS row can be the target as "m:<index>".
  check("picker has the monster search box", pickerHtml.includes('data-role="enemy-search"'));
  const hits = sandbox.searchMonsters("crab");
  const rows = sandbox._monsterStats;
  check("search finds CaptainCrab by name", hits.some(i => rows[i][1] === "CaptainCrab"));
  check("search skips NPCs and empty queries", sandbox.searchMonsters("").length === 0 && sandbox.searchMonsters("jerboa").length === 0);
  const ci = hits.find(i => rows[i][1] === "CaptainCrab"), mon = sandbox.enemyById("m:" + ci);
  check("a monster target takes its stats from the row", mon && mon.monster && mon.def === rows[ci][9] && mon.lck === rows[ci][15] && mon.int === rows[ci][12]);
  sandbox._selectEnemyPreset("m:" + ci);
  check("choosing a monster selects it and writes its DEF", sandbox._selectedEnemyId() === "m:" + ci && String(sandbox._statInputs.enemyDef.value) === String(rows[ci][9]));
  check("undo after a monster goes back to the preset", sandbox._undoEnemyChange() && sandbox._selectedEnemyId() === startId);
  check("an unknown monster id is ignored", sandbox.enemyById("m:999999") === null);
}
// 4. Audit compatSkills reciprocity (AGENTS.md Section 8: every edge must be
// reciprocated -- if A lists B, B must list A back). Server-specific (user 2026-10-25): servers.<srv>.compatSkills replaces
// the list on that server, and an edge must come back on the target's list for the same server (a card's base list counts on
// every server it does not override; a server-exclusive card, onlyServer, is on its own server). A link to a server-exclusive
// card from a card that is not exclusive belongs in that server's list only, never in the base list.
const skillById = new Map(SKILLS.map(s => [s.id, s]));
const compatFor = (s, srv) => { const o = srv && s.servers && s.servers[srv]; return Array.isArray(o && o.compatSkills) ? o.compatSkills : (Array.isArray(s.compatSkills) ? s.compatSkills : []); };
SKILLS.forEach(sk => {
  const lists = [[null, sk.compatSkills]].concat(Object.entries(sk.servers || {}).filter(([, o]) => o && Array.isArray(o.compatSkills)).map(([k, o]) => [k, o.compatSkills]));
  for (const [srv, list] of lists) {
    if (!Array.isArray(list)) continue;
    const ctx = `${sk.class} > ${sk.name} (${sk.id})` + (srv ? ` [servers.${srv}]` : ""), side = srv || sk.onlyServer || null;
    list.forEach(targetId => {
      const target = skillById.get(targetId);
      if (!target) {
        console.error(`[COMPAT ERROR] ${ctx}: compatSkills references unknown id '${targetId}'`);
        errorCount++;
        return;
      }
      if (!srv && target.onlyServer && !sk.onlyServer) {
        console.error(`[COMPAT ERROR] ${ctx}: links the ${target.onlyServer}-only card '${targetId}' in its base compatSkills; list it under servers.${target.onlyServer}.compatSkills`);
        errorCount++;
      }
      if (!compatFor(target, side).includes(sk.id)) {
        console.error(`[COMPAT ERROR] ${ctx}: compatSkills -> '${targetId}' is not reciprocated ('${targetId}' does not list '${sk.id}' back${side ? " on " + side : ""})`);
        errorCount++;
      }
    });
  }
});

// 4a. Every multi-rank toggle a card shows on any server draws an icon that exists for each rank: the header button takes iconFor(rank), else the
// icon with its digits swapped for the rank (2026-10-26: a 0-3 Shadow Upon Shadow toggle without iconFor drew a broken cat_shadowUponShadow1).
{ const depF = ["descDep", "cdDep", "durDep", "castDep", "dmgMultDep", "dmgRankDep", "hitCountDep", "hitOutDep", "dep", "koDep", "dmgDep", "dmgFlagDep", "cdMultDep"], listF = ["dmgControls", "infoDeps", "reachControls"], seenRank = new Set();
  SKILLS.forEach(sk => (sk.soon ? [] : sandbox._getAvailableServers(sk)).forEach(srv => {
    const a = sandbox._getActiveSkill(sk, srv);
    depF.map(k => a[k]).concat(...listF.map(k => (a[k] || []).map(d => d && d.dep ? d.dep : d))).filter(d => d && d.id && (d.maxRank || 1) - (d.minRank || 0) > 1 && !seenRank.has(d.id)).forEach(d => {
      seenRank.add(d.id);
      for (let r = d.minRank || 0; r <= d.maxRank; r++) {
        const key = d.iconFor ? d.iconFor(r) : String(d.icon || "").replace(/\d+$/, "") + (r === 0 ? 1 : r);
        if (!SKILL_ICONS[key]) { console.error(`[ICON ERROR] toggle ${d.id} (on ${sk.id} / ${srv}): rank ${r} draws '${key}', which is not in SKILL_ICONS (give the dep an iconFor)`); errorCount++; break; }
      }
    });
  }));
}
// 4b. The merged view (2026-10-26): on each server the page shows a card's own list for that server, or its base list. Every link a card shows
// on a server comes back on the target's list there (both cards offering that server); the pairs above only compare list with list.
for (const srv of ["tot", "tto", "reborn"]) {
  SKILLS.forEach(sk => {
    if (sk.soon || !sandbox._getAvailableServers(sk).includes(srv)) return;
    compatFor(sk, srv).forEach(targetId => {
      const target = skillById.get(targetId);
      if (!target || target.soon || !sandbox._getAvailableServers(target).includes(srv)) return;
      if (!compatFor(target, srv).includes(sk.id)) { console.error(`[COMPAT ERROR] ${sk.class} > ${sk.name} (${sk.id}) on ${srv}: shows '${targetId}', which does not list it back there`); errorCount++; }
    });
  });
}

// 5. Report standalone dep objects with no matching SKILLS card yet (AGENTS.md
// Section 5.C Step 3.5's "close the loop" backlog). Informational only -- never
// fails the build. A dep is "resolved" once some skill's own id matches
// "<classPrefix>_<dep.id>" (every observed dep so far lives in the same class
// as the skill(s) that reference it).
// Standalone combat-condition / stack-count toggles that do not correspond to an individual passive skill card.
const PSEUDO_DEPS = new Set(["jaAscLv", "bastionBuiten", "doomStack", "slayerRaceMatch", "moleStructureTarget"]);
const DEP_FIELDS = ["cdDep", "castDep", "castDep2", "dmgDep", "dmgRankDep", "dmgMultDep", "hitCountDep", "dep", "descDep", "koDep", "shieldDep", "shieldRankDep", "lckDiffDep"];
const seenDeps = new Map(); // dep.id -> { label, resolved, referencedBy: [] }
SKILLS.forEach(sk => {
  const classPrefix = sk.class.toLowerCase() + "_";
  DEP_FIELDS.forEach(field => {
    const dep = sk[field];
    if (!dep || !dep.id) return;
    if (!seenDeps.has(dep.id)) {
      seenDeps.set(dep.id, { label: dep.label || dep.id, resolved: skillById.has(classPrefix + dep.id) || PSEUDO_DEPS.has(dep.id), referencedBy: [] });
    }
    seenDeps.get(dep.id).referencedBy.push(sk.id);
  });
});
const danglingDeps = [...seenDeps.entries()].filter(([, v]) => !v.resolved);
if (danglingDeps.length > 0) {
  console.log(`\n[DEP BACKLOG] ${danglingDeps.length} standalone dep(s) with no matching SKILLS card yet (AGENTS.md Step 3.5):`);
  danglingDeps.forEach(([id, v]) => {
    console.log(`  - ${v.label} (dep id "${id}"), referenced by: ${v.referencedBy.join(", ")}`);
  });
}

// 6. FIELD-LOSS GUARD (blocking). Several Penguin cards once lost their whole
// dmg/hitCount/ko/lckProc formulas because a patch script replaced entire card
// lines with hand-typed text -- and nothing failed, since a card without `dmg`
// is still "valid". So: while the tree has pending changes, every card that
// exists at HEAD must still have every top-level field it had at HEAD.
// A deliberate removal must be named explicitly:
//   node scripts/validate_skills.js --allow-field-loss=penguin_iceBlock:castTime,penguin_x:dmg
// (AGENTS.md "Editing index.html safely": never replace a whole card line.)
function splitCardFields(line) {
  const s = line.trim();
  let j = s.indexOf('{') + 1;
  const stack = [];
  let instr = null, esc = false, cur = '';
  const parts = [];
  while (j < s.length) {
    const c = s[j];
    if (instr) {
      cur += c;
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (instr === '`' && c === '$' && s[j + 1] === '{') { cur += '{'; j++; stack.push('${'); instr = null; }
      else if (c === instr) instr = null;
      j++; continue;
    }
    if (stack.length && stack[stack.length - 1] === '${' && c === '}') { stack.pop(); cur += c; instr = '`'; j++; continue; }
    if (c === '"' || c === "'" || c === '`') { instr = c; cur += c; j++; continue; }
    if ('{[('.includes(c)) { stack.push(c); cur += c; j++; continue; }
    if ('}])'.includes(c)) { if (!stack.length) break; stack.pop(); cur += c; j++; continue; }
    if (c === ',' && !stack.length) { parts.push(cur.trim()); cur = ''; j++; continue; }
    cur += c; j++;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts.map(p => (p.match(/^([A-Za-z_$][\w$]*)\s*:/) || [])[1]).filter(Boolean);
}
function cardFieldMap(source) {
  const lines = source.split('\n');
  const start = lines.findIndex(l => l.startsWith('const SKILLS = ['));
  const end = lines.findIndex((l, i) => i > start && l.startsWith('];'));
  const map = new Map();
  for (let i = start + 1; i < end; i++) {
    const m = lines[i].match(/^  \{ id:"([^"]+)"/);
    if (!m) continue;
    let k = i; const buf = [lines[i]];
    while (!lines[k].trimEnd().endsWith('},') && k + 1 < end) { k++; buf.push(lines[k]); }
    map.set(m[1], new Set(splitCardFields(buf.join(' '))));
  }
  return map;
}
if (indexDirty) {
  let headHtml = null;
  try {
    headHtml = execFileSync('git', ['show', 'HEAD:12t_projects/bible/index.html'], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (e) { /* first commit / file untracked: nothing to compare */ }
  if (headHtml) {
    const allowArg = process.argv.find(a => a.startsWith('--allow-field-loss='));
    const allowed = new Set(allowArg ? allowArg.slice('--allow-field-loss='.length).split(',').map(x => x.trim()).filter(Boolean) : []);
    const before = cardFieldMap(headHtml), after = cardFieldMap(html);
    const losses = [];
    before.forEach((keys, id) => {
      if (!after.has(id)) return;   // whole-card removal is a separate, visible diff
      keys.forEach(k => { if (!after.get(id).has(k) && !allowed.has(id + ':' + k)) losses.push(id + ':' + k); });
    });
    if (losses.length) {
      errorCount++;
      console.error(`[FIELD LOSS ERROR] ${losses.length} field(s) present at HEAD are gone from the working tree (a script probably replaced a whole card line):`);
      losses.forEach(l => console.error('  - ' + l));
      console.error('  If intended, re-run with --allow-field-loss=<id:field,...>; otherwise restore them (git show HEAD:12t_projects/bible/index.html).');
    } else {
      console.log(`Field-loss guard: no card lost a field vs HEAD (${before.size} cards compared).`);
    }
  }
}

// 7. DOC COVERAGE BACKLOG (informational, never fails). AGENTS.md: every skill
// shown in the app must have an entry in its class's `<class>-skill-reference.md`
// under "# Damage & Mechanics" (no exclusions). Name-match heuristic: the card's
// base name must appear as a word in that section. Add --list-doc-backlog for names.
{
  const refDir = path.resolve(__dirname, '../12t_reference');
  const perClass = new Map();
  SKILLS.forEach(sk => {
    const totEx = sk.id.startsWith('tot_ex_');   // researched ToT EX cards keep their stub id; they are documented in their class file
    const [cls0, ...rest] = sk.id.split('_');
    const cls = totEx ? sk.class.toLowerCase() : cls0;
    if (sk.soon) return;   // coming-soon stub cards (ToT EX, Reborn C6 / C7) carry no data yet, nothing to document
    if (cls === 'common') return;   // shared skills live once in 12Tails-Mechanics-Reference.md §3.5
    const base = totEx ? sk.id.slice(7) : rest.join('_');
    if (!perClass.has(cls)) {
      const f = path.join(refDir, cls + '-skill-reference.md');
      let text = '';
      if (fs.existsSync(f)) {
        const doc = fs.readFileSync(f, 'utf8');
        const i = doc.indexOf('\n# Damage & Mechanics');
        text = i === -1 ? '' : doc.slice(i);
      }
      perClass.set(cls, { text, total: 0, missing: [] });
    }
    const e = perClass.get(cls);
    e.total++;
    const re = new RegExp('(?<![A-Za-z])' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:[0-9]|-[0-9])?(?![a-z])', 'i');
    if (!re.test(e.text)) e.missing.push(base);
  });
  const gaps = [...perClass.entries()].filter(([, e]) => e.missing.length);
  if (gaps.length) {
    const total = gaps.reduce((n, [, e]) => n + e.missing.length, 0);
    console.log(`\n[DOC BACKLOG] ${total} app skill(s) have no entry under "# Damage & Mechanics" in their <class>-skill-reference.md:`);
    gaps.forEach(([cls, e]) => {
      console.log(`  - ${cls}: ${e.missing.length}/${e.total} missing` + (process.argv.includes('--list-doc-backlog') ? ` -> ${e.missing.join(', ')}` : ''));
    });
  }
}

// Card cooldown vs the class reference table's "CD Base" (max rank). Catches a card whose cd drifted from
// the decoded source (Falling Comets 30 vs 60, Blink 2 vs 12, 2026-10-09). Cards with no cd are skipped
// (passives, step cards); the two below legitimately differ from the table.
let checkedCdRef = 0;
{
  const CD_REF_EXEMPT = new Set(['cat_heartRipper', 'sheep_revive']);   // table row is Finishing Blow's 120 / a per-rank pair
  const refDir = path.resolve(__dirname, '../12t_reference');
  const byId = new Map(SKILLS.map(s => [s.id, s]));
  fs.readdirSync(refDir).filter(f => f.endsWith('-skill-reference.md')).forEach(f => {
    const cls = f.replace('-skill-reference.md', '');
    fs.readFileSync(path.join(refDir, f), 'utf8').split('\n').forEach(line => {
      const p = line.split('|').map(s => s.trim());
      if (p.length < 6 || !/^[A-Za-z0-9_]+$/.test(p[1]) || !/^[\d.]+$/.test(p[4])) return;
      const sk = byId.get(cls + '_' + p[1]);
      if (!sk || sk.cd == null || CD_REF_EXEMPT.has(sk.id)) return;
      checkedCdRef++;
      const cardCd = Array.isArray(sk.cd) ? Math.max(...sk.cd) : sk.cd;
      if (cardCd !== Number(p[4])) {
        errorCount++;
        console.error(`[CD REF ERROR] ${sk.id}: card cd ${JSON.stringify(sk.cd)} but ${f} says CD Base ${p[4]}`);
      }
    });
  });
}

// Whale Wave: min damage = ceil(talAdjust(floor(weight x (0.5 + 0.5 sLv))) x (1 - 0.05 x distance)) (Whale.cs:31978);
// the distance is capped at the 6 m radius (9 m with Diving Press, which then floors 1.5x of the ceil'd value).
let checkedWhaleWave = 0;
{
  const sk = SKILLS.find(s => s.id === "whale_whaleWave"), inp = vm.runInContext("DMG_INPUT_VALS", sandbox);
  const F32 = Math.fround;
  const check = (label, ok, got) => { checkedWhaleWave++; if (!ok) { errorCount++; console.error(`[WHALE WAVE ERROR] ${label}: got ${got}`); } };
  const saved = { w: inp.whaleWeight, d: inp.whaleWaveDist }, savedDp = sandbox._depRanks.divingPress;
  check("card has the weight and distance boxes", !!sk && (sk.dmgInputs || []).map(i => i.key).join() === "whaleWeight,whaleWaveDist");
  if (sk) {
    const minAt = (rank, w, d, dp) => {
      inp.whaleWeight = w; inp.whaleWaveDist = d; sandbox._depRanks.divingPress = dp;
      sandbox._skillRanks[sk.id] = rank; sandbox._selectSkill(sk);
      return sandbox._calcRangeFor(sandbox._getDmgText(sk, rank))[0];
    };
    const tal = (rank, w) => minAt(rank, w, 0, 0);
    [[1, 100, 100], [2, 100, 150], [2, 101, 151], [1, 37, 37], [2, 37, 55]].forEach(([r, w, n]) => {
      sandbox._skillRanks[sk.id] = r; sandbox._selectSkill(sk); inp.whaleWeight = w; inp.whaleWaveDist = 0; sandbox._depRanks.divingPress = 0;
      const want = sandbox._calcRangeFor(`talAdjust(${n})`)[0];
      check(`rank ${r} weight ${w}: base talAdjust(${n})`, tal(r, w) === want, tal(r, w));
    });
    [[1, 100, 3], [2, 101, 6], [2, 100, 8]].forEach(([r, w, d]) => {
      const base = tal(r, w), reach = 6;
      check(`rank ${r} weight ${w} distance ${d}: ceil(base x (1 - 0.05 x min(d, 6)))`, minAt(r, w, d, 0) === Math.ceil(Math.fround(base * F32(1 - F32(F32(0.05) * Math.min(d, reach))))), minAt(r, w, d, 0));
    });
    const dpBase = minAt(2, 100, 0, sk.dmgMultDep.maxRank);   // Diving Press on, no falloff
    check("Diving Press at distance 8: 1.5x of the ceil'd falloff value, reach 9", minAt(2, 100, 8, sk.dmgMultDep.maxRank) === Math.trunc(Math.ceil(Math.fround(Math.trunc(dpBase / 1.5) * F32(1 - F32(F32(0.05) * 8)))) * 1.5), minAt(2, 100, 8, sk.dmgMultDep.maxRank));
  }
  // The distance box's max follows Diving Press (6 m off, 9 m on): dmgIn clamps a stored 9 back to 6 when it is off.
  const dmgInFn = vm.runInContext('dmgIn', sandbox);
  inp.whaleWaveDist = 9; sandbox._depRanks.divingPress = 0;
  check('distance box max is 6 m without Diving Press', dmgInFn('whaleWaveDist') === 6, dmgInFn('whaleWaveDist'));
  sandbox._depRanks.divingPress = sk.dmgMultDep.maxRank;
  check('distance box max is 9 m with Diving Press', dmgInFn('whaleWaveDist') === 9, dmgInFn('whaleWaveDist'));
  // The falloff is its own term (ceil bracket, caption, the factor), not folded into the base / TAL numbers; hidden at distance 0.
  const formulaAt = (d) => { inp.whaleWeight = 100; inp.whaleWaveDist = d; sandbox._depRanks.divingPress = 0; sandbox._skillRanks[sk.id] = 1; sandbox._selectSkill(sk); return sandbox._renderOneDmgFormula(sk, 1, sandbox._getDmgText(sk, 1)); };
  const at3 = formulaAt(3), at0 = formulaAt(0);
  check('distance 3 draws its own term: caption, factor 0.85 and a ceil bracket', at3.includes('ระยะ 3m') && at3.includes('0.85') && at3.includes('⌈') && at3.includes('⌉'), at3.length);
  check('distance 0 draws no distance term', !at0.includes('ระยะ 0m') && !at0.includes('⌈'), at0.length);
  inp.whaleWeight = saved.w; inp.whaleWaveDist = saved.d; sandbox._depRanks.divingPress = savedDp;
}
console.log(`Verified ${checkedWhaleWave} Whale Wave weight / distance checks.`);
// ToT C6 cards (ToT_C6Data/ 2026-11-02, ToT_Skillsim_2026-11-03/ = ToT1103): costs, cooldowns and hit counts pinned from the files; only the 454 cards start a mission
// on cooldown (ToT1103 START_COOLDOWNS.md; the 2026-11-02 "every C6 cooldown" rule was an assumption, user 2026-11-03: trust the code); Leviathan's impact by hand:
// floor(1.5 x ceil(talAdjust(floor(weight x 1.5)) x (1 - 0.45 x d / 24))) (ToTC6:Whale/454_Leviathan5.cs:436-443).
let checkedTotC6 = 0;
{
  const check = (label, ok, got) => { checkedTotC6++; if (!ok) { errorCount++; console.error("[TOT C6 ERROR] " + label + ": got " + got); } };
  const table = { royalcard: [32, 20, 200, 0], fullmoon: [0, 0, 0, 0], shadowexecution: [30, 60, 200, 4], venomsplash: [0, 0, 0, 0], apexpredator: [0, 0, 0, 0], slayerburst: [35, 70, 150, 8], aerialdevastation: [30, 65, 234, 2], missilebot: [65, 15, 240, 0], nuclear: [70, 70, 300, 1], miracleshot: [40, 20, 140, 0], paydayshot: [0, 40, 120, 1], thousandshot: [0, 50, 200, 10], eternalsalvation: [90, 50, 400, 0], reflectencounter: [42, 0, 240, 0], judgmentfiled: [70, 50, 120, 10], reincarnation: [60, 0, 210, 0], bladesymphony: [0, 40, 180, 10], voidbreaker: [20, 20, 60, 1], shadowrealm: [45, 0, 120, 0], soulcapture: [60, 35, 180, 0], darkimpulse: [60, 40, 180, 0], recurrentnova: [110, 35, 120, 0], frostnova: [0, 0, 0, 0], blackhole: [200, 50, 300, 5], rageking: [0, 0, 0, 0], earthquake: [0, 0, 0, 0], destroyer: [70, 70, 225, 4], jaburst: [45, 30, 90, 1], buitenguard: [84, 35, 120, 0], rumbling: [150, 50, 240, 1], piercingknight: [0, 0, 0, 0], spiralshield: [0, 50, 90, 0], leviathan: [90, 65, 330, 1], risingstrom: [20, 75, 300, 14], absolutecontrol: [50, 65, 120, 13], divinefist: [50, 75, 270, 8] };
  const ids = vm.runInContext("SKILL_INTERNAL_ID", sandbox);
  for (const k of Object.keys(table)) {
    const sk = SKILLS.find(s => s.id === "tot_ex_" + k), [mp, sp, cd, hits] = table[k];
    if (cd) check(k + (ids[sk.id] === 454 ? " (454) starts a mission on cooldown" : " (452 / 453) does not start a mission on cooldown"), ids[sk.id] === 454 ? sk.cdMapStart === true : !sk.cdMapStart, sk.cdMapStart);
    check(k + " is a real ToT-only card", !!sk && sk.onlyServer === "tot" && !sk.soon && ids[sk.id] >= 452 && ids[sk.id] <= 454, sk && sk.soon);
    if (!sk) continue;
    check(k + " cost and cooldown", ((sk.cost || {}).mp || 0) === mp && ((sk.cost || {}).sp || 0) === sp && (sk.cd || 0) === cd, JSON.stringify(sk.cost) + " " + sk.cd);
    check(k + " hit count", (sk.hitCount ? sk.hitCount(1) : 0) === hits, sk.hitCount && sk.hitCount(1));
    if (sk.reach) check(k + " reach cites its file", sk.reach(1).every(p => p === vm.runInContext("REACH_LOCK40", sandbox) || /^ToT(C6|1103S?|1104A?):/.test(String(p.src))), "src");
  }
  // Bat (ToT1103:C6/Bat/): Shadow Realm clamp(15 + (CHA - tCHA) / 10, 1, 45) (452:101-102); Soul Capture clamp(12 + (CHA - tCHA) / 20, 1, 30) (453:73-74), the drain (int)(0.09 x ATK) in 2-18 (ToT1103:PARITY_VECTORS.md:30: ATK 120 -> 10, 300 -> 18)
  {
    const realm = SKILLS.find(s => s.id === "tot_ex_shadowrealm"), soul = SKILLS.find(s => s.id === "tot_ex_soulcapture");
    [[200, 100, 25], [100, 200, 5], [100, 145, 11], [100, 1000, 1], [1000, 0, 45]].forEach(([c, t, n]) => check("Shadow Realm time CHA " + c + " vs " + t, realm.durContestFn(15, c, t) === n, realm.durContestFn(15, c, t)));
    [[200, 100, 17], [100, 145, 10], [0, 1000, 1], [1000, 0, 30]].forEach(([c, t, n]) => check("Soul Capture time CHA " + c + " vs " + t, soul.durContestFn(12, c, t) === n && soul.secondaryDuration.durPostAdd === 5, soul.durContestFn(12, c, t)));
    [[120, 10], [300, 18], [150, 13], [10, 2]].forEach(([a, n]) => check("Soul Capture drain ATK " + a, soul.rawModel.parts(1, { ATK: a }).plain === n, soul.rawModel.parts(1, { ATK: a }).plain));
    check("Soul Capture ticks follow its contested time", soul.hitCountDuration === 1 && soul.durContested === true, soul.hitCountDuration);
  }
  const lev = SKILLS.find(s => s.id === "tot_ex_leviathan"), inp = vm.runInContext("DMG_INPUT_VALS", sandbox);
  const saved = { w: inp.whaleWeight, d: inp.leviathanDist };
  sandbox._setServer("tot");
  const at = (w, d) => { inp.whaleWeight = w; inp.leviathanDist = d; sandbox._skillRanks[lev.id] = 1; sandbox._selectSkill(lev); return sandbox._calcRangeFor(sandbox._getDmgText(lev, 1))[0]; };
  [[100, 0, 150], [100, 12, 150], [100, 24, 150], [37, 6, 55]].forEach(([w, d, n]) => {
    at(w, d);
    sandbox._selectSkill(SKILLS.find(s => s.id === "tot_ex_nuclear"));   // a card with no scaling of its own, so this is the plain talAdjust
    const tal = sandbox._calcRangeFor("talAdjust(" + n + ")")[0];
    const want = Math.trunc(Math.ceil(Math.fround(tal * Math.fround(1 - Math.fround(Math.fround(0.45) * Math.fround(d / 24))))) * 1.5);
    check("Leviathan weight " + w + " distance " + d, at(w, d) === want, at(w, d) + " want " + want);
  });
  inp.whaleWeight = saved.w; inp.leviathanDist = saved.d;
  sandbox._setServer("og");
}
console.log("Verified " + checkedTotC6 + " ToT C6 card checks.");
// Stat Gain per server: the tool's own cap and formula lines, run as written (user 2026-11-02: TTO stops at Lv 100, growth does not stop at 95).
{
  const sg = html.slice(html.indexOf("function mountStatGain"), html.indexOf("Hub shell: launcher menu"));
  const sgLines = sg.match(/const maxLv = .*/)[0] + "\n" + sg.match(/const gain = \(lv, base\) => \{[\s\S]*?\n  \};/)[0] + "\nreturn { maxLv, gain };";
  const at = (srv) => new Function("sgServer", "LEVEL_CAP", sgLines)(srv, { og: 95, tot: 110, tto: 110, reborn: 150 });
  [["og", 95, 95, 78], ["tot", 110, 110, 78], ["tto", 100, 100, 82], ["tto", 100, 95, 78], ["reborn", 150, 150, 123]].forEach(([srv, cap, lv, want]) => {
    const t = at(srv);
    if (t.maxLv() !== cap || t.gain(lv, 7) !== want) { errorCount++; console.error("[STAT GAIN ERROR] " + srv + " Lv " + lv + ": cap " + t.maxLv() + ", base 7 gain " + t.gain(lv, 7) + ", want " + cap + " and " + want); }
  });
  if (!sg.includes('data-server="tto"')) { errorCount++; console.error("[STAT GAIN ERROR] no TTO server button"); }
}
// Every custom number box: integer limits, min <= def <= max (a function max is checked at both ends of its range).
let checkedInputBoxes = 0;
SKILLS.forEach(sk => (sk.dmgInputs || []).forEach(d => {
  checkedInputBoxes++;
  const max = typeof d.max === 'function' ? d.max() : d.max;
  if (!Number.isInteger(d.min) || !Number.isInteger(max) || d.min > max || (!d.auto && (d.def < d.min || d.def > max))) { errorCount++; console.error(`[INPUT BOX ERROR] ${sk.id}.${d.key}: min ${d.min}, def ${d.def}, max ${max}`); }
}));
console.log(`Verified ${checkedInputBoxes} custom input box limits.`);
// A maxlength on a skill number box rejects the digit that would exceed it (999 box + typed 1 -> nothing happens) instead of letting the clamp
// pull it to the max, so none of them may carry one.
{
  const tags = fs.readFileSync(targetPath, 'utf8').match(/<input[^>]*class="sk-current-sp-input"[^>]*>/g) || [];
  const bad = tags.filter(x => /maxlength=/.test(x));
  if (bad.length) { errorCount++; console.error(`[INPUT BOX ERROR] ${bad.length} skill number box(es) carry a maxlength: ${bad[0].slice(0, 120)}`); }
  console.log(`Verified ${tags.length} skill number box tags have no maxlength.`);
}



// Falling Comets scatter model (Penguin.cs:26266-26343 cast, :26808-26846 fire, :37542-37580 Giant fire, Damage.cs:1058-1085 FindAreaTarget).
// Landing = whole metres -8..+7 per axis (-10..+9 with Giant Star); a comet hits when |d - collider radius| < R (R 6, Giant 9; the collider point nearest the
// blast, Damage.cs:1058-1090) and deals floor(U x (1 - 0.5 d / R)), d = distance to the centre. The Bible assumes a 1 m radius monster (scatterCells(skill, radius) takes others). The cell counts below were counted by hand from those rules,
// not by running the code under test:
//   base, collider 1 m: d < 7 -> 7+9+11+(7 columns of 13)+11+9+7 = 145 of 256
//   base, collider 15 m: 9 < d -> 7+10+6+2 = 25 of 256, plus the dead-centre cell = 26 (a zero offset has no direction, Vector3.normalized is zero,
//     so the collider point collapses onto the centre and it hits; every other deep-inside cell misses, it is far from the collider edge)
//   Giant, collider 1 m: d < 10 -> 305 of 400
let checkedComets = 0;
{
  const sk = SKILLS.find(s => s.id === "penguin_fallingComets");
  const check = (label, ok, got) => { checkedComets++; if (!ok) { errorCount++; console.error(`[COMET ERROR] ${label}: got ${got}`); } };
  const gid = sk && sk.dmgMultDep ? sk.dmgMultDep.id : "giantStar", savedGiant = sandbox._depRanks[gid];
  const hitsAt = (r, giant) => { sandbox._depRanks[gid] = giant ? 1 : 0; const c = sandbox._scatterCells(sk, r).cells; return { total: c.length, hits: c.filter(x => x.hit).length, cells: c }; };
  const a = hitsAt(1, false), b = hitsAt(15, false), g = hitsAt(1, true);
  check("base scatter is 16 x 16 whole metres", a.total === 256, a.total);
  check("base, collider 1 m: 145 cells hit", a.hits === 145, a.hits);
  check("base, collider 15 m: 26 cells hit (25 ring cells + the dead centre)", b.hits === 26, b.hits);
  check("Giant Star scatter is 20 x 20 and 305 cells hit at 1 m", g.total === 400 && g.hits === 305, g.hits);
  const at = (cells, x, z) => cells.find(c => c.x === x && c.z === z);
  check("dead centre hits a small body for the full 100%", at(a.cells, 0, 0).hit && at(a.cells, 0, 0).mult === 1, JSON.stringify(at(a.cells, 0, 0)));
  check("a cell deep inside a 15 m body, (1, 0), MISSES (the collider point is 14 m from the blast)", !at(b.cells, 1, 0).hit, JSON.stringify(at(b.cells, 1, 0)));
  check("dead centre still hits a 15 m body (zero direction vector)", at(b.cells, 0, 0).hit && at(b.cells, 0, 0).mult === 1, JSON.stringify(at(b.cells, 0, 0)));
  check("(3, 4) is 5 m out: 1 - 0.5 x 5 / 6 = 0.5833", Math.abs(at(a.cells, 3, 4).mult - 7 / 12) < 1e-6, at(a.cells, 3, 4).mult);
  check("(-8, -8) hits a 15 m body with 1 - 0.5 x 11.314 / 6 = 0.0572", at(b.cells, -8, -8).hit && Math.abs(at(b.cells, -8, -8).mult - (1 - 0.5 * Math.sqrt(128) / 6)) < 1e-6, at(b.cells, -8, -8).mult);
  check("Giant Star divides by 9: (3, 4) = 1 - 0.5 x 5 / 9", Math.abs(at(g.cells, 3, 4).mult - (1 - 2.5 / 9)) < 1e-6, at(g.cells, 3, 4).mult);
  // The Raw range is the plain talAdjust range scaled by the worst / best reachable falloff, floored: farthest hit at 1 m is (6, 3), d = sqrt(45).
  if (sk) {
    sandbox._depRanks[gid] = 0; sandbox._skillRanks[sk.id] = 1; sandbox._selectSkill(sk);
    const text = sandbox._getDmgText(sk, 1), withModel = sandbox._calcRangeFor(text), flag = sk.scatterModel;
    sk.scatterModel = false; const plain = sandbox._calcRangeFor(text); sk.scatterModel = flag;
    const minMult = Math.fround(1 - Math.fround(0.5 * Math.fround(Math.fround(Math.sqrt(45)) / 6)));
    check("Raw range = floor(plain range x [worst, best] falloff)", withModel[0] === Math.floor(Math.fround(plain[0] * minMult)) && withModel[1] === Math.floor(Math.fround(plain[1] * 1)), JSON.stringify([plain, withModel]));
    const heroHtml = sandbox._getRenderedHeroHtml();
    check("the card shows the hit odds for the fixed 1 m body (145 / 256 = 57%) and has no radius slider", heroHtml.includes("โดน 57% ต่อดวง") && !heroHtml.includes("comet-radius"), heroHtml.includes("comet-radius"));
    const shared = [0, 1, 2, 3, 4, 5, 6, 7].map(() => sandbox._rollOneHit(sk, 1, 0, false, undefined, { talRoll: 3, scatterMult: 1 }));
    check("a rolled comet hit with a shared talAdjust roll and a falloff is a positive whole number", shared.every(v => Number.isInteger(v) && v >= 1), JSON.stringify(shared));
    const fullAvg = shared.reduce((s, v) => s + v, 0) / shared.length, farAvg = [0, 1, 2, 3, 4, 5, 6, 7].map(() => sandbox._rollOneHit(sk, 1, 0, false, undefined, { talRoll: 3, scatterMult: 0.3 })).reduce((s, v) => s + v, 0) / 8;
    check("a far landing (falloff 0.3) deals less than a dead-centre one on the same cast roll", farAvg < fullAvg, farAvg + " vs " + fullAvg);
    check("hit count range is 0 to 5 comets at rank 1 (a comet can miss)", JSON.stringify(sandbox._dmgHitCountRange) === "[0,5]", JSON.stringify(sandbox._dmgHitCountRange));
    // Reborn build 2026.10.27.1936-bible3 (servers.reborn.scatterOpts): landing Random.Range(-8, 9) / (-10, 11) = -8..+8 / -10..+10 (Reborn1027:Penguin.cs:3120, :3134),
    // falloff Mathf.Max(0.5f, ...) (:3252, :6832), and FindAreaTarget counts a blast centre inside the body as distance 0 (Reborn1027:Damage.cs:437-443).
    // 1 m body: the same 145 / 305 hitting cells (the new +8 / +10 rows are all > 7 / 10 m out), of 289 / 441.
    const rb = Object.assign({}, sk, sk.servers.reborn), rbAt = (r, giant) => { sandbox._depRanks[gid] = giant ? 1 : 0; const c = sandbox._scatterCells(rb, r).cells; return { total: c.length, hits: c.filter(x => x.hit), cells: c }; };
    const ra = rbAt(1, false), rb15 = rbAt(15, false), rg = rbAt(1, true);
    check("Reborn: base scatter 17 x 17 (-8..+8), 145 cells hit a 1 m body", ra.total === 289 && ra.hits.length === 145 && ra.cells.some(c => c.x === 8 && c.z === 8), ra.total + "/" + ra.hits.length);
    check("Reborn: Giant Star scatter 21 x 21 (-10..+10), 305 cells hit a 1 m body", rg.total === 441 && rg.hits.length === 305, rg.total + "/" + rg.hits.length);
    check("Reborn: every cell hits a 15 m body (a landing inside the body counts as distance 0)", rb15.hits.length === 289 && at(rb15.cells, 1, 0).hit, rb15.hits.length);
    check("Reborn: the falloff never goes below 0.5 ((-8, -8) on a 15 m body = 0.5, BB 0.0572), (3, 4) keeps 0.5833", Math.min(...rb15.hits.map(c => c.mult)) === 0.5 && at(rb15.cells, -8, -8).mult === 0.5 && Math.abs(at(ra.cells, 3, 4).mult - 7 / 12) < 1e-6, Math.min(...rb15.hits.map(c => c.mult)));
    sandbox._depRanks[gid] = 0; sandbox._setServer("reborn"); sandbox._selectSkill(sk);
    const rbHtml = sandbox._getRenderedHeroHtml();
    check("Reborn card: hit odds 145 / 289 = 50% and the formula term max(0.5, 1 − 0.5·d/6)", rbHtml.includes("โดน 50% ต่อดวง") && rbHtml.includes("max(0.5, 1 − 0.5·d/6)"), rbHtml.includes("โดน 50% ต่อดวง"));
    sandbox._setServer("og"); sandbox._selectSkill(sk);
  }
  sandbox._depRanks[gid] = savedGiant;
}
console.log(`Verified ${checkedComets} Falling Comets scatter checks.`);
// Chiroptophobia (Bat.cs:13166-13241, CharacterControl.cs:9660-9690): purple 7 x (blind Lv + confuse Lv) + 7 per tick, nothing when the target has neither.
let checkedChiro = 0;
{
  const sk = SKILLS.find(s => s.id === "bat_chiroptophobia"), ids = ["chiroBlind", "chiroConfuse"], saved = ids.map(i => sandbox._depRanks[i]);
  const check = (label, ok, got) => { checkedChiro++; if (!ok) { errorCount++; console.error(`[CHIROPTOPHOBIA ERROR] ${label}: got ${got}`); } };
  check("Blind and Confuse go 0 to 3 (level 3 = skill Lv 2 + Shame, Bat.cs:32208) with their own level III icons", !!sk && (sk.dmgControls || []).every(d => d.maxRank === 3 && d.cycleRanks) && ["bat_blind3", "bat_confusion3"].every(k => /^data:image\/(png|webp);base64,/.test(SKILL_ICONS[k] || "")), sk && JSON.stringify((sk.dmgControls || []).map(d => d.maxRank)));
  check("the card has Blind and Confuse toggles and no input box", !!sk && (sk.dmgControls || []).map(d => d.id).join() === "chiroBlind,chiroConfuse" && !sk.dmgInputs, sk && JSON.stringify((sk.dmgControls || []).map(d => d.id)));
  if (sk) {
    [[0, 0, "0"], [1, 0, "14"], [0, 2, "21"], [2, 2, "35"], [1, 2, "28"], [3, 0, "28"], [3, 3, "49"]].forEach(([b, c, want]) => {
      sandbox._depRanks.chiroBlind = b; sandbox._depRanks.chiroConfuse = c; sandbox._skillRanks[sk.id] = 1; sandbox._selectSkill(sk);
      check(`Blind ${b} + Confuse ${c}: damage ${want}`, sandbox._getDmgText(sk, 1) === want, sandbox._getDmgText(sk, 1));
    });
    // Strip labels per level: Blind 1 / Blind 2 / Blind 3, the same for Confuse (level 3's "(Shame)" is in the hover text only).
    [["chiroBlind", "Blind"], ["chiroConfuse", "Confuse"]].forEach(([dep, name]) => {
      [[0, name], [1, name + " 1"], [2, name + " 2"], [3, name + " 3"]].forEach(([r, want]) => {
        sandbox._depRanks.chiroBlind = 2; sandbox._depRanks.chiroConfuse = 2; sandbox._depRanks[dep] = r; sandbox._selectSkill(sk);
        check(`${dep} level ${r}: the strip label is "${want}"`, sandbox._getRenderedHeroHtml().includes(`<span class="sk-dep-item-name">${want}</span>`), want);
      });
    });
    [["chiroBlind", "bat_blind"], ["chiroConfuse", "bat_confusion"]].forEach(([dep, icon]) => {
      sandbox._depRanks.chiroBlind = 2; sandbox._depRanks.chiroConfuse = 2; sandbox._depRanks[dep] = 3; sandbox._selectSkill(sk);
      const html = sandbox._getRenderedHeroHtml(), at = (n) => SKILL_ICONS[icon + n];   // the whole data URI identifies an icon (a slice of a WebP is not unique: the headers match); the compat tiles show the level-2 icon, so only the level-3 one is unique
      sandbox._depRanks[dep] = 2; sandbox._selectSkill(sk);
      const lower = sandbox._getRenderedHeroHtml();
      check(`${dep}: the custom ${icon}3 icon shows at level 3 and not at level 2`, html.includes(at(3)) && !lower.includes(at(3)), html.includes(at(3)) + "/" + lower.includes(at(3)));
    });
    sandbox._depRanks.chiroBlind = 0; sandbox._depRanks.chiroConfuse = 0; sandbox._selectSkill(sk);
    check("neither active: the formula is a plain 0, not 7 x 0 + 7", sandbox._renderOneDmgFormula(sk, 1, sandbox._getDmgText(sk, 1)).includes(">0<"), "formula");
  }
  ids.forEach((i, k) => { sandbox._depRanks[i] = saved[k]; });
}
console.log(`Verified ${checkedChiro} Chiroptophobia checks.`);
// A fixed chance lives in a chip, never in the desc (user 2026-10-27, fixedChance): no line states a bold percentage next to
// "ไม่ขึ้นกับ LCK" / "ไม่ปรับด้วย LCK" or "คงที่". The pattern is checked against the old wordings first, so it cannot pass vacuously.
{
  const RE = /\*\*\d[\d.]*%\*\*[^<*]{0,25}(ไม่ขึ้นกับ|ไม่ปรับ(ด้วย|ตาม))\s*(ค่า\s*)?LCK|ไม่ขึ้นกับ\s*(ค่า\s*)?LCK\)?[^<*]{0,10}\*\*\d[\d.]*%\*\*|\*\*\d[\d.]*%\*\*\s*คงที่|คงที่\s*\*\*\d[\d.]*%\*\*/;
  const old = ["มีโอกาส **10%** (ไม่ขึ้นกับค่า LCK) ยิง", "โอกาสยกโล่เป็น **60%** คงที่", "โอกาสคงที่ **40%** ไม่ขึ้นกับ LCK", "สุ่มตรงๆ (ไม่ขึ้นกับ LCK) **60%**", "Helmet** (**8%**) ไม่ปรับด้วย LCK"];
  const fail = (m) => { errorCount++; console.error("[CHANCE IN DESC ERROR] " + m); };
  old.forEach((t) => { if (!RE.test(t)) fail(`the pattern misses the old wording "${t}"`); });
  let tabs = 0;
  for (const c of SKILLS.filter((x) => !x.soon)) for (const srv of sandbox._getAvailableServers(c)) {
    const act = sandbox._getActiveSkill(c, srv); let d = ""; try { d = typeof act.desc === "function" ? act.desc(c.maxRank || 1, 1) : act.desc; } catch (e) {}
    tabs++;
    for (const l of String(d || "").split("<br>")) if (RE.test(l)) fail(`${c.id} (${srv}): the desc states a fixed chance, move it to a chip (fixedChance): ${l.slice(0, 120)}`);
  }
  console.log(`Verified no fixed chance in ${tabs} desc tabs.`);
}
// Skill search forgives one typo (user 2026-10-27): a wrong, missing, extra or swapped letter in a 4+ letter query, from a word start.
{
  const t = sandbox.searchTypoMatch;
  [["stat", true], ["stsa", true], ["stsis", true], ["staasi", true], ["blwo", true], ["sta", false], ["asis", false], ["stxx", false]].forEach(([q, want]) => {
    if (typeof t !== "function" || t(q, "stasis blow") !== want) { errorCount++; console.error(`[SEARCH TYPO ERROR] "${q}" vs "stasis blow" should be ${want}`); }
  });
  console.log("Verified the one-typo skill search.");
}
// Dependency toggle labels shrink their font to fit (fitDepLabels, run after every render, on resize and when fonts load) instead of ending in an ellipsis.
{
  const src = fs.readFileSync(targetPath, "utf8"), css = (src.match(/\.sk-dep-item-name\{[^}]*\}/) || [""])[0];
  const ok = /function fitDepLabels\(\)/.test(src) && /renderHeroNow\(\);\s*fitDepLabels\(\);/.test(src) && /addEventListener\("resize", fitDepLabels\)/.test(src) && !/text-overflow/.test(css);
  if (!ok) { errorCount++; console.error("[DEP LABEL ERROR] fitDepLabels is not wired after renderHeroNow / on resize, or .sk-dep-item-name still truncates with an ellipsis"); }
  console.log("Verified dependency toggle labels shrink instead of truncating.");
}
// Side panel placement (spec 2026-10-29): from 900 px the aside hangs beside the card (no positioned ancestor between it and .sk, so
// .sk-hero is position:relative only below 900 px); phones put the related list after the stats panel (the card's wrappers step aside).
{
  const src = fs.readFileSync(targetPath, "utf8"), bad = [];
  if (!/@media \(min-width:900px\)\{\s*\.sk-side\{position:absolute; left:calc\(100% \+ 20px\); top:0; width:260px/.test(src)) bad.push("the desktop .sk-side placement rule (absolute, 20 px right of .sk, 260 px wide)");
  if (!/@media\(max-width:899px\)\{\s*\.sk-hero\{position:relative\}/.test(src)) bad.push(".sk-hero position:relative and the ‹ › buttons below 900 px (@media(max-width:899px) block)");
  if (/@media\(max-width:900px\)\{\s*\.sk-hero\{position:relative\}/.test(src)) bad.push(".sk-hero must be position:relative below 900 px only (max-width:899px), or the panel anchors to the card at exactly 900 px");
  if (!src.includes('html.tool-wide-hero .sk > [data-role="display"], html.tool-wide-hero .sk-detail-layout{display:contents}')) bad.push("the phone rule that lets the related list leave the card (display:contents)");
  if (!src.includes("html.tool-wide-hero .sk-rel-phone{order:2")) bad.push("the phone related list after the stats panel (order:2)");
  if (bad.length) { errorCount += bad.length; bad.forEach(b => console.error("[PHONE LAYOUT ERROR] missing or wrong: " + b)); }
  else console.log("Verified the side panel placement rules.");
}
// Side panel rows (user 2026-10-29, after the build): no box and no switch (the ring is the toggle), and the tags right after the pips.
{
  const src = fs.readFileSync(targetPath, "utf8"), bad = [], row = (src.match(/\.sk-side \.sk-dep-item\{[^}]*\}/) || [""])[0];
  if (!row) bad.push("the desktop row rule .sk-side .sk-dep-item{…} was not found");
  else if (/[{;]\s*(border(?!-radius)[a-z-]*|background[a-z-]*):/.test(row)) bad.push("a row with no box (no border or background on .sk-side .sk-dep-item)");
  if (src.includes("sk-dep-sw")) bad.push("no switch on the row (the .sk-dep-sw markup, its CSS and its click forwarder)");
  if (!src.includes(".sk-side .sk-dep-item-tags{grid-column:3; grid-row:2; justify-self:start;")) bad.push("the tags right after the pips (.sk-side .sk-dep-item-tags in grid column 3, at its start)");
  if (bad.length) { errorCount += bad.length; bad.forEach(b => console.error("[SIDE PANEL ERROR] missing or wrong: " + b)); }
  else console.log("Verified the side panel row style.");
}
// Scale lock (spec 2026-10-29): a content refit keeps the scale while the pointer or keyboard focus is on the side panel or a stat panel
// header; a window resize, tool zoom, tool switch and a new card force it; a shortcut never arms the keyboard half; keyboard focus survives
// a rebuild.
{
  const src = fs.readFileSync(targetPath, "utf8"), bad = [];
  const h = src.indexOf("function fitStageToScreen(force){"), g = src.indexOf("if (isSkillLookup && !force && fitHoldOn()){ fitHeld = true; return; }", h), s = src.indexOf("  stageScaleNow = scale;", h);
  if (h < 0) bad.push("function fitStageToScreen(force){");
  else if (g < 0 || s < 0 || g > s) bad.push("the hold guard inside fitStageToScreen, before stageScaleNow = scale");
  for (const [what, re] of [["the window resize handler", /positionDmgInfoPopup\(\); fitStageToScreen\(true\); \} \}\);/], ["setToolZoom", /  fitStageToScreen\(true\);\r?\n  if \(z > 1\)\{/], ["showTool", /  fitStageToScreen\(true\);\r?\n\}\r?\n\r?\nfunction getGoatPath\(\)\{/]])
    if (!re.test(src)) bad.push(`a forced refit fitStageToScreen(true) in ${what}`);
  if ((src.match(/fitStageToScreen\(skillSwitched\)/g) || []).length !== 2) bad.push("exactly 2 fitStageToScreen(skillSwitched) in renderHeroNow (a new card always fits)");
  if (!src.includes('const sel = ".sk-side, .sk-stats-panel .sk-class-badge";')) bad.push("the hold region (.sk-side and the stat panel headers)");
  if (!src.includes('if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "Tab" || e.key === "Enter" || e.key === " ")) fitHoldKey = true;')) bad.push("only Tab / Enter / Space arm the keyboard half (a shortcut or a key that moves no focus must not hold the scale)");
  if (!src.includes("fitTapTimer = setTimeout(fitHoldRelease, 500)") || !src.includes('document.addEventListener("click", () => { if (fitTapTimer){')) bad.push("a touch releases the lock after its click (a 0 ms timer from pointerup can refit before the click lands)");
  if (!src.includes("if (!e.buttons) fitPtrDown = false;")) bad.push("a pointermove with no button down clears a pointerup that never arrived");
  if (!src.includes("if (document.body.scrollTop) document.body.scrollTop = 0;")) bad.push("the fit puts back a body scroll that Tab made while the scale was held");
  if (!src.includes('displayEl.querySelector(`button[data-dep-id="${keepDep}"]`)')) bad.push("keyboard focus restored by data-dep-id after the rebuild");
  if (bad.length) { errorCount += bad.length; bad.forEach(b => console.error("[SCALE LOCK ERROR] missing or wrong: " + b)); }
  else console.log("Verified the scale lock (hold guard, forced refits, keyboard focus).");
}
// fitDmgValues (the shrink-to-fit step for formulas and chip numbers) must run after the full render AND after both live-refresh paths (refreshLiveDamage and the Panda
// boxes), and a formula still too wide at its floor scrolls inside its box: a slider or input that widens a formula used to spill out of the card on a phone.
{
  const src = fs.readFileSync(targetPath, "utf8"), calls = (src.match(/fitDmgValues\(\);/g) || []).length;
  const live = /fitDmgValues\(\);\s*\};\s*const pandaSpInput/.test(src) && /fitDmgValues\(\);\s*\};\s*pandaSpInput\.addEventListener\("input", updatePandaSpLive\)/.test(src);
  const ok = /const fitDmgValues = \(\) =>/.test(src) && calls >= 3 && live && /\.sk-dmg-value\.sk-dmg-scroll\{[^}]*overflow-x:auto/.test(src);
  if (!ok) { errorCount++; console.error(`[FORMULA FIT ERROR] fitDmgValues must run after the render and both live refreshes (${calls} calls) and .sk-dmg-scroll must scroll`); }
  console.log("Verified formulas refit after live inputs and scroll when they cannot shrink.");
}


// Custom buff/debuff rules + final-multiplier maths (2026-09-20)
let checkedCustomBd = 0;
{
  const v = sandbox.validateCustomBd, adj = sandbox.finalMultiplierAdjust;
  const check = (label, cond) => {
    checkedCustomBd++;
    if (!cond) { errorCount++; console.error(`[CUSTOM BD ERROR] ${label}`); }
  };
  if (typeof v !== "function" || typeof adj !== "function") {
    errorCount++; console.error("[CUSTOM BD ERROR] validateCustomBd / finalMultiplierAdjust not exported");
  } else {
    check("stat +20 ok", v({ kind: "stat", name: "Buff", stat: "atk", value: "20" }).ok);
    check("stat all ok", v({ kind: "stat", name: "Buff", stat: "all", value: 5 }).ok);
    check("stat negative rejected", !v({ kind: "stat", name: "Buff", stat: "atk", value: -1 }).ok);
    check("stat decimal rejected", !v({ kind: "stat", name: "Buff", stat: "atk", value: 1.5 }).ok);
    check("stat bad key rejected", !v({ kind: "stat", name: "Buff", stat: "hp", value: 1 }).ok);
    check("enemyStat negative ok", v({ kind: "enemyStat", name: "Debuff", stat: "def", value: -30 }).ok);
    check("enemyStat over 9999 rejected", !v({ kind: "enemyStat", name: "Debuff", stat: "def", value: -10000 }).ok);
    check("empty name rejected", !v({ kind: "dmgMod", name: "  ", value: 0.1 }).ok);
    check("25-char name rejected", !v({ kind: "dmgMod", name: "x".repeat(25), value: 0.1 }).ok);
    check("24-char name ok", v({ kind: "dmgMod", name: "x".repeat(24), value: 0.1 }).ok);
    check("dmgMod negative decimal ok", v({ kind: "dmgMod", name: "Nerf", value: "-0.15" }).ok);
    check("hitMod rounds to 2dp", v({ kind: "hitMod", name: "H", value: "0.123" }).entry.value === 0.12);
    check("hitMod out of range rejected", !v({ kind: "hitMod", name: "H", value: 11 }).ok);
    check("finalMult 24 ok", v({ kind: "finalMult", name: "F", value: "24" }).ok);
    check("finalMult negative rejected", !v({ kind: "finalMult", name: "F", value: -1 }).ok);
    check("finalMult over 1000 rejected", !v({ kind: "finalMult", name: "F", value: 1001 }).ok);
    check("NaN rejected", !v({ kind: "dmgMod", name: "N", value: "abc" }).ok);
    check("blank value rejected", !v({ kind: "dmgMod", name: "N", value: "" }).ok);
    check("unknown kind rejected", !v({ kind: "bogus", name: "N", value: 1 }).ok);
    // legacy numeric count and the new percent-step array must agree for built-in 5% stacks
    check("legacy count 2 == [5,5]", adj(100, 2) === adj(100, [5, 5]) && adj(100, 2) === 111);
    check("no steps leaves damage alone", adj(100, []) === 100 && adj(100, 0) === 100);
    check("custom 24% steps with ceil (25 -> 31)", adj(25, [24]) === 31);
    check("built-in then custom order", adj(100, [5, 24]) === Math.ceil(105 * 124 / 100));
  }
}

console.log(`Evaluated ${checkedFormulas} formula permutations across all ranks and dependencies.`);
console.log(`Verified ${checkedCustomBd} custom buff/debuff checks.`);
console.log(`Verified ${checkedCdRef} card cooldowns against the class reference tables.`);
console.log(`Verified ${checkedLckFloors} LCK-invariant-floor permutations.`);
console.log(`Verified ${checkedGaosHeroRouting} Gaos own-stat render permutations.`);
console.log(`Verified ${checkedDeepLinks} deep-link routing checks.`);
console.log(`Verified ${checkedStatusKeywords} status keyword checks.`);
console.log(`Verified ${checkedLckDiff} LCK-difference (Lucky Card / Joker) checks.`);
console.log(`Verified ${checkedBenediction} Sheep Benediction (talAdjust base order) checks.`);
console.log(`Verified ${checkedRankIcons} multi-rank icon presence checks.`);
console.log(`Verified ${checkedLckLabels} lckProc/secondaryLckProc label checks.`);
console.log(`Verified ${checkedDurLabels} duration chip label checks.`);
console.log(`Verified ${checkedPortraits} class portrait checks.`);
console.log(`Verified ${checkedPanelMarkup} stat panel structure checks.`);
console.log(`Verified ${checkedSummonFeed} summon stat-feed glow checks.`);
// LCK glow follows what LCK really does (user 2026-10-21): a direct read glows fully (getUsed*StatKeys), numbers that move only through the
// *Adjust LCK roll glow softly (getSoft*StatKeys: less than a main stat, more than the faded grey), and a card whose numbers never move with LCK
// does neither (e.g. TTO, where talAdjust / dmgAdjust / defAdjust lost their roll). Measured on every card and server: LCK 0 against 200.
let checkedLckGlow = 0, skippedLckGlow = 0, knownLckGlow = 0;
// Soft glows whose roll is real but never reaches the shown numbers, checked by hand (2026-10-21). A card leaves this list when its display changes.
const LCK_GLOW_HIDDEN = {
  all: Object.fromEntries(["cat_luckyDice", "cat_grandCasinoArcade", "mole_stunMine", "mole_stunGrenade", "penguin_fallingComets", "tot_ex_recurrentnova_comets", "rabbit_backpack", "whale_shieldBash"].map(id => [id,
    // enemy side: the range's low end is fixed (raw damage from 0, a hit that can miss, or Shield Bash's raw = the player's DEF, which this check
    // can't set) and its high end uses the target's roll at 0, so the target's LCK moves only the hits in between (ทดสอบดาเมจ), never the two ends
    "the target's roll moves only the hits inside the range"])),
  tto: Object.fromEntries(["chameleon_tormentRain", "mole_warFactory_sawMachine", "mole_warFactory_bazooka", "mole_warFactory_teslaCoil", "mole_warFactory_rollerMachine"].map(id => [id,
    // TTO (no damage roll): a 3 s cooldown shown in whole seconds; the agiAdjust roll crosses a whole second only at some AGI values (AGI 30: 3s -> 2-3s)
    "the cooldown roll crosses a whole second only at some AGI values"])),
  // ToT makes Mike Circle active with a 3 s agiAdjust cooldown shown in whole seconds (1.3-1.5 s at AGI 128 rounds up to 2 s): same case as the tto list
  tot: { monkey_mikeCircle: "the cooldown roll crosses a whole second only at some AGI values" },
};
// A ToT-only comet card keeps ToT's rolls on the TTO pass (the page stays on ToT), so it needs the scatter reason there too
LCK_GLOW_HIDDEN.tto.tot_ex_recurrentnova_comets = LCK_GLOW_HIDDEN.all.penguin_fallingComets;
if (RUN_DAMAGE_CHECKS) {
  const inputs = sandbox._statInputs, bad = [], savedIn = Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value]));
  for (const k of Object.keys(inputs)) inputs[k].value = DATA_ROLE_DEFAULTS[k] !== undefined ? DATA_ROLE_DEFAULTS[k] : "128";   // known stats: earlier checks leave inputs changed (ATK 0 pins every hit at 1)
  const soft = (fn, sk) => typeof sandbox[fn] === "function" ? sandbox[fn](sk) : new Set();
  // a fresh render goes through another card of the SAME class: a class switch loads that class's saved stat preset over the stats set here
  const sameClass = (sk) => SKILLS.find(x => x.class === sk.class && x.id !== sk.id) || SKILLS.find(x => x.id !== sk.id);
  if (typeof sandbox.getSoftPlayerStatKeys !== "function" || typeof sandbox.getSoftEnemyStatKeys !== "function") bad.push("getSoftPlayerStatKeys / getSoftEnemyStatKeys are missing");
  for (const srv of ["og", "tot", "tto", "reborn"]) {   // reborn (user 2026-10-26): only the cards with Reborn data (the others render their BB data there)
    sandbox._setServer(srv);
    for (const sk of SKILLS) {
      if (srv === "reborn" && !(sk.servers && sk.servers.reborn) && sk.onlyServer !== "reborn") continue;
      try {
        // a fresh render each time (another card first): a changed number otherwise leaves its delta-motion markup in the next render
        const render = (p, e) => { inputs.lck.value = p; inputs.enemyLck.value = e; sandbox._selectSkill(sameClass(sk)); sandbox._setServer(srv); sandbox._selectSkill(sk); return sandbox._getRenderedHeroHtml(); };   // _setServer again: leaving a server-exclusive card restores the server before it (serverBeforeExclusive), which was the previous pass's after a Reborn-only stub
        const base = render("0", "0");
        if (render("0", "0") !== base) { skippedLckGlow++; continue; }   // a card that draws something random each render can't be measured this way
        const pHigh = render("200", "0"), pMoves = pHigh !== base, eMoves = render("200", "200") !== pHigh;   // enemy measured with the player at 200, so LCK-difference cards show
        const over = srv === "og" ? null : (sk.servers && sk.servers[srv]) || (srv === "tot" ? sk.ps : null), act = over ? Object.assign({}, sk, over) : sk;   // the page's glow reads the server-merged card
        const usedP = sandbox.getUsedPlayerStatKeys(act), usedE = sandbox.getUsedEnemyStatKeys(act);
        const pFull = usedP.has("lck"), pSoft = soft("getSoftPlayerStatKeys", act).has("lck"), eFull = usedE.has("lck"), eSoft = soft("getSoftEnemyStatKeys", act).has("lck");
        // A soft glow rolls inside another stat's step, so it may show nothing exactly when that step shows nothing at these settings (no damage
        // until a dep is on, a charge level of 0, a hit pinned at 1): then the stats it rolls with move nothing either and the glow stands.
        const stepMoves = (keys) => keys.some(k => { const el = inputs[k], was = el.value; el.value = "0"; const a = render("200", "0"); el.value = "300"; const b = render("200", "0"); el.value = was; return a !== b; });
        // ...or a roll with no room at the default stats (a hit pinned at 1, a chance at 100%): measured again at strong settings first
        const strong = (fn) => ["400", "0"].some(val => { const keep = ["atk", "tal", "agi", "int", "cha", "enemyDef"].map(k => [k, inputs[k].value]); ["atk", "tal", "agi", "int", "cha"].forEach(k => { inputs[k].value = val; }); inputs.enemyDef.value = "0"; try { return fn(); } finally { keep.forEach(([k, x]) => { inputs[k].value = x; }); } });   // strong stats, then weak ones (a short cooldown's roll shows only at low AGI)
        const pMovesStrong = () => strong(() => render("0", "0") !== render("200", "0")), eMovesStrong = () => strong(() => render("200", "0") !== render("200", "200"));
        checkedLckGlow += 2;
        const known = (srv !== "tto" && LCK_GLOW_HIDDEN[srv] || {})[sk.id] || (LCK_GLOW_HIDDEN[srv === "tto" ? "tto" : "all"] || {})[sk.id];   // a real roll the shown numbers can't reveal, checked by hand
        if (known) { knownLckGlow++; continue; }
        if (pMoves && !pFull && !pSoft) bad.push(`${srv} ${sk.id}: the player's LCK moves the numbers but does not glow`);
        if (!pMoves && pFull && !pMovesStrong()) bad.push(`${srv} ${sk.id}: the player's LCK glows fully but moves nothing`);
        if (!pMoves && pSoft && !pMovesStrong() && stepMoves(["atk", "tal", "agi", "int", "cha"].filter(k => usedP.has(k)))) bad.push(`${srv} ${sk.id}: the player's LCK glows softly but moves nothing while the stats it rolls with do`);
        if (eMoves && !eFull && !eSoft) bad.push(`${srv} ${sk.id}: the enemy's LCK moves the numbers but does not glow`);
        if (!eMoves && eFull && !eMovesStrong()) bad.push(`${srv} ${sk.id}: the enemy's LCK glows fully but moves nothing`);
        if (!eMoves && eSoft && !eMovesStrong() && stepMoves(["enemyDef"])) bad.push(`${srv} ${sk.id}: the enemy's LCK glows softly but moves nothing while DEF does`);
      } catch (e) { bad.push(`${srv} ${sk.id}: ${e.message}`); }
    }
  }
  for (const k of Object.keys(inputs)) inputs[k].value = savedIn[k];
  sandbox._setServer("og");
  bad.slice(0, +(process.env.LCK_GLOW_ALL || 40)).forEach(m => console.error("[LCK GLOW ERROR] " + m));
  if (bad.length > 40) console.error(`[LCK GLOW ERROR] ... and ${bad.length - 40} more`);
  errorCount += bad.length;
  console.log(`Verified ${checkedLckGlow} LCK glow checks (LCK 0 vs 200, every card on every server; ${skippedLckGlow} random cards skipped, ${knownLckGlow} known hidden rolls).`);
}
// ATK / DEF on damage groups glow too (user 2026-10-21: Cat Combo's ATK never glowed; its 0.5ATK terms sit on its six combo hits, not on a
// top-level atkCoeff). Every card whose groups carry a non-zero atkCoeff / defCoeff lights that stat, unless a summon with its own stats attacks.
let checkedGroupGlow = 0;
{
  const groupCoeff = (sk, key) => (sk.dmgGroups || []).some(g => g[key] !== undefined && g[key] !== 0);
  const missing = [];
  for (const sk of SKILLS) {
    if (sk.ownStats || sk.ownStatsGadina || (typeof sandbox.skillSummonAttacker === "function" && sandbox.skillSummonAttacker(sk))) continue;   // Gadina reads the player's ATK only through Titan Sword
    const used = sandbox.getUsedPlayerStatKeys(sk);
    if (groupCoeff(sk, "atkCoeff")) { checkedGroupGlow++; if (!used.has("atk")) missing.push(sk.id + " ATK"); }
    if (groupCoeff(sk, "defCoeff")) { checkedGroupGlow++; if (!used.has("def")) missing.push(sk.id + " DEF"); }
  }
  const combo = SKILLS.find(s => s.id === "cat_nAttack");
  checkedGroupGlow++;
  if (!sandbox.getUsedPlayerStatKeys(combo).has("atk")) missing.unshift("cat_nAttack ATK (Cat Combo)");
  if (missing.length) { console.error(`[STAT GLOW ERROR] ${missing.length} stat(s) read by damage groups do not glow: ${missing.join(", ")}`); errorCount++; }
  console.log(`Verified ${checkedGroupGlow} damage-group ATK / DEF glow checks.`);
}

// 3m. effectProc purple mix (2026-09-24, GEMINI.md "effectProc"): Wall Puncture rank-0 off (no rate checks: user 2026-10-21, no statistical thresholds),
// Megalodon's purple Pull group, every bonus amount, and the gold total digits.
let checkedEffectProc = 0;
{
  const ep = sandbox._effectProc, inputs = sandbox._statInputs, deps = sandbox._depRanks;
  const check = (label, ok, got) => { checkedEffectProc++; if (!ok) { console.error(`[EFFECTPROC ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); errorCount++; } };
  for (let i = 0; i < 10; i++) check(`gold digit dmgdigit_y${i} present`, /^data:image\/(png|webp);base64,/.test(String(SKILL_ICONS["dmgdigit_y" + i] || "")));
  const byId = id => SKILLS.find(s => s.id === id);
  const savedLck = inputs.lck.value, savedDeps = Object.assign({}, deps);
  const purpleRate = (sk, n, gi) => { let p = 0; for (let i = 0; i < n; i++) { sandbox._rollOneHit(sk, sk.maxRank, undefined, false, gi); if (ep.lastPurple()) p++; } return p / n; };
  const sweep = byId("whale_sweep");
  sandbox._skillRanks[sweep.id] = sweep.maxRank; sandbox._selectSkill(sweep);
  deps.wallPuncture = 0; check("Wall Puncture 0 never procs", purpleRate(sweep, 500) === 0);
  // Whale Combo (Whale.cs:16238-16394): one Wall Puncture roll per swing; a proc replaces the hit with Effect Damage and skips getCritPlus (effectProc.noCrit).
  const wc = byId("whale_nAttack");
  sandbox._skillRanks[wc.id] = 2; sandbox._selectSkill(wc);
  deps.wallPuncture = 4; deps.whaleGearWeapon = 2; deps.whaleGearEquip = 2; inputs.lck.value = "300";
  { let purple = 0, purpleCrit = 0, whiteCrit = 0; for (let i = 0; i < 3000; i++) { sandbox._rollOneHit(wc, 2, undefined, false, 0); if (ep.lastPurple()) { purple++; if (ep.lastCrit()) purpleCrit++; } else if (ep.lastCrit()) whiteCrit++; }
    check("Whale Combo: a purple Wall Puncture hit never crits", purpleCrit === 0, purpleCrit); }
  deps.wallPuncture = 0; deps.whaleGearWeapon = 0; deps.whaleGearEquip = 0;
  // Mole Smart Shell (#264): +30 Effect Damage per enemy hit on Mine, Stun Mine, Stun Grenade, Time Nuke (Mole.cs:11583, Mole_stunGrenade.cs:285, Mole_timeNuke.cs:767).
  ["mole_mine", "mole_stunMine", "mole_stunGrenade", "mole_timeNuke"].forEach(id => { const m = byId(id);
    deps.smartShell = 1; check(`${id} Smart Shell bonus 30`, ep.bonus(m, 1, 0) === 30, ep.bonus(m, 1, 0));
    deps.smartShell = 0; check(`${id} no Smart Shell, no bonus`, ep.bonus(m, 1, 0) === 0, ep.bonus(m, 1, 0)); });
  // Bat Merciless Drain (#421): +66 Effect Damage per Drain Life tick on a target left with no mpDrain / spDrain (Bat.cs:22233-22257).
  { const dl = byId("bat_cAttack"); deps.mercilessDrain = 1; check("Drain Life + Merciless Drain on a dry target: bonus 66", ep.bonus(dl, 3, 0) === 66, ep.bonus(dl, 3, 0));
    deps.mercilessDrain = 0; check("Drain Life without Merciless Drain: no bonus", ep.bonus(dl, 3, 0) === 0, ep.bonus(dl, 3, 0)); }
  // Bison Colossal Weapon (#361-362): splash line under Final Damage, only while the dep is on (user design 2026-10-01).
  { const bc = byId("bison_nAttack"); sandbox._skillRanks[bc.id] = 2;
    deps.colossalWeapon = 2; sandbox._calcRangeFor = undefined; sandbox._selectSkill(bc); const on = sandbox._getRenderedHeroHtml();
    check("Colossal Weapon 2: splash line shown with ท่าที่ 1", on.includes('data-role="splash-line"') && /ท่าที่ 1 <span class="dmg-effect">\d/.test(on));
    deps.colossalWeapon = 0; sandbox._calcRangeFor = undefined; sandbox._selectSkill(bc); const off = sandbox._getRenderedHeroHtml();
    check("Colossal Weapon off: no splash line", !off.includes('data-role="splash-line"')); }
  // Mole TNT (Mole.cs:26048): talAdjust((int)(20 + 10 x n + (Super TNT ? (0.1 n + 0.1) x Lv : 0))); at Lv 100: TNT 4 = 60 + 50 = 110, TNT 1 = 30 + 20 = 50.
  { const lvSaved = inputs.lv.value; inputs.lv.value = "100";
    check("TNT 4 + Super TNT at Lv 100 base 110", sandbox.moleTntBase(4, 1) === 110, sandbox.moleTntBase(4, 1));
    check("TNT 1 + Super TNT at Lv 100 base 50", sandbox.moleTntBase(1, 1) === 50, sandbox.moleTntBase(1, 1));
    check("TNT 4 without Super TNT base 60", sandbox.moleTntBase(4, 0) === 60, sandbox.moleTntBase(4, 0));
    inputs.lv.value = lvSaved; }
  // Mole Synchro Mole (CharacterControl.cs:37772-37777): summon ATK/DEF + floor(0.5 x rank x Mole TAL). TAL 101: rank 1 +50, rank 2 +101.
  check("Barrel Bot 4 + Synchro Mole 1 (TAL 101) ATK 110", sandbox.barrelBotOwnStats(false, 1, 100, 101, 0, 4).atk === 110, sandbox.barrelBotOwnStats(false, 1, 100, 101, 0, 4).atk);
  check("Barrel Bot 4 + Synchro Mole 2 (TAL 101) DEF 161", sandbox.barrelBotOwnStats(false, 2, 100, 101, 0, 4).def === 161, sandbox.barrelBotOwnStats(false, 2, 100, 101, 0, 4).def);
  check("Auto Gyro Gun 4 + Synchro Mole 1 (TAL 101) ATK 90", sandbox.autoGyroGunOwnStats(4, false, 1, 0, 100, 101).atk === 90, sandbox.autoGyroGunOwnStats(4, false, 1, 0, 100, 101).atk);
  // Mole Chopper (Mole.cs:33794, :33957-33986): 10 ticks, +10 Barrel Cannon ring hits with #443.
  { const ch = byId("mole_chopper"); check("Chopper 10 hits, 20 with Barrel Cannon", ch.hitCount(1, false, false) === 10 && ch.hitCount(1, false, true) === 20); }
  const mega = byId("whale_megalodon");
  check("Megalodon Pull group always purple", purpleRate(mega, 50, 0) === 1);
  check("Megalodon Bite group always white", purpleRate(mega, 50, 1) === 0);
  const aw = byId("penguin_arcticWind");
  deps.deadlyFrost = 1; deps.arcticFrost1 = 1; deps.targetFrosted = 0;
  check("Deadly Frost bonus 50 when frost can proc", ep.bonus(aw, 1, 0) === 50, ep.bonus(aw, 1, 0));
  deps.arcticFrost1 = 0; check("Deadly Frost bonus 0 when frost cannot happen", ep.bonus(aw, 1, 0) === 0, ep.bonus(aw, 1, 0));
  deps.targetFrosted = 1; check("Deadly Frost bonus 50 on an already-frosted target", ep.bonus(aw, 1, 0) === 50, ep.bonus(aw, 1, 0));
  deps.deadlyFrost = 0; check("no Deadly Frost, no bonus", ep.bonus(aw, 1, 0) === 0, ep.bonus(aw, 1, 0));
  const fb = byId("penguin_frozenBlast");
  deps.frozenBreak = 1; deps.targetIce = 3; check("Frozen Break bonus = 15 x target ice level", ep.bonus(fb, 1, 0) === 45, ep.bonus(fb, 1, 0));
  deps.frozenBreak = 0; check("no Frozen Break, no bonus", ep.bonus(fb, 1, 0) === 0, ep.bonus(fb, 1, 0));
  const wm = byId("panda_waterMonkey");
  deps.shadowFist = 5; check("Shadow Fist 4 + Spirit Fist (rank 5) at Lv 100 = 12 + 16", ep.bonus(wm, 1, 100) === 28, ep.bonus(wm, 1, 100));
  deps.shadowFist = 4; check("Shadow Fist 4 alone at Lv 100 = 12", ep.bonus(wm, 1, 100) === 12, ep.bonus(wm, 1, 100));
  deps.shadowFist = 0; check("Shadow Fist 0, no bonus", ep.bonus(wm, 1, 100) === 0, ep.bonus(wm, 1, 100));
  // Cat Open Wound (#443): 30 x (target disarm Lv + bleed Lv) per landed hit, gated by the passive; hit-number gating (Cat.cs:10404, 17390-17507, 38717-39031).
  const ow = byId("cat_flyingDagger"), fbl = byId("cat_finishingBlow"), cmb = byId("cat_nAttack");
  // the target's levels are two toggles, 0-2 each (user 2026-11-17)
  deps.openWound = 1; deps.catTargetDisarm = 0; deps.catTargetBleed = 0;
  check("Open Wound on, target without Disarm / Bleed: no bonus", ep.bonus(ow, 1, 0) === 0, ep.bonus(ow, 1, 0));
  deps.catTargetDisarm = 1; check("Open Wound + target Disarm 1 = 30 per hit", ep.bonus(ow, 1, 0) === 30, ep.bonus(ow, 1, 0));
  deps.catTargetBleed = 2; check("Open Wound + target Disarm 1 + Bleed 2 = 90 per hit", ep.bonus(ow, 1, 0) === 90, ep.bonus(ow, 1, 0));
  deps.catTargetDisarm = 2; check("Open Wound + target Disarm 2 + Bleed 2 = 120 per hit", ep.bonus(ow, 1, 0) === 120, ep.bonus(ow, 1, 0));
  deps.openWound = 0; check("Open Wound off, no bonus even on a Disarm 2 + Bleed 2 target", ep.bonus(ow, 1, 0) === 0, ep.bonus(ow, 1, 0));
  delete deps.catTargetDisarm; delete deps.catTargetBleed;
  check("bbBugSee points at a card that owns the bug (bbBug) and the text names it", sandbox.SKILLS.filter(s => s.bbBugSee).every(s => { const o = sandbox.SKILLS.find(x => x.id === s.bbBugSee.id); return o && o.bbBug && s.bbBugSee.text && s.bbBugSee.text.toLowerCase().includes(o.name.toLowerCase()); }));
  check("every card and server tab with the Open Wound bonus draws the target Disarm (0-2) and Bleed (0-2) toggles; Drop Anchor Disarm only (its chain break lands Bleed 2 first)",
    sandbox.SKILLS.flatMap(s => [s, ...Object.values(s.servers || {})]).filter(c => c.effectProc && c.effectProc.controls && c.effectProc.controls.some(d => d.id === "openWound"))
      .every(c => { const ids = c.effectProc.controls.map(d => d.id); return ids.includes("catTargetDisarm") && (ids.includes("catTargetBleed") !== ids.includes("anchorBreak")); })
    && ["catTargetDisarm", "catTargetBleed"].every(id => { const d = vm.runInContext("CAT_OPENWOUND_PROC", sandbox).controls.find(x => x.id === id); return d && d.minRank === 0 && d.maxRank === 2 && d.cycleRanks && vm.runInContext("DEP_NOT_SKILL", sandbox).has(id); }));
  check("Finishing Blow carries the bonus on hit 3 only", [0, 1, 2, 3].map(i => ep.hitOk(fbl, 1, i)).join() === "false,false,true,false", [0, 1, 2, 3].map(i => ep.hitOk(fbl, 1, i)).join());
  check("a card without effectProc.hits carries it on every hit", ep.hitOk(ow, 1, 0) && ep.hitOk(ow, 1, 2));
  deps.catComboHidden = 0; check("Combo without Hidden Blade: Open Wound on all 6 hits", [0, 1, 2, 3, 4, 5].every(i => ep.hitOk(cmb, 3, i)));
  deps.catComboHidden = 3; check("Combo with Hidden Blade: stage 2 hit has no Open Wound", [0, 1, 2, 3, 4, 5].map(i => ep.hitOk(cmb, 3, i)).join() === "true,false,true,true,true,true");
  // Reborn build 2026.10.27.1936-bible3 calls OpenWound on the stage-2 backstab and on all four Finishing Blow hits (Reborn1027:Cat.cs:405, :7349, :7387, :7425, :7464)
  { const rb = (s) => sandbox._getActiveSkill(s, "reborn");
    check("Reborn Combo with Hidden Blade: Open Wound on all 6 hits", [0, 1, 2, 3, 4, 5].every(i => ep.hitOk(rb(cmb), 3, i)));
    check("Reborn Finishing Blow carries Open Wound on all 4 hits", [0, 1, 2, 3].every(i => ep.hitOk(rb(fbl), 1, i)));
    check("Reborn Combo with Hidden Blade: the shades echo no backstab", rb(cmb).hitPurple.hits(3).length === 0); }
  inputs.lck.value = savedLck;
  Object.keys(deps).forEach(k => delete deps[k]); Object.assign(deps, savedDeps);
}
// 3n. Test button (2026-09-24 redesign): Thai labels per kind, starburst vs cross icon, "×N ฮิต" count only when
// there is one, the small per-mode variant, and the rendered main button on a multi-hit card. Final chip (user 2026-10-23,
// variant 5 of 5 mocks): the main Test is a bar along the chip's bottom (has-test-bar) with no count of its own, the hit
// count is the chip's top tab, and the number reads "5,112 ~ 5,964" (fmtFinalRange).
let checkedTestBtn = 0;
{
  const check = (label, ok) => { checkedTestBtn++; if (!ok) { console.error(`[TEST BUTTON ERROR] ${label}`); errorCount++; } };
  const b = sandbox.simulateBtnHtml;
  const dmg = b({ role: "simulate-hit", count: "10" }), heal = b({ role: "simulate-hit", kind: "heal" }), hate = b({ role: "simulate-hit", kind: "hate" });
  check("damage label", dmg.includes("<span>ทดสอบดาเมจ</span>"));
  check("damage count reads ×10 ฮิต", dmg.includes('<span class="sk-sim-count">×10 ฮิต</span>'));
  check("damage uses the starburst icon", dmg.includes("<polygon"));
  check("heal label + cross icon", heal.includes("<span>ทดสอบฮีล</span>") && heal.includes("<path") && !heal.includes("<polygon"));
  check("hate label + starburst icon", hate.includes("<span>ทดสอบ Hate</span>") && hate.includes("<polygon"));
  check("no count text when there is no count", !heal.includes("sk-sim-count"));
  const grp = b({ role: "simulate-group", groupIndex: 2, small: true, count: "4" });
  check("per-mode button is the small variant with its group index", grp.includes("is-sm") && grp.includes('data-group-index="2"') && grp.includes("×4 ฮิต"));
  const sk = SKILLS.find(s => s.id === "whale_peninsulaImpale");
  sandbox._skillRanks[sk.id] = sk.maxRank; sandbox._selectSkill(sk);
  const hero = sandbox._getRenderedHeroHtml();
  const fin = hero.slice(hero.indexOf("sk-stat sk-dmg-final"));
  check("a multi-hit card renders the main Test button as the Final chip's bar", fin.startsWith("sk-stat sk-dmg-final has-test-bar") && fin.includes('data-role="simulate-hit"'));
  const btnAt = fin.indexOf('data-role="simulate-hit"'), mainBtn = fin.slice(btnAt, fin.indexOf("</button>", btnAt));
  check("the hit count sits on the Final chip's tab, not on the main Test button", fin.includes('<span class="sk-dmg-hits-tab"><b>10</b>ฮิต</span>') && btnAt > 0 && !mainBtn.includes("sk-sim-count"));
  const f = sandbox.fmtFinalRange;
  check("Final range reads 5,112 ~ 5,964 with a muted separator", f([5112, 5964]) === '5,112<span class="sk-range-sep">~</span>5,964');
  check("Final range with equal ends or one value shows one number", f([4500, 4500]) === "4,500" && f([12.5]) === "12.5" && f([128450, 196320]) === '128,450<span class="sk-range-sep">~</span>196,320');
  const healSk = SKILLS.find(s => s.isHeal && s.dmg);
  if (healSk){ sandbox._skillRanks[healSk.id] = healSk.maxRank || 1; sandbox._selectSkill(healSk); const hh = sandbox._getRenderedHeroHtml(); const hf = hh.slice(hh.indexOf("sk-stat sk-dmg-final"));
    check(`a heal card (${healSk.id}) has the Test bar and no hit tab`, hh.includes("sk-stat sk-dmg-final") && hf.startsWith("sk-stat sk-dmg-final has-test-bar") && !hf.includes("sk-dmg-hits-tab")); }
  else check("a heal card exists for the Test bar check", false);
}
console.log(`Verified ${checkedTestBtn} Test button checks.`);
// 3o. Over Swing's Over Power dep feeds the stat panel ATK: min(ceil(0.5 × Lv × ATK), 256 × Lv) (Bison.cs:24764);
// other cards are untouched.
let checkedOverPowerAtk = 0;
{
  const check = (label, ok, got) => { checkedOverPowerAtk++; if (!ok) { console.error(`[OVER POWER ATK ERROR] ${label}: got ${got}`); errorCount++; } };
  const atkEl = sandbox._statInputs.atk, deps = sandbox._depRanks, savedAtk = atkEl.value, savedOp = deps.overPower;
  const savedRole = atkEl.dataset.role;
  atkEl.dataset.role = "atk"; // the mock DOM has no data-role; statVal() keys on it
  const os = SKILLS.find(s => s.id === "bison_overSwing");
  sandbox._selectSkill(os);
  [[400, 0, 400], [400, 1, 600], [400, 2, 800], [600, 1, 856], [600, 2, 1112], [301, 1, 452]].forEach(([atk, lv, want]) => {
    atkEl.value = String(atk); deps.overPower = lv;
    const got = sandbox._statVal(atkEl);
    check(`ATK ${atk} + Over Power Lv${lv} = ${want}`, got === want, got);
  });
  sandbox._selectSkill(SKILLS.find(s => s.id === "bison_overPower"));
  atkEl.value = "400"; deps.overPower = 2;
  check("another card ignores the Over Swing dep", sandbox._statVal(atkEl) === 400, sandbox._statVal(atkEl));
  atkEl.value = savedAtk; atkEl.dataset.role = savedRole; if (savedOp === undefined) delete deps.overPower; else deps.overPower = savedOp;
}
console.log(`Verified ${checkedOverPowerAtk} Over Power stat panel checks.`);
// 3o-ii. atkCoeffProc shows its ATK term as "min~max" in both the talAdjust branch (Over Swing) and the
// flat-ATK branch (Charge Attack, dmg:"0"), only while its dep is on.
{
  const deps = sandbox._depRanks, saved = deps.bruteStrength;   // Raw Strength = Brute Strength rank 5
  const check = (label, ok) => { if (!ok) { console.error(`[ATK PROC RANGE ERROR] ${label}`); errorCount++; } };
  ["bison_overSwing", "bison_cAttack"].forEach(id => {
    const sk = SKILLS.find(s => s.id === id);
    sandbox._skillRanks[id] = sk.maxRank;
    deps.bruteStrength = 5; sandbox._selectSkill(sk);
    const on = sandbox._getRenderedHeroHtml();
    check(`${id} shows min~max ATK with Raw Strength on`, /\d+~\d+/.test(on) && on.includes("ATK / "));
    deps.bruteStrength = 4; sandbox._selectSkill(sk);
    check(`${id} shows a single ATK value with Raw Strength off`, !sandbox._getRenderedHeroHtml().includes("ATK / "));
  });
  if (saved === undefined) delete deps.bruteStrength; else deps.bruteStrength = saved;
}
console.log(`Verified ${checkedEffectProc} effectProc purple-mix checks.`);
// 3o. Wolf Combo (2026-09-24, GEMINI.md "critProc / effectDamageDep"): Feral Instinct coefficients, hit counts,
// gear crit rate (lckAdjust(12) Marshal / lckAdjust(18) Champion, x1.8), Dark Edge purple path + KO 0, and
// range-vs-simulator for every toggle combination (§3f only runs deps at default/off, where crit and Dark Edge are off).
let checkedWolfCombo = 0;
if (RUN_DAMAGE_CHECKS) {
  const ep = sandbox._effectProc, inputs = sandbox._statInputs, deps = sandbox._depRanks;
  const check = (label, ok, got) => { checkedWolfCombo++; if (!ok) { console.error(`[WOLF COMBO ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); errorCount++; } };
  const sk = SKILLS.find(s => s.id === "wolf_nAttack");
  const IDS = ["wolfFeralInstinct", "wolfDarkEdgeOn", "wolfGearWeapon", "wolfGearEquip", "wolfKatana"];
  const savedDeps = IDS.map(id => [id, deps[id]]);
  const saved = { atk: inputs.atk.value, lck: inputs.lck.value };
  const setDeps = (o) => IDS.forEach(id => { deps[id] = o[id] || 0; });
  const select = (r) => { sandbox._skillRanks[sk.id] = r; sandbox._calcRangeFor = undefined; sandbox._finalRangeForRange = undefined; sandbox._selectSkill(sk); };
  check("Combo card has critProc, effectDamageDep and dmgControls", !!(sk && sk.critProc && sk.effectDamageDep && sk.dmgControls && sk.dmgControls.length === 6 && sk.dmgControls[5].id === "wolfBraveSpirit"));   // + Brave Spirit (WOLF_VALOR_CARDS, 2026-11-20)
  // Coefficients: one 0-5 toggle, rank 5 = Feral 4 + Wild Heart = level 5 -> 0.75 / 0.6 / 0.9 (Wolf.cs:15144, :17386, :17717).
  setDeps({ wolfFeralInstinct: 5 }); select(3);
  const coeffs = sk.dmgGroups.map(g => Math.round(sandbox._resolveGroupAtkCoeff(sk, g) * 1000) / 1000).join(",");
  check("Feral 4 + Wild Heart coefficients", coeffs === "0.75,0.75,0.75,0.6,0.9", coeffs);
  setDeps({}); select(3);
  const c0 = sk.dmgGroups.map(g => Math.round(sandbox._resolveGroupAtkCoeff(sk, g) * 1000) / 1000).join(",");
  check("Feral off coefficients", c0 === "0.5,0.5,0.5,0.4,0.6", c0);
  // Hit counts 2 / 3 / 5.
  [2, 3, 5].forEach((want, i) => { select(i + 1); const got = sk.dmgGroups.reduce((a, g) => a + sandbox._resolveGroupHitCount(sk, g), 0); check(`rank ${i + 1} hit count`, got === want && sk.hitCount(i + 1) === want, got); });
  // KO 1, and 0 under Dark Edge.
  setDeps({}); select(3); check("KO 1 without Dark Edge", sandbox._getKOValue(sk, 3) === 1, sandbox._getKOValue(sk, 3));
  setDeps({ wolfDarkEdgeOn: 1 }); select(3); check("KO 0 with Dark Edge", sandbox._getKOValue(sk, 3) === 0, sandbox._getKOValue(sk, 3));
  // Crit rate and purple flag.
  inputs.atk.value = "200"; inputs.lck.value = "150";
  const rate = (o, n) => { setDeps(o); select(3); let c = 0, p = 0; for (let i = 0; i < n; i++) { sandbox._rollOneHit(sk, 3, undefined, false, 0); if (ep.lastCrit()) c++; if (ep.lastPurple()) p++; } return { c: c / n, p: p / n }; };
  check("no gear never crits", rate({}, 500).c === 0);
  // Gear crit by slot: weapon Marshal 5 / Champion 7, armor + helmet Marshal 7 / Champion 11 (Wolf.cs:14044-14188).
  [[{ wolfGearWeapon: 1 }, 5], [{ wolfGearEquip: 2 }, 11], [{ wolfGearWeapon: 1, wolfGearEquip: 1 }, 12], [{ wolfGearWeapon: 2, wolfGearEquip: 2 }, 18], [{ wolfGearWeapon: 1, wolfGearEquip: 2 }, 16]].forEach(([o, base]) => {
    setDeps(o); check(`crit base ${JSON.stringify(o)} = ${base}`, sandbox.wolfComboCritBase() === base, sandbox.wolfComboCritBase());
  });
  check("Dark Edge off is white", rate({}, 200).p === 0);
  check("Dark Edge on is always purple", rate({ wolfDarkEdgeOn: 1 }, 200).p === 1);
  check("Test total digits turn purple with Dark Edge", html.includes('const digitColor = selected.isHeal ? "g" : selected.isHate ? "h" : isShieldOnly(selected) ? "s" : (skillEffectDamageOn(selected) ? "p" : plainColor);'));
  check("Katana and the crit sword switch each other off", html.includes('const DEP_EXCLUSIVE = { wolfKatana: ["wolfGearWeapon"], wolfGearWeapon: ["wolfKatana"],'));
  // Katana (w_wlf59, Wolf.cs:15159-15175, :15990-16001, :16693, :17409, :17727): crit first, then floor(0.75x), stage 2 ceil(0.5x).
  // Hand-computed at ATK 200, LCK 0, Feral off: raw (int)(c x 200) = 100 / 100 / 100 / 80 / 120.
  {
    inputs.atk.value = "200"; inputs.lck.value = "0";
    const stageRanges = () => sk.dmgGroups.map(g => sandbox._calcRangeFor(g.dmg, sandbox._resolveGroupAtkCoeff(sk, g), g)).map(r => r[0] + "-" + r[1]).join(",");
    setDeps({}); select(3);
    let got = stageRanges(); check("no Katana stages 100/100/100/80/120", got === "100-100,100-100,100-100,80-80,120-120", got);
    setDeps({ wolfKatana: 1 }); select(3);
    got = stageRanges(); check("Katana stages 75/50/75/60/90", got === "75-75,50-50,75-75,60-60,90-90", got);
    // Champion set + Katana: crit can happen, so the top is the crit case: floor(0.75 x floor(1.8 x 100)) = 135, stage 2 ceil(0.5 x 180) = 90.
    setDeps({ wolfKatana: 1, wolfGearEquip: 2 }); select(3);
    got = stageRanges(); check("Katana + Champion stage tops 135/90/135/108/162", got === "75-135,50-90,75-135,60-108,90-162", got);
    check("Katana keeps hat + armor crit only (Champion 11, Marshal 7)", sandbox.wolfComboCritBase() === 11, sandbox.wolfComboCritBase());
    setDeps({ wolfKatana: 1, wolfGearEquip: 1 }); check("Katana + Marshal crit base 7", sandbox.wolfComboCritBase() === 7, sandbox.wolfComboCritBase());
    setDeps({ wolfKatana: 1 }); select(3);
    let lo = Infinity, hi = -Infinity; for (let i = 0; i < 100; i++) { const x = sandbox._rollOneHit(sk, 3, undefined, false, 1); lo = Math.min(lo, x); hi = Math.max(hi, x); }
    check("Katana stage 2 Test roll never exceeds its raw-50 final range", lo >= 0 && hi <= sandbox._finalRangeForRange(sandbox._calcRangeFor(sk.dmgGroups[1].dmg, sandbox._resolveGroupAtkCoeff(sk, sk.dmgGroups[1]), sk.dmgGroups[1]))[1], `${lo}-${hi}`);
  }
  // Range vs simulator, every toggle combination, both stat profiles.
  [["0", "0"], ["200", "150"]].forEach(([atk, lck]) => {
    inputs.atk.value = atk; inputs.lck.value = lck;
    [0, 2, 4, 5].forEach(f => [0, 1].forEach(de => [{}, { wolfGearWeapon: 1, wolfGearEquip: 1 }, { wolfGearWeapon: 2, wolfGearEquip: 2 }, { wolfGearEquip: 2 }].forEach(gearO => [0, 1].forEach(kt => {
      const gear = Object.keys(gearO).map(k => k + gearO[k]).join("+");
      const o = { wolfFeralInstinct: f, wolfDarkEdgeOn: de, wolfKatana: kt, ...gearO };
      setDeps(o);
      for (let r = 1; r <= 3; r++) {
        select(r);
        sk.dmgGroups.forEach((g, gi) => {
          if (sandbox._resolveGroupHitCount(sk, g) === 0) return;
          const fin = sandbox._finalRangeForRange(sandbox._calcRangeFor(g.dmg, sandbox._resolveGroupAtkCoeff(sk, g), g));
          let lo = Infinity, hi = -Infinity;
          for (let i = 0; i < 400; i++) { const x = sandbox._rollOneHit(sk, r, undefined, false, gi); lo = Math.min(lo, x); hi = Math.max(hi, x); }
          check(`range/sim rank ${r} ${g.label} feral ${f} de ${de} gear ${gear || "none"} katana ${kt} atk ${atk}`, lo >= fin[0] && hi <= fin[1], `${lo}-${hi} vs ${fin[0]}-${fin[1]}`);
        });
      }
    }))));
  });
  // TTO 1.7.0 gave Dark Edge's purple hit the Wolf's damageMod (TTO1118:Wolf.<RPC_nAttack1>d__N::MoveNext@0x1f3e8e0); 1.7.1.2 took it out again
  // (TTO1123:Wolf.<RPC_nAttack1>d__182::MoveNext@0x1f4b2f0 and stages 2-4 call no dmgAdjust), so BB and TTO both leave damageMod out. ATK 200, rank 1
  // stage 1 = raw 100, damageMod 1.1 (Brave Spirit 4, fed through the group's damageMod hook so no buff is left on the page): 100 on both; LCK 150 adds the roll 0-29.
  {
    setDeps({ wolfDarkEdgeOn: 1 });
    const stage1 = (srv) => {
      sandbox._setServer(srv); select(1);
      const act = sandbox._getActiveSkill(sk, srv), g = Object.assign({}, act.dmgGroups[0], { damageMod: () => 1.1 });
      const act2 = Object.assign({}, act, { dmgGroups: [g, ...act.dmgGroups.slice(1)] });
      const fin = sandbox._finalRangeForRange(sandbox._calcRangeFor(g.dmg, sandbox._resolveGroupAtkCoeff(act2, g), g));
      let lo = Infinity, hi = -Infinity; for (let i = 0; i < 400; i++) { const x = sandbox._rollOneHit(act2, 1, undefined, false, 0); lo = Math.min(lo, x); hi = Math.max(hi, x); }
      return [fin[0], fin[1], lo, hi].join("/");
    };
    try {
      inputs.atk.value = "200"; inputs.lck.value = "0";
      let got = stage1("og"); check("Dark Edge + damageMod 1.1 on BB: stage 1 stays 100 (Final / Test)", got === "100/100/100/100", got);
      got = stage1("tto"); check("Dark Edge + damageMod 1.1 on TTO (1.7.1.2): stage 1 stays 100 like BB (Final / Test)", got === "100/100/100/100", got);
      inputs.lck.value = "150";
      const t = stage1("tto").split("/").map(Number);
      check("Dark Edge + damageMod 1.1 on TTO, LCK 150: Final 100-129 (no damageMod, then the roll) and every Test roll inside", t[0] === 100 && t[1] === 129 && t[2] >= 100 && t[3] <= 129, t.join("/"));
    } finally { sandbox._setServer("og"); }
  }
  inputs.atk.value = saved.atk; inputs.lck.value = saved.lck;
  savedDeps.forEach(([id, v]) => { if (v === undefined) delete deps[id]; else deps[id] = v; });
}
console.log(`Verified ${checkedWolfCombo} Wolf Combo (Feral Instinct / gear crit / Dark Edge) checks.`);
// 3o-ii. Combo crit gear + Lv 60 weapon (2026-10-06), Cat / Monkey / Penguin / Bat: standard getCritPlus table, w_<cls>59
// floor(0.75x) before the crit (Monkey also KO +2), the weapon slot exclusive with the crit weapon, and range vs simulator.
// Cat Combo: the crit wraps only the normal raw hit, before Power; Hidden Blade's hit never crits (Cat.cs:16530, :16622, :16694).
let checkedComboGear = 0;
{
  const ep = sandbox._effectProc, inputs = sandbox._statInputs, deps = sandbox._depRanks;
  const check = (label, ok, got) => { checkedComboGear++; if (!ok) { console.error(`[COMBO GEAR ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); errorCount++; } };
  const saved = { atk: inputs.atk.value, lck: inputs.lck.value };
  const ALL = ["catPower", "catComboHidden", "catComboCharge", "catComboNoChance", "earthForm"];
  const savedDeps = {};
  const select = (sk, r) => { sandbox._skillRanks[sk.id] = r; sandbox._calcRangeFor = undefined; sandbox._finalRangeForRange = undefined; sandbox._selectSkill(sk); };
  [["cat", "cat_nAttack", 3], ["mnk", "monkey_nAttack", 1], ["pgn", "penguin_nAttack", 2], ["bat", "bat_nAttack", 3]].forEach(([k, id, maxR]) => {
    const sk = SKILLS.find(x => x.id === id);
    const IDS = [k + "GearWeapon", k + "GearEquip", k + "W59", ...ALL];
    IDS.forEach(d => { if (!(d in savedDeps)) savedDeps[d] = deps[d]; });
    const setDeps = (o) => IDS.forEach(d => { deps[d] = o[d] || 0; });
    check(`${id} has critProc.pre, lckProc and the 3 gear controls`, !!(sk && sk.critProc && sk.critProc.pre && sk.lckProc && sk.dmgControls && sk.dmgControls.map(d => d.id).join().includes(IDS.slice(0, 3).join())));
    check(`${id}: Lv 60 weapon and crit weapon switch each other off`, html.includes(`${k}W59: ["${k}GearWeapon"], ${k}GearWeapon: ["${k}W59"]`));
    [[{}, 0], [{ [k + "GearWeapon"]: 1 }, 5], [{ [k + "GearWeapon"]: 2 }, 7], [{ [k + "GearEquip"]: 1 }, 7], [{ [k + "GearEquip"]: 2 }, 11], [{ [k + "GearWeapon"]: 2, [k + "GearEquip"]: 2 }, 18], [{ [k + "W59"]: 1, [k + "GearEquip"]: 2 }, 11]].forEach(([o, base]) => {
      setDeps(o); check(`${id} crit base ${JSON.stringify(o)} = ${base}`, sk.critProc.chance(1) === base, sk.critProc.chance(1));
    });
    // ATK 200, LCK 0: raw floor(0.5 x 200) = 100; weapon floor(0.75 x 100) = 75; crit top floor(1.8 x 75) = 135.
    inputs.atk.value = "200"; inputs.lck.value = "0";
    const g0 = sk.dmgGroups ? sk.dmgGroups[0] : undefined;
    const rng = () => { const r = g0 ? sandbox._calcRangeFor(g0.dmg, sandbox._resolveGroupAtkCoeff(sk, g0), g0) : sandbox._calcRangeFor(sk.dmg); return r[0] + "-" + r[1]; };
    [[{}, "100-100"], [{ [k + "W59"]: 1 }, "75-75"], [{ [k + "W59"]: 1, [k + "GearEquip"]: 2 }, "75-135"], [{ [k + "GearWeapon"]: 2, [k + "GearEquip"]: 2 }, "100-180"]].forEach(([o, want]) => {
      setDeps(o); select(sk, maxR); const got = rng(); check(`${id} raw range ${JSON.stringify(o)}`, got === want, got);
    });
    setDeps({ [k + "W59"]: 1 }); select(sk, maxR);
    check(`${id} formula shows the 0.75 weapon scale`, /0\.75/.test(sandbox._getRenderedHeroHtml()));
    if (k === "cat") {
      // Power Seven after the crit: floor(1.7 x 75) = 127, floor(1.7 x 135) = 229.
      setDeps({ catW59: 1, catGearEquip: 2, catPower: 4 }); select(sk, 3); let got = rng(); check("Cat: Power multiplies after the crit", got === "127-229", got);
      // Charge +10/level after Power, never crit-multiplied: 127+50 / 229+50.
      setDeps({ catW59: 1, catGearEquip: 2, catPower: 4, catComboCharge: 4 }); select(sk, 3); got = rng(); check("Cat: Charge adds after the crit", got === "177-279", got);
      setDeps({ catGearWeapon: 2, catGearEquip: 2, catComboHidden: 1 }); select(sk, 3);
      let c = 0; for (let i = 0; i < 300; i++) { sandbox._rollOneHit(sk, 3, undefined, false, 0); if (ep.lastCrit()) c++; }
      check("Cat: Hidden Blade's hit never crits", c === 0, c);
      // Reborn build 2026.10.27.1936-bible3 (card flag hiddenBladeFixed): the backstab rolls getCritPlus(base + bonus) and takes No Chance
      // (Reborn1027:Cat.cs:162, :391, :607, :679, :907, :978; Reborn1027:CharacterControl.cs:7315).
      try {
        sandbox._setServer("reborn");
        const rs = sandbox._getActiveSkill(sk, "reborn");
        check("Reborn Combo carries hiddenBladeFixed", rs.hiddenBladeFixed === true);
        let c2 = 0; for (let i = 0; i < 300; i++) { sandbox._rollOneHit(rs, 3, undefined, false, 0); if (ep.lastCrit()) c2++; }
        check("Reborn Cat: Hidden Blade's hit can crit", c2 > 0, c2);
        sandbox._setServer("og"); select(sk, 3); const [bLo, bHi] = rng().split("-").map(Number);
        sandbox._setServer("reborn"); select(sk, 3); const [rLo, rHi] = rng().split("-").map(Number);
        check("Reborn Cat: the backstab's top end is the crit of base + bonus", rLo === bLo && rHi === Math.floor(1.8 * bHi), `${rLo}-${rHi} vs BB ${bLo}-${bHi}`);
        inputs.atk.value = "200"; inputs.lck.value = "150";
        [{ catGearEquip: 2, catComboHidden: 3 }, { catGearWeapon: 2, catGearEquip: 2, catComboHidden: 5, catComboNoChance: 1, catPower: 4, catComboCharge: 4 }, { catComboHidden: 2, catComboNoChance: 1 }].forEach(o => {
          setDeps(o); select(sk, 3);
          sk.dmgGroups.forEach((g, gi) => {
            const fin = sandbox._finalRangeForRange(sandbox._calcRangeFor(g.dmg, sandbox._resolveGroupAtkCoeff(rs, g), g));
            let lo = Infinity, hi = -Infinity;
            for (let i = 0; i < 300; i++) { const x = sandbox._rollOneHit(rs, 3, undefined, false, gi); lo = Math.min(lo, x); hi = Math.max(hi, x); }
            check(`Reborn Combo range/sim group ${gi} ${JSON.stringify(o)}`, lo >= fin[0] && hi <= fin[1], `${lo}-${hi} vs ${fin[0]}-${fin[1]}`);
          });
        });
        inputs.atk.value = "200"; inputs.lck.value = "0";
      } finally { sandbox._setServer("og"); }
    }
    if (k === "mnk") {
      [[{}, 1], [{ earthForm: 1 }, 2], [{ mnkW59: 1 }, 3], [{ earthForm: 1, mnkW59: 1 }, 4]].forEach(([o, want]) => {
        setDeps(o); select(sk, 1); check(`Monkey Combo KO ${JSON.stringify(o)}`, sandbox._getKOValue(sk, 1) === want, sandbox._getKOValue(sk, 1));
      });
    }
    // range vs simulator
    [["0", "0"], ["200", "150"]].forEach(([atk, lck]) => {
      inputs.atk.value = atk; inputs.lck.value = lck;
      [{}, { [k + "W59"]: 1 }, { [k + "GearWeapon"]: 2, [k + "GearEquip"]: 2 }, { [k + "W59"]: 1, [k + "GearEquip"]: 1 }, ...(k === "cat" ? [{ catW59: 1, catGearEquip: 2, catPower: 4, catComboCharge: 2 }, { catGearEquip: 2, catComboHidden: 3 }] : [])].forEach(o => {
        setDeps(o);
        for (let r = 1; r <= maxR; r++) {
          select(sk, r);
          (sk.dmgGroups || [undefined]).forEach((g, gi) => {
            if (g && sandbox._resolveGroupHitCount(sk, g) === 0) return;
            const fin = sandbox._finalRangeForRange(g ? sandbox._calcRangeFor(g.dmg, sandbox._resolveGroupAtkCoeff(sk, g), g) : sandbox._calcRangeFor(sk.dmg));
            let lo = Infinity, hi = -Infinity;
            for (let i = 0; i < 300; i++) { const x = sandbox._rollOneHit(sk, r, undefined, false, g ? gi : undefined); lo = Math.min(lo, x); hi = Math.max(hi, x); }
            check(`${id} range/sim rank ${r} group ${gi} ${JSON.stringify(o)} atk ${atk}`, lo >= fin[0] && hi <= fin[1], `${lo}-${hi} vs ${fin[0]}-${fin[1]}`);
          });
        }
      });
    });
  });
  inputs.atk.value = saved.atk; inputs.lck.value = saved.lck;
  Object.entries(savedDeps).forEach(([d, v]) => { if (v === undefined) delete deps[d]; else deps[d] = v; });
}
console.log(`Verified ${checkedComboGear} Combo crit gear / Lv 60 weapon checks (Cat, Monkey, Penguin, Bat).`);
// 3o-ii-b. Lv 60 weapons of Bison / Panda / Whale / Mole / Sheep Combo (2026-10-06) and Bat Combo's Shadow Illusion clones.
// Before the crit: Whale Star Spear, Mole Double Cannon, Sheep Holy Orb; after the crit: Bison Vacuum Hammer, Panda Force Gauntlet
// (Panda.cs:15338, Bison.cs:14776-14787). Clones: (int)(0.5 ATK), no Homing Wand cut, crit only with Illusion Effect, damageMod 0.5-1.
let checkedComboW59 = 0;
{
  const inputs = sandbox._statInputs, deps = sandbox._depRanks;
  const check = (label, ok, got) => { checkedComboW59++; if (!ok) { console.error(`[COMBO W59 ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); errorCount++; } };
  const saved = { atk: inputs.atk.value, lck: inputs.lck.value }, savedDeps = {};
  const touch = (ids) => ids.forEach(d => { if (!(d in savedDeps)) savedDeps[d] = deps[d]; });
  const select = (sk, r) => { sandbox._skillRanks[sk.id] = r; sandbox._calcRangeFor = undefined; sandbox._finalRangeForRange = undefined; sandbox._selectSkill(sk); };
  const rawOf = (sk, gi) => { const g = sk.dmgGroups ? sk.dmgGroups[gi] : undefined; const r = g ? sandbox._calcRangeFor(g.dmg, sandbox._resolveGroupAtkCoeff(sk, g), g) : sandbox._calcRangeFor(sk.dmg); return r[0] + "-" + r[1]; };
  const sweep = (sk, maxR, tag) => {
    [["0", "0"], ["200", "150"]].forEach(([atk, lck]) => {
      inputs.atk.value = atk; inputs.lck.value = lck;
      for (let r = 1; r <= maxR; r++) {
        select(sk, r);
        (sk.dmgGroups || [undefined]).forEach((g, gi) => {
          if (g && sandbox._resolveGroupHitCount(sk, g) === 0) return;
          const fin = sandbox._finalRangeForRange(g ? sandbox._calcRangeFor(g.dmg, sandbox._resolveGroupAtkCoeff(sk, g), g) : sandbox._calcRangeFor(sk.dmg));
          let lo = Infinity, hi = -Infinity;
          for (let i = 0; i < 300; i++) { const x = sandbox._rollOneHit(sk, r, undefined, false, g ? gi : undefined); lo = Math.min(lo, x); hi = Math.max(hi, x); }
          check(`${sk.id} range/sim ${tag} rank ${r} group ${gi} atk ${atk}`, lo >= fin[0] && hi <= fin[1], `${lo}-${hi} vs ${fin[0]}-${fin[1]}`);
        });
      }
    });
  };
  // [card, w59 id, crit weapon id, crit equip id, maxRank, raw at ATK 200 / LCK 0: off, weapon on, weapon on + Champion armor]
  [["whale_nAttack", "whlW59", "whaleGearWeapon", "whaleGearEquip", 2, "100-100", "75-75", "75-135"],
   ["mole_nAttack", "molW59", "moleGearWeapon", "moleGearEquip", 4, "100-100", "75-75", "75-135"],
   ["sheep_nAttack", "shpW59", "sheepGearWeapon", "sheepGearEquip", 2, "100-100", "75-75", "75-135"],
   ["bison_nAttack", "bsnW59", "bisonGearWeapon", "bisonGearEquip", 4, "100-100", "75-75", "75-135"],
   ["panda_nAttack", "pndW59", "pandaGearWeapon", "pandaGearEquip", 4, "40-40", "30-30", "30-54"]].forEach(([id, w, gw, ge, maxR, off, on, onCrit]) => {
    const sk = SKILLS.find(x => x.id === id);
    const ids = [w, gw, ge, "bruteStrength", "bisonSpinForce", "addedSwing", "colossalWeapon", "focusedSpirit", "auraBlast", "cannonExpert", "wallPuncture", "overPride", "improvedSwing"];
    touch(ids);
    const setDeps = (o) => ids.forEach(d => { deps[d] = o[d] || 0; });
    check(`${id} shows the ${w} toggle`, !!(sk.dmgControls && sk.dmgControls.some(d => d.id === w)));
    check(`${id}: ${w} and the crit weapon switch each other off`, html.includes(`${w}: ["${gw}"]`) && html.includes(`${gw}: ["${w}"]`));
    inputs.atk.value = "200"; inputs.lck.value = "0";
    [[{}, off], [{ [w]: 1 }, on], [{ [w]: 1, [ge]: 2 }, onCrit]].forEach(([o, want]) => { setDeps(o); select(sk, 1); const got = rawOf(sk, 0); check(`${id} raw ${JSON.stringify(o)}`, got === want, got); });
    setDeps({ [w]: 1, [ge]: 2 }); sweep(sk, maxR, "weapon+armor");
    setDeps({});
  });
  { // Panda Aura Blast keeps its own formula under Force Gauntlet: 1.25 x 200 = 250.
    const sk = SKILLS.find(x => x.id === "panda_nAttack"); touch(["pndW59", "auraBlast"]);
    deps.pndW59 = 1; deps.auraBlast = 1; inputs.atk.value = "200"; inputs.lck.value = "0"; select(sk, 4);
    const gi = sk.dmgGroups.findIndex(g => g.aura); check("Panda Aura Blast not cut by Force Gauntlet", rawOf(sk, gi) === "250-250", rawOf(sk, gi));
    deps.pndW59 = 0; deps.auraBlast = 0;
  }
  { // Bat clones
    const sk = SKILLS.find(x => x.id === "bat_nAttack");
    const ids = ["shadowIllusion", "illusionEffect", "batGearWeapon", "batGearEquip", "batW59"]; touch(ids);
    const setDeps = (o) => ids.forEach(d => { deps[d] = o[d] || 0; });
    [[0, 3, 5], [1, 3, 10], [2, 3, 15], [4, 1, 6]].forEach(([si, r, want]) => { setDeps({ shadowIllusion: si }); select(sk, r); check(`Bat Combo hits, Shadow Illusion ${si} rank ${r}`, sk.hitCount(r) === want, sk.hitCount(r)); });
    inputs.atk.value = "200"; inputs.lck.value = "0";
    setDeps({ shadowIllusion: 4, batW59: 1, batGearEquip: 2 }); select(sk, 3);
    check("Bat hit: Homing Wand then crit", rawOf(sk, 0) === "75-135", rawOf(sk, 0));
    check("clone hit: no Homing Wand cut, no crit without Illusion Effect", rawOf(sk, 1) === "100-100", rawOf(sk, 1));
    setDeps({ shadowIllusion: 4, batW59: 1, batGearEquip: 2, illusionEffect: 1 }); select(sk, 3);
    check("clone hit crits with Illusion Effect", rawOf(sk, 1) === "100-180", rawOf(sk, 1));
    [1, 2, 3, 4].forEach(si => { setDeps({ shadowIllusion: si }); check(`clone damageMod at Shadow Illusion ${si}`, sk.dmgGroups[1].damageMod() === [0, 0.5, 0.5, 0.75, 1][si], sk.dmgGroups[1].damageMod()); });
    // damageMod reaches Final: a 0.5 clone ends below the Bat's own hit at the same raw value.
    setDeps({ shadowIllusion: 1 }); select(sk, 3);
    const fb = sandbox._finalRangeForRange(sandbox._calcRangeFor("0", 0.5, sk.dmgGroups[0])), fc = sandbox._finalRangeForRange(sandbox._calcRangeFor("0", 0.5, sk.dmgGroups[1]));
    check("clone Final uses its own damageMod", fc[1] < fb[1], `${fc} vs ${fb}`);
    [{ shadowIllusion: 4 }, { shadowIllusion: 2, illusionEffect: 1, batGearWeapon: 2, batGearEquip: 2 }, { shadowIllusion: 3, batW59: 1, batGearEquip: 1 }].forEach(o => { setDeps(o); sweep(sk, 3, JSON.stringify(o)); });
  }
  inputs.atk.value = saved.atk; inputs.lck.value = saved.lck;
  Object.entries(savedDeps).forEach(([d, v]) => { if (v === undefined) delete deps[d]; else deps[d] = v; });
}
console.log(`Verified ${checkedComboW59} Combo Lv 60 weapon (Bison, Panda, Whale, Mole, Sheep) and Bat Shadow Illusion checks.`);
// 3o-iii. Bison Combo (2026-09-29): stage/spin/Added Swing hit counts (groupVariant), per-stage Raw Strength
// coefficients, inclusive spin/Over Pride chances, Over Pride KO, the gear crit chip, and range vs simulator.
let checkedBisonCombo = 0;
{
  const inputs = sandbox._statInputs, deps = sandbox._depRanks;
  const check = (label, ok, got) => { checkedBisonCombo++; if (!ok) { console.error(`[BISON COMBO ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); errorCount++; } };
  const sk = SKILLS.find(s => s.id === "bison_nAttack");
  const IDS = ["bruteStrength", "improvedSwing", "addedSwing", "overPride", "bisonSpinForce", "bisonGearWeapon", "bisonGearEquip"];
  const savedDeps = IDS.map(id => [id, deps[id]]), saved = { atk: inputs.atk.value, lck: inputs.lck.value };
  const setDeps = (o) => IDS.forEach(id => { deps[id] = o[id] || 0; });
  const select = (r) => { sandbox._skillRanks[sk.id] = r; sandbox._calcRangeFor = undefined; sandbox._finalRangeForRange = undefined; sandbox._selectSkill(sk); };
  const hits = () => sk.dmgGroups.reduce((a, g) => a + sandbox._resolveGroupHitCount(sk, g), 0);
  // Hit counts (Bison.cs:4858-5067): 2 / 3, spin replaces stage 3 with 2 hits, Added Swing +2 from rank 2.
  [[1, {}, 2], [2, {}, 3], [4, {}, 3], [4, { bisonSpinForce: 1 }, 4], [2, { bisonSpinForce: 1 }, 3], [4, { bisonSpinForce: 1, addedSwing: 1 }, 6], [2, { addedSwing: 1 }, 5]].forEach(([r, o, want]) => {
    setDeps(o); select(r);
    check(`rank ${r} ${JSON.stringify(o)} hit count`, hits() === want && sk.hitCount(r) === want, `${hits()} / ${sk.hitCount(r)}`);
  });
  // Coefficients with Brute Strength 4, normal and Raw Strength (x5 Brute level).
  setDeps({ bruteStrength: 4, bisonSpinForce: 1, addedSwing: 1 }); select(4);
  const coef = sk.dmgGroups.map(g => +sandbox._resolveGroupAtkCoeff(sk, g).toFixed(3)).join(",");
  const proc = sk.dmgGroups.map(g => +g.atkCoeffProc().toFixed(3)).join(",");
  check("Brute 4 coefficients", coef === "0.6,0.6,0.72,0.48,0.6,0.48,0.6", coef);
  check("Raw Strength coefficients", proc === "1,1,1.2,0.8,1,0.8,1", proc);
  // Chances: spin and Over Pride roll Random(0,100) <= lckAdjust(n), so +1.
  inputs.lck.value = "0";
  setDeps({ improvedSwing: 3 });
  check("spin chance rank 4 + Improved Swing 3", sandbox.groupVariantChance(sk, 4, 0) === sandbox.lckAdjustChance(55, 0) + 1, sandbox.groupVariantChance(sk, 4, 0));
  check("no spin below rank 3", sandbox.groupVariantChance(sk, 2, 0) === 0);
  check("Over Pride chip is lckAdjust(20)+1", sk.tertiaryLckProc.calc(20, 0) === sandbox.lckAdjustChance(20, 0) + 1);
  // KO: Over Pride adds its level on success; the spin's first hit has no base KO.
  setDeps({ overPride: 4, bisonSpinForce: 1 }); select(4);
  check("Over Pride 4 KO", sandbox._getKOValue({ ...sk, ko: sk.dmgGroups[0].ko }, 4) === "1–5" && sandbox._getKOValue({ ...sk, ko: sk.dmgGroups[3].ko }, 4) === "0–4");
  // Crit chip only with gear; forced spin shows the spin rows.
  setDeps({}); select(4);
  check("no crit chip without gear", !sandbox._getRenderedHeroHtml().includes("โอกาส Critical"));
  setDeps({ bisonGearWeapon: 2, bisonGearEquip: 2 }); select(4);
  check("crit chip with Champion gear", sandbox._getRenderedHeroHtml().includes("โอกาส Critical") && sk.critProc.chance() === 18);
  // Range vs simulator for every stage including the spin and Added Swing, with Raw Strength and gear on.
  [["0", "0"], ["200", "150"]].forEach(([atk, lck]) => {
    inputs.atk.value = atk; inputs.lck.value = lck;
    [{}, { bruteStrength: 5, bisonGearWeapon: 2, bisonGearEquip: 2 }].forEach(base => {
      setDeps({ ...base, bisonSpinForce: 1, addedSwing: 1 }); select(4);
      sk.dmgGroups.forEach((g, gi) => {
        if (sandbox._resolveGroupHitCount(sk, g) === 0) return;
        const fin = sandbox._finalRangeForRange(sandbox._calcRangeFor(g.dmg, sandbox._resolveGroupAtkCoeff(sk, g), g));
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < 400; i++) { const x = sandbox._rollOneHit(sk, 4, undefined, false, gi); lo = Math.min(lo, x); hi = Math.max(hi, x); }
        check(`range/sim ${g.label} ${JSON.stringify(base)} atk ${atk}`, lo >= fin[0] && hi <= fin[1], `${lo}-${hi} vs ${fin[0]}-${fin[1]}`);
      });
    });
  });
  inputs.atk.value = saved.atk; inputs.lck.value = saved.lck;
  savedDeps.forEach(([id, v]) => { if (v === undefined) delete deps[id]; else deps[id] = v; });
}
console.log(`Verified ${checkedBisonCombo} Bison Combo checks.`);
// 3o-iv. Rabbit Combo / Charge Attack (2026-09-29, GEMINI.md "rawModel"): exact raw damage against values worked out by hand from
// Rabbit.cs (Combo :17409-17690, ricochet :18259, shotgun :36260-36332, Charge Attack :19413-19523), gear crit (:16471), header inputs,
// DEP_EXCLUSIVE, the crit rate, and range vs simulator over every toggle.
let checkedRabbitShot = 0;
if (RUN_DAMAGE_CHECKS) {
  const inputs = sandbox._statInputs, deps = sandbox._depRanks, rb = sandbox._rabbit, ep = sandbox._effectProc;
  const check = (label, ok, got) => { checkedRabbitShot++; if (!ok) { console.error(`[RABBIT SHOT ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); errorCount++; } };
  const combo = SKILLS.find(s => s.id === "rabbit_nAttack"), charge = SKILLS.find(s => s.id === "rabbit_cAttack");
  const IDS = ["rabHyperShot", "rabBouncing", "rabShotgun", "rabW59", "rabWeapon", "rabEquip", "rabDeadShot", "rabHeadShot", "rabComboLv", "rabExtravagance"];
  const savedDeps = IDS.map(id => [id, deps[id]]), savedIn = { atk: inputs.atk.value, lck: inputs.lck.value };
  const savedDist = [rb.getDistance("combo"), rb.getDistance("charge")], savedAim = rb.getAim();
  const setDeps = (o) => IDS.forEach(id => { deps[id] = o[id] || 0; });
  const select = (sk, r) => { sandbox._skillRanks[sk.id] = r; sandbox._calcRangeFor = undefined; sandbox._finalRangeForRange = undefined; sandbox._selectSkill(sk); };
  check("both cards use rawModel with header inputs and no atkCoeff", [combo, charge].every(s => s.rawModel && s.rabbitShotInputs && s.atkCoeff === undefined && s.hitCount() === 1));
  check("only Combo carries a crit base", typeof combo.rawModel.critBase === "function" && charge.rawModel.critBase === undefined);
  // TTO removed the LCK roll from talAdjust/dmgAdjust/defAdjust, so every damaging Rabbit card must offer the TTO toggle (usesTdlRoll).
  const dmgCards = SKILLS.filter(s => s.class === "Rabbit" && !s.effectDamage && !s.penetrating && (s.rawModel || s.atkCoeff !== undefined || (s.dmg && s.dmg !== "0") || s.dmgGroups));
  check("every damaging Rabbit card offers the TTO toggle", dmgCards.length >= 12 && dmgCards.every(s => sandbox._usesTdlRoll(s)), dmgCards.filter(s => !sandbox._usesTdlRoll(s)).map(s => s.id).join(","));
  check("Combo and Charge Attack offer TTO", sandbox._usesTdlRoll(combo) && sandbox._usesTdlRoll(charge));
  // ---- Combo goldens: [label, rank, ATK, LV, deps, distance, crit, plain]
  const H4 = { rabHyperShot: 4 };
  [
    ["0.5 ATK, no deps", 1, 128, 100, {}, 16, 64, 0],
    ["odd ATK truncates", 1, 127, 100, {}, 16, 63, 0],
    ["ATK 0 leaves only Hyper Shot (rank 1 reaches 21 m: 5 x 4)", 1, 0, 100, H4, 30, 20, 0],
    ["Hyper 4 rank 3 at 26 m: (26-16) x 4", 3, 128, 100, H4, 26, 104, 0],
    ["Hyper 4 below 16 m gives nothing", 3, 128, 100, H4, 10, 64, 0],
    ["Hyper 4 exactly 16 m gives nothing", 3, 128, 100, H4, 16, 64, 0],
    ["Snipe Mastery counts from 0 m: floor(26 x 4)", 3, 128, 100, { rabHyperShot: 5 }, 26, 168, 0],
    ["Snipe Mastery at 5.5 m: floor(5.5 x 4)", 3, 128, 100, { rabHyperShot: 5 }, 5.5, 86, 0],
    ["Hyper 2 rank 4 at the 36 m limit", 4, 128, 100, { rabHyperShot: 2 }, 36, 104, 0],
    ["distance clamps to the rank range (rank 2 = 26 m)", 2, 128, 100, { rabHyperShot: 3 }, 100, 94, 0],
    ["no Hyper Shot learned", 3, 128, 100, {}, 30, 64, 0],
    ["w_rab59 floors 0.75 x floor(0.5 ATK)", 1, 128, 100, { rabW59: 1 }, 16, 48, 0],
    ["w_rab59 with odd base: floor(0.75 x 63)", 1, 127, 100, { rabW59: 1 }, 16, 47, 0],
    ["w_rab59 multiplies the base only, Hyper Shot added after", 4, 128, 100, { ...H4, rabW59: 1 }, 36, 128, 0],
    ["Bouncing Bullet adds floor(0.5 Lv), Lv 100", 1, 128, 100, { rabBouncing: 1 }, 16, 114, 0],
    ["Bouncing Bullet Lv 101 floors 50.5", 1, 128, 101, { rabBouncing: 1 }, 16, 114, 0],
    ["Bouncing Bullet Lv 151", 1, 128, 151, { rabBouncing: 1 }, 16, 139, 0],
    ["Bouncing Bullet extends the range to 20 + 5 x rank", 1, 128, 100, { ...H4, rabBouncing: 1 }, 25, 150, 0],
    ["Bouncing Bullet + w_rab59 + Snipe", 2, 128, 100, { rabHyperShot: 5, rabBouncing: 1, rabW59: 1 }, 20, 48 + 50 + 80, 0],
    ["shotgun: reversed Hyper Shot at 4 m, crit part is the base only", 1, 128, 100, { ...H4, rabShotgun: 1 }, 4, 64, 48],
    ["shotgun + Snipe Mastery x1.5", 1, 128, 100, { rabHyperShot: 5, rabShotgun: 1 }, 4, 64, 72],
    ["shotgun at 0 m", 1, 128, 100, { ...H4, rabShotgun: 1 }, 0, 64, 64],
    ["shotgun at 0 m + Snipe", 1, 128, 100, { rabHyperShot: 5, rabShotgun: 1 }, 0, 64, 96],
    ["shotgun reaches 13 m at most (bonus 12)", 4, 128, 100, { ...H4, rabShotgun: 1 }, 20, 64, 12],
    ["shotgun ignores w_rab59 and Bouncing Bullet", 1, 128, 100, { ...H4, rabShotgun: 1, rabW59: 1, rabBouncing: 1 }, 4, 64, 48],
    ["shotgun without Hyper Shot", 1, 128, 100, { rabShotgun: 1 }, 4, 64, 0],
  ].forEach(([label, rank, atk, lv, o, dist, crit, plain]) => {
    setDeps(o); rb.setDistance("combo", dist);
    const p = sandbox.rabbitComboParts(rank, atk, lv);
    check(`Combo ${label}`, p.crit === crit && p.plain === plain, `${p.crit}/${p.plain} want ${crit}/${plain}`);
  });
  // ---- Charge Attack goldens: [label, lv, ATK, deps, distance, aim, raw]
  const CH = (o) => ({ rabHyperShot: 0, rabDeadShot: 0, rabHeadShot: 0, rabComboLv: 4, ...o });
  [
    ["lv 1 body", 1, 128, CH({}), 16, 0, 102],
    ["lv 3 body: 0.5 x 128 + int(0.3 x 3 x 128) = 64 + 115", 3, 128, CH({}), 16, 0, 179],
    ["Hyper 4 at 30 m: (30-16) x 4", 3, 128, CH({ rabHyperShot: 4 }), 30, 0, 235],
    ["head shot adds the charge term again", 3, 128, CH({ rabHeadShot: 1 }), 16, 0, 294],
    ["head shot + Hyper", 3, 128, CH({ rabHeadShot: 1, rabHyperShot: 4 }), 30, 0, 350],
    ["Dead Shot 4 s multiplies x3 (Hyper not multiplied)", 3, 128, CH({ rabHeadShot: 1, rabDeadShot: 1, rabHyperShot: 4 }), 30, 4, 882 + 56],
    ["Dead Shot 2 s multiplies x2", 3, 128, CH({ rabHeadShot: 1, rabDeadShot: 1 }), 16, 2, 588],
    ["Dead Shot 1.3 s: float32 multiplier, floor(1.65 x 294)", 3, 128, CH({ rabHeadShot: 1, rabDeadShot: 1 }), 16, 1.3, 485],
    ["Dead Shot 0 s does nothing", 3, 128, CH({ rabHeadShot: 1, rabDeadShot: 1 }), 16, 0, 294],
    ["Dead Shot needs a head shot", 3, 128, CH({ rabDeadShot: 1 }), 16, 4, 179],
    ["range with Combo 0 is 20 m: (20-16) x 4", 3, 128, CH({ rabHyperShot: 4, rabComboLv: 0 }), 40, 0, 179 + 16],
    ["range with Combo 4 is 40 m: (40-16) x 4", 3, 128, CH({ rabHyperShot: 4, rabComboLv: 4 }), 40, 0, 179 + 96],
    ["Snipe Mastery (Hyper Shot rank 5) does nothing on Charge Attack: same as rank 4", 3, 128, CH({ rabHyperShot: 5 }), 30, 0, 235],
    ["ATK 0", 2, 0, CH({}), 16, 0, 0],
  ].forEach(([label, lv, atk, o, dist, aim, want]) => {
    setDeps(o); rb.setDistance("charge", dist); rb.setAim(aim);
    const p = sandbox.rabbitChargeParts(lv, atk);
    check(`Charge Attack ${label}`, p.crit === want && p.plain === 0, `${p.crit} want ${want}`);
  });
  // ---- Gear crit base: weapon (+5 / +7) + armor and hat (+7 / +11)
  [[{}, 0], [{ rabWeapon: 1 }, 5], [{ rabWeapon: 2 }, 7], [{ rabEquip: 1 }, 7], [{ rabEquip: 2 }, 11], [{ rabWeapon: 1, rabEquip: 1 }, 12], [{ rabWeapon: 2, rabEquip: 2 }, 18], [{ rabWeapon: 2, rabEquip: 1 }, 14], [{ rabEquip: 2, rabW59: 1 }, 11], [{ rabEquip: 1, rabShotgun: 1 }, 7], [{ rabW59: 1 }, 0], [{ rabShotgun: 1 }, 0]
  ].forEach(([o, want]) => { setDeps(o); check(`crit base ${JSON.stringify(o)}`, sandbox.rabbitCritBase() === want, sandbox.rabbitCritBase()); });
  // ---- Exclusivity: one weapon slot, one armor set, shotgun needs a shotgun weapon
  const dx = rb.depExclusive;
  const sym = Object.keys(dx).filter(k => /^rab/.test(k)).every(a => dx[a].every(b => (dx[b] || []).includes(a)));
  check("Rabbit DEP_EXCLUSIVE is symmetric", sym);
  check("the weapon slot, Gatling Gun and the shotgun are mutually exclusive", [["rabWeapon", ["rabW59", "rabShotgun"]], ["rabW59", ["rabWeapon", "rabShotgun"]], ["rabShotgun", ["rabW59", "rabWeapon"]]].every(([a, list]) => list.every(b => dx[a].includes(b))));
  check("crit equipment (armor + hat) has no exclusivity: it works with the Gatling Gun and the shotgun", !dx.rabEquip && !dx.rabW59.includes("rabEquip") && !dx.rabShotgun.includes("rabEquip") && !dx.rabWeapon.includes("rabEquip"));
  // ---- Crit rate, and crit only on Combo
  inputs.atk.value = "200"; inputs.lck.value = "150";
  const rate = (sk, r, n) => { select(sk, r); let c = 0; for (let i = 0; i < n; i++) { sandbox._rollOneHit(sk, r, undefined, false); if (ep.lastCrit()) c++; } return c / n; };
  setDeps({}); check("Combo never crits without gear", rate(combo, 1, 400) === 0);
  [[{ rabWeapon: 1, rabEquip: 1 }, 12], [{ rabWeapon: 2, rabEquip: 2 }, 18], [{ rabEquip: 2, rabW59: 1 }, 11]].forEach(([o, base]) => {
    setDeps(o);
    check("Charge Attack never crits even with the full set", rate(charge, 3, 400) === 0);
  });
  setDeps({});
  // ---- Header inputs and chips in the rendered card
  select(combo, 3); const heroC = sandbox._getRenderedHeroHtml();
  check("Combo shows the distance box but no aim slider", heroC.includes('data-role="rabbit-distance"') && !heroC.includes('data-role="rabbit-aim"'));
  check("Combo lists its dependencies", ["rabBouncing", "rabHyperShot", "rabExtravagance", "rabWeapon", "rabEquip", "rabW59", "rabShotgun"].every(id => heroC.includes(`data-dep-id="${id}"`)));
  // ---- Dependency order on Combo and the merged Hyper Shot + Snipe Mastery dep
  const strip = heroC.match(/data-dep-id="(rab[A-Za-z0-9]+)"/g).map(s => s.slice(13, -1));
  // Side panel groups (2026-10-29): gear in insertion order (weapon, armor + helmet, the Gatling Gun), then the damage toggles by internal ID
  // (Hyper Shot #131, Customized Shotgun #353, Bouncing Bullet #401, Extravagance #443).
  check("Combo dependency strip order: gear in insertion order, then the damage toggles by internal skill ID (#131, #353, #401, #443)", ["rabWeapon", "rabEquip", "rabW59", "rabHyperShot", "rabShotgun", "rabBouncing", "rabExtravagance"].join() === [...new Set(strip)].join(), [...new Set(strip)].join());
  check("Customized Shotgun is a plain on/off toggle (rank 1 and 2 only change the hit box)", combo.dmgControls.find(d => d.id === "rabShotgun").maxRank === 1);
  check("Hyper Shot is one 0..5 dep whose rank-5 icon exists (rank 5 = Snipe Mastery)", combo.dmgControls[1].id === "rabHyperShot" && combo.dmgControls[1].maxRank === 5 && !!sandbox.SKILL_ICONS.rabbit_hyperShot5 && [1, 2, 3, 4].every(n => sandbox.SKILL_ICONS["rabbit_hyperShot" + n]));
  check("no separate Snipe Mastery dependency remains", !/rabSnipe|RABBIT_SNIPE_DEP/.test(html));
  check("concise dependency names", combo.dmgControls[1].label === "Hyper Shot / Snipe Mastery" && combo.dmgControls[3].label === "Crit Weapon" && combo.dmgControls[4].label === "Crit Armor + Helmet" && combo.dmgControls[5].id === "rabW59" && combo.dmgControls[5].label === "Gatling Gun" && combo.dmgControls[6].label === "Customized Shotgun");
  check("no crit chip without gear", !heroC.includes("โอกาส Critical"));
  setDeps({ rabEquip: 2, rabW59: 1 }); select(combo, 3);
  check("crit chip with gear", sandbox._getRenderedHeroHtml().includes("โอกาส Critical"));
  setDeps({}); select(charge, 3); const heroK = sandbox._getRenderedHeroHtml();
  check("Charge Attack shows the distance box and the aim slider (idle without a head shot)", heroK.includes('data-role="rabbit-distance"') && heroK.includes('data-role="rabbit-aim"') && heroK.includes("sk-rabbit-aim is-idle"));
  check("Charge Attack lists its dependencies", ["rabComboLv", "rabHyperShot", "rabHeadShot", "rabDeadShot", "rabExtravagance"].every(id => heroK.includes(`data-dep-id="${id}"`)));
  check("Charge Attack has no crit chip", !heroK.includes("โอกาส Critical"));
  setDeps({ rabHeadShot: 1, rabDeadShot: 1 }); select(charge, 3);
  check("aim slider is active with head shot and Dead Shot", !sandbox._getRenderedHeroHtml().includes("sk-rabbit-aim is-idle"));
  setDeps({ rabHyperShot: 4 }); rb.setDistance("combo", 26); select(combo, 3);
  check("formula shows the Hyper Shot term with its distance", sandbox._getRenderedHeroHtml().includes("Hyper Shot 26m"));
  // ---- Extravagance: a skill dependency on every ATK-based Rabbit skill (flag `extravagance`), not a Buff popup entry
  const EXTRA_CARDS = ["nAttack", "cAttack", "maimShot", "bounce", "gilShot", "fourShot", "circleShot", "shootingArray", "tenShot"].map(k => SKILLS.find(s => s.id === "rabbit_" + k));
  check("Extravagance is flagged on the nine ATK-based offensive skills and nowhere else in Rabbit, plus the Reborn-only Thousand Shot and Bullet Rain and the ToT-only Payday Shot and Thousand Shot, and the TTO-only Coin Ricochet and Bounty Hunt", EXTRA_CARDS.every(s => s && s.extravagance === true) && SKILLS.filter(s => s.class === "Rabbit" && s.extravagance && !s.onlyServer).length === 9 && SKILLS.filter(s => s.class === "Rabbit" && s.extravagance && s.onlyServer).map(s => s.id).sort().join() === "rabbit_bountyHunt,rabbit_bulletRain,rabbit_coinRicochet,rabbit_thousandShot,tot_ex_paydayshot,tot_ex_thousandshot");
  check("Extravagance links reciprocally with each of them", EXTRA_CARDS.every(s => (s.compatSkills || []).includes("rabbit_extravagance")) && EXTRA_CARDS.every(s => SKILLS.find(x => x.id === "rabbit_extravagance").compatSkills.includes(s.id)));
  check("the Buff popup no longer lists Extravagance", !/extravagance512/.test(html));
  const savedAtkRole = inputs.atk.dataset.role; inputs.atk.dataset.role = "atk";   // statBonus() keys off the input data-role
  setDeps({}); inputs.atk.value = "128";
  check("Extravagance off leaves ATK alone", EXTRA_CARDS.every(s => { select(s, 1); return sandbox._statVal(inputs.atk) === 128; }));
  setDeps({ rabExtravagance: 1 });
  check("Extravagance on adds its ATK on every flagged card", EXTRA_CARDS.every(s => { select(s, 1); return sandbox._statVal(inputs.atk) === 640; }), EXTRA_CARDS.map(s => { select(s, 1); return sandbox._statVal(inputs.atk); }).join(","));
  select(SKILLS.find(s => s.id === "rabbit_gorgonShot"), 1);
  check("Extravagance does not touch an unflagged card", sandbox._statVal(inputs.atk) === 128);
  select(SKILLS.find(s => s.id === "rabbit_extravagance"), 1);
  check("Extravagance does not buff itself", sandbox._statVal(inputs.atk) === 128);
  setDeps({ rabExtravagance: 1 }); rb.setDistance("combo", 16); select(combo, 1);
  check("Combo raw uses the boosted ATK: floor(0.5 x 640) = 320", sandbox._statVal(inputs.atk) === 640 && sandbox.rabbitComboParts(1, sandbox._statVal(inputs.atk), 100).crit === 320);
  check("Extravagance has no input box, it is always the 512 cap", !sandbox._getRenderedHeroHtml().includes('data-role="rabbit-extra-atk"'));
  setDeps({}); select(combo, 1);
  check("no Extravagance ATK while the dep is off", sandbox._statVal(inputs.atk) === 128);
  inputs.atk.value = "128";
  if (savedAtkRole === undefined) delete inputs.atk.dataset.role; else inputs.atk.dataset.role = savedAtkRole;
  // ---- Stat glow: rawModel declares ATK, and LV only for a live Bouncing Bullet
  setDeps({}); check("Combo glows ATK, not LV, by default", sandbox.getUsedPlayerStatKeys(combo).has("atk") && !sandbox.getUsedPlayerStatKeys(combo).has("lv"));
  setDeps({ rabBouncing: 1 }); check("Bouncing Bullet makes LV glow", sandbox.getUsedPlayerStatKeys(combo).has("lv"));
  setDeps({ rabBouncing: 1, rabShotgun: 1 }); check("shotgun mode drops LV again", !sandbox.getUsedPlayerStatKeys(combo).has("lv"));
  setDeps({}); check("Charge Attack glows ATK", sandbox.getUsedPlayerStatKeys(charge).has("atk"));
  // ---- Range vs simulator over toggle combinations, both stat profiles
  [["0", "0"], ["200", "150"]].forEach(([atk, lck]) => {
    inputs.atk.value = atk; inputs.lck.value = lck;
    const combos = [{}, H4, { rabHyperShot: 5 }, { ...H4, rabBouncing: 1 }, { ...H4, rabShotgun: 1 }, { rabHyperShot: 5, rabShotgun: 1 }, { ...H4, rabW59: 1 },
      { ...H4, rabWeapon: 2, rabEquip: 2 }, { rabHyperShot: 5, rabWeapon: 1, rabBouncing: 1 }, { rabEquip: 1 }, { ...H4, rabEquip: 2, rabW59: 1 }, { rabHyperShot: 5, rabEquip: 2, rabShotgun: 1 }, { ...H4, rabExtravagance: 1 }];
    const chargeCombos = [CH({}), CH({ rabHyperShot: 4 }), CH({ rabHeadShot: 1 }), CH({ rabHeadShot: 1, rabDeadShot: 1, rabHyperShot: 3 }), CH({ rabHyperShot: 4, rabComboLv: 0 })];
    const sweep = (sk, list, distKind, dists, aims) => list.forEach(o => dists.forEach(d => aims.forEach(a => {
      for (let r = 1; r <= sk.maxRank; r++) {
        setDeps(o); rb.setDistance(distKind, d); rb.setAim(a); select(sk, r);
        const fin = sandbox._finalRangeForRange(sandbox._calcRangeFor(sandbox._getDmgText(sk, r)));
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < 200; i++) { const x = sandbox._rollOneHit(sk, r, undefined, false); lo = Math.min(lo, x); hi = Math.max(hi, x); }
        check(`range/sim ${sk.id} r${r} ${JSON.stringify(o)} d${d} aim${a} atk${atk}`, lo >= fin[0] && hi <= fin[1], `${lo}-${hi} vs ${fin[0]}-${fin[1]}`);
      }
    })));
    sweep(combo, combos, "combo", [0, 13, 26, 40], [0]);
    sweep(charge, chargeCombos, "charge", [0, 16, 30, 40], [0, 2.5, 4]);
  });
  inputs.atk.value = savedIn.atk; inputs.lck.value = savedIn.lck;
  rb.setDistance("combo", savedDist[0]); rb.setDistance("charge", savedDist[1]); rb.setAim(savedAim);
  savedDeps.forEach(([id, v]) => { if (v === undefined) delete deps[id]; else deps[id] = v; });
}
console.log(`Verified ${checkedRabbitShot} Rabbit Combo / Charge Attack checks.`);

// 3o-iv-b. Sheep Charge Attack (2026-09-30): charge-time slider + exact raw damage against hand-worked values from RPC_cAttack
// (Sheep.cs:9780-9800): n = floor(held - 0.8), (int)Clamp((1 + 0.2 Benediction) x n x ATK, ATK, 100 x Lv), White Burst +100.
let checkedSheepCharge = 0;
{
  const deps = sandbox._depRanks, sc = sandbox._sheepCharge;
  const check = (label, ok, got) => { checkedSheepCharge++; if (!ok) { console.error(`[SHEEP CHARGE ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); errorCount++; } };
  const card = SKILLS.find(s => s.id === "sheep_cAttack");
  const saved = { t: sc.get(), wb: deps.whiteBurst, b: deps.benediction };
  check("Charge Attack uses rawModel with the charge slider and no atkCoeff", !!(card.rawModel && card.sheepChargeInputs && card.atkCoeff === undefined && card.hitCount() === 1 && !card.rawModel.critBase));
  check("seconds: under 2 s -> 0 (no attack), 2.0 s -> 1, 2.8 s -> 2 (no float drift), 2.79 s -> 1",
    [[0, 0], [1.9, 0], [2, 1], [2.8, 2], [2.79, 1], [10, 9]].every(([t, n]) => sc.seconds(t) === n));
  // slider max = first held time that reaches the cap: [rank, ATK, benediction, expected seconds]
  [[4, 100, 0, 4.8], [4, 99, 0, 5.8], [4, 100, 3, 3.8], [1, 500, 0, 2], [1, 100, 0, 2], [3, 0, 0, 2]].forEach(([rank, ATK, b, want]) => {
    deps.benediction = b; check(`slider max rank ${rank} ATK ${ATK} Benediction ${b}`, sc.maxTime(rank, ATK) === want, sc.maxTime(rank, ATK));
  });
  deps.benediction = 0; sc.set(null);
  check("default (null) follows the max = full charge", card.rawModel.parts(4, { ATK: 100, LV: 100 }).plain === 400);
  // [label, rank, ATK, held s, benediction, white burst, expected raw]
  [
    ["rank 4, ATK 100, 4 s: 3 x 100", 4, 100, 4, 0, 0, 300],
    ["rank 4, ATK 100, held past the max: capped at 400", 4, 100, 20, 0, 0, 400],
    ["released at 1.5 s: no attack, White Burst adds nothing", 4, 100, 1.5, 0, 1, 0],
    ["White Burst adds 100 on top of the cap", 4, 100, 20, 0, 1, 500],
    ["White Burst adds 100 below the cap", 2, 50, 3, 0, 1, 200],
    ["Benediction 3: 2 s x 1.6 x 100 = 320", 4, 100, 3, 3, 0, 320],
    ["Benediction 1: (int)(1.2 x 1 x 99) = 118", 4, 99, 2, 1, 0, 118],
    ["ATK above the cap gives the cap", 1, 500, 2, 0, 0, 100],
    ["ATK 0 gives 0", 3, 0, 10, 0, 0, 0],
  ].forEach(([label, rank, ATK, t, b, wb, want]) => {
    sc.set(t); deps.benediction = b; deps.whiteBurst = wb;
    const p = card.rawModel.parts(rank, { ATK, LV: 100 });
    check(label, p.crit + p.plain === want && p.crit === 0, p.crit + p.plain);
  });
  // Reborn only (Reborn:Sheep.cs:13776-13778): Zealous Charge doubles the cap to 200 x Lv, Divine Benediction counts floor(2 x (held - 0.8)) half-seconds.
  // [label, rank, ATK, held s (null = full), zealous, divine, white burst, raw, slider max]
  { const R = (code) => vm.runInContext(code, sandbox);
    sandbox._setServer("reborn"); R("statCapCard = SKILLS.find((s) => s.id === 'sheep_cAttack')");
    [
      ["Reborn Zealous: rank 4, ATK 300, full charge = 3 s x 300 capped at 800, max 3.8 s", 4, 300, null, 1, 0, 0, 800, 3.8],
      ["Reborn no toggle: rank 4, ATK 300, full = 400 at 2.8 s", 4, 300, null, 0, 0, 0, 400, 2.8],
      ["Reborn Divine: rank 4, ATK 100, 2.5 s = floor(2 x 1.7) = 3 x 100, cap 400 at 4 / 2 + 0.8 = 2.8 s", 4, 100, 2.5, 0, 1, 0, 300, 2.8],
      ["Reborn Divine: the 2 s release counts 2", 4, 100, 2, 0, 1, 0, 200, 2.8],
      ["Reborn Divine: rank 4, ATK 300, cap 400 reached at the 2 s minimum", 4, 300, null, 0, 1, 0, 400, 2],
      ["Reborn both: rank 4, ATK 100, full = 800 at 8 / 2 + 0.8 = 4.8 s", 4, 100, null, 1, 1, 0, 800, 4.8],
      ["Reborn both + White Burst: 800 + 100", 4, 100, 20, 1, 1, 1, 900, 4.8],
      // bible3 (Reborn1027:Sheep.cs:13886): the Clamp's max is Mathf.Max(ATK, cap), so an ATK above the cap gives the ATK (BB gives the cap, row "ATK above the cap gives the cap")
      ["Reborn bible3: rank 1, ATK 500 above the cap 100, 2 s release = the ATK", 1, 500, 2, 0, 0, 0, 500, 2],
      ["Reborn bible3: Divine, ATK 500, 2 s = 2 x 500 stops at the ATK, not at 100", 1, 500, 2, 0, 1, 0, 500, 2],
      ["Reborn bible3: Zealous, ATK 500 above the cap 200 = the ATK, + White Burst 100", 1, 500, null, 1, 0, 1, 600, 2],
    ].forEach(([label, rank, ATK, t, z, dv, wb, want, wantMax]) => {
      sc.set(t); deps.benediction = 0; deps.whiteBurst = wb; deps.zealousCharge = z; deps.divineBenediction = dv;
      const p = card.rawModel.parts(rank, { ATK, LV: 100 });
      check(label, p.crit + p.plain === want && sc.maxTime(rank, ATK) === wantMax, (p.crit + p.plain) + " / max " + sc.maxTime(rank, ATK));
    });
    sandbox._setServer("og"); sc.set(20); deps.zealousCharge = 1; deps.divineBenediction = 1; deps.whiteBurst = 0;
    check("BB ignores the Reborn toggles: rank 4, ATK 100, 20 s = 400, max 4.8 s", card.rawModel.parts(4, { ATK: 100, LV: 100 }).plain === 400 && sc.maxTime(4, 100) === 4.8, card.rawModel.parts(4, { ATK: 100, LV: 100 }).plain);
    delete deps.zealousCharge; delete deps.divineBenediction; R("statCapCard = null"); }
  sc.set(saved.t); deps.whiteBurst = saved.wb; deps.benediction = saved.b;
}
console.log(`Verified ${checkedSheepCharge} Sheep Charge Attack checks.`);

// 3o-iv-c. Server damage overrides reach the Test roll (2026-09-30, user report: Torment Rain TTO still rolled the base formula).
// The Test buttons roll activeSimSkill() = getActiveSkill(selected, currentServer); every card whose servers.* entry overrides a
// damage field must roll inside its own server range.
let checkedServerSim = 0;
{
  const check = (label, ok, got) => { checkedServerSim++; if (!ok) { console.error(`[SERVER SIM ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); errorCount++; } };
  const inputs = sandbox._statInputs, savedIn = { atk: inputs.atk.value, tal: inputs.tal ? inputs.tal.value : undefined };
  const DMG_KEYS = ["dmg", "atkCoeff", "rawModel", "dmgGroups"];
  const cards = SKILLS.filter(s => s.servers && Object.values(s.servers).some(o => o && DMG_KEYS.some(k => k in o)) && !s.isHeal && !s.isHate);
  inputs.atk.value = "100";
  for (const sk of cards) for (const [srv, o] of Object.entries(sk.servers)) {
    if (!o || !DMG_KEYS.some(k => k in o) || o.dmgGroups || sk.dmgGroups) continue;
    const r = sk.maxRank || 1;
    sandbox._setServer(srv); sandbox._skillRanks[sk.id] = r; sandbox._calcRangeFor = undefined; sandbox._selectSkill(sk);
    const act = sandbox._activeSimSkill();
    check(`${sk.id} on ${srv}: Test rolls the server card`, DMG_KEYS.every(k => !(k in o) || act[k] === o[k]));
    if (typeof sandbox._calcRangeFor !== "function") continue;   // a damage row gated by a dep that is off by default draws no range (Reborn Bounce: From the Above); such a card is rolled with its deps on in its own block
    const fin = sandbox._finalRangeForRange(sandbox._calcRangeFor(sandbox._getDmgText(act, r)));
    let lo = Infinity, hi = -Infinity; for (let i = 0; i < 300; i++) { const x = sandbox._rollOneHit(act, r); lo = Math.min(lo, x); hi = Math.max(hi, x); }
    check(`${sk.id} on ${srv}: Test rolls inside the server range`, lo >= fin[0] && hi <= fin[1], `${lo}-${hi} vs ${fin[0]}-${fin[1]}`);
  }
  const tr = SKILLS.find(s => s.id === "chameleon_tormentRain");
  sandbox._setServer("tto"); sandbox._skillRanks[tr.id] = 1; sandbox._selectSkill(tr);
  const act = sandbox._activeSimSkill();
  check("Torment Rain TTO is plain 1 x ATK (dmg 0, atkCoeff 1)", act.dmg === "0" && act.atkCoeff === 1);
  sandbox._setServer("og"); sandbox._selectSkill(tr);
  check("Torment Rain original keeps 0.5 x ATK + talAdjust(60)", sandbox._activeSimSkill().atkCoeff === 0.5 && sandbox._activeSimSkill().dmg === "talAdjust(60)");
  inputs.atk.value = savedIn.atk; sandbox._setServer("og");
}
console.log(`Verified ${checkedServerSim} server-override Test roll checks.`);
// 3o-v. Bison Far Stun / Mass Stun (2026-09-29): num = (int)(0.5 x sLv x ceil(distance)) (Bison.cs:7684), KO = num (+ floor(0.5 x Lv) with Mass Stun, :9134-9150).
let checkedBisonStun = 0;
{
  const deps = sandbox._depRanks, inputs = sandbox._statInputs, bs = sandbox._bisonStun;
  const check = (label, ok, got) => { checkedBisonStun++; if (!ok) { console.error(`[BISON STUN ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); errorCount++; } };
  const fs = SKILLS.find(s => s.id === "bison_farStun");
  const saved = { d: bs.get(), mass: deps.massStun, lv: inputs.lv.value };
  check("Far Stun carries the distance input and a talAdjust(stunNum) formula", fs.bisonStunInputs === true && fs.dmg === "talAdjust(stunNum)" && fs.hitCount() === 1);
  // [label, rank, distance, Mass Stun, Bison Lv, damage num, KO]
  [
    ["Lv.1 at 7.3 m rounds up to 8 m: floor(0.5 x 8)", 1, 7.3, 0, 100, 4, 4],
    ["Lv.1 at 6.2 m rounds up to 7 m: floor(3.5)", 1, 6.2, 0, 100, 3, 3],
    ["Lv.2 at 10 m: 100% of the distance", 2, 10, 0, 100, 10, 10],
    ["Lv.2 at 9.1 m rounds up to 10 m", 2, 9.1, 0, 100, 10, 10],
    ["Lv.2 at 0.4 m rounds up to 1 m", 2, 0.4, 0, 100, 1, 1],
    ["Lv.1 at 1 m: floor(0.5) = 0", 1, 1, 0, 100, 0, 0],
    ["distance 0", 2, 0, 0, 100, 0, 0],
    ["Mass Stun adds floor(0.5 x 100) KO", 2, 10, 1, 100, 10, 60],
    ["Mass Stun with Lv 99 floors 49.5", 2, 10, 1, 99, 10, 59],
    ["Mass Stun Lv.1 at 7.3 m, Lv 101", 1, 7.3, 1, 101, 4, 54],
  ].forEach(([label, rank, dist, mass, lv, num, ko]) => {
    bs.set(dist); deps.massStun = mass; inputs.lv.value = lv;
    const text = sandbox._substituteDmgVars(fs.dmg, fs, rank), gotKo = sandbox._getKOValue(fs, rank);
    check(`Far Stun ${label}`, text === `talAdjust(${num})` && gotKo === ko, `${text} / KO ${gotKo} want talAdjust(${num}) / ${ko}`);
  });
  bs.set(saved.d); inputs.lv.value = saved.lv; if (saved.mass === undefined) delete deps.massStun; else deps.massStun = saved.mass;
}
// Power Cleave (Bison.cs:25922 axe branch, :25984 hammer branch): axe = (ATK + talAdjust(15 sLv)) x (1 + 0.5 reel), KO 1; hammer = ATK x (1 + 0.5 reel), KO 10 x (min(hammerLv, sLv) + reel).
{
  const deps = sandbox._depRanks;
  const check = (label, ok, got) => { checkedBisonStun++; if (!ok) { console.error(`[BISON STUN ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); errorCount++; } };
  const pc = SKILLS.find(s => s.id === "bison_powerCleave");
  const saved = [deps.powerHammer, deps.powerReel];
  // [label, rank, hammerLv, reel, dmg text, KO]
  [
    ["axe Lv.2 has a talAdjust term and KO 1", 2, 0, 0, "talAdjust(15×2)", 1],
    ["axe Lv.1", 1, 0, 0, "talAdjust(15×1)", 1],
    ["hammer 1 on Cleave 2: ATK only, KO 10", 2, 1, 0, "0", 10],
    ["hammer 2 on Cleave 2: KO 20", 2, 2, 0, "0", 20],
    ["hammer 2 on Cleave 1 is capped by Cleave: KO 10", 1, 2, 0, "0", 10],
    ["Power Reel adds 10 KO per hammer: 10 x (2 + 1)", 2, 2, 1, "0", 30],
    ["Power Reel does not change the axe KO", 2, 0, 1, "talAdjust(15×2)", 1],
  ].forEach(([label, rank, hl, reel, text, ko]) => {
    deps.powerHammer = hl; deps.powerReel = reel;
    const t = sandbox._substituteDmgVars(pc.dmg, pc, rank), k = sandbox._getKOValue(pc, rank);
    check(`Power Cleave ${label}`, t === text && k === ko, `${t} / KO ${k} want ${text} / ${ko}`);
  });
  check("Power Reel is the x1.5 multiplier dep", pc.dmgMultDep && pc.dmgMultDep.mult === 1.5 && pc.atkCoeff === 1);
  deps.powerHammer = saved[0]; deps.powerReel = saved[1];
  if (saved[0] === undefined) delete deps.powerHammer; if (saved[1] === undefined) delete deps.powerReel;
}
// Onslaught (Bison.cs:30448, 30518): clamp(sum ceil(0.1 x hate), 0, 1999); Pride Crusher (:30925): floor(clamp(0.2 x hate, 0, 999)) added to ATK + talAdjust(30); Magma Clutter (:31446): talAdjust(100 - weight).
{
  const bs = sandbox._bisonStun;
  const check = (label, ok, got) => { checkedBisonStun++; if (!ok) { console.error(`[BISON STUN ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); errorCount++; } };
  const on = SKILLS.find(s => s.id === "bison_onslaught"), pc = SKILLS.find(s => s.id === "bison_prideCrusher"), mc = SKILLS.find(s => s.id === "bison_magmaClutter");
  const saved = [bs.getHate(), bs.getWeight()];
  // Every card with a damage Test has the TTO toggle since 2026-10-07 (user); Onslaught has no roll, so TTO equals OG.
  check("Onslaught is direct damage with a hate input", on.bisonHateInputs === true && on.penetrating === true);
  // [label, hate, Onslaught damage, Pride Crusher hate part]
  [
    ["hate 100", 100, 10, 20], ["hate 105 rounds Onslaught up", 105, 11, 21], ["hate 1", 1, 1, 0], ["hate 0", 0, 0, 0],
    ["hate 7 floors the Pride Crusher part", 7, 1, 1], ["hate 4", 4, 1, 0], ["Onslaught caps at 1999", 30000, 1999, 999],
    ["hate 19990 is exactly 1999", 19990, 1999, 999], ["hate 19991 would be 2000 and is clamped", 19991, 1999, 999],
    ["Pride Crusher caps its hate part at 999", 5000, 500, 999], ["hate 4995 reaches the 999 cap exactly", 4995, 500, 999],
  ].forEach(([label, h, o, c]) => {
    bs.setHate(h);
    const ot = sandbox._substituteDmgVars(on.dmg, on, 1), ct = sandbox._substituteDmgVars(pc.dmg, pc, 1);
    const wantO = Math.min(1999, o), okO = ot === String(wantO);
    check(`Onslaught ${label}`, okO, `${ot} want ${wantO}`);
    check(`Pride Crusher ${label}`, ct === `talAdjust(30)+${c}`, `${ct} want talAdjust(30)+${c}`);
  });
  [[30, "talAdjust(100-30)"], [0, "talAdjust(100-0)"], [100, "talAdjust(100-100)"]].forEach(([w, text]) => {
    bs.setWeight(w);
    const t = sandbox._substituteDmgVars(mc.dmgGroups[0].dmg, mc, 1);
    check(`Magma Clutter weight ${w}`, t === text, `${t} want ${text}`);
  });
  bs.setHate(saved[0]); bs.setWeight(saved[1]);
}
console.log(`Verified ${checkedBisonStun} Bison Far Stun checks.`);
// 3o-v. "ดูสูตรคริ" (crit view): a toggle on the cards that model crit (critProc or rawModel.critBase). While on, the formula is drawn as
// floor(1.8 x (...)), Raw / Final show the crit case and Test always rolls a crit; the shotgun wraps only its base term.
let checkedCritView = 0;
{
  const inputs = sandbox._statInputs, deps = sandbox._depRanks, ep = sandbox._effectProc, cv = sandbox._critView, rb = sandbox._rabbit;
  const check = (label, ok, got) => { checkedCritView++; if (!ok) { console.error(`[CRIT VIEW ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); errorCount++; } };
  const sk = (id) => SKILLS.find(s => s.id === id);
  const select = (s, r) => { sandbox._skillRanks[s.id] = r; sandbox._calcRangeFor = undefined; sandbox._finalRangeForRange = undefined; sandbox._selectSkill(s); };
  const heroOf = (id) => { const s = sk(id); select(s, s.maxRank || 1); return sandbox._getRenderedHeroHtml(); };
  const rng = (s, r) => { const g = s.dmgGroups ? s.dmgGroups.find(x => sandbox._resolveGroupHitCount(s, x) !== 0) : null; return g ? sandbox._calcRangeFor(g.dmg, sandbox._resolveGroupAtkCoeff(s, g), g) : sandbox._calcRangeFor(sandbox._getDmgText(s, r)); };
  const roll = (s, r) => s.dmgGroups ? sandbox._rollOneHit(s, r, undefined, false, s.dmgGroups.findIndex(x => sandbox._resolveGroupHitCount(s, x) !== 0)) : sandbox._rollOneHit(s, r, undefined, false);
  const critCards = SKILLS.filter(s => s.critProc || (s.rawModel && s.rawModel.critBase)).map(s => s.id).sort();
  const EXPECTED_CRIT_CARDS = ["bat_nAttack", "bison_nAttack", "cat_nAttack", "chameleon_chainLightning", "chameleon_leftStride", "chameleon_nAttack", "mole_nAttack", "monkey_nAttack", "panda_nAttack", "penguin_nAttack", "rabbit_nAttack", "sheep_bookBash", "sheep_nAttack", "whale_nAttack", "wolf_nAttack"];
  check("the cards that model crit are " + EXPECTED_CRIT_CARDS.join(", "), critCards.join() === EXPECTED_CRIT_CARDS.join(), critCards.join());
  // Panda Combo goldens (Panda.cs:15320, :15528, :18652): ATK 100, SP 50, Focused Spirit 2 -> FS 30; stage 1 trunc(0.2 x 130) = 26, crit trunc(0.2 x (180 + 30)) = 42;
  // stage 1 punch 2 never crits; Aura Blast 125 + 30 = 155, crit floor(1.8 x 125) + 30 = 255.
  {
    const pc = sk("panda_nAttack"), g = pc.dmgGroups, sp0 = sandbox._pandaSp.get();
    const savedP = ["focusedSpirit", "auraBlast", "pandaGearWeapon", "pandaGearEquip"].map(id => [id, deps[id]]);
    inputs.atk.value = "100"; sandbox._pandaSp.set(50); deps.focusedSpirit = 2; deps.auraBlast = 1; deps.pandaGearWeapon = 2; deps.pandaGearEquip = 2;
    cv.set(false); select(pc, 4);
    const gr = (i) => sandbox._calcRangeFor(g[i].dmg, undefined, g[i]).slice(0, 2).join();
    check("Panda stage 1 hit 1 spans 26-42 with Champion gear", gr(0) === "26,42", gr(0));
    check("Panda stage 1 hit 2 never crits: 26-26", gr(1) === "26,26", gr(1));
    check("Panda Aura Blast spans 155-255", gr(6) === "155,255", gr(6));
    cv.set(true); select(pc, 4); check("Panda crit view stage 1 hit 1 = 42", gr(0) === "42,42", gr(0));
    cv.set(false); sandbox._pandaSp.set(sp0); savedP.forEach(([id, v]) => { if (v === undefined) delete deps[id]; else deps[id] = v; });
  }
  const RAB = ["rabHyperShot", "rabBouncing", "rabShotgun", "rabW59", "rabWeapon", "rabEquip", "rabExtravagance"];
  const savedRab = RAB.map(id => [id, deps[id]]), savedIn = { atk: inputs.atk.value, lck: inputs.lck.value }, savedDist = rb.getDistance("combo");
  cv.set(false);
  critCards.forEach(id => check(`${id} shows the crit view button`, heroOf(id).includes('data-role="crit-view"')));
  ["rabbit_cAttack", "cat_forwardLunge", "wolf_provoke", "bison_cAttack"].forEach(id => check(`${id} has no crit view button`, !heroOf(id).includes('data-role="crit-view"')));
  // formula drawn as a crit, only while the view is on
  critCards.forEach(id => {
    cv.set(false); const off = heroOf(id);
    cv.set(true); const on = heroOf(id);
    // Chameleon Combo rounds its crit up (CeilToInt, Chameleon_nAttack.cs:655-663), so it draws ceil brackets
    const ceilCrit = !!(sk(id).rawModel && sk(id).rawModel.critRound === "ceil");
    // no crit bracket with the view off (TTO Chain Lightning floors its fork and chain with or without the view, so only the crit's own bracket counts)
    check(`${id} formula is plain with the view off`, !off.includes(ceilCrit ? "⌈" : "⌊"));
    check(`${id} formula is ${ceilCrit ? "ceil" : "floor"}(1.8 x ...) with the view on`, (ceilCrit ? on.includes("⌈") && on.includes("⌉") : on.includes("⌊") && on.includes("⌋")) && /1\.8/.test(on));
  });
  // Chameleon Combo goldens (Chameleon_nAttack.cs:502, :643-668): ATK 128 -> rank 4 raw floor(0.35f x 128) = 44, rank 1 floor(0.425f x 128) = 54;
  // crit view ceil(1.8f x 44) = 80; Bulls Eye with Critical Plus 4 (merged toggle rank 5): ceil(2.4f x 44) = 106; Fatal Strike 4 + Extra Arrows
  // (merged toggle rank 5) adds 6 x 5 = 30; Critical Plus 4 alone stays x1.8 (checked below).
  {
    const chm = sk("chameleon_nAttack");
    const CHM = ["criticalPlus", "fatalStrike", "chmGearWeapon", "chmGearMantis", "chmTotWeapon", "chmTotEquip", "chmRbWeapon", "chmRbEquip", "venomOverload", "piercingVenom", "chmTargetPoison", "bowMastery"];
    const savedChm = CHM.map(id => [id, deps[id]]);
    const chmSet = (o) => CHM.forEach(id => { deps[id] = o[id] || 0; });
    inputs.atk.value = "128"; inputs.lck.value = "0";
    chmSet({}); cv.set(false); select(chm, 4); check("Chameleon Combo rank 4 raw is 44", rng(chm, 4).join() === "44,44", rng(chm, 4).join());
    select(chm, 1); check("Chameleon Combo rank 1 raw is 54", rng(chm, 1).join() === "54,54", rng(chm, 1).join());
    cv.set(true); select(chm, 4); check("Chameleon Combo crit view is ceil(1.8 x 44) = 80", rng(chm, 4).join() === "80,80", rng(chm, 4).join());
    chmSet({ criticalPlus: 5 }); select(chm, 4); check("Chameleon Combo Critical Plus 5 (= 4 + Bulls Eye) crit is ceil(2.4 x 44) = 106", rng(chm, 4).join() === "106,106", rng(chm, 4).join());
    cv.set(false); select(chm, 4); check("Chameleon Combo with Critical Plus spans 44-106", rng(chm, 4).join() === "44,106", rng(chm, 4).join());
    chmSet({ criticalPlus: 4 }); cv.set(true); select(chm, 4); check("Chameleon Combo Critical Plus 4 without Bulls Eye stays ceil(1.8 x 44) = 80", rng(chm, 4).join() === "80,80", rng(chm, 4).join()); cv.set(false);
    chmSet({ fatalStrike: 5 }); select(chm, 4); check("Chameleon Combo Fatal Strike 5 (= 4 + Extra Arrows) adds 30", rng(chm, 4).join() === "74,74", rng(chm, 4).join());
    chmSet({ piercingVenom: 2, chmTargetPoison: 6 }); select(chm, 4); check("Chameleon Combo Deadly Venom x poison 6 adds 72", rng(chm, 4).join() === "116,116", rng(chm, 4).join());
    chmSet({ chmGearWeapon: 2, chmGearMantis: 1, criticalPlus: 4 }); check("Chameleon crit base Mantis Bow R + Mantis set + Critical Plus 4 = 32", sandbox._chameleonCritBase() === 32, sandbox._chameleonCritBase());
    // ToT and TTO fixed the gear check (user-reported 2026-10-02 / 2026-10-26): Champion bow 7 + hat and armor 11 + Critical Plus 4 (20) = 38; the BB gear toggles count for nothing there
    for (const srv of ["tot", "tto"]) { sandbox._setServer(srv); chmSet({ chmTotWeapon: 2, chmTotEquip: 2, chmGearWeapon: 2, chmGearMantis: 1, criticalPlus: 4 }); check(srv + " Chameleon crit base Champion set + Critical Plus 4 = 38", sandbox._chameleonCritBase() === 38, sandbox._chameleonCritBase()); }
    // Reborn build 2026.10.27.1936-bible3 (Reborn1027:Chameleon_nAttack.cs:169-207): Champion bow 7 + hat and armor 11 + Critical Plus 4 (20) = 38; G. Marshal bow 5 + set 7 = 12;
    // Mantis Bow R 5 + Mantis set 7 = 12 still counts there; the BB and ToT toggles count for nothing on Reborn
    sandbox._setServer("reborn");
    chmSet({ chmRbWeapon: 3, chmRbEquip: 3, chmTotWeapon: 2, chmTotEquip: 2, chmGearWeapon: 2, chmGearMantis: 1, criticalPlus: 4 }); check("reborn Chameleon crit base Champion set + Critical Plus 4 = 38", sandbox._chameleonCritBase() === 38, sandbox._chameleonCritBase());
    chmSet({ chmRbWeapon: 1, chmRbEquip: 1 }); check("reborn Chameleon crit base G. Marshal Bow + Marshal set = 12", sandbox._chameleonCritBase() === 12, sandbox._chameleonCritBase());
    chmSet({ chmRbWeapon: 2, chmRbEquip: 2 }); check("reborn Chameleon crit base Mantis Bow R + Mantis set = 12", sandbox._chameleonCritBase() === 12, sandbox._chameleonCritBase());
    ["chameleon_nAttack", "chameleon_leftStride"].forEach(id => { const ids = sandbox._getActiveSkill(sk(id), "reborn").dmgControls.map(d => d.id); check(id + " on Reborn offers the bible3 gear toggles", ids.includes("chmRbWeapon") && ids.includes("chmRbEquip") && !ids.includes("chmGearWeapon"), ids.join()); });
    // Venom Overload doubles the Venom Shock burst on Reborn (status value 2, Reborn1027:Chameleon.cs:2907; x2 after the ceil, Reborn1027:CharacterControl.cs:2709)
    { const rv = sandbox._getActiveSkill(sk("chameleon_venomShock"), "reborn"); chmSet({ chmTargetPoison: 6 }); const one = rv.rawModel.parts(2).plain; chmSet({ chmTargetPoison: 6, venomOverload: 1 }); const two = rv.rawModel.parts(2).plain;
      check("reborn Venom Shock: Venom Overload doubles the burst", one > 0 && two === 2 * one, one + " -> " + two); }
    sandbox._setServer("og");
    savedChm.forEach(([id, v]) => { if (v === undefined) delete deps[id]; else deps[id] = v; });
    cv.set(false);
  }
  cv.set(true); check("crit view does not change a card that has no crit", !heroOf("rabbit_cAttack").includes("⌊") && !heroOf("cat_forwardLunge").includes("⌊"));
  // Rabbit Combo goldens: ATK 128, rank 1, 16 m, no deps -> raw 64, crit floor(1.8 x 64) = 115
  inputs.atk.value = "128"; inputs.lck.value = "128";
  const rabSet = (o) => RAB.forEach(id => { deps[id] = o[id] || 0; });
  const combo = sk("rabbit_nAttack"); rb.setDistance("combo", 16);
  rabSet({}); cv.set(false); select(combo, 1); check("Rabbit raw without the view is 64", rng(combo, 1).join() === "64,64", rng(combo, 1).join());
  cv.set(true); select(combo, 1); check("Rabbit raw in the crit view is floor(1.8 x 64) = 115", rng(combo, 1).join() === "115,115", rng(combo, 1).join());
  rabSet({ rabHyperShot: 4 }); rb.setDistance("combo", 26); select(combo, 3);
  check("Rabbit rifle crit view wraps base + Hyper Shot: floor(1.8 x (64 + 40)) = 187", rng(combo, 3).join() === "187,187", rng(combo, 3).join());
  rabSet({ rabHyperShot: 4, rabShotgun: 1 }); rb.setDistance("combo", 4); select(combo, 1);
  check("Rabbit shotgun crit view wraps only the base: floor(1.8 x 64) + 48 = 163", rng(combo, 1).join() === "163,163", rng(combo, 1).join());
  const shotHtml = sandbox._getRenderedHeroHtml();
  check("shotgun formula closes the crit bracket before the Hyper Shot term", shotHtml.indexOf("⌋") > 0 && shotHtml.indexOf("⌋") < shotHtml.indexOf("Hyper Shot 4m"));
  // Test always rolls a crit in the view, and never without gear outside it
  rabSet({}); rb.setDistance("combo", 16); select(combo, 1);
  let all = true; for (let i = 0; i < 60; i++) { roll(combo, 1); if (!ep.lastCrit()) all = false; }
  check("Test rolls a crit every time in the crit view", all);
  cv.set(false); select(combo, 1); let any = false; for (let i = 0; i < 200; i++) { roll(combo, 1); if (ep.lastCrit()) any = true; }
  check("Test does not crit without gear when the view is off", !any);
  // critProc cards: view range == floor(1.8 x normal range) at both ends (no gear, so the normal range has no crit top)
  ["wolf_nAttack", "bison_nAttack", "sheep_bookBash", "sheep_nAttack"].forEach(id => {
    const s = sk(id); const r = s.maxRank || 1;
    cv.set(false); select(s, r); const n = rng(s, r);
    cv.set(true); select(s, r); const c = rng(s, r);
    check(`${id} crit view range = floor(1.8 x normal)`, c[0] === Math.floor(1.8 * n[0]) && c[1] === Math.floor(1.8 * n[1]), `${n.join("-")} -> ${c.join("-")}`);
  });
  // range vs simulator in the crit view, both stat profiles
  [["0", "0"], ["200", "150"]].forEach(([atk, lck]) => {
    inputs.atk.value = atk; inputs.lck.value = lck; cv.set(true);
    critCards.forEach(id => {
      const s = sk(id), r = s.maxRank || 1; if (s.dmgModes) return;   // a dmgModes card (TTO Chain Lightning) is checked row by row in the crit view by [MODE ROWS ERROR]
      if (id === "rabbit_nAttack") { rabSet({ rabHyperShot: 4 }); rb.setDistance("combo", 26); } else rabSet({});
      select(s, r);
      const rg = rng(s, r), fin = sandbox._finalRangeForRange(rg);
      let lo = Infinity, hi = -Infinity; for (let i = 0; i < 200; i++) { const x = roll(s, r); lo = Math.min(lo, x); hi = Math.max(hi, x); }
      check(`range/sim in the crit view ${id} atk ${atk}`, lo >= fin[0] && hi <= fin[1], `${lo}-${hi} vs ${fin[0]}-${fin[1]}`);
    });
  });
  cv.set(false); inputs.atk.value = savedIn.atk; inputs.lck.value = savedIn.lck; rb.setDistance("combo", savedDist);
  savedRab.forEach(([id, v]) => { if (v === undefined) delete deps[id]; else deps[id] = v; });
}
console.log(`Verified ${checkedCritView} crit view checks.`);

console.log(`Verified ${checkedEnemyCycle} enemy picker checks.`);
console.log(`Verified ${checkedConsistency} range-vs-simulator consistency checks (every single-hit skill rank, deps default and off, two stat profiles).`);

// Universal Hero Render check (every skill on every server tab must render without runtime exceptions: the render-throw check over every
// desc on every tab), and the side panel's shape on each tab (spec docs/superpowers/specs/2026-10-29-skill-details-merged-panel-design.md)
let checkedHeroRenders = 0, checkedSidePanel = 0;
{
  const sideFail = (msg) => { console.error(`[SIDE PANEL ERROR] ${msg}`); errorCount++; };
  const relIds = (s) => [...String(s).matchAll(/class="sk-compat-item[^"]*" data-skill-id="([^"]+)"/g)].map(m => m[1]);
  // the end of the element whose start tag opens at `at` (nested tags of the same name counted)
  const endOf = (h, at, tag) => { const re = new RegExp(`<${tag}[\\s>]|</${tag}>`, "g"); re.lastIndex = at; let depth = 0, m; while ((m = re.exec(h))) { depth += m[0][1] === "/" ? -1 : 1; if (!depth) return m.index + m[0].length; } return h.length; };
  const descLinks = (h) => {
    const d0 = h.indexOf('<div class="sk-hero-desc'); if (d0 < 0) return [];
    let box = h.slice(d0, endOf(h, d0, "div")).replace(/<template[\s\S]*?<\/template>/g, "");
    for (let i; (i = box.search(/<span class="sk-status-tip"[ >]/)) >= 0; ) box = box.slice(0, i) + box.slice(endOf(box, i, "span"));
    return [...box.matchAll(/class="sk-desc-skill-link" data-skill-id="([^"]+)"/g)].map(m => m[1]);
  };
  const inOrder = (ids, compat) => { const at = ids.map(id => compat.indexOf(id)); return at.every((x, i) => x >= 0 && (!i || x > at[i - 1])); };
  for (const sk of SKILLS) for (const srv of (sk.soon ? ["og"] : sandbox._getAvailableServers(sk))) {
    try {
      sandbox._setServer(srv); sandbox._selectSkill(sk); sandbox._setServer(srv); sandbox._selectSkill(sk);
      const h = sandbox._getRenderedHeroHtml();
      if (!h || h.length < 50) { console.error(`[RENDER ERROR] ${sk.id} ${srv}: hero HTML is empty or too short`); errorCount++; continue; }
      checkedHeroRenders++;
      const a0 = h.indexOf('<aside class="sk-side"'), a1 = a0 < 0 ? -1 : h.indexOf("</aside>", a0), aside = a0 < 0 ? "" : h.slice(a0, a1);
      const s0 = h.indexOf('<div class="sk-dep-strip">');
      const r0 = aside.indexOf('<div class="sk-compat-chip sk-rel'), desk = r0 < 0 ? "" : aside.slice(r0);
      const p0 = h.indexOf('<div class="sk-compat-chip sk-rel sk-rel-phone'), phone = p0 < 0 ? "" : h.slice(p0, endOf(h, p0, "div"));
      const compat = sandbox._getActiveSkill(sk, srv).compatSkills || sk.compatSkills || [];
      const d = relIds(desk), p = relIds(phone), linked = new Set(descLinks(h));
      const strip = s0 < 0 ? "" : h.slice(s0, h.indexOf("<!--/sk-dep-strip-->", s0));
      const coverLinks = strip.split('<div class="sk-dep-item"').slice(1).filter(x => /^[^>]*data-dep-group="(dmg|time|range|info)"/.test(x)).map(x => (x.match(/class="sk-dep-link" data-skill-id="([^"]+)"/) || [])[1]).filter(Boolean);
      const foldBad = (list, ids) => ids.length > 6 ? !list.includes(`<span>ทั้งหมด ${ids.length} สกิล</span>`) : list.includes("sk-rel-more");
      let why = "";
      if (h.includes("sk-compat-rail") || h.includes("sk-detail-layout--has-compat")) why = "the old related-skills rail is back";
      else if (s0 >= 0 && !(a0 >= 0 && s0 > a0 && s0 < a1)) why = "the toggle strip is not inside the side panel";
      else if (a0 >= 0 && s0 < 0 && !d.length) why = "an empty side panel";
      else if (h.split('<aside class="sk-side"').length > 2) why = "more than one side panel";
      else if (new Set(d).size !== d.length || new Set(p).size !== p.length) why = `a related id repeats (desktop ${d.join(",")}; phone ${p.join(",")})`;
      else if (!inOrder(d, compat) || !inOrder(p, compat)) why = `related ids not from this tab's compatSkills in its order (desktop ${d.join(",")}; phone ${p.join(",")})`;
      else if (d.includes(sk.id) || p.includes(sk.id)) why = "the open card is listed as its own related skill";
      else if (d.some(id => !p.includes(id))) why = `desktop related ${d.filter(id => !p.includes(id)).join(",")} missing from the phone list`;
      else if ([...d, ...p].some(id => linked.has(id))) why = `related ${[...new Set([...d, ...p].filter(id => linked.has(id)))].join(",")} is already a link in the desc box`;
      else if (d.some(id => coverLinks.includes(id))) why = `desktop related ${d.filter(id => coverLinks.includes(id)).join(",")} is already a toggle row`;
      else if (foldBad(desk, d) || foldBad(phone, p)) why = `fold row wrong for ${d.length} desktop / ${p.length} phone rows`;
      if (why) sideFail(`${sk.id} ${srv}: ${why}`); else checkedSidePanel++;
    } catch (e) {
      console.error(`[RENDER EXCEPTION] ${sk.id} ${srv}: ${e.message}`);
      errorCount++;
    }
  }
  sandbox._setServer("og");
}
console.log(`Verified ${checkedHeroRenders} hero render checks (every skill selectable on every server tab without runtime exceptions).`);
console.log(`Verified ${checkedSidePanel} side panel checks (every server tab: the strip inside the panel, the related lists, the fold).`);

// Grand Casino Arcade (Cat.cs:27993-28265): roll = Random.Range(0, clamp(LCK, 0, 255)); <5 Doom (no hit),
// <50 = 111, <90 = 222, <120 = 333, else 777. Odds chips, raw range, final range and the real simulator must agree.
let checkedCasino = 0;
{
  const casinoFail = (msg) => { console.error(`[CASINO ERROR] ${msg}`); errorCount++; };
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  for (const lck of [0, 1, 5, 6, 50, 51, 120, 121, 255, 400]) {
    const sum = sandbox.casinoOdds(lck).reduce((s, o) => s + o.pct, 0);
    if (!near(sum, 100)) casinoFail(`odds at LCK ${lck} sum to ${sum}, not 100`); else checkedCasino++;
  }
  const odds = (lck, i) => sandbox.casinoOdds(lck)[i].pct;
  [[0, 0, 100], [5, 0, 100], [6, 0, 500 / 6], [6, 1, 100 / 6], [255, 0, 500 / 255], [255, 4, 13500 / 255], [120, 4, 0], [121, 4, 100 / 121]]
    .forEach(([lck, i, want]) => { if (!near(odds(lck, i), want)) casinoFail(`odds[${i}] at LCK ${lck} = ${odds(lck, i)}, want ${want}`); else checkedCasino++; });
  [[5, 0], [6, 111], [50, 111], [51, 222], [90, 222], [91, 333], [120, 333], [121, 777], [400, 777]]
    .forEach(([lck, want]) => { const r = sandbox.casinoRawRange(lck); if (r[0] !== 0 || r[1] !== want) casinoFail(`raw range at LCK ${lck} = ${r}, want 0-${want}`); else checkedCasino++; });

  const sk = SKILLS.find(s => s.id === "cat_grandCasinoArcade");
  const inputs = sandbox._statInputs;
  const savedLck = inputs.lck.value, savedPower = sandbox._depRanks.catPower;
  for (const lck of [5, 50, 121, 255]) for (const power of [0, 4]) {
    inputs.lck.value = String(lck); sandbox._depRanks.catPower = power; sandbox._skillRanks[sk.id] = 2;
    sandbox._calcRangeFor = undefined; sandbox._selectSkill(sk);
    const fin = sandbox._finalRangeForRange(sandbox._calcRangeFor(sandbox._getDmgText(sk, 2)));
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < 3000; i++) { const x = sandbox._rollOneHit(sk, 2); lo = Math.min(lo, x); hi = Math.max(hi, x); }
    const tag = `LCK ${lck}, Power ${power} [range ${fin[0]}-${fin[1]}, rolled ${lo}-${hi}]`;
    if (lo < fin[0] || hi > fin[1]) casinoFail(`roll outside range: ${tag}`); else checkedCasino++;
    if (lck === 5 && (hi !== 0 || fin[1] !== 0)) casinoFail(`LCK 5 must always be Doom (0 damage): ${tag}`); else checkedCasino++;
  }
  inputs.lck.value = savedLck;
  if (savedPower === undefined) delete sandbox._depRanks.catPower; else sandbox._depRanks.catPower = savedPower;
}
console.log(`Verified ${checkedCasino} Grand Casino Arcade (LCK odds / range / simulator) checks.`);

// CHA / AGI Optimizer tool (2026-09-25): caoOptimal() against an independent brute force, then the real mount (4 cards render, a toggle re-renders, Ctrl+Z restores).
let checkedCao = 0;
{
  const caoFail = (msg) => { console.error(`[CAO ERROR] ${msg}`); errorCount++; };
  const bDur = (b, c, p) => { const d = Math.floor(b * (1 + 0.015 * Math.min(Math.max(c, 1), 512))); return p ? Math.floor((1.1 + 0.2 * p) * d) : d; };
  const bCd = (b, a, r) => { const c = b * 128 / (a + 128); return r ? Math.ceil(0.88 * c) : c; };
  const bMinAgi = (cdB, d, r) => { let a = 0; while (bCd(cdB, a, r) > d) a++; return a; };
  for (const [cdB, dB] of [[120, 8], [300, 15], [120, 12], [120, 2], [120, 6], [300, 12]]) for (const p of [0, 1, 2]) for (const r of [false, true]) {
    const tag = `cd ${cdB} dur ${dB} persev ${p} revArt ${r}`;
    let best = Infinity;
    for (let c = 0; c <= 512; c++) best = Math.min(best, c + bMinAgi(cdB, bDur(dB, c, p), r));
    const o = sandbox.caoOptimal(cdB, dB, p, r);
    if (o.cha + o.agi !== best) caoFail(`${tag}: optimal total ${o.cha + o.agi}, brute force ${best}`); else checkedCao++;
    if (bCd(cdB, o.agi, r) > bDur(dB, o.cha, p)) caoFail(`${tag}: optimal CHA ${o.cha} AGI ${o.agi} has downtime`); else checkedCao++;
  }
  // Known values from the 2026-09-25 hand calculation (Dark Edge r4, Lunar Eclipse r2).
  [[120, 8, 0, false, 522], [120, 8, 2, true, 354], [300, 15, 0, false, 632], [300, 15, 2, true, 439]].forEach(([cdB, dB, p, r, want]) => {
    const o = sandbox.caoOptimal(cdB, dB, p, r);
    if (o.cha + o.agi !== want) caoFail(`known total cd ${cdB} dur ${dB} persev ${p} revArt ${r}: ${o.cha + o.agi}, want ${want}`); else checkedCao++;
  });

  // LCK + cycle chance (2026-10-06): every cast rolls R = 0..ceil(0.2 LCK)-1 separately for AGI and CHA. At 100% the
  // LCK value must change nothing; below it, the result must be the cheapest pair that cycles on at least that share
  // of the roll pairs (independent brute force over every CHA, AGI and roll pair).
  const bShare = (cdB, dB, p, r, cha, agi, m) => { let n = 0; for (let ra = 0; ra < m; ra++) for (let rc = 0; rc < m; rc++) if (bCd(cdB, agi + ra, r) <= bDur(dB, cha + rc, p)) n++; return n; };
  for (const [cdB, dB, p, r] of [[120, 8, 0, false], [120, 8, 2, true], [300, 15, 2, true]]) {
    const base = sandbox.caoOptimal(cdB, dB, p, r);
    for (const lck of [0, 37, 150]) {
      const o = sandbox.caoOptimal(cdB, dB, p, r, lck, 100);
      if (o.cha !== base.cha || o.agi !== base.agi) caoFail(`cd ${cdB} dur ${dB}: LCK ${lck} at 100% gives ${o.cha}/${o.agi}, LCK 0 gives ${base.cha}/${base.agi}`); else checkedCao++;
    }
    for (const [lck, pct] of [[150, 50], [60, 80]]) {
      const m = Math.max(1, Math.ceil(0.2 * lck)), need = Math.max(1, Math.ceil(pct / 100 * m * m - 1e-9));
      let best = Infinity;
      for (let c = 0; c <= 512; c++) { let a = 0; while (bShare(cdB, dB, p, r, c, a, m) < need) a++; if (c + a < best) best = c + a; if (c >= best) break; }
      const o = sandbox.caoOptimal(cdB, dB, p, r, lck, pct);
      if (o.cha + o.agi !== best) caoFail(`cd ${cdB} dur ${dB} LCK ${lck} ${pct}%: total ${o.cha + o.agi}, brute force ${best}`); else checkedCao++;
      if (bShare(cdB, dB, p, r, o.cha, o.agi, m) < need) caoFail(`cd ${cdB} dur ${dB} LCK ${lck} ${pct}%: ${o.cha}/${o.agi} cycles below ${pct}%`); else checkedCao++;
      if (o.cha + o.agi > base.cha + base.agi) caoFail(`cd ${cdB} dur ${dB} LCK ${lck} ${pct}%: costs more than 100%`); else checkedCao++;
    }
  }

  // Real mount with a recording stub root.
  const reg = new Map(), rootListeners = {}, docListeners = [];
  const caoRoot = makeEl();
  caoRoot.querySelector = (sel) => { if (!reg.has(sel)) reg.set(sel, makeEl()); return reg.get(sel); };
  caoRoot.addEventListener = (type, fn) => { rootListeners[type] = fn; };
  const savedDocAdd = sandbox.document.addEventListener;
  sandbox.document.addEventListener = (type, fn) => docListeners.push([type, fn]);
  try { sandbox.mountChaAgiOptimizer(caoRoot); } catch (e) { caoFail(`mount threw: ${e.message}`); }
  sandbox.document.addEventListener = savedDocAdd;
  const gridHtml = () => (reg.get('[data-role="grid"]') || {}).innerHTML || "";
  const first = gridHtml();
  const cardCount = (first.match(/class="cao-card"/g) || []).length;
  if (cardCount !== 4) caoFail(`rendered ${cardCount} cards, want 4`); else checkedCao++;
  ["Dark Edge", "Lunar Eclipse", "Rapid Trance", "Immunity"].forEach(n => { if (!first.includes(n)) caoFail(`card "${n}" missing`); else checkedCao++; });
  // The page template must carry real icon data, not a leftover patch placeholder (the Revised Art icon once shipped as
  // the literal "@@D@@{SKILL_ICONS.revisedArt}").
  const shell = String(caoRoot.innerHTML || "");
  if (/@@|\$\{/.test(shell) || !shell.includes(SKILL_ICONS.revisedArt)) caoFail("page template has an unreplaced placeholder or no Revised Art icon"); else checkedCao++;
  // Overrides (caoPair): no override = the optimum; a typed CHA gets the lowest AGI that still cycles, a typed AGI the
  // lowest CHA (null when even CHA 512 is not enough). "Lowest" = the solved value cycles and one point less does not.
  for (const [cdB, dB, p, r] of [[120, 8, 2, true], [300, 15, 0, false], [120, 12, 0, true], [120, 2, 0, false]]) {
    const tag = `cd ${cdB} dur ${dB} persev ${p} revArt ${r}`;
    const o = sandbox.caoOptimal(cdB, dB, p, r), n = sandbox.caoPair(cdB, dB, p, r, null);
    if (n.cha !== o.cha || n.agi !== o.agi) caoFail(`${tag}: no-override pair ${n.cha}/${n.agi} != optimum ${o.cha}/${o.agi}`); else checkedCao++;
    for (const cha of [0, 50, 150, 300, 512, 700]) {
      const agi = sandbox.caoPair(cdB, dB, p, r, { stat: "cha", value: cha }).agi, d = bDur(dB, cha, p);
      if (bCd(cdB, agi, r) > d || (agi > 0 && bCd(cdB, agi - 1, r) <= d)) caoFail(`${tag} CHA ${cha}: solved AGI ${agi} is not the lowest that cycles`); else checkedCao++;
    }
    for (const agi of [0, 60, 154, 400, 2000]) {
      const cha = sandbox.caoPair(cdB, dB, p, r, { stat: "agi", value: agi }).cha, c = bCd(cdB, agi, r);
      let want = null; for (let x = 0; x <= 512; x++) if (bDur(dB, x, p) >= c) { want = x; break; }
      if (cha !== want) caoFail(`${tag} AGI ${agi}: solved CHA ${cha}, want ${want}`); else checkedCao++;
    }
  }
  if (!rootListeners.click) caoFail("no click handler"); else {
    rootListeners.click({ target: { closest: (sel) => sel === '[data-role="revArt"]' ? {} : null } });
    if (gridHtml() === first) caoFail("Revised Art toggle did not re-render"); else checkedCao++;
    const keydown = docListeners.find(([t]) => t === "keydown");
    if (!keydown) caoFail("no Ctrl+Z handler"); else {
      keydown[1]({ ctrlKey: true, shiftKey: false, key: "z", preventDefault: () => {} });
      if (gridHtml() !== first) caoFail("Ctrl+Z did not restore the previous state"); else checkedCao++;
    }
  }
}
console.log(`Verified ${checkedCao} CHA/AGI Optimizer checks.`);
// 3q. Cat Power Number series on TTO (user rule 2026-09-26): only Skill Tree A keeps the Power toggle and multiplier;
// every other Cat damage card (Combo, Tree B, Class C) must show no Power control and ignore a stale Power rank on TTO.
let checkedCatPowerTto = 0;
{
  const fail = (msg) => { console.error(`[CAT POWER TTO ERROR] ${msg}`); errorCount++; };
  const treeA = new Set(["cat_luckyCard","cat_fateDraw","cat_powerShuffle","cat_lifeGamble","cat_skillGamble","cat_luckyDice","cat_doubleDown","cat_powerOne","cat_powerTwo","cat_powerThree","cat_powerSeven","cat_twoPair","cat_copycat","cat_damageRoulette","cat_nineLives","cat_grandCasinoArcade"]);
  const ttoPowerExtra = new Set(["cat_royalFlush"]);   // TTO's hit() also keeps Power for codes 452 / 4521, Royal Flush's blasts and sword (TTO1114:CharacterControl::hit@0x24E50B0)
  const dmgCats = SKILLS.filter(s => s.class === "Cat" && !s.mount && (s.dmg || s.dmgGroups || s.comboModel));
  // Mount attacks (user 2026-10-17) hit as the mount character (Type "none"), so Power never applies, on any server.
  for (const sk of SKILLS.filter(s => s.class === "Cat" && s.mount)) for (const server of ["og", "tto"]) { sandbox._setServer(server); sandbox._depRanks.catPower = 4; sandbox._skillRanks[sk.id] = 1; sandbox._selectSkill(sk); if (sandbox._getRenderedHeroHtml().includes('data-dep-id="catPower"')) fail(`${sk.id} on ${server}: a mount attack shows the Power toggle`); else checkedCatPowerTto++; }
  const savedPower = sandbox._depRanks.catPower;
  for (const sk of dmgCats) {
    if (sk.onlyServer) {   // a server-exclusive card (Reborn C6 / C7) has no TTO tab: Power applies on its own server (hit(), Reborn:CharacterControl.cs:7059-7091)
      sandbox._skillRanks[sk.id] = sk.maxRank || 1; sandbox._setServer(sk.onlyServer); sandbox._depRanks.catPower = 4; sandbox._selectSkill(sk);
      const wantPower = sk.onlyServer !== "tto" || ttoPowerExtra.has(sk.id);
      if (sandbox._getRenderedHeroHtml().includes('data-dep-id="catPower"') !== wantPower) fail(`${sk.id} on ${sk.onlyServer}: Power toggle ${wantPower ? "missing" : "on a TTO card outside Class A and Royal Flush"}`); else checkedCatPowerTto++;
      sandbox._setServer("og"); continue;
    }
    if (!treeA.has(sk.id) && !(sk.servers && sk.servers.tto)) fail(`${sk.id}: non-Class-A Cat damage skill has no TTO server entry, so its TTO button is missing`); else checkedCatPowerTto++;
    sandbox._skillRanks[sk.id] = sk.maxRank || 1;
    for (const server of ["og", "tto"]) {
      sandbox._setServer(server);
      sandbox._depRanks.catPower = 4;
      sandbox._selectSkill(sk);
      const hasPower = sandbox._getRenderedHeroHtml().includes('data-dep-id="catPower"');
      const want = server === "og" || treeA.has(sk.id);
      if (hasPower !== want) fail(`${sk.id} on ${server}: Power toggle ${hasPower ? "shown" : "missing"}, expected ${want ? "shown" : "hidden"}`); else checkedCatPowerTto++;
    }
    if (!treeA.has(sk.id) && !sk.comboModel && !sk.dmgGroups && sk.dmg && !sk.casinoArcade) {
      // The displayed damage range must ignore a stale Power rank on TTO.
      const rangeAt = (p) => { sandbox._setServer("tto"); sandbox._depRanks.catPower = p; sandbox._calcRangeFor = undefined; sandbox._selectSkill(sk); return sandbox._finalRangeForRange(sandbox._calcRangeFor(sandbox._getDmgText(sk, sk.maxRank || 1))).join(); };
      const r0 = rangeAt(0), r4 = rangeAt(4);
      if (r0 !== r4) fail(`${sk.id} on tto: range changes with Power (${r0} vs ${r4})`); else checkedCatPowerTto++;
    }
  }
  // Open Wound line (user rule 2026-09-26): every card that carries the Open Wound bonus says which hits get it.
  const owCards = SKILLS.filter(s => s.effectProc && s.effectProc.controls && s.effectProc.controls.some(d => d.id === "openWound"));
  const heroOf = (sk, server) => {   // the Open Wound line shows only while its toggle is on (toggle-revealed desc lines, 2026-10-28)
    const R = sandbox._depRanks, had = "openWound" in R, ow = R.openWound;
    sandbox._setServer(server); sandbox._skillRanks[sk.id] = sk.maxRank || 1; R.openWound = 1; sandbox._selectSkill(sk);
    const h = sandbox._getRenderedHeroHtml();
    if (had) R.openWound = ow; else delete R.openWound;
    return h;
  };
  for (const sk of owCards) {
    const h = heroOf(sk, "og");
    if (!h.includes("Open Wound:") || !h.includes("เพิ่มเติม")) fail(`${sk.id}: no Open Wound bonus-damage line in the description`); else checkedCatPowerTto++;
  }
  const fbl = SKILLS.find(s => s.id === "cat_finishingBlow");
  { const fh = heroOf(fbl, "og"); if (!fh.includes("เพิ่มเติมทุกฮิต") || !/class="sk-bb-bug"[^>]*>[\s\S]*?ฮิตที่ 3/.test(fh) || /class="sk-unintended"/.test(fh) || fh.includes("เฉพาะฮิตที่ 3</")) fail("cat_finishingBlow: the Open Wound line says every hit and the hit 3 only gap sits in the BB bug chip (user 2026-11-17)"); else checkedCatPowerTto++; }
  const cmb = SKILLS.find(s => s.id === "cat_nAttack");
  const cmbHtml = heroOf(cmb, "og").replace(/<span class="sk-nobr">([^<]*)<\/span>/g, "$1");   // loanword glue is markup only
  if (!cmbHtml.includes("เพิ่มเติมทุกฮิต") || cmbHtml.includes("ฮิตที่ 2 จะไม่ติดดาเมจม่วง") || !/class="sk-bb-bug"[^>]*>[\s\S]*?ไม่ติดฮิตที่ 2 เมื่อฟันหลังด้วย/.test(cmbHtml) || /class="sk-unintended"/.test(cmbHtml)) fail("cat_nAttack: Open Wound line says every hit and the stage 2 Hidden Blade gap sits in the BB bug chip (user 2026-11-17), with no unintended chip"); else checkedCatPowerTto++;
  const ttoCombo = heroOf(cmb, "tto");
  if (ttoCombo.includes("Power Seven")) fail("cat_nAttack on tto still mentions Power Seven"); else checkedCatPowerTto++;
  // Rabbit Miracle Blend (Rabbit_potion.cs:432-438): status duration chaAdjust(4 + 2 x Alchemist Lab rank) (4s unlearned), golden potion chip per bottle and per 4 bottles.
  const mb = SKILLS.find(s => s.id === "rabbit_miracleBlend");
  for (const [lab, want] of [[0, 4], [1, 6], [2, 8], [3, 10], [4, 12]]) {
    sandbox._depRanks.alchemistLab = lab;
    if (!heroOf(mb, "og").includes("base " + want + "s")) fail(`rabbit_miracleBlend at Alchemist Lab ${lab}: duration base must be ${want}s`); else checkedCatPowerTto++;
  }
  delete sandbox._depRanks.alchemistLab;
  const mbHtml = heroOf(mb, "og");
  if (!mbHtml.includes("โอกาส ยาทองต่อขวด") || !mbHtml.includes("โอกาส ยาทองอย่างน้อย 1 ใน 4 ขวด")) fail("rabbit_miracleBlend: needs both golden-potion chips (per bottle and per 4 bottles)"); else checkedCatPowerTto++;
  sandbox._setServer("og");
  if (savedPower === undefined) delete sandbox._depRanks.catPower; else sandbox._depRanks.catPower = savedPower;
}
console.log(`Verified ${checkedCatPowerTto} Cat Power Number TTO checks.`);
// TTO removed the LCK roll from talAdjust/dmgAdjust/defAdjust (tdlRoll). Sweep every card with a
// TTO button from usesTdlRoll: on TTO its final damage range must not move with enemy LCK (only
// defAdjust reads it) nor with player LCK (unless the card reads LCK directly).
let checkedTtoNoLck = 0;
{
  const fail = (msg) => { console.error(`[TTO NO-LCK ERROR] ${msg}`); errorCount++; };
  const ins = sandbox._statInputs;
  const saved = [ins.atk.value, ins.tal.value, ins.lck.value, ins.enemyLck.value];
  ins.atk.value = "200"; ins.tal.value = "80";
  const rangesAt = (sk, server, lck, enemyLck) => {
    sandbox._setServer(server); ins.lck.value = String(lck); ins.enemyLck.value = String(enemyLck);
    sandbox._selectSkill(sk);
    const parts = sk.dmgGroups
      ? sk.dmgGroups.map(g => sandbox._finalRangeForRange(sandbox._calcRangeFor(g.dmg, sandbox._resolveGroupAtkCoeff(sk, g), g)))
      : [sandbox._finalRangeForRange(sandbox._calcRangeFor(sandbox._getDmgText(sk, sk.maxRank || 1)))];
    return JSON.stringify(parts);
  };
  const readsLck = (sk) => !!(sk.lckProc || sk.lckCoeff !== undefined || sk.lckDiffCoeff !== undefined || sk.effectLckRoll
    || sk.casinoArcade || sk.comboModel || /lckAdjust\(|LCK/.test(String(sk.dmg) + JSON.stringify(sk.dmgGroups || [])));
  let bbVaries = 0;
  // Formulas on a runtime variable (Vortex HP, InventoryWeight) need inputs calcRangeFor alone does not have.
  const needsVars = (sk) => /Vortex|InventoryWeight/.test(sandbox._getDmgText(sk, sk.maxRank || 1) + JSON.stringify(sk.dmgGroups || []));
  for (const sk of SKILLS.filter(s => sandbox._usesTdlRoll(s) && !needsVars(s) && !(s.onlyServer && s.onlyServer !== "tto"))) {   // a server-exclusive card (Reborn C6 / C7) offers no TTO toggle
    sandbox._skillRanks[sk.id] = sk.maxRank || 1;
    try {
      const base = rangesAt(sk, "tto", 150, 0);
      const enemy = rangesAt(sk, "tto", 150, 200);
      if (sk.lckDiffCoeff === undefined && base !== enemy) fail(`${sk.id} on tto: enemy LCK changes damage (${base} vs ${enemy})`); else checkedTtoNoLck++;
      if (!readsLck(sk)) {
        const player = rangesAt(sk, "tto", 0, 0);
        if (base !== player) fail(`${sk.id} on tto: player LCK changes damage (${player} vs ${base})`); else checkedTtoNoLck++;
      }
      if (rangesAt(sk, "og", 150, 0) !== rangesAt(sk, "og", 150, 200)) bbVaries++;
    } catch (e) { fail(`${sk.id}: range threw ${e.message}`); }
  }
  // Guards the sweep itself: if BB stops varying too, the ranges above are not reading LCK at all.
  if (bbVaries < 50) fail(`only ${bbVaries} cards vary with enemy LCK on BB, so the TTO sweep proves nothing`);
  sandbox._setServer("og");
  [ins.atk.value, ins.tal.value, ins.lck.value, ins.enemyLck.value] = saved;
}
// TTO Magic Damage (TTO_MAGIC_DMG): on TTO a magic card at enemy DEF 2n must equal the same card at DEF n with the
// magic rule off (exact half, no rounding: user readings 2026-10-06, pinned below), and BB must ignore the rule.
// Every listed id must be a real card.
{
  const fail = (msg) => { console.error(`[TTO MAGIC ERROR] ${msg}`); errorCount++; };
  const ins = sandbox._statInputs, magic = sandbox._ttoMagic.ids;
  const saved = [ins.atk.value, ins.tal.value, ins.lck.value, ins.enemyLck.value, ins.enemyDef.value];
  ins.atk.value = "200"; ins.tal.value = "80"; ins.lck.value = "0"; ins.enemyLck.value = "0";
  for (const id of magic) if (!SKILLS.some(s => s.id === id)) fail(`${id} is in TTO_MAGIC_DMG but has no card`);
  // Test popup draws magic hits with the aqua digit set
  for (let n = 0; n < 10; n++) if (!/^data:image\/(png;base64,iVBORw0KGgo|webp;base64,UklGR)/.test(SKILL_ICONS["dmgdigit_a" + n] || "")) fail(`aqua digit texture dmgdigit_a${n} missing or not a PNG / WebP`);
  const rangesAt = (sk, server, def) => {
    sandbox._setServer(server); ins.enemyDef.value = String(def);
    sandbox._selectSkill(sk);
    const parts = sk.dmgGroups
      ? sk.dmgGroups.map(g => sandbox._finalRangeForRange(sandbox._calcRangeFor(g.dmg, sandbox._resolveGroupAtkCoeff(sk, g), g)))
      : [sandbox._finalRangeForRange(sandbox._calcRangeFor(sandbox._getDmgText(sk, sk.maxRank || 1)))];
    return JSON.stringify(parts);
  };
  let halved = 0;
  for (const sk of SKILLS.filter(s => magic.has(s.id) && sandbox._usesTdlRoll(s) && !/Vortex|InventoryWeight/.test(String(s.dmg)))) {
    sandbox._skillRanks[sk.id] = sk.maxRank || 1;
    try {
      const magicRange = rangesAt(sk, "tto", 102);
      magic.delete(sk.id);
      const halfRange = rangesAt(sk, "tto", 51), fullRange = rangesAt(sk, "tto", 102), bbOff = rangesAt(sk, "og", 102);
      magic.add(sk.id);
      // a ttoPhysical group (Yin Yang Fist's Yang burst: its hit() call is damageType 0) keeps full DEF on a magic card
      const phys = (sk.dmgGroups || []).map(g => !!g.ttoPhysical), expected = phys.some(Boolean) ? JSON.stringify(JSON.parse(halfRange).map((p, i) => phys[i] ? JSON.parse(fullRange)[i] : p)) : halfRange;
      if (magicRange !== expected) fail(`${sk.id} on tto: DEF 102 gives ${magicRange}, expected the DEF 51 range ${expected}${phys.some(Boolean) ? " (ttoPhysical groups at full DEF)" : ""}`); else checkedTtoNoLck++;
      if (!sk.onlyServer && rangesAt(sk, "og", 102) !== bbOff) fail(`${sk.id}: the magic rule changes the BB range`); else checkedTtoNoLck++;
      if (magicRange !== fullRange) halved++;
    } catch (e) { magic.add(sk.id); fail(`${sk.id}: range threw ${e.message}`); }
  }
  // Guards the sweep: if no card's range moves with DEF, the comparison above proves nothing.
  if (halved < 20) fail(`only ${halved} magic cards move with enemy DEF, so the half-DEF sweep proves nothing`);
  // Dep-gated magic (ttoMagicDep: Gyro shots with Synchro Mole): with the dep on, TTO DEF 102 must equal the same card
  // with the field removed at DEF 51; with it off, the field must change nothing.
  const gated = SKILLS.filter(s => s.ttoMagicDep);
  if (!gated.some(s => s.id === "mole_autoGyroGun_nAttack")) fail("mole_autoGyroGun_nAttack lost its ttoMagicDep (Synchro Mole)");
  for (const sk of gated) {
    const dep = sk.ttoMagicDep, savedRank = sandbox._depRanks[dep.id];
    const plainAt = (def) => { delete sk.ttoMagicDep; try { return rangesAt(sk, "tto", def); } finally { sk.ttoMagicDep = dep; } };
    sandbox._skillRanks[sk.id] = sk.maxRank || 1;
    try {
      sandbox._depRanks[dep.id] = dep.maxRank;
      const on = rangesAt(sk, "tto", 102);
      if (on !== plainAt(51)) fail(`${sk.id}: ${dep.id} on, TTO DEF 102 should match half DEF`); else checkedTtoNoLck++;
      if (on === plainAt(102)) fail(`${sk.id}: DEF does not move the range, the check proves nothing`); else checkedTtoNoLck++;
      sandbox._depRanks[dep.id] = 0;
      if (rangesAt(sk, "tto", 102) !== plainAt(102)) fail(`${sk.id}: ${dep.id} off, TTO should use full DEF`); else checkedTtoNoLck++;
    } catch (e) { fail(`${sk.id}: range threw ${e.message}`); }
    if (savedRank === undefined) delete sandbox._depRanks[dep.id]; else sandbox._depRanks[dep.id] = savedRank;
  }
  // Live readings (user, TTO, 2026-10-06): Gorgon Shot at TAL 101, LCK 0 on both sides, no buffs. Odd DEFs 5 and 15
  // separate the exact half from ceil (ceil gives 146 / 139) and 177 at rank 2 rules out floor (173).
  const GORGON_READINGS = { 2: [[2, 299], [112, 201], [177, 172], [200, 165], [300, 138]], 1: [[2, 149], [5, 147], [15, 140], [112, 96], [177, 79], [200, 74], [300, 56]] };
  const gorgon = SKILLS.find(s => s.id === "rabbit_gorgonShot");
  if (!gorgon) fail("rabbit_gorgonShot card missing");
  else {
    const savedRank = sandbox._skillRanks[gorgon.id];
    ins.tal.value = "101";
    for (const [rank, rows] of Object.entries(GORGON_READINGS)) for (const [def, want] of rows) {
      sandbox._skillRanks[gorgon.id] = Number(rank);
      sandbox._setServer("tto"); ins.enemyDef.value = String(def); sandbox._selectSkill(gorgon);
      const r = sandbox._finalRangeForRange(sandbox._calcRangeFor(sandbox._getDmgText(gorgon, Number(rank))));
      if (r[0] !== want || r[1] !== want) fail(`Gorgon Shot rank ${rank} at DEF ${def} on TTO: ${JSON.stringify(r)}, game shows ${want}`); else checkedTtoNoLck++;
    }
    // Not live readings: the edges of TTO's own defAdjust (TTO1102:CharacterControl::defAdjust@0x24d0510), which clamps DEF to 1-512
    // before a Magic hit halves it, so DEF 0-1 counts as 0.5 and DEF above 512 as 256 (halving first gave 299 / 138 at rank 2).
    const GORGON_CODE_EDGES = { 2: [[0, 300], [1, 300], [600, 100]], 1: [[0, 150], [1, 150], [600, 28]] };
    for (const [rank, rows] of Object.entries(GORGON_CODE_EDGES)) for (const [def, want] of rows) {
      sandbox._skillRanks[gorgon.id] = Number(rank);
      sandbox._setServer("tto"); ins.enemyDef.value = String(def); sandbox._selectSkill(gorgon);
      const r = sandbox._finalRangeForRange(sandbox._calcRangeFor(sandbox._getDmgText(gorgon, Number(rank))));
      if (r[0] !== want || r[1] !== want) fail(`Gorgon Shot rank ${rank} at DEF ${def} on TTO: ${JSON.stringify(r)}, TTO's defAdjust gives ${want}`); else checkedTtoNoLck++;
    }
    if (savedRank === undefined) delete sandbox._skillRanks[gorgon.id]; else sandbox._skillRanks[gorgon.id] = savedRank;
  }
  console.log(`Verified TTO Magic Damage: ${magic.size} listed skills, ${halved} damage cards hit against half DEF, ${gated.length} dep-gated, ${Object.values(GORGON_READINGS).flat().length} Gorgon Shot readings.`);
  sandbox._setServer("og");
  [ins.atk.value, ins.tal.value, ins.lck.value, ins.enemyLck.value, ins.enemyDef.value] = saved;
}
// Final Multiplier is ToT-only (MOD_DEFS onlyServers), built-in and custom alike: steps only with the popup on ToT.
{
  const fm = sandbox._finalMult;
  fm.active.add("finalMult1");
  fm.customBd.push({ id: "valFm", kind: "finalMult", name: "t", value: 10 });
  fm.activeCustom.add("valFm");
  for (const [srv, want] of [["og", 0], ["tto", 0], ["tot", 2]]) {
    fm.setServer(srv);
    const n = fm.count(true).length;
    if (n !== want) { console.error(`[FINAL MULT ERROR] popup server ${srv}: ${n} Final Multiplier step(s), expected ${want}`); errorCount++; } else checkedTtoNoLck++;
  }
  fm.active.delete("finalMult1");
  fm.customBd.splice(fm.customBd.findIndex(e => e.id === "valFm"), 1);
  fm.activeCustom.delete("valFm");
  fm.setServer("og");
}
// Random.Range(0, ceil(0.2*LCK)) excludes its max: LCK 50 gives the 10 rolls 0..9, not 0..10.
{
  const dist = sandbox.lckDistribution(0, 0, 50, (b, s, R) => R, v => v);
  if (dist.length !== 10 || dist[9].label !== "9" || dist[0].pct !== 10) { console.error(`[LCK DIST ERROR] LCK 50 gave ${dist.map(d => d.label).join(",")}`); errorCount++; } else checkedTtoNoLck++;
}
console.log(`Verified ${checkedTtoNoLck} TTO no-LCK-roll checks.`);
// Contributor credits: every {{credit:id}} token in the file names a CONTRIBUTORS entry (unique ids, a name and at least
// one Thai line each), and the token renders as the scroll button.
{
  const fail = (msg) => { console.error(`[CREDIT ERROR] ${msg}`); errorCount++; };
  const list = sandbox._credits.list, ids = list.map(c => c.id);
  if (new Set(ids).size !== ids.length) fail("duplicate CONTRIBUTORS id");
  list.forEach(c => { if (!c.id || !c.name || !Array.isArray(c.what) || !c.what.length || !c.what.every(t => /[฀-๿]/.test(t))) fail(`entry ${c.id || "?"} needs id, name and Thai "what" lines`); });
  const cardCredits = SKILLS.flatMap(s => (s.credits || []).map(c => c.id));   // card field credits:[{id, label}] (head line, user 2026-11-02)
  const used = [...new Set([...html.matchAll(/\{\{credit:([a-z0-9_-]+)\}\}/gi)].map(m => m[1].toLowerCase()).concat(cardCredits))].filter(id => id !== "id");   // "id" = the placeholder in code comments
  used.forEach(id => { if (!ids.includes(id)) fail(`{{credit:${id}}} has no CONTRIBUTORS entry`); });
  list.filter(c => c.page).forEach(c => { const host = list.find(h => h.id === c.page); if (!host || host.page) fail(`${c.id}: page "${c.page}" must be another entry that has a page of its own`); });   // shared pages (user 2026-11-02; none since LiuSuYang got its own)
  { const rf = SKILLS.find(s => s.id === "cat_royalFlush"), cr = ((rf && rf.credits) || []).find(c => c.id === "liusuyang");
    if ((list.find(c => c.id === "liusuyang") || {}).page || !cr || !/^ผู้ถอดสูตรดาเมจของ Royal Flush \(TTO\) : /.test(cr.label) || /\{\{credit:/.test(rf.desc) || (list.find(c => c.id === "liusuyang") || {}).noName || !/^ผู้ถอดสูตรดาเมจของ \*\*Royal Flush\*\* \(TTO\) : /.test((list.find(c => c.id === "liusuyang") || { what: [""] }).what[0])) fail("LiuSuYang is credited on Royal Flush in the head line (its own label, no token left in the desc) and has a page of its own under its own name (user 2026-11-02)");
    if (!vm.runInContext(`creditButton("liusuyang", "X")`, sandbox).includes('title="X"')) fail("creditButton takes a card's own label"); }
  if (used.length && !sandbox._credits.render(`x {{credit:${used[0]}}}`).includes(`class="sk-credit" data-credit="${used[0]}"`)) fail("credit token does not render as .sk-credit");
  console.log(`Verified contributor credits: ${list.length} contributor(s), ${used.length} credited id(s) in use.`);
}
// Bold spacing (user 2026-10-07; ^^glossary^^ links too, user 2026-10-16): a **gold** / __red__ / ^^glossary^^ token in a card desc (every rank, server and dep rank) or a
// status popup text (STATUS_DESC_MAP / STATUS_DESC_SERVER) never touches a letter or digit, and has no double space
// beside it. Punctuation and <br> may touch it.
{
  const fail = (where, ctx, why) => { console.error(`[BOLD SPACING ERROR] ${where}: ${why} :: ${ctx}`); errorCount++; };
  const isWord = (ch) => !!ch && /[\p{L}\p{N}\p{M}]/u.test(ch);
  const seen = new Set();
  let tokens = 0;
  const check = (where, str) => {
    if (typeof str !== "string") return;
    for (const t of [...str.matchAll(/(\*\*|__)([\s\S]+?)\1/g), ...str.matchAll(/(\^\^)([^^\n]+?)\1/g)]){   // ^^glossary^^ links in a separate pass (user 2026-10-16): inside a __red__ token the first pass never reaches them
      tokens++;
      const a = t.index, b = a + t[0].length, why = [];
      if (isWord(str[a - 1])) why.push("no space before");
      if (str[a - 1] === " " && str[a - 2] === " ") why.push("double space before");
      if (isWord(str[b])) why.push("no space after");
      if (str[b] === " " && str[b + 1] === " ") why.push("double space after");
      const ctx = str.slice(Math.max(0, a - 12), b + 12);
      if (why.length && !seen.has(where + ctx)){ seen.add(where + ctx); fail(where, ctx, why.join(", ")); }
    }
  };
  for (const s of SKILLS){
    const variants = [["desc", s.desc], ...Object.entries(s.servers || {}).filter(([, o]) => o && o.desc !== undefined).map(([k, o]) => [`servers.${k}.desc`, o.desc])];
    for (const [field, d] of variants) for (const srv of ["og", "tot", "tto"]){
      sandbox._setServer(srv);
      for (let r = 0; r <= (s.maxRank || 1); r++) for (const dr of [null, 0, 1, 2, 3, 4, 5]){
        let str; try { str = typeof d === "function" ? d(r, dr) : d; } catch (e) { continue; }
        check(`${s.id} ${field}`, str);
      }
    }
  }
  sandbox._setServer("og");
  const SDM = vm.runInContext("STATUS_DESC_MAP", sandbox), SDS = vm.runInContext("STATUS_DESC_SERVER", sandbox);
  const statusEntries = [...Object.entries(SDM).map(([k, v]) => [`STATUS_DESC_MAP.${k}`, v]),
    ...Object.entries(SDS).flatMap(([srv, m]) => Object.entries(m).map(([k, v]) => [`STATUS_DESC_SERVER.${srv}.${k}`, v]))];
  for (const [where, v] of statusEntries) for (const sLv of [null, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) for (const lck of [null, 0, 128]){
    let str; try { str = typeof v === "function" ? v(sLv, lck) : v; } catch (e) { continue; }
    check(where, str);
  }
  // every ^^glossary^^ link anywhere in the page source (change notes, bug / tooltip notes, the glossary itself): a space or punctuation on each side
  for (const t of html.matchAll(/\^\^([^^\n]{1,60}?)\^\^/g)){ const a = t.index, b = a + t[0].length, why = []; if (isWord(html[a - 1])) why.push("no space before"); if (isWord(html[b])) why.push("no space after"); if (why.length) fail("source", html.slice(Math.max(0, a - 12), b + 12), why.join(", ")); }
  console.log(`Verified bold spacing: ${tokens} rendered bold / glossary tokens in card descs and ${statusEntries.length} status texts, plus every glossary link in the source.`);
}
// Unmodelled formulas (2026-10-07, user): after substituteDmgVars a dmg text may only hold numbers, operators and
// talAdjust(...). Words mean a value the Test cannot see (Nova Flare's "Vortex HP", Hydro Blast's "TargetWeight").
{
  let checked = 0;
  for (const sk of SKILLS){
    const variants = [sk, ...Object.values(sk.servers || {}).map(o => Object.assign({}, sk, o))];
    for (const c of variants){
      if (!(c.dmg || c.dmgGroups) || c.rawModel) continue;
      const texts = c.dmgGroups ? c.dmgGroups.map(g => g.dmg) : [c.dmg];
      for (const t of texts){
        let sub = String(sandbox._substituteDmgVars(t, c, c.maxRank || 1)).replace(/talAdjust\(/g, "(");
        if (c.phoenixFireball || c.ownStatsPhoenix) sub = sub.replace(/\b(Phoenix|Monkey|Floor)\b/g, "");
        if (/[ก-๙]/.test(sub)) continue;   // Thai description: shown as text, never simulated (no TTO toggle either)
        const left = sub.replace(/[0-9+\-*/.()×÷%, ]/g, "");
        if (left) { console.error(`[UNMODELLED FORMULA ERROR] ${sk.id}: "${String(t).slice(0, 60)}" keeps "${left}"; model it with dmgInputs / a function dmg`); errorCount++; }
        else checked++;
      }
    }
  }
  console.log(`Verified ${checked} damage formulas have no unmodelled words.`);
}
// 3r. Dependency strip (spec docs/superpowers/specs/2026-09-26-dep-strip-design.md; since 2026-10-29 the side panel, spec
// docs/superpowers/specs/2026-10-29-skill-details-merged-panel-design.md): every dep button lives once in .sk-dep-strip, inside the
// side panel, once per dep id, with at least one effect tag; no strip on a card without deps.
let checkedDepStrip = 0;
const gameTipCards = [];   // cards that show the in-game tooltip button (checked after the loop)
{
  const fail = (msg) => { console.error(`[DEP STRIP ERROR] ${msg}`); errorCount++; };
  const splitStrip = (html) => {
    const s = html.indexOf('<div class="sk-dep-strip">');
    if (s < 0) return { strip: "", rest: html };
    const e = html.indexOf("<!--/sk-dep-strip-->", s);
    return { strip: html.slice(s, e), rest: html.slice(0, s) + html.slice(e) };
  };
  const btnRe = /class="sk-dep-(toggle|rank-icon)[^"]*"[^>]*data-dep-id="([^"]+)"/g;
  for (const sk of SKILLS) {
    sandbox._skillRanks[sk.id] = sk.maxRank || 1;
    sandbox._selectSkill(sk);
    const html = sandbox._getRenderedHeroHtml();
    const { strip, rest } = splitStrip(html);
    // 1. no dep button outside the strip
    const outside = [...rest.matchAll(btnRe)].map(m => m[2]);
    if (outside.length) fail(`${sk.id}: dep button(s) outside the strip: ${outside.join(", ")}`); else checkedDepStrip++;
    // 2. each dep id once in the strip, every item tagged
    const ids = [...strip.matchAll(btnRe)].map(m => m[2]);
    const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
    if (dup.length) fail(`${sk.id}: dep id(s) repeated in the strip: ${dup.join(", ")}`); else checkedDepStrip++;
    const items = strip.split('<div class="sk-dep-item"').length - 1;
    const tagged = strip.split('<span class="sk-dep-item-tags"><span class="sk-dep-tag"').length - 1;
    if (items !== tagged) fail(`${sk.id}: ${items - tagged} strip item(s) without an effect tag`); else checkedDepStrip++;
    // 3b. no empty dep-toggle containers left behind (summon header, damage header)
    if (html.includes("sk-summon-toggles") && /<div class="sk-summon-toggles[^"]*">\s*<\/div>/.test(html)) fail(`${sk.id}: empty .sk-summon-toggles container left in the summon header`); else checkedDepStrip++;
    // 3. no empty strip
    if (strip && items === 0) fail(`${sk.id}: empty .sk-dep-strip rendered`); else checkedDepStrip++;
    // 5. every desc opens with its main sentence (user 2026-10-27), the white .sk-desc-lead (after the card's status badge, if any),
    //    never straight with icon lines or a topic
    const dBox = html.indexOf('class="sk-hero-desc">');
    if (dBox >= 0){
      const at = (k) => { const i = html.indexOf(k, dBox); return i < 0 ? Infinity : i; };
      if (at('<span class="sk-desc-lead">') > Math.min(at('<div class="sk-desc-mods'), at('<div class="sk-desc-topics'), html.length)) { console.error(`[DESC LEAD ERROR] ${sk.id}: the desc has no main sentence before its icon lines or topics`); errorCount++; }
      else checkedDepStrip++;
    }
    // 4. short names (user 2026-10-27): a shown name is the label up to its first " (" and at most 20 letters (Thai vowel and tone marks
    //    not counted; the side panel's name column, about 166 px at 13 px, on desktop; phones wrap at 760 px and below), the full label is
    //    the item's hover text. Every item must match, so a markup change cannot quietly skip the check.
    const labelMatches = [...strip.matchAll(/<div class="sk-dep-item" data-dep-order="\d*" title="([^"]*)" data-dep-group="[a-z]+"><span class="sk-dep-btncol">[\s\S]*?<span class="sk-dep-item-name">([^<]*)<\/span>/g)];
    if (labelMatches.length !== items) fail(`${sk.id}: label check matched ${labelMatches.length} of ${items} items`);
    for (const m of labelMatches) {
      const letters = m[2].replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, "").length;
      if (letters > 20) fail(`${sk.id}: strip label "${m[2]}" has ${letters} letters, over 20 for the 4-column strip (move the detail into " (...)")`);
      else if (m[1] !== m[2] && !m[1].startsWith(m[2] + " (")) fail(`${sk.id}: strip label "${m[2]}" is not the part of "${m[1]}" before its " ("`);
      else checkedDepStrip++;
    }
    if (html.includes("data-gametip")) gameTipCards.push(sk.id);
    // 6. groups (spec 2026-10-29): gear, then conditions / modes (no key, insertion order), then the skill groups, each ascending by internal
    //    skill ID; a heading right before each group's first row when the rows span two or more groups, none otherwise
    {
      const GROUPS = ["gear", "cond", "dmg", "time", "range", "info"];
      const ent = [...strip.matchAll(/<div class="sk-dep-item" data-dep-order="(\d*)" title="[^"]*" data-dep-group="([a-z]+)"/g)].map(m => ({ k: m[1] === "" ? null : +m[1], g: GROUPS.indexOf(m[2]), name: m[2] }));
      const heads = [...strip.matchAll(/<p class="sk-dep-group-h" data-dep-group="([a-z]+)">/g)].map(m => m[1]);
      const distinct = [...new Set(ent.map(e => e.name))];
      const show = () => ent.map(e => e.name + ":" + (e.k === null ? "-" : e.k)).join(", ");
      let why = "";
      if (ent.length !== items) why = `${ent.length} of ${items} strip items carry data-dep-order and data-dep-group`;
      else if (ent.some(e => e.g < 0)) why = `unknown group in ${show()}`;
      else if (ent.some(e => (e.g < 2) !== (e.k === null))) why = `group and key disagree: ${show()}`;
      else if (ent.some((e, i) => i > 0 && (e.g < ent[i - 1].g || (e.g === ent[i - 1].g && e.g >= 2 && e.k < ent[i - 1].k)))) why = `rows out of group / skill ID order: ${show()}`;
      else if (heads.join() !== (distinct.length > 1 ? distinct : []).join()) why = `headings ${heads.join("|") || "(none)"} for groups ${distinct.join("|")}`;
      else if (heads.length) { let cur = null; for (const t of strip.matchAll(/<p class="sk-dep-group-h" data-dep-group="([a-z]+)">|<div class="sk-dep-item" data-dep-order="\d*" title="[^"]*" data-dep-group="([a-z]+)"/g)) { if (t[1]) cur = t[1]; else if (t[2] !== cur) { why = `a ${t[2]} row is not under its heading`; break; } } }
      if (why) { console.error(`[DEP ORDER ERROR] ${sk.id}: ${why}`); errorCount++; } else checkedDepStrip++;
    }
  }
  // 7. in-game Thai tooltip (user 2026-10-27): the button shows on every card with a BB tooltip (603 on 2026-10-27), and Shadow Fist at
  //    level 4 shows its own level-4 line
  if (gameTipCards.length < 600) fail(`only ${gameTipCards.length} cards show the in-game tooltip button (คำอธิบายในเกม), expected 600+`); else checkedDepStrip++;
  { const sf = SKILLS.find(s => s.id === "panda_shadowFist"); sandbox._skillRanks[sf.id] = 4; sandbox._selectSkill(sf); const h = sandbox._getRenderedHeroHtml();
    const gt = (() => { const m = h.match(/data-gt="([^"]+)"/); try { return m ? JSON.parse(decodeURIComponent(m[1])) : null; } catch (e) { return null; } })();
    if (!gt || gt.t !== "เพิ่มการโจมตีซ้อนอีกหนึ่งครั้ง ให้กับการโจมตีปกติและท่าสาย sage ของแพนด้า (12dmg)" || gt.n !== "ShadowFist4" || gt.y !== "Passive") fail("Shadow Fist level 4 does not draw its in-game tooltip (ShadowFist4, Passive, the (12dmg) line): " + JSON.stringify(gt)); else checkedDepStrip++; }
  // ... and a Reborn-only skill shows Reborn's own line on its tab, its modal head saying it comes from Reborn's code
  { const vs = SKILLS.find(s => s.id === "bat_vampiricSurge"); sandbox._setServer("reborn"); sandbox._skillRanks[vs.id] = 1; sandbox._selectSkill(vs); sandbox._setServer("reborn"); sandbox._selectSkill(vs); const h = sandbox._getRenderedHeroHtml(); sandbox._setServer("og");
    const gt = (() => { const m = h.match(/data-gt="([^"]+)"/); try { return m ? JSON.parse(decodeURIComponent(m[1])) : null; } catch (e) { return null; } })();
    // the text of build 2026.10.27.1936-bible3 (Reborn1027:BatSkill_thai.cs; the 2026-10-25 line read "ชาร์จ +3% ATK ตีปกติมีโอกาส 12% ดูดเลือด…")
    if (!gt || !String(gt.t).startsWith("LifeDrain ดูดเพิ่ม 3% ATK ต่อวินาที และทุกวินาทีที่ดูดมีโอกาสติด effect ผนึกของไอเท็ม") || gt.n !== "Vampiric Surge" || !h.includes('<div class="sk-gt-src">ข้อความจากโค้ดเกม Reborn อัปเดตล่าสุด (27 ต.ค. 2026)') || h.includes("ข้อความจากเกม BB")) fail("Vampiric Surge (Reborn) does not draw Reborn's own in-game tooltip (build 2026.10.27.1936-bible3) under a Reborn source line: " + JSON.stringify(gt && gt.t)); else checkedDepStrip++; }
  // ... and on BB / ToT / TTO the head says the text is BB's from before the shutdown, never "<skill> • TTO" (user 2026-10-27: that read as TTO's own tooltip),
  //     unless TTO's own text (ttoTip) is drawn: then its source line instead (Landmine on TTO since 2026-11-03; King Kaiser keeps a TTO tab with no ttoTip)
  { const head = (id, srv) => { const sk = SKILLS.find(s => s.id === id); sandbox._setServer(srv); sandbox._selectSkill(sk); sandbox._setServer(srv); sandbox._selectSkill(sk); return sandbox._getRenderedHeroHtml(); };
    const bbHead = (name) => '<div class="sk-server-popup-subtitle">' + name + '</div><div class="sk-gt-src">ข้อความจากเกม BB ก่อนปิดเซิร์ฟเวอร์</div>', bad = [];
    for (const srv of ["og", "tot"]) { const h = head("mole_mine", srv); if (!h.includes(bbHead("Landmine")) || h.includes("ข้อความจากเกมต้นฉบับ")) bad.push("Landmine on " + srv); }
    { const h = head("mole_mine", "tto"); if (!h.includes('<div class="sk-gt-src">ข้อความจากโค้ดเกม TTO อัปเดตล่าสุด') || h.includes("ข้อความจากเกม BB")) bad.push("Landmine on tto (TTO's own text)"); }
    { const h = head("mole_kingKaiser", "tto"); if (!h.includes(bbHead("King Kaiser")) || h.includes("ข้อความจากเกมต้นฉบับ")) bad.push("King Kaiser on tto"); }
    sandbox._setServer("og");
    if (bad.length) fail(`${bad.join(", ")}: the in-game tooltip head must read the skill over "ข้อความจากเกม BB ก่อนปิดเซิร์ฟเวอร์" (or, with a ttoTip on TTO, TTO's source line)`); else checkedDepStrip++; }
  // ... and the modal (user 2026-10-27): icon H and the note icons open one modal built from <template class="sk-gametip-tpl">, which holds
  //     every note of the card; no note renders anywhere else on the card (the desc never grows), and H comes first in the note group
  { const NOTE_SPANS = ['<span class="sk-tooltip-note">', '<span class="sk-bb-bug">', '<span class="sk-unintended">'];
    const parts = (h) => { const a = h.indexOf('<template class="sk-gametip-tpl">'), b = a < 0 ? -1 : h.indexOf("</template>", a); return a < 0 || b < 0 ? null : { tpl: h.slice(a, b), out: h.slice(0, a) + h.slice(b) }; };
    let modalCards = 0;
    for (const sk of SKILLS) {
      if (!(sk.tooltipNote || sk.bbBug || sk.bbBugSee || sk.unintended)) continue;
      let held = false, bad = "";
      for (let r = 1; r <= (sk.maxRank || 1) && !bad; r++) {   // a rank-gated note (Penguin Ice Block) renders at some ranks only
        sandbox._skillRanks[sk.id] = r; sandbox._selectSkill(sk); const p = parts(sandbox._getRenderedHeroHtml());
        if (!p) { bad = `rank ${r}: has a note but no in-game tooltip modal template (sk-gametip-tpl)`; break; }
        const stray = NOTE_SPANS.filter(t => p.out.includes(t));
        if (stray.length) bad = `rank ${r}: a note renders outside the in-game tooltip modal (${stray.join(" ")})`;
        held = held || NOTE_SPANS.some(t => p.tpl.includes(t));
      }
      if (bad) fail(`${sk.id} ${bad}`); else if (!held) fail(`${sk.id}: the in-game tooltip modal holds none of the card's notes at any rank`); else modalCards++;
    }
    const dfh = SKILLS.find(s => s.id === "panda_drunkenFist"); sandbox._skillRanks[dfh.id] = 2; sandbox._selectSkill(dfh); const h = sandbox._getRenderedHeroHtml();
    const g = h.indexOf('<div class="sk-hero-sub sk-note-chips">'), hi = h.indexOf("data-gametip", g), ti = h.indexOf("sk-note-tip", g), bi = h.indexOf("sk-note-bug", g);
    if (g < 0 || !(hi > g && hi < ti && ti < bi)) fail("Drunken Fist: the note group is not [H] [tip] [bug] in the head line");
    else if (h.includes("sk-note-panel") || h.includes("data-gametip aria-pressed")) fail("Drunken Fist: an old fold-out note panel or pinned hover box is back");
    // they open one modal, so they hover as one (user 2026-10-27): all three inside one .sk-note-group that ends where the template starts,
    // the group lifts and brightens as a whole, no icon lifts on its own, and a click on the group (a gap) opens the modal
    { const gs = h.indexOf('<span class="sk-note-group">', g), tp = h.indexOf('<template class="sk-gametip-tpl">', g);
      if (gs !== g + '<div class="sk-hero-sub sk-note-chips">'.length || !(tp > bi) || !h.slice(gs, tp).endsWith("</button></span>") || !(hi > gs && bi < tp)) fail("Drunken Fist: H and the note icons are not all in one .sk-note-group before the modal template");
      else if (!/\.sk-note-group:hover, \.sk-note-group:has\(:focus-visible\)\{ transform:translateY\(-1px\); \}/.test(html) || /\.sk-gametip-btn:hover|\.sk-note-chip:hover[^{]*\{[^}]*translateY/.test(html) || !html.includes('closest("[data-gametip], .sk-note-chip, .sk-note-group")')) fail("Drunken Fist: the note group's shared hover (one lift for the group, none per icon) or its group click is missing");
      else checkedDepStrip++; }
    // a bbBugSee pointer follows its target card on the shown server (user 2026-10-28): Double Cast points at Parallel Shift's bug on BB,
    // and shows no pointer on Reborn, whose Parallel Shift tab clears it
    { const dc = SKILLS.find(s => s.id === "penguin_doubleCast"), at = (srv) => { sandbox._setServer(srv); sandbox._selectSkill(dc); return sandbox._getRenderedHeroHtml().includes('<span class="sk-bb-bug">'); };
      const og = at("og"), rbOn = at("reborn"); sandbox._setServer("og");
      if (!og || rbOn) fail(`Double Cast bbBugSee pointer: BB ${og ? "shown" : "missing"}, Reborn ${rbOn ? "shown (Parallel Shift's Reborn tab clears the bug)" : "hidden"}`); else checkedDepStrip++; }
    const mt = SKILLS.find(s => s.id === "mole_moleTank"); sandbox._selectSkill(mt); const hm = sandbox._getRenderedHeroHtml(), pm = parts(hm);
    if (!pm || pm.tpl.includes("<canvas") || !pm.tpl.includes(">หมายเหตุ</div>") || hm.includes("data-gametip")) fail("Mole Tank (a note, no game tooltip): expected a notes-only modal titled หมายเหตุ and no H button");
    // long descriptions (user 2026-10-27, Reborn bible3: 452 of 967 texts overflow the paper's box): the paper keeps the game's 300 px height
    // and the description scrolls inside its 160 px box at the game's font size (wheel, drag, keys), so the modal never grows off screen
    if (!/const GT_DESC_Y = 124, GT_DESC_H = 160;/.test(html) || !/if \(cv\.height !== 300\) cv\.height = 300;/.test(html) || /cv\.height = h;/.test(html)
      || !/gtText\(ctx, d\.t \|\| "", "GMO24", GT_INK, 35, GT_DESC_Y - cv\._gtScroll, 200, GT_DESC_H, \{ wrap: true \}\)/.test(html)
      || !/function gtWireScroll\(cv\)\{[\s\S]{0,1600}"wheel"[\s\S]{0,900}"pointermove"[\s\S]{0,700}"keydown"/.test(html)) fail("in-game tooltip: the paper must stay 256 x 300 with the description scrolling inside its box (GT_DESC_H, gtWireScroll: wheel, drag, keys)");
    else checkedDepStrip++;
    // bigger windows (user 2026-10-27): the modal lives outside the scaled stage, so fitGameTipModal zooms it by the page's own scale
    // (stageScaleNow), capped to the window; it runs on open, after every fitStageToScreen and when a late image redraws the paper
    if (!/function fitGameTipModal\(\)\{[\s\S]{0,700}Math\.min\(stageScaleNow, \(window\.innerWidth - 48\) \/ w, \(window\.innerHeight - 48\) \/ h\)[\s\S]{0,120}pop\.style\.zoom = z\.toFixed\(3\)/.test(html)
      || !html.includes("  stageScaleNow = scale;") || (html.match(/fitGameTipModal\(\);/g) || []).length < 3) fail("in-game tooltip modal: the page-scale zoom on bigger windows (fitGameTipModal, stageScaleNow) is missing or no longer called on open / refit / image load");
    // 200+ until 2026-10-27, when Reborn build bible3 fixed the tooltips of 52 Reborn-only cards and their notes were removed (175 left)
    if (modalCards < 170) fail(`only ${modalCards} cards keep their notes in the in-game tooltip modal, expected 170+`); else checkedDepStrip += modalCards;
    console.log(`Verified the in-game tooltip modal: ${modalCards} cards keep every note inside it, H first in the note group.`); }
  // ... and two fixes from the 2026-10-27 tooltip scan: Doom's level never drops below the cast rank (Bat.cs:29416: at rank 2 the Doom Stack
  //     slider is raised to 2 and the card shows 450), and Ground Lock's Second Stone hit has KO 10 (Monkey.cs:31096)
  { const doom = SKILLS.find(s => s.id === "bat_doom"); sandbox._skillRanks[doom.id] = 2; sandbox._depRanks.doomStack = 1; sandbox._selectSkill(doom);
    if (sandbox._depRanks.doomStack !== 2 || doom.dmg(2, 1) !== "450" || doom.status.sLv(2, 1) !== 2) fail(`Doom rank 2 with the stack at 1: stack ${sandbox._depRanks.doomStack}, dmg ${doom.dmg(2, 1)}, status ${doom.status.sLv(2, 1)} (expected 2 / 450 / 2)`); else checkedDepStrip++;
    sandbox._skillRanks[doom.id] = 1; sandbox._depRanks.doomStack = 1;
    const gl = SKILLS.find(s => s.id === "monkey_groundLock"), ss = [gl.dmgGroups[1], gl.servers.tot.dmgGroups[1]];
    if (ss.some(g => !g || g.ko !== "10" || !/^Second Stone/.test(g.label))) fail("Ground Lock: the Second Stone hit lost its KO 10 (base or ToT)"); else checkedDepStrip++; }
  // 8. a server desc (servers.tto / tot .desc) must differ from the base desc at some rank. ttoDesc() swaps a phrase of the
  //    base text; if that phrase is reworded later the swap silently does nothing and the server card shows stale values.
  {
    //    A server change may only show while a dep is on (ToT Intense Fire % on Phoenix - Fireball), so dep ranks 0-3 count too.
    const txt = (d, r, dr) => typeof d === "function" ? d(r, dr) : d;
    for (const sk of SKILLS) if (sk.servers) for (const srv in sk.servers) {
      const d = sk.servers[srv].desc; if (!d) continue;
      let differs = false;
      for (let r = 1; r <= (sk.maxRank || 1) && !differs; r++) for (let dr = 0; dr <= 3 && !differs; dr++) { try { differs = txt(d, r, dr) !== txt(sk.desc, r, dr); } catch (e) { differs = true; } }
      if (!differs) { console.error(`[SERVER DESC ERROR] ${sk.id}: servers.${srv}.desc is identical to the base desc at every rank (a ttoDesc phrase swap no longer matches?)`); errorCount++; }
      else checkedDepStrip++;
    }
  }
  // 7. every card except the "sup_" support skills and mount items (mount:true, no skill number) has an internal skill ID
  //    (new cards need an entry in SKILL_INTERNAL_ID)
  {
    const table = vm.runInContext("SKILL_INTERNAL_ID", sandbox);
    const missing = SKILLS.filter(s => table[s.id] === undefined && !String(s.icon || "").startsWith("sup_") && !s.mount && !s.soon).map(s => s.id);
    if (missing.length) { console.error(`[DEP ORDER ERROR] cards with no SKILL_INTERNAL_ID entry: ${missing.join(", ")}`); errorCount++; } else checkedDepStrip++;
  }
  const byId = (id) => SKILLS.find(s => s.id === id);
  const stripOf = (id, server) => { if (server) sandbox._setServer(server); const sk = byId(id); sandbox._skillRanks[sk.id] = sk.maxRank || 1; sandbox._selectSkill(sk); const h = splitStrip(sandbox._getRenderedHeroHtml()).strip; sandbox._setServer("og"); return h; };
  const itemOf = (strip, depId) => { const i = strip.indexOf(`data-dep-id="${depId}"`); if (i < 0) return ""; const e = strip.indexOf('<div class="sk-dep-item"', i); return strip.slice(i, e < 0 ? undefined : e); };
  // 4. rank-cycle dep keeps its min/max attributes; toggle keeps on/off attributes
  const mb = stripOf("rabbit_miracleBlend");
  if (!/data-dep-id="alchemistLab" data-dep-min-rank="0" data-dep-max-rank="4"/.test(mb)) fail("rabbit_miracleBlend: Alchemist Lab strip button lost its rank-cycle attributes"); else checkedDepStrip++;
  const fd = stripOf("cat_flyingDagger");
  if (!/data-dep-id="threeKnives" data-dep-toggle-off="0" data-dep-toggle-on="1"/.test(fd)) fail("cat_flyingDagger: Three Knives strip button lost its toggle attributes"); else checkedDepStrip++;
  // 5. spot checks
  const dis = itemOf(stripOf("cat_disarm"), "openWound");
  if (!dis.includes(">DMG<") || !dis.includes(">DUR<")) fail("cat_disarm: Open Wound item must carry DMG and DUR tags"); else checkedDepStrip++;
  const mbDrop = itemOf(mb, "miracleDrop");
  if (!mbDrop.includes(">CHANCE<")) fail("rabbit_miracleBlend: Miracle Drop item must carry the CHANCE tag"); else checkedDepStrip++;
  if (!stripOf("cat_reverseThrust", "og").includes('data-dep-id="catPower"')) fail("cat_reverseThrust on og: Cat Power item missing"); else checkedDepStrip++;
  if (stripOf("cat_reverseThrust", "tto").includes('data-dep-id="catPower"')) fail("cat_reverseThrust on tto: Cat Power item must be absent"); else checkedDepStrip++;
  // 5b. groups and name links (spec 2026-10-29)
  const headsOf = (strip) => [...strip.matchAll(/<p class="sk-dep-group-h" data-dep-group="[a-z]+">([^<]*)<\/p>/g)].map(m => m[1]).join("|");
  const groupOf = (strip, depId) => { const i = strip.indexOf(`data-dep-id="${depId}"`); if (i < 0) return ""; const m = /data-dep-group="([a-z]+)"/.exec(strip.slice(strip.lastIndexOf('<div class="sk-dep-item"', i), i)); return m ? m[1] : ""; };
  const bn = stripOf("bison_nAttack");
  if (headsOf(bn) !== "อุปกรณ์|เงื่อนไข / โหมด|ดาเมจ") fail(`bison_nAttack: headings "${headsOf(bn)}", expected อุปกรณ์|เงื่อนไข / โหมด|ดาเมจ`); else checkedDepStrip++;
  if (!itemOf(bn, "bruteStrength").includes('class="sk-dep-link" data-skill-id="bison_bruteStrength"')) fail("bison_nAttack: Brute Strength's name must open bison_bruteStrength"); else checkedDepStrip++;
  const fbs = stripOf("monkey_fireBall");
  if (groupOf(fbs, "rapidFire") !== "time" || groupOf(fbs, "instantCast") !== "time") fail(`monkey_fireBall: Rapid Fire / Instant Cast in groups "${groupOf(fbs, "rapidFire")}" / "${groupOf(fbs, "instantCast")}", expected time`); else checkedDepStrip++;
  const rbh = headsOf(stripOf("rabbit_nAttack"));
  if (rbh !== "อุปกรณ์|ดาเมจ") fail(`rabbit_nAttack: headings "${rbh}", expected อุปกรณ์|ดาเมจ`); else checkedDepStrip++;
  if (!itemOf(stripOf("chameleon_leftStride"), "chmTargetPoison").includes('data-skill-id="chameleon_poisonArrow"')) fail("chameleon_leftStride: the target poison condition row must link chameleon_poisonArrow"); else checkedDepStrip++;
  // 5c. the side panel's related lists (spec 2026-10-29): only what the desc does not link; desktop also drops a skill toggle row's card
  const heroOf = (id, server = "og") => { const sk = byId(id); sandbox._skillRanks[sk.id] = sk.maxRank || 1; sandbox._setServer(server); sandbox._selectSkill(sk); sandbox._setServer(server); sandbox._selectSkill(sk); const h = sandbox._getRenderedHeroHtml(); sandbox._setServer("og"); return h; };
  const asideOf = (h) => { const i = h.indexOf('<aside class="sk-side"'); return i < 0 ? "" : h.slice(i, h.indexOf("</aside>", i)); };
  const relOf = (s) => [...String(s).matchAll(/class="sk-compat-item[^"]*" data-skill-id="([^"]+)"/g)].map(m => m[1]).join(",");
  const phoneOf = (h) => { const i = h.indexOf("sk-rel-phone"); return i < 0 ? "" : h.slice(i); };
  { const h = heroOf("rabbit_rapidTrance"); if (h.includes('<aside class="sk-side"') || h.includes("sk-rel-phone")) fail("rabbit_rapidTrance: its desc links all its related skills and it has no toggles, so no side panel and no phone list"); else checkedDepStrip++; }
  { const hb = heroOf("bat_dreamDazzle"), ht = heroOf("bat_dreamDazzle", "tto");
    if (!itemOf(hb, "shatteringDream").includes('data-skill-id="bat_shatteringDream"') || relOf(asideOf(hb).slice(asideOf(hb).indexOf("sk-rel"))).includes("bat_shatteringDream")) fail("bat_dreamDazzle (BB): Shattering Dream must be a toggle row with its name link, not a related row"); else checkedDepStrip++;
    const ra = asideOf(ht); if (ht.includes('data-dep-id="shatteringDream"') || relOf(ra) !== "bat_shatteringDream") fail(`bat_dreamDazzle (TTO): no Shattering Dream toggle, and it is the one related row (got "${relOf(ra)}")`); else checkedDepStrip++; }
  { const h = heroOf("chameleon_nAttack"); const d = relOf(asideOf(h)), p = relOf(phoneOf(h));
    if (d !== "chameleon_leftStride,chameleon_allSlain" || p.split(",").length !== 3) fail(`chameleon_nAttack: desktop related "${d}" (expected chameleon_leftStride,chameleon_allSlain), phone "${p}" (expected 3)`); else checkedDepStrip++; }
  { let h = heroOf("bat_blackServant"), a = asideOf(h);
    if (!a.includes('sk-rel is-fold"') || !a.includes('aria-expanded="false"><span>ทั้งหมด 12 สกิล</span>') || relOf(a).split(",").length !== 12) fail("bat_blackServant: its 12 zombies must fold into ทั้งหมด 12 สกิล, closed"); else checkedDepStrip++;
    sandbox._relOpen.add("bat_blackServant"); h = heroOf("bat_blackServant"); a = asideOf(h); sandbox._relOpen.delete("bat_blackServant");
    if (!a.includes('is-fold is-open"') || !a.includes('aria-expanded="true"')) fail("bat_blackServant: an opened related list must render open (is-open, aria-expanded true)"); else checkedDepStrip++; }
  if (!asideOf(heroOf("panda_formlessPath", "reborn")).includes("<span>ทั้งหมด 27 สกิล</span>")) fail("panda_formlessPath (Reborn): its 27 related rows must fold into ทั้งหมด 27 สกิล"); else checkedDepStrip++;
  { const h = heroOf("chameleon_bugSlayer"), d = relOf(asideOf(h).slice(asideOf(h).indexOf("sk-rel")));
    if (!itemOf(h, "slayerRaceMatch").includes('class="sk-dep-link" data-skill-id="chameleon_markOfSlayer"') || d !== "chameleon_markOfSlayer,chameleon_allSlain") fail(`chameleon_bugSlayer: the race condition links Mark of Slayer without covering it (related "${d}", expected chameleon_markOfSlayer,chameleon_allSlain)`); else checkedDepStrip++; }
  // 6. outside renderHero (no sink) a helper still returns its button
  const loose = sandbox._renderDmgToggle({ id: "zzLoose", label: "Loose", icon: "cat_openWound5", minRank: 0, maxRank: 1 });
  if (!loose.includes('data-dep-id="zzLoose"')) fail("renderDmgToggle with no sink must return the button HTML"); else checkedDepStrip++;
}
console.log(`Verified ${checkedDepStrip} dependency strip checks.`);

// Desc lines revealed by their toggle (user 2026-10-28, hideOffDepLines): a "**<Name>:**" line about a toggle on the card shows only
// while that toggle is on, a view (Raw Strength) follows its own on state, and the card data keeps every line (search, tooltips).
let checkedDepLines = 0;
{
  const fail = (msg) => { console.error(`[DEP LINE ERROR] ${msg}`); errorCount++; };
  const R = sandbox._depRanks, keep = { ...R };
  const heroAt = (id, ranks) => {
    Object.assign(R, ranks);
    const sk = SKILLS.find(s => s.id === id);
    sandbox._setServer("og"); sandbox._skillRanks[id] = sk.maxRank || 1; sandbox._selectSkill(sk);
    return sandbox._getRenderedHeroHtml();
  };
  const has = (h, name) => h.includes(name + ":");
  let h = heroAt("bat_cAttack", { darkIntention: 0 });
  if (has(h, "Dark Intention")) fail("bat_cAttack: the Dark Intention line shows while its toggle is off"); else checkedDepLines++;
  h = heroAt("bat_cAttack", { darkIntention: 1 });
  if (!has(h, "Dark Intention")) fail("bat_cAttack: the Dark Intention line is missing while its toggle is on"); else checkedDepLines++;
  h = heroAt("bison_nAttack", { bruteStrength: 0 });
  if (has(h, "Brute Strength") || has(h, "Raw Strength")) fail("bison_nAttack with Brute Strength off: its Brute Strength and Raw Strength lines must be hidden"); else checkedDepLines++;
  h = heroAt("bison_nAttack", { bruteStrength: 3 });
  if (!has(h, "Brute Strength") || has(h, "Raw Strength")) fail("bison_nAttack at Brute Strength 3: expected the Brute Strength line and no Raw Strength line (a view is on above its minRank)"); else checkedDepLines++;
  h = heroAt("bison_nAttack", { bruteStrength: 5 });
  if (!has(h, "Brute Strength") || !has(h, "Raw Strength")) fail("bison_nAttack at Brute Strength 5: expected both lines"); else checkedDepLines++;
  h = heroAt("wolf_nAttack", { wolfFeralInstinct: 0 });
  if (has(h, "Feral Instinct") || has(h, "Wild Heart")) fail("wolf_nAttack with Feral Instinct / Wild Heart off: both lines must be hidden (matched by icon)"); else checkedDepLines++;
  h = heroAt("wolf_nAttack", { wolfFeralInstinct: 3 });
  if (!has(h, "Feral Instinct") || has(h, "Wild Heart")) fail("wolf_nAttack at 3: expected Feral Instinct and no Wild Heart (a merged toggle shows Wild Heart from rank 5)"); else checkedDepLines++;
  h = heroAt("wolf_nAttack", { wolfFeralInstinct: 5 });
  if (!has(h, "Feral Instinct") || !has(h, "Wild Heart")) fail("wolf_nAttack at 5: expected both lines"); else checkedDepLines++;
  h = heroAt("bison_nAttack", { bisonGearWeapon: 0 });
  if (has(h, "G. Marshal / G. Champion Axe")) fail("bison_nAttack with Crit Axe off: the gear line must be hidden (same icon as the toggle)"); else checkedDepLines++;
  h = heroAt("bison_nAttack", { bisonGearWeapon: 1 });
  if (!has(h, "G. Marshal / G. Champion Axe")) fail("bison_nAttack with Crit Axe at G. Marshal: the gear line must show (every gear tier follows its toggle)"); else checkedDepLines++;
  if (!has(h, "Berserker Rush")) fail("bison_nAttack: the Berserker Rush line has no toggle on the card and must always show"); else checkedDepLines++;
  const bc = SKILLS.find(s => s.id === "bat_cAttack"), bcText = String(typeof bc.desc === "function" ? bc.desc(1, 0) : bc.desc);
  if (!bcText.includes("**Dark Intention:**")) fail("bat_cAttack: the card data must keep the Dark Intention line (only the skill page hides it)"); else checkedDepLines++;
  for (const k of Object.keys(R)) if (!(k in keep)) delete R[k];
  Object.assign(R, keep);
  sandbox._setServer("og");
}
console.log(`Verified ${checkedDepLines} toggle-revealed desc line checks.`);

// Toggle-only lines and the second cast toggle (open-decision pass, user 2026-10-28). A line claimed by a dep with lineNeedsToggle (Cat Power)
// hides on a card that does not draw that dep (TTO Cat skills outside Class A), whatever its rank; castDep2 (Instant Cast / Auto Instant) is a
// second cast toggle after castDep: cast 0 while on, castDep (Rapid Fire on Fireball) unchanged while off. Until the class pass puts the line /
// the toggle on the real cards, a test copy of the card carries it (the page data is never changed here).
let checkedToggleOnly = 0;
{
  const fail = (tag, msg) => { console.error(`[${tag} ERROR] ${msg}`); errorCount++; };
  const R = sandbox._depRanks, keep = { ...R }, get = (name) => vm.runInContext(name, sandbox);
  const hero = (sk, srv, rank, ranks) => { Object.assign(R, ranks); sandbox._setServer(srv); sandbox._skillRanks[sk.id] = rank; sandbox._selectSkill(sk); return sandbox._getRenderedHeroHtml(); };
  const has = (h, name) => h.includes(name + ":");
  const withLine = (card, line) => {   // a copy whose desc ends with the line on every server
    const wrap = (d) => typeof d === "function" ? (...a) => String(d(...a)) + "<br>" + line : String(d) + "<br>" + line;
    const servers = {};
    for (const [k, o] of Object.entries(card.servers || {})) servers[k] = o && o.desc !== undefined ? { ...o, desc: wrap(o.desc) } : o;
    return { ...card, desc: wrap(card.desc), servers };
  };
  const power = get("CAT_POWER_DEP");
  if (!power.lineNeedsToggle || !get("LINE_NEEDS_TOGGLE_DEPS").includes(power)) fail("DEP LINE", "CAT_POWER_DEP must carry lineNeedsToggle and be listed in LINE_NEEDS_TOGGLE_DEPS"); else checkedToggleOnly++;
  if (get("LINE_NEEDS_TOGGLE_DEPS").some(d => !d.lineNeedsToggle)) fail("DEP LINE", "every dep in LINE_NEEDS_TOGGLE_DEPS needs lineNeedsToggle: true"); else checkedToggleOnly++;
  const rt = SKILLS.find(s => s.id === "cat_reverseThrust"), rtLine = withLine(rt, "**Power Seven:** test line");
  for (const [card, what] of [[rt, "the card"], [rtLine, "a test copy with a Power Seven line"]]) {
    if (has(hero(card, "tto", 2, { catPower: 4 }), "Power Seven")) fail("DEP LINE", `cat_reverseThrust on TTO (${what}): a Power Seven line shows at Power 4 although the card has no Power toggle there (lineNeedsToggle)`); else checkedToggleOnly++;
  }
  if (!has(hero(rtLine, "og", 2, { catPower: 4 }), "Power Seven")) fail("DEP LINE", "cat_reverseThrust on BB (test copy): the Power Seven line must show while the Power toggle is on"); else checkedToggleOnly++;
  if (has(hero(rtLine, "og", 2, { catPower: 0 }), "Power Seven")) fail("DEP LINE", "cat_reverseThrust on BB (test copy): the Power Seven line must hide while the Power toggle is off"); else checkedToggleOnly++;

  // the two Monkey cast toggles: label and icon of their card, 0-1, cast 0 while on
  for (const [name, cardId] of [["MONKEY_INSTANT_CAST_DEP", "monkey_instantCast"], ["MONKEY_AUTO_INSTANT_CAST_DEP", "monkey_autoInstant"]]) {
    const d = get(name), c = SKILLS.find(s => s.id === cardId);
    if (!c || d.label !== c.name || d.icon !== c.icon || d.minRank !== 0 || d.maxRank !== 1 || d.kind !== "replace" || d.replaceValue !== 0) fail("CAST TOGGLE", `${name}: expected label and icon of ${cardId}, ranks 0-1, kind replace with replaceValue 0`); else checkedToggleOnly++;
  }
  // castDep2 goes through depRawValue only, so a post kind would be ignored
  SKILLS.forEach(sk => (sk.soon ? [] : sandbox._getAvailableServers(sk)).forEach(srv => {
    const d = sandbox._getActiveSkill(sk, srv).castDep2;
    if (d && (/^post/.test(d.kind || "") || d.multipliers || d.mulFor)) fail("CAST TOGGLE", `${sk.id} / ${srv}: castDep2 ${d.id} must be a raw-value kind (replace, perRank or addFor), the cast chip runs no post step for it`);
  }));
  const castOf = (h) => {
    const i = h.indexOf("sk-stat sk-stat-cast"); if (i < 0) return null;
    const t = h.slice(i, i + 3000), v = /<div class="sk-stat-value[^"]*">([\s\S]*?)<\/div>/.exec(t), b = /<p class="sk-stat-base">([^<]*)/.exec(t);
    return { value: v ? v[1].replace(/<[^>]*>/g, "").trim() : "", base: b ? b[1] : "" };
  };
  const instant = get("MONKEY_INSTANT_CAST_DEP"), fb = SKILLS.find(s => s.id === "monkey_fireBall");
  const fb2 = fb.castDep2 ? fb : { ...fb, castDep2: instant };
  let c = castOf(hero(fb, "og", 4, { rapidFire: 3, instantCast: 0 }));
  if (!c || !c.base.startsWith("base 5s")) fail("CAST TOGGLE", `monkey_fireBall rank 4: Rapid Fire 3 must leave base 5s (8 - 3) on the cast chip, got '${c && c.base}'`); else checkedToggleOnly++;
  let h = hero(fb2, "og", 4, { rapidFire: 3, instantCast: 0 }); c = castOf(h);
  if (!c || !c.base.startsWith("base 5s") || !h.includes('data-dep-id="rapidFire"') || !h.includes('data-dep-id="instantCast"')) fail("CAST TOGGLE", `monkey_fireBall with Instant Cast off: expected base 5s (Rapid Fire 3) and both cast toggles in the strip, got '${c && c.base}'`); else checkedToggleOnly++;
  if (![...sandbox._getUsedPlayerStatKeys(fb2)].includes("int")) fail("CAST TOGGLE", "monkey_fireBall with Instant Cast off: INT must glow (the cast bar reads it)"); else checkedToggleOnly++;
  h = hero(fb2, "og", 4, { rapidFire: 3, instantCast: 1 }); c = castOf(h);
  if (!c || !c.base.startsWith("base 0s") || c.value !== "ไร้หลอด") fail("CAST TOGGLE", `monkey_fireBall with Instant Cast on: expected cast 0 (ไร้หลอด, base 0s), got '${c && c.value}' / '${c && c.base}'`); else checkedToggleOnly++;
  if ([...sandbox._getUsedPlayerStatKeys(fb2)].includes("int")) fail("CAST TOGGLE", "monkey_fireBall with Instant Cast on: INT must not glow (no cast bar)"); else checkedToggleOnly++;
  for (const k of Object.keys(R)) if (!(k in keep)) delete R[k];
  Object.assign(R, keep);
  sandbox._setServer("og");
}
console.log(`Verified ${checkedToggleOnly} toggle-only line and second cast toggle checks.`);

// Chameleon attack simulator (mountChameleonSim): gear per server, crit totals, server popups, per-server gear memory.
// BB follows Chameleon_nAttack.cs:517-668 (G.Marshal Bow +4, Mantis R set 5/4/3); ToT and TTO are the user-reported fix
// (Marshal 5/4/3, Champion 7/6/5, no Mantis). See chameleon-skill-reference.md, Server Balance Variations.
let checkedChmSim = 0;
{
  const fail = (msg) => { console.error(`[CHM SIM ERROR] ${msg}`); errorCount++; };
  const ok = (cond, msg) => { if (cond) checkedChmSim++; else fail(msg); };
  const run = (code) => vm.runInContext(code, sandbox);
  // crit totals from the item tables
  const total = (srv, ids) => run(`[${ids.map(([list, id]) => `chmItemCrit(${list}.find(x => x.id === "${id}"), "${srv}")`).join(",")}].reduce((a, b) => a + b, 0)`);
  ok(total("og", [["CHM_WEAPONS", "mantisBow"], ["CHM_HELMETS", "mantisHat"], ["CHM_ARMORS", "mantisSuit"]]) === 12, "BB Mantis R set should total 12");
  ok(total("og", [["CHM_WEAPONS", "marshalBow"]]) === 4, "BB G.Marshal Bow should be 4");
  ok(total("tot", [["CHM_WEAPONS", "marshalBow"], ["CHM_HELMETS", "marshalHelmet"], ["CHM_ARMORS", "marshalArmor"]]) === 12, "ToT Marshal set should total 12");
  ok(total("tot", [["CHM_WEAPONS", "championBow"], ["CHM_HELMETS", "championHelmet"], ["CHM_ARMORS", "championArmor"]]) === 18, "ToT Champion set should total 18");
  ok(total("tot", [["CHM_WEAPONS", "mantisBow"]]) === 0, "Mantis gives no crit on ToT");
  ok(total("tto", [["CHM_WEAPONS", "marshalBow"], ["CHM_HELMETS", "marshalHelmet"], ["CHM_ARMORS", "marshalArmor"]]) === 12, "TTO Marshal set should total 12 (fixed like ToT, 2026-10-26)");
  ok(total("tto", [["CHM_WEAPONS", "championBow"], ["CHM_HELMETS", "championHelmet"], ["CHM_ARMORS", "championArmor"]]) === 18, "TTO Champion set should total 18");
  ok(total("tto", [["CHM_WEAPONS", "mantisBow"], ["CHM_HELMETS", "mantisHat"], ["CHM_ARMORS", "mantisSuit"]]) === 0, "Mantis gives no crit on TTO");
  // mount with recording stubs
  const reg = new Map(), popups = [];
  const mk = () => { const e = makeEl(); e.listeners = {}; e.addEventListener = (t, fn) => { e.listeners[t] = fn; }; e.querySelectorAll = () => []; return e; };
  const root = mk(); root.querySelector = (sel) => { if (!reg.has(sel)) reg.set(sel, mk()); return reg.get(sel); };
  const doc = sandbox.document, saved = { add: doc.addEventListener, rem: doc.removeEventListener, ce: doc.createElement, body: doc.body };
  doc.addEventListener = () => {}; doc.removeEventListener = () => {}; doc.createElement = () => mk(); doc.body = { appendChild: (el) => popups.push(el) };
  try {
    run("mountChameleonSim")(root); checkedChmSim++;
    const opts = (sel) => (reg.get(sel).innerHTML.match(/value="([^"]+)"/g) || []).map(s => s.slice(7, -1));
    const click = (srv) => reg.get("#chmServerToggle").listeners.click({ target: { closest: () => ({ dataset: { server: srv } }) } });
    const pick = (sel, v) => { reg.get(sel).value = v; reg.get(sel).listeners.change(); };
    const now = () => ["#chmWepSelect", "#chmHelSelect", "#chmArmSelect"].map(s => reg.get(s).value).join("/");
    const has = (sel, ids) => ids.every(id => opts(sel).includes(id)), lacks = (sel, ids) => ids.every(id => !opts(sel).includes(id));
    ok(has("#chmWepSelect", ["marshalBow", "mantisBow"]) && lacks("#chmWepSelect", ["championBow"]), "BB weapons: Marshal + Mantis, no Champion");
    ok(has("#chmArmSelect", ["mantisSuit"]) && lacks("#chmArmSelect", ["championArmor", "marshalArmor"]), "BB armors: Mantis only");
    pick("#chmWepSelect", "mantisBow"); pick("#chmHelSelect", "mantisHat");
    const bbSet = now();
    let n = popups.length; click("tot");
    ok(has("#chmWepSelect", ["marshalBow", "championBow"]) && lacks("#chmWepSelect", ["mantisBow"]), "ToT weapons: Marshal + Champion, no Mantis");
    ok(has("#chmHelSelect", ["marshalHelmet", "championHelmet"]) && lacks("#chmHelSelect", ["mantisHat"]), "ToT helmets: Marshal + Champion");
    const pop = popups.length > n ? popups[popups.length - 1].innerHTML : "";
    ok(pop.includes("Tales of Tail (ToT)") && pop.includes("sk-tag-fix"), "ToT opens the crit-gear [Fix] popup");
    pick("#chmArmSelect", "championArmor");
    ok(reg.get("#chmArmDesc").textContent === "+6% คริ", "ToT Champion Armor desc +6% คริ");
    const totSet = now();
    n = popups.length; click("og");
    ok(popups.length === n, "BB opens no popup");
    ok(now() === bbSet, `BB gear restored after a ToT visit (${now()} vs ${bbSet})`);
    click("tot"); ok(now() === totSet, `ToT gear restored (${now()} vs ${totSet})`);
    n = popups.length; click("tto");
    ok(popups.length > n && popups[popups.length - 1].innerHTML.includes("Tailstopia Online (TTO)") && popups[popups.length - 1].innerHTML.includes("sk-tag-fix"), "TTO opens its popup with the crit-gear [Fix]");
    ok(has("#chmWepSelect", ["marshalBow", "championBow"]) && lacks("#chmWepSelect", ["mantisBow"]) && has("#chmArmSelect", ["marshalArmor", "championArmor"]) && lacks("#chmArmSelect", ["mantisSuit"]), "TTO gear: Marshal + Champion, no Mantis");
    click("og");
  } catch (e) { fail("simulator threw: " + e.message); }
  Object.assign(doc, { addEventListener: saved.add, removeEventListener: saved.rem, createElement: saved.ce, body: saved.body });
}
console.log(`Verified ${checkedChmSim} Chameleon simulator checks.`);

// Skill simulator (class-guide tool, 2026-10-12): the Rabbit grid data and the learn rules (skillSimValid) against hand-derived expectations from the game code.
let checkedRsim = 0;
{
  const fail = (msg) => { console.error(`[SKILL SIM ERROR] ${msg}`); errorCount++; };
  const ok = (cond, msg) => { if (cond) checkedRsim++; else fail(msg); };
  const SIM = vm.runInContext("SKILL_SIM", sandbox).rabbit, cellsFn = vm.runInContext("skillSimCells", sandbox), validFn = vm.runInContext("skillSimValid", sandbox), poolMax = vm.runInContext("skillSimPoolMax", sandbox), poolMaxC = vm.runInContext("skillSimPoolMaxC", sandbox);
  const cells = cellsFn(SIM);
  const valid = (ids, lv) => validFn(cells, SIM.length, new Set(ids), lv);
  const tile = vm.runInContext("TOOLS", sandbox).find(x => x.id === "class-guide");
  ok(tile && tile.title === "ไกด์อาชีพ" && !tile.badge && !/rsim-wip">/.test(html), "Class Guide tile keeps its name and has no in-development chip (removed user 2026-10-16)");
  ok(/data-cg-role="send"[^\n]*discord\.com\/users\/333828912830480386/.test(html) && /act === "export"\)\{[^\n]*showCopied\(\)/.test(html) && !/data-cg-role="sent"|el\("sent"\)/.test(html), "Editor step 6 names the maintainer (Discord jumpptty); คัดลอกโค้ดไกด์ only shows its check mark, no pop-up (user 2026-10-16)");
  ok(SIM.length === 4 && SIM.every(t => t.rows.length >= 5 && t.rows.every(r => r.length === 4)), "Rabbit has 4 trees of 4-column rows");
  const count = SIM.map(t => t.rows.flat().filter(Boolean).length).join("/");
  ok(count === "18/30/30/20", `cells per tree ${count}, want 18/30/30/20 (Basic/A/B/C)`);
  for (const id in cells) {
    const c = cells[id];
    ok(!!SKILL_ICONS[c.icon], `cell ${id} icon ${c.icon} missing`);
    ok(c.req.every(r => cells[r]), `cell ${id} requires a skill that is not in the grid`);
  }
  // Point pools: Basic+A+B = clamp(lv-1, 0, 49); C = clamp(floor((lv-50)/5), 0, 12).
  [[1, 0, 0], [10, 9, 0], [50, 49, 0], [60, 49, 2], [95, 49, 9]].forEach(([lv, m, mc]) => ok(poolMax(lv) === m && poolMaxC(lv) === mc, `pools at Lv ${lv}: ${poolMax(lv)}/${poolMaxC(lv)}, want ${m}/${mc}`));
  ok(poolMaxC(54) === 0 && poolMaxC(55) === 1, "first C point arrives at Lv 55");
  // Values read straight from RabbitSkill.getSkill (explicit setReq, checked by hand 2026-10-12): [reqLv, reqPoints].
  [[104, 4, 0], [254, 32, 21], [353, 28, 18], [243, 24, 12], [434, 75, 4], [444, 85, 6], [272, 40, 25]].forEach(([id, lv, bn]) => ok(cells[id] && cells[id].lv === lv && cells[id].bn === bn, `cell ${id} should be Lv ${lv} / ${bn} pts, got ${cells[id] && cells[id].lv}/${cells[id] && cells[id].bn}`));
  ok(cells[434].req.join() === "243,343" && cells[444].req.join() === "434", "Contract (434) needs Acidic Field I + Truce Trading I (rSkill 243343) and New Order (444) needs Contract");
  // Screenshot scenario (Lv 10, 9 points): Maim Shot I + II learned, 7 left.
  ok(valid([201, 202], 10) && !valid([201, 202, 203], 10), "Lv 10: Maim Shot I-II fine, III needs Lv 15");
  ok(!valid([202], 10) && !valid([211], 10) && valid([201, 211], 10), "ranks need the rank before them; Mix I needs 1 point already in tree A");
  ok(!valid([201], 2) && valid([201], 3), "Maim Shot I needs Lv 3");
  // Pool limit: Lv 5 gives 4 points.
  ok(valid([101, 102, 103, 104], 5) && !valid([101, 102, 103, 104, 201], 5), "Lv 5: 4 points in Basic fine, a 5th (tree A) is over the pool");
  // Learn-order check: three skills that each need 2 points before them cannot be the only skills in the tree.
  ok(!valid([203, 202, 201].filter(i => i !== 201), 20), "a tree cannot hold skills whose point requirement was never reached");
  // C needs its own level, its own pool and the named skill; no previous-rank rule.
  const b4 = [101, 102, 103, 104];
  ok(valid([404], 55) && !valid([404], 54), "Revised Skill (404) needs Lv 55");
  ok(!valid([401], 60) && valid([...b4, 401], 60) && !valid([...b4, 401, 404], 55), "Bouncing Bullet needs Long Shot IV; Lv 55 has only 1 C point");
  // Contract (434): Acidic Field I + Truce Trading I, Lv 75, 4 other C skills. Build the prerequisites by learning in id order.
  const learnTo = (set, tree, target) => { for (const id of Object.keys(cells).map(Number).filter(i => cells[i].tree === tree).sort((a, b) => a - b)) { if (set.has(target)) break; set.add(id); if (!valid(set, 95)) set.delete(id); } };
  const full = new Set(b4); learnTo(full, 1, 243); learnTo(full, 2, 343); [401, 404, 414, 424, 434].forEach(i => full.add(i));
  ok(valid(full, 95), "Contract build (Long Shot IV, A up to Acidic Field I, B up to Truce Trading I, 4 C skills + Contract) is legal at Lv 95");
  ok(!valid(full, 74), "...and not at Lv 74 (Contract needs Lv 75)");
  const noAcid = new Set(full); noAcid.delete(243); ok(!valid(noAcid, 95), "Contract without Acidic Field I is illegal");
  const noTruce = new Set(full); noTruce.delete(343); ok(!valid(noTruce, 95), "Contract without Truce Trading I is illegal");
  const noAim = new Set(full); noAim.delete(104); ok(!valid(noAim, 95), "Bouncing Bullet without Long Shot IV is illegal");
  // One-click learning (skillSimAutoLearn): everything a skill needs is learned with it, nothing is removed, impossible requests return null.
  const auto = vm.runInContext("skillSimAutoLearn", sandbox), A = (set, lv, id) => auto(cells, SIM.length, new Set(set), lv, id);
  const treeCount = (s, tr) => [...s].filter(i => cells[i].tree === tr).length;
  const life = A([], 95, 254);
  ok(life && valid(life, 95) && [251, 252, 253, 254].every(i => life.has(i)) && treeCount(life, 1) === 22, "Life Shot (254) in one click: the 3 ranks before it plus enough Tree A skills for its 21 points (22 in total)");
  ok(A([], 10, 254) === null, "Life Shot is out of reach at Lv 10 (Lv 32 and 21 points)");
  const keep = A([101, 102], 95, 244);
  ok(keep && keep.has(101) && keep.has(102) && keep.has(244) && valid(keep, 95), "one-click learning keeps what was already learned");
  // Class C is learned one skill at a time: refused while anything it needs is missing, added alone once everything is there.
  ok(A([], 95, 434) === null && A([], 95, 444) === null && A([], 95, 401) === null && A([], 54, 404) === null && A([], 55, 404) !== null && A([], 55, 404).size === 1, "Class C skills are not one-click: refused while a prerequisite is missing, learned alone when nothing is needed");
  const fullNoContract = new Set(full); fullNoContract.delete(434);
  const again = A([...fullNoContract], 95, 434);
  ok(again && again.size === full.size && validFn(cells, SIM.length, again, 95) && A([...fullNoContract], 74, 434) === null, "with everything it needs already learned, Contract is added alone (Lv 75 needed)");
  ok(A([], 4, 101) !== null && A([101], 95, 101) !== null && A([], 1, 201) === null, "a skill below the level is refused, a first rank learns alone");
  // Clicking a learned skill (skillSimDrop): that rank and every rank above it go, and a build that would break is refused by the caller's valid().
  const drop = vm.runInContext("skillSimDrop", sandbox), D = (set, id) => [...drop(new Set(set), id)].sort((a, b) => a - b).join();
  ok(D([201, 202, 203, 204], 201) === "" && D([201, 202, 203, 204], 202) === "201" && D([201, 202, 203, 204], 204) === "201,202,203", "clicking rank 1 of 4 unlearns the skill; rank 2 leaves rank 1; rank 4 leaves rank 3");
  ok(D([201], 201) === "" && D([101, 102, 201, 202], 101) === "201,202" && D([101, 102, 201, 202], 102) === "101,201,202", "a lone rank drops itself; other rows are untouched");
  ok(D([401, 404], 401) === "404", "Class C skills have no ranks: the click drops the skill");
  ok(!valid(drop(new Set([101, 102, 103, 104, 401]), 104), 95) && !valid(drop(new Set([101, 102, 103, 104, 401]), 102), 95) && valid(drop(new Set([101, 102, 103, 104]), 102), 95), "Long Shot cannot lose rank 4 while Bouncing Bullet needs it");
  // Mole (added 2026-10-12): same rules, its own grid and prerequisites, read from MoleSkill.getSkill / getSkillTree.
  const MOLE = vm.runInContext("SKILL_SIM", sandbox).mole, mcells = cellsFn(MOLE), mvalid = (ids, lv) => validFn(cells2(), 4, new Set(ids), lv);
  function cells2(){ return mcells; }
  const mcount = MOLE.map(t => t.rows.flat().filter(Boolean).length).join("/");
  ok(MOLE.length === 4 && mcount === "17/30/30/20", `Mole cells per tree ${mcount}, want 17/30/30/20 (Engineer/Bomber/Machinist/War Machine)`);
  ok(MOLE.map(t => t.name).join() === "Engineer,Bomber,Machinist,War Machine", "Mole tree names");
  for (const id in mcells) { ok(!!SKILL_ICONS[mcells[id].icon], `Mole cell ${id} icon ${mcells[id].icon} missing`); ok(mcells[id].req.every(r => mcells[r]), `Mole cell ${id} requires a skill that is not in the grid`); }
  const byLabel = (l) => +Object.keys(mcells).find(i => mcells[i].name === l);
  const factory = byLabel("War Factory"), capital = byLabel("War Capital");
  ok(mcells[factory].req.length === 2 && mcells[factory].lv === 75 && mcells[capital].req.join() === String(factory), "War Factory needs two skills from trees 2 and 3 (rSkill 243343) and War Capital needs War Factory");
  const mauto = (set, lv, id) => auto(mcells, 4, new Set(set), lv, id);
  ok(mauto([], 95, factory) === null && mauto([], 95, capital) === null, "Mole: War Factory and War Capital are never one-click (Class C)");
  // Values taken straight from MoleSkill (decoder + hand check): Extra Powder II / Heavy Built II come from an empty getSkill branch (Lv 28; the 2014 simulator and the TailsTails site say 27) and need a live check.
  const lvOf = (l) => mcells[byLabel(l)] && mcells[byLabel(l)].lv + "/" + mcells[byLabel(l)].bn;
  ok(lvOf("Extra Powder 1") === "24/15" && lvOf("Extra Powder 2") === "28/18" && lvOf("Extra Powder 3") === "30/21", "Extra Powder I-III Lv/points from the game code");
  // All 12 classes (2026-10-12): every grid has the size the game code gives it, every icon exists, every prerequisite is in the grid,
  // and each class's last Class C skill can be learned in one click at Lv 95 (not at Lv 50).
  const ALL = vm.runInContext("SKILL_SIM", sandbox), NAMES = vm.runInContext("SKILL_SIM_NAMES", sandbox), ORDER = vm.runInContext("CLASS_ORDER", sandbox);
  const SIZES = { rabbit: "18/30/30/20", mole: "17/30/30/20", bat: "15/30/30/20", bison: "17/30/30/20", cat: "17/30/30/20", chameleon: "17/30/30/20", monkey: "17/30/30/20", panda: "17/30/30/20", penguin: "16/30/30/20", sheep: "16/30/30/20", whale: "16/30/30/20", wolf: "16/30/30/20" };
  ok(Object.keys(ALL).sort().join() === Object.keys(SIZES).sort().join() && ORDER.every(n => ALL[n.toLowerCase()] && NAMES[n.toLowerCase()] === n), "every class of the class gate has simulator data and a display name");
  for (const cls in SIZES) {
    const trees = ALL[cls], cs = cellsFn(trees);
    ok(trees.length === 4 && trees.map(t => t.rows.flat().filter(Boolean).length).join("/") === SIZES[cls], `${cls}: cells per tree ${trees.map(t => t.rows.flat().filter(Boolean).length).join("/")}, want ${SIZES[cls]}`);
    ok(trees.every(t => t.name), `${cls}: tree names`);
    for (const id in cs) { ok(!!SKILL_ICONS[cs[id].icon], `${cls} cell ${id} icon ${cs[id].icon} missing`); ok(cs[id].req.every(r => cs[r]), `${cls} cell ${id} requires a skill that is not in the grid`); }
    // Class C is never one-click: its first skill (401) needs its prerequisite learned first (one click for that Basic / A / B skill), then it is added alone.
    const need = cs[401].req[0], pre = auto(cs, 4, new Set(), 95, need), one = pre && auto(cs, 4, pre, 95, 401);
    ok(need < 400 && pre && auto(cs, 4, new Set(), 95, 401) === null && one && one.size === pre.size + 1 && validFn(cs, 4, one, 95) && auto(cs, 4, pre, 54, 401) === null, `${cls}: Class C skill 401 is refused without its prerequisite, added alone with it, refused below Lv 55`);
  }
  // Servers (2026-10-12, user): BB 95 forever, TTO 95 for now, ToT 100. Each server has its own cap and its own cell patches (empty = same as BB).
  const SRV = vm.runInContext("SKILL_SIM_SERVERS", sandbox);
  const LVCAP = vm.runInContext("LEVEL_CAP", sandbox);
  ok(LVCAP.og === 95 && LVCAP.tot === 110 && LVCAP.tto === 110, "LEVEL_CAP: BB 95, ToT 110, TTO 110 (user 2026-10-19)");
  ok(Object.keys(SRV).join() === "og,tot,tto,reborn" && ["og", "tot", "tto"].every(k => SRV[k].cap === LVCAP[k]) && SRV.reborn.cap === 150, "server caps follow LEVEL_CAP (BB 95, ToT 110, TTO 110) and Reborn 150");
  ok(poolMaxC(95) === 9 && poolMaxC(100) === 10, "Class C points: 9 at Lv 95, 10 at Lv 100");
  for (const k of Object.keys(SRV)) {
    ok(!!SRV[k].name && !!SRV[k].full && !!SKILL_ICONS["server_" + k], `server ${k}: names and icon`);
    for (const c of Object.keys(SRV[k].patch)) {
      ok(!!ALL[c], `server ${k}: patch for an unknown class ${c}`);
      const base = cellsFn(ALL[c]), pat = cellsFn(ALL[c], SRV[k].patch[c]);
      for (const id in SRV[k].patch[c]) {
        ok(!!base[id], `server ${k} ${c}: patch for a cell that is not in the grid (${id})`);
        ok(pat[id].req.every(r => pat[r]) && Number.isInteger(pat[id].lv) && Number.isInteger(pat[id].bn), `server ${k} ${c} ${id}: patched values`);
        ok(+id >= 400 || auto(pat, 4, new Set(), SRV[k].cap, +id) !== null, `server ${k} ${c} ${id}: still learnable in one click at Lv ${SRV[k].cap}`);
      }
    }
  }
  ok(cellsFn(ALL.panda)[443].req.join() === "334" && cellsFn(ALL.panda, SRV.og.patch.panda)[443].req.join() === "334" && cellsFn(ALL.panda, SRV.tto.patch.panda)[443].req.join() === "344", "Panda Heaven Breath needs Shadow Fist IV (334) on BB and in the game code, Sacred Sage Technique II (344) on TTO (TailsTopia)");
  for (const cls in SIZES) {
    const cs = cellsFn(ALL[cls], SRV.tot.patch[cls]);
    const pre = auto(cs, 4, new Set(), SRV.tot.cap, cs[401].req[0]);
    ok(pre && auto(cs, 4, pre, SRV.tot.cap, 401) !== null, `ToT ${cls}: Class C skill 401 is added alone at Lv 100 once its prerequisite is learned`);
  }
  // Long press opens the skill card (user 2026-10-12): every cell resolves to an existing card id (Cat Power One / Two / Three open Power Seven).
  const cardOf = vm.runInContext("skillSimCardId", sandbox), cardIds = new Set(vm.runInContext("SKILLS", sandbox).map(s => s.id));
  const noCard = [], allSim = vm.runInContext("SKILL_SIM", sandbox);
  for (const cl in allSim) for (const tr of allSim[cl]) for (const r of tr.rows) for (const x of r) if (x && !cardIds.has(cardOf(x[0]))) noCard.push(x[0]);
  ok(noCard.length === 0 && cardOf("cat_powerTwo2") === "cat_powerSeven" && cardOf("rabbit_nAttack3") === "rabbit_nAttack" && cardOf("panda_rain&storm2") === "panda_rain&storm" && cardOf("statPlus2") === "common_statPlus" && cardOf("rabbit_revisedArt5") === "common_revisedArt", "long press: skill simulator cells map to skill card ids (" + noCard.join(",") + " have no card)");
  // Plus markers (user 2026-10-12): Basic / A / B green = reached by levelling only its own row, red = other rows involved too; Class C stays yellow and single-click.
  const MK = vm.runInContext("skillSimMarker", sandbox), M = (set, lv, id) => MK(cells, SIM.length, new Set(set), lv, id);
  ok(M([], 95, 201) === "green" && M([], 95, 202) === "green" && M([], 95, 204) === "green", "Maim Shot I-IV: green (only its own row is levelled)");
  ok(M([], 95, 211) === "red" && M([], 95, 254) === "red" && M([201], 95, 211) === "green", "Mix I needs one more skill in tree A: red, then green once Maim Shot I is learned; Life Shot: red");
  ok(M([], 55, 404) === "yellow" && M([], 54, 404) === "" && M([], 1, 201) === "", "a Class C skill with nothing missing is yellow; out of level or of points: no marker");
  ok(M([], 95, 401) === "" && M([101, 102, 103, 104], 95, 401) === "yellow", "Bouncing Bullet has no marker while Long Shot IV is missing (a Class C click never pulls other rows in), yellow once it is learned");
  // Learned frames follow the actual unlearn click, including rank removal and point prerequisites.
  const UM = vm.runInContext("skillSimUnlearnMarker", sandbox), U = (set, id) => UM(cells, SIM.length, new Set(set), 95, id);
  ok(U([], 201) === "" && U([201], 201) === "green", "unlearned frames stay neutral; an isolated learned skill is removable");
  ok(U([201, 202], 201) === "green" && U([201, 202], 202) === "green", "removing a rank and its higher ranks is green when the remaining build is valid");
  ok(U([201, 211], 201) === "red" && U([201, 211], 211) === "green", "Maim Shot stays red while Mix needs its tree point; Mix is removable");
  ok(U([101, 102, 103, 104, 401], 104) === "red" && U([101, 102, 103, 104, 401], 101) === "red" && U([101, 102, 103, 104, 401], 401) === "green", "Class C protects its prerequisite and earlier ranks, while Class C itself can be removed");
  ok(U([101, 102, 103, 104], 104) === "green", "removing the dependent skill releases its prerequisite");
}

// Expert guide building (2026-10-17): skillSimProblems lists exactly what skillSimValid rejects (empty <=> valid, all 12 classes with ToT EX, random builds),
// every published guide is clean, the rules are named, and skillSimBudgetOk only checks the level and the pools.
{
  const ALL = vm.runInContext("SKILL_SIM", sandbox), EXS = vm.runInContext("SKILL_SIM_EX", sandbox), cellsFn = vm.runInContext("skillSimCells", sandbox), valid = vm.runInContext("skillSimValid", sandbox);
  const probs = vm.runInContext("skillSimProblems", sandbox), budget = vm.runInContext("skillSimBudgetOk", sandbox), guideProbs = vm.runInContext("classGuideBuildProblems", sandbox), guides = vm.runInContext("CLASS_GUIDES", sandbox);
  const ok = (pass, msg) => { if (pass) checkedRsim++; else { console.error("[SKILL SIM ERROR] expert mode: " + msg); errorCount++; } };
  let seed = 20261017; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let agree = 0, cases = 0;
  for (const cls in ALL){
    const cs = cellsFn(ALL[cls], null, EXS[cls]), names = ALL[cls].map(t => t.name), ids = Object.keys(cs).map(Number);
    for (let k = 0; k < 80; k++){
      const rate = [0.05, 0.2, 0.5, 0.9][k % 4], lv = [30, 95, 100, 120][(k >> 2) % 4], set = new Set(ids.filter(() => rnd() < rate));
      cases++; if ((probs(cs, names, set, lv).length === 0) === valid(cs, 4, set, lv)) agree++;
    }
  }
  ok(agree === cases, "problems empty exactly when the build is valid (" + agree + "/" + cases + " random builds)");
  ok(guides.every(g => guideProbs(g.build).length === 0), "every published guide build has no problems");
  const R = cellsFn(ALL.rabbit), rn = ALL.rabbit.map(t => t.name), rule = (set, lv) => probs(R, rn, new Set(set), lv).map(x => x.rule).sort().join();
  const lower = Object.keys(R).map(Number).find(id => id < 400 && id % 10 === 2 && !R[id].req.length && R[id].bn === 0 && R[id - 1].bn === 0 && R[id].lv <= 95);
  ok(lower && rule([lower], 95) === "lower", "a rank without the rank before it is a 'lower' problem");
  const gated = Object.keys(R).map(Number).find(id => id < 400 && id % 10 === 1 && !R[id].req.length && R[id].bn > 0 && R[id].lv <= 95);
  ok(gated && rule([gated], 95) === "tree" && probs(R, rn, new Set([gated]), 95)[0].text.includes(rn[R[gated].tree]), "a skill above its tree's rank threshold names the tree");
  ok(gated && budget(R, new Set([gated]), 95) && !budget(R, new Set([gated]), R[gated].lv - 1), "the budget check ignores thresholds but keeps the level");
}
// ToT EX: published server allocation rules, independent pools and reset pruning. Prerequisites: the published lists, except RageKing5 = 254 + 402 from ToT's own upgrade check (ToT1104:C6_RequiredSkills.cs:12, 2026-11-04).
{
  const EX = vm.runInContext("SKILL_SIM_EX", sandbox), ALL = vm.runInContext("SKILL_SIM", sandbox);
  const cellsFn = vm.runInContext("skillSimCells", sandbox), valid = vm.runInContext("skillSimValid", sandbox), auto = vm.runInContext("skillSimAutoLearn", sandbox);
  const pool = vm.runInContext("skillSimPoolMaxEx", sandbox), clear = vm.runInContext("skillSimClearTree", sandbox), unlearn = vm.runInContext("skillSimUnlearnMarker", sandbox);
  const ok = (pass, msg) => { if (pass) checkedRsim++; else { console.error("[SKILL SIM ERROR] ToT EX: " + msg); errorCount++; } };
  [[1,0],[94,0],[95,1],[99,1],[100,2]].forEach(([lv,n]) => ok(pool(lv) === n, "pool at level " + lv));
  const expected = { bat:[[254],[354],[422]], bison:[[254,402],[354],[354]], monkey:[[254,402,432],[354,433],[372,403]], panda:[[254],[354],[364,443]], penguin:[[254,244],[354,413,443],[271,444]], wolf:[[254],[354],[422]], cat:[[254],[354,364],[431,364,371]], chameleon:[[254],[354],[344,354,364]], mole:[[254],[354],[273,412]], rabbit:[[254],[354],[372]], sheep:[[254],[354],[433,443]], whale:[[254],[354],[373]] };
  ok(Object.keys(EX).sort().join() === Object.keys(ALL).sort().join(), "all 12 classes covered");
  for (const cls in EX){
    const cs = cellsFn(ALL[cls], null, EX[cls]), base = cellsFn(ALL[cls]);
    ok(EX[cls].map(c => c.id).join() === "451,452,453,454,461" && !base[451], cls + " ToT-only slots");
    ok(valid(cs,4,new Set([451]),95) && valid(cs,4,new Set([461]),95) && !valid(cs,4,new Set([451]),94), cls + " passive level gates");
    ok(!valid(cs,4,new Set([451,461]),100), cls + " passive mutual exclusion");
    ok(!valid(base,4,new Set([451]),95), cls + " EX rejected outside ToT without throwing");
    for (const c of EX[cls]){
      ok(c.req.every(id => cs[id]), cls + " prerequisite ids for " + c.id);
      if (!c.placeholder) ok(!!SKILL_ICONS[c.icon] && (() => { const cid = vm.runInContext("skillSimCardId", sandbox)(c.icon), card = SKILLS.find(s => s.id === cid); return cid === "" || (card && (card.soon === "tot" || card.onlyServer === "tot")); })(), cls + " embedded icon, and no detail card or a coming-soon stub card " + c.id);
      if (c.id === 451 || c.id === 461) continue;
      ok(c.lv === 100 && c.bn === 6 && c.choice === "row5", cls + " class EX gate " + c.id);
      ok(c.req.join() === expected[cls][c.id-452].join() && !c.placeholder, cls + " exact published prerequisites " + c.id);
      // Build a viable ordinary layout, taking cheapest valid C choices when additional C points are needed.
      let set = new Set();
      const addCheapC = () => {
        let best = null;
        for (const id in base){
          if (+id < 400 || set.has(+id)) continue;
          let trial = new Set(set);
          for (const r of cs[id].req) { if (r >= 400) { trial = null; break; } trial = auto(cs,4,trial,100,r); if (!trial) break; }
          if (!trial) continue;
          trial = auto(cs,4,trial,100,+id);
          if (trial && (!best || trial.size < best.size)) best = trial;
        }
        if (!best) return false; set = best; return true;
      };
      const need = id => {
        if (set.has(id)) return true;
        if (id < 400) { const next = auto(cs,4,set,100,id); if (!next) return false; set = next; return true; }
        if (!cs[id].req.every(need)) return false;
        while ([...set].filter(i => i >= 400).length < cs[id].bn) if (!addCheapC()) return false;
        const next = auto(cs,4,set,100,id); if (!next) return false; set = next; return true;
      };
      let ready = c.req.every(need);
      while (ready && [...set].filter(i => i >= 400).length < 6) ready = addCheapC();
      const learned = ready && auto(cs,4,set,100,c.id);
      ok(learned && learned.size === set.size+1 && valid(cs,4,learned,100), cls + " class EX learns alone with viable prerequisites " + c.id);
      if (!learned) continue;
      ok(auto(cs,4,set,99,c.id) === null, cls + " class EX refuses level 99 " + c.id);
      const plus = auto(cs,4,learned,100,451);
      ok(plus && plus.size === learned.size+1 && valid(cs,4,plus,100), cls + " class EX plus passive uses 2 independent EX points " + c.id);
      const other = c.id === 452 ? 453 : 452;
      ok(!valid(cs,4,new Set([...learned,other]),100), cls + " only one class EX choice " + c.id);
      for (const req of c.req) ok(unlearn(cs,4,learned,100,req) === "red", cls + " prerequisite refund protected " + req);
      for (let tree=0;tree<4;tree++) ok(valid(cs,4,clear(cs,4,learned,100,tree),100), cls + " reset tree " + tree + " leaves valid EX layout " + c.id);
      // With exactly six C skills, EX cannot subsidise removing an ordinary C point.
      const ordinary = [...set].filter(i => i >= 400);
      if (ordinary.length === 6) for (const id of ordinary) ok(unlearn(cs,4,learned,100,id) === "red", cls + " six-C threshold refund protected " + id);
    }
  }
  // A minimal model isolates the two-way separation: neither pool can fund the other.
  const model = {401:{id:401,tree:3,lv:55,bn:0,req:[]},402:{id:402,tree:3,lv:55,bn:1,req:[]},451:{id:451,tree:3,lv:95,bn:0,req:[],ex:true,exclude:[],choice:""}};
  ok(!valid(model,4,new Set([402,451]),100), "EX point cannot satisfy an ordinary C tree threshold");
  ok(valid(model,4,new Set([401,402,451]),100), "ordinary C thresholds unaffected by learned EX");
}

// Exercise the mounted simulator's controls without a browser or screenshots.
{
  const ok = (pass, msg) => { if (pass) checkedRsim++; else { console.error("[SKILL SIM ERROR] mounted EX: " + msg); errorCount++; } };
  const doc = sandbox.document, saved = { create:doc.createElement, add:doc.addEventListener, storage:sandbox.localStorage, server:sandbox.openSimServerGate, gate:sandbox.openClassPickerModal, theme:sandbox.setToolServer, timer:sandbox.setTimeout, cancel:sandbox.clearTimeout, winAdd:sandbox.window.addEventListener, winOpen:sandbox.window.open, href:sandbox.location.href };
  let serverGate, classGate, clock = 0, serial = 0;
  const timers = new Map(), windowListeners = {}, opened = [];
  const tick = ms => { const end = clock + ms; for (;;) { const due = [...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0]; if(!due)break;clock=due[1].at;timers.delete(due[0]);due[1].fn(); } clock=end; };
  const emitWindow = type => (windowListeners[type] || []).forEach(fn=>fn({}));
  const mk = () => {
    const e = makeEl(), classes = new Set(); e.children = []; e.listeners = {};
    e.appendChild = c => { e.children.push(c); return c; }; e.append = (...cs) => cs.forEach(e.appendChild);
    Object.defineProperty(e,"textContent",{get:()=>e._text || "",set:v=>{e._text=v;e.children=[];}});
    e.classList = { add:c=>classes.add(c),remove:c=>classes.delete(c),toggle:(c,on)=>{if(on)classes.add(c);else classes.delete(c);},contains:c=>classes.has(c)||e.className?.split(" ").includes(c) };
    e.addEventListener = (k,fn) => { (e.listeners[k] ||= []).push(fn); };
    e.querySelectorAll = sel => { const found=[];const walk=n=>{for(const c of n.children){if(sel.startsWith(".")&&c.classList.contains(sel.slice(1)))found.push(c);walk(c);}};walk(e);return found; };
    return e;
  };
  const root = mk(), registry = new Map();
  root.querySelector = sel => { if (!registry.has(sel)) registry.set(sel,mk()); return registry.get(sel); };
  root.querySelectorAll = sel => root.querySelector('[data-role="trees"]').querySelectorAll(sel);
  const el = role => root.querySelector('[data-role="'+role+'"]');
  const click = target => root.listeners.click.forEach(fn=>fn({target:{closest:sel=>sel === ".rsim-cell" ? (target.dataset.id ? target : null) : sel === "[data-act]" ? target : null}}));
  const action = act => click({dataset:{act}});
  const cell = id => root.querySelectorAll(".rsim-cell").find(c=>+c.dataset.id===id);
  try {
    doc.createElement = mk; doc.addEventListener = () => {};
    sandbox.setTimeout = (fn,ms) => { const id=++serial;timers.set(id,{fn,at:clock+ms});return id; };
    sandbox.clearTimeout = id => timers.delete(id);
    sandbox.window.addEventListener = (type,fn) => { (windowListeners[type] ||= []).push(fn); };
    sandbox.window.open = (...args) => opened.push(args); sandbox.location.href = "https://example.invalid/bible/#class-guide";
    sandbox.localStorage = {getItem:()=>JSON.stringify({srv:"tot",cls:"wolf"}),setItem:()=>{}};
    sandbox.openSimServerGate = opts => {serverGate=opts;}; sandbox.openClassPickerModal = opts => {classGate=opts;}; sandbox.setToolServer = () => {};
    vm.runInContext("mountSkillSimulator",sandbox)(root);
    ok(!!cell(451) && !!cell(461) && !el("exPool").hidden && el("ptsEx").value === "2/2", "remembered ToT mount includes EX grid and pool");
    const down = target => root.listeners.pointerdown.forEach(fn=>fn({target:{closest:()=>target},pointerType:"mouse",button:0,clientX:0,clientY:0}));
    const up = () => root.listeners.pointerup.forEach(fn=>fn({}));
    // Repeated quick presses learn immediately, without starting animation or leaving tab timers.
    for (const id of [101,102,103,111]){
      down(cell(id)); tick(60); ok(!cell(id).classList.contains("is-charging"), "quick click has no hold animation");
      up(); click(cell(id)); ok(cell(id).classList.contains("is-learned"), "rapid click learns rank " + id);
    }
    tick(600); ok(opened.length === 0 && timers.size === 0, "rapid learning leaves no delayed new tabs");
    // The builder never long-presses (user 2026-10-15): a hold gives no feedback, opens nothing, and the click still learns.
    const beforeBuildHold = el("pts").value;
    down(cell(111)); tick(200); ok(!cell(111).classList.contains("is-charging") && timers.size === 0, "builder hold has no feedback or timers");
    tick(400); up(); ok(opened.length === 0 && el("pts").value === beforeBuildHold, "builder hold opens no card and spends nothing");
    // The class guide view (read) is where a deliberate hold opens the skill card.
    root._skillSim.setInteraction("read");
    const beforeHold = el("pts").value;
    down(cell(111)); tick(200); ok(cell(111).classList.contains("is-charging") && opened.length === 0, "view: deliberate hold receives feedback before opening");
    tick(299); ok(opened.length === 0, "view: hold does not open before 500 ms");
    tick(1); up(); click(cell(111));
    ok(opened.length === 1 && opened[0][0].includes("#skill-details/wolf_") && opened[0][0].endsWith("?server=tot") && el("pts").value === beforeHold, "view: 500 ms hold opens correct card once and the click after it is swallowed");
    tick(400);
    down(cell(111)); tick(200); emitWindow("pointerup"); tick(600);
    ok(opened.length === 1 && !cell(111).classList.contains("is-charging"), "view: outside release cancels feedback and new tab");
    down(cell(111)); tick(200); emitWindow("blur"); tick(600);
    ok(opened.length === 1 && timers.size === 0, "view: window blur cancels pending hold");
    down(cell(111)); root.listeners.pointermove.forEach(fn=>fn({clientX:9,clientY:0})); tick(600);
    ok(opened.length === 1 && timers.size === 0, "view: drag beyond threshold cancels hold");
    root._skillSim.setInteraction("annotate");
    down(cell(111)); tick(700); ok(opened.length === 1 && !cell(111).classList.contains("is-charging") && timers.size === 0, "note editor: hold opens nothing");
    up(); root._skillSim.setInteraction("build");
    action("reset");
    click(cell(451));
    { const full = (x) => { const [r, m] = String(x).split("/"); return r === m && +m > 0; }; ok(el("ptsEx").value === "1/2" && full(el("ptsC").value) && full(el("pts").value), "learning passive spends EX alone (normal and C pools untouched at the cap)"); }
    action("server"); serverGate.onSelect("og");
    ok(!cell(451) && el("exPool").hidden && el("lv").value === 95, "switching to BB removes EX rows and hides counter");
    action("undo");
    ok(!!cell(451) && !el("exPool").hidden && el("ptsEx").value === "1/2" && cell(451).classList.contains("is-learned"), "undo restores ToT grid, EX selection and counter");
    for (const name of vm.runInContext("CLASS_ORDER",sandbox)){
      action("pick"); classGate.onSelect(name);
      ok(!!cell(452) && !!cell(461) && !cell(452).classList.contains("is-placeholder") && cell(451).classList.contains("is-passive"), name + " mounts correct EX slots and frames");
    }
    ok(html.includes(".rsim-ex-pool[hidden]{display:none;}") && html.includes(".rsim.locked .rsim-trees{visibility:hidden}") && !html.includes("\n.rsim-trees{visibility:hidden}"), "counter hidden CSS and gate visibility remain scoped");
  } catch(e){ok(false,"UI threw: " + e.message);}
  finally { doc.createElement=saved.create;doc.addEventListener=saved.add;sandbox.localStorage=saved.storage;sandbox.openSimServerGate=saved.server;sandbox.openClassPickerModal=saved.gate;sandbox.setToolServer=saved.theme;sandbox.setTimeout=saved.timer;sandbox.clearTimeout=saved.cancel;sandbox.window.addEventListener=saved.winAdd;sandbox.window.open=saved.winOpen;sandbox.location.href=saved.href; }
}

// The Buff / Debuff pop-up grows with the page on big screens (user 2026-10-29: it stayed at its own size beside a page upscaled 1.6x): bdLvFit(pop,
// modes, gap, grow) draws the first layout that fits at its own size as large as fits, up to grow; without grow it never grows (the Mods popup).
{
  const fit = vm.runInContext("bdLvFit", sandbox), saved = sandbox.getComputedStyle, bad = [];
  const fake = (w, h, natW, natH) => {
    const cls = new Set(), host = { clientWidth: w, clientHeight: h };
    const pop = { isConnected: true, parentElement: host, style: { zoom: "" }, classList: { add: c => cls.add(c), remove: (...cs) => cs.forEach(c => cls.delete(c)) }, querySelectorAll: () => [],
      get offsetHeight(){ return cls.has("is-two") ? natH * 0.6 : cls.has("is-compact") ? natH * 0.8 : natH; }, get scrollWidth(){ return cls.has("is-two") ? natW * 1.7 : natW; }, cls };
    return pop;
  };
  try {
    sandbox.getComputedStyle = () => ({ paddingLeft: "16px", paddingRight: "16px", paddingTop: "16px", paddingBottom: "16px" });
    let p = fake(2560, 1440, 715, 588); fit(p, null, 0, 1.92); if (p.style.zoom !== "1.920" || p.cls.size) bad.push("on a 2560 x 1440 window with room to spare it grows to the page's scale x 1.2 (got zoom " + p.style.zoom + ")");
    p = fake(900, 700, 715, 588); fit(p, null, 0, 1.92); if (p.style.zoom !== (668 / 588).toFixed(3) || p.cls.size) bad.push("it grows only as far as the window lets it, in its full layout (got " + p.style.zoom + ")");
    p = fake(2560, 1440, 715, 588); fit(p); if (p.style.zoom !== "") bad.push("without grow it keeps its own size (the Mods popup)");
    p = fake(800, 400, 715, 588); fit(p, null, 0, 1.92); if (!p.cls.has("is-compact") && !p.cls.has("is-two")) bad.push("a window too small for the full layout still picks a shorter one first");
  } catch (e){ bad.push("bdLvFit threw: " + e.message); }
  finally { sandbox.getComputedStyle = saved; }
  if (!html.includes('function bdGrow(){ return window.innerWidth >= 900 ? Math.max(1, stageScaleNow * 1.2) : 1; }') || !html.includes('bdLvFit(bdHost.querySelector(".sk-bd-popup"), null, 0, bdGrow());')) bad.push("the Buff / Debuff pop-up passes its grow (the page's scale x 1.2 from 900 px) on every render and resize");
  if (bad.length){ errorCount += bad.length; bad.forEach(b => console.error("[BUFF POPUP ERROR] " + b)); }
  else console.log("Verified the Buff / Debuff pop-up grows with the page on big screens.");
}
// Class Guide portability and reader permissions: independent serialized fixtures.
{
  const norm = vm.runInContext("classGuideNormalize", sandbox), encode = vm.runInContext("classGuideExport", sandbox), decode = vm.runInContext("classGuideImport", sandbox);
  const ok = (pass, msg) => { if (pass) checkedRsim++; else { console.error("[CLASS GUIDE ERROR] " + msg); errorCount++; } };
  const rejects = (fn, msg) => { let threw=false;try{fn();}catch(e){threw=true;}ok(threw,msg); };
  const rich = vm.runInContext("classGuideRichText", sandbox), bold = vm.runInContext("classGuideBoldEdit", sandbox);
  ok(rich("Line **ทอง\nไทย** & <img src=x onerror=alert(1)>") === "Line <strong>ทอง\nไทย</strong> &amp; &lt;img src=x onerror=alert(1)&gt;", "bold multiline guide text renders without authored HTML");
  ok(rich("unfinished **bold") === "unfinished **bold", "unfinished bold markers remain readable text");
  const applyBold = (text, start, end, max=12000) => { const e=bold(text,start,end,max); return e && {value:text.slice(0,e.from)+e.text+text.slice(e.to),start:e.selectionStart,end:e.selectionEnd}; };
  const readEditor = vm.runInContext("classGuideReadEditor", sandbox);
  const tx = text => ({nodeType:3,nodeValue:text}), tag = (name,...children) => ({nodeType:1,tagName:name,childNodes:children});
  ok(readEditor(tag("ROOT",tx("ก่อน "),tag("STRONG",tx("ไทย")),tag("DIV",tx("บรรทัดสอง")))) === "ก่อน **ไทย**\nบรรทัดสอง", "rich editor serializes bold and block line breaks into portable markup");
  ok(readEditor(tag("ROOT",tx("first"),tag("DIV",tag("BR")))) === "first\n", "rich editor handles the empty line created by Enter");
  ok(readEditor(tag("ROOT",tag("DIV",tx("one")),tag("DIV",tx("two")),tx("!"))) === "one\ntwo\n!", "rich editor keeps adjacent blocks and inline text on their intended lines");
  // the description editor holds one block per line (user 2026-10-21: step 1's live box pages like the guide page), and a blank line survives the round trip
  ok(readEditor(tag("ROOT",tag("DIV",tx("a")),tag("DIV",tag("BR")),tag("DIV",tx("b")))) === "a\n\nb" && readEditor(tag("ROOT",tx("first"),tag("DIV",tag("BR")),tag("DIV",tx("x")))) === "first\n\nx", "rich editor keeps a blank line typed between two lines");
  const editHtml = vm.runInContext("classGuideEditHtml", sandbox);
  ok(editHtml("a\n\n**b**\nStatus:") === '<div>a</div><div><br></div><div><strong>b</strong></div><div class="is-head">Status:</div>' && editHtml("") === "", "the description editor renders one block per line, a heading line marked like the guide page");
  // column breaks (user 2026-10-21: start in column 3 without typing 1 and 2): a line holding only ⇥ is an empty block the editor cannot type into, read back as the same line
  ok(editHtml("⇥\n⇥\nC") === '<div class="is-colbreak" contenteditable="false">⇥</div><div class="is-colbreak" contenteditable="false">⇥</div><div>C</div>' && readEditor(tag("ROOT",tag("DIV",tx("⇥")),tag("DIV",tx("⇥")),tag("DIV",tx("C")))) === "⇥\n⇥\nC", "the description editor keeps column breaks as their own lines");
  // a click anywhere in a <label> goes to its first labelable element (user 2026-10-21: the column buttons came first, so every click in the box chose 1 column and stole the focus)
  ok(/<label class="cg-description"><textarea data-cg-field="description"[^>]*\bhidden\b/.test(html), "the description label starts with its hidden textarea, so a click in the box never presses a column button");
  const emphasized = applyBold("before ไทย after",7,10);
  ok(emphasized.value === "before **ไทย** after" && emphasized.start === 9 && emphasized.end === 12, "Ctrl+B emphasizes selected Thai text and keeps it selected");
  const unbold = applyBold(emphasized.value,emphasized.start,emphasized.end);
  ok(unbold.value === "before ไทย after" && unbold.start === 7 && unbold.end === 10, "second Ctrl+B removes surrounding emphasis");
  ok(applyBold("**gold**",0,8).value === "gold", "Ctrl+B removes selected markers too");
  ok(bold("text",1,1,3000) === null && bold("text",0,4,7) === null, "shortcut leaves empty selections and full fields unchanged");
  // Ctrl+B keeps the selection across the re-render that adds its spaces (user 2026-10-29: the lost selection sent the live description back to page 1,
  // and a second Ctrl+B found nothing selected): the start lands after an added space, the end before it.
  { let keep = null; try { keep = vm.runInContext("classGuideKeepOffset", sandbox); } catch (e) {}
    ok(typeof keep === "function" && keep("ก่อนไทยหลัง", "ก่อน ไทย หลัง", 4, false) === 5 && keep("ก่อนไทยหลัง", "ก่อน ไทย หลัง", 7, true) === 8 && keep("abc", "abc", 2, false) === 2 && keep("ab", "ab ", 2, true) === 2,
      "classGuideKeepOffset carries a selection's text offsets across the spaces Ctrl+B adds");
    ok(html.includes("if (next !== value || cmd === \"underline\") renderKeepingSelection(next);"), "Ctrl+B (and Ctrl+U) re-renders through renderKeepingSelection, so the formatted text stays selected and the live page stays on it"); }
  // The description editor's Word basics (user 2026-10-29): line marks for alignment (⇿ centre, ⇾ right), page breaks (⇟), tabs and "• " bullets,
  // the text operations behind the icons and keys, the caret mapping that keeps undo on the change, and the picture's reading of the marks.
  { const get = n => { try { return vm.runInContext(n, sandbox); } catch (e) { return null; } }, fn = f => typeof f === "function", same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    const align = get("classGuideDescAlign"), brk = get("classGuideDescBreak"), enter = get("classGuideDescEnter"), point = get("classGuideTextPoint"), alignAt = get("classGuideDescAlignAt");
    const auto = get("classGuideDescAutoBullet"), back = get("classGuideDescBackspace"), tab = get("classGuideDescTab"), imgDesc = get("classGuideImageDesc"), para = get("classGuideParaHtml"), trim = get("classGuideDescTrim"), space = get("classGuideSpaceBold");
    ok(fn(align) && same(align("ab\ncd", 1, 1, "center"), { value: "⇿ab\ncd", start: 2, end: 2 }), "กึ่งกลาง centres only the caret's line and keeps the caret where it was");
    ok(fn(align) && same(align("ab\n⇥\ncd\nef", 1, 7, "right"), { value: "⇾ab\n⇥\n⇾cd\nef", start: 2, end: 9 }), "a selection across a column break aligns every text line it touches, the break and the lines after it stay as they are");
    ok(fn(align) && same(align("⇿ab\ncd", 3, 3, ""), { value: "ab\ncd", start: 2, end: 2 }) && same(align("ab\ncd", 0, 3, "center"), { value: "⇿ab\ncd", start: 1, end: 4 }), "ชิดซ้าย takes the mark off, and a selection that ends at a line's start leaves that line alone");
    ok(fn(alignAt) && alignAt("⇿a\n⇿b", 0, 4) === "center" && alignAt("⇿a\nb", 1, 4) === null && alignAt("a", 1, 1) === "", "the lit alignment icon follows the selected lines (none when they differ)");
    ok(fn(brk) && same(brk("⇿abcd", 3, 3, "⇟"), { value: "⇿ab\n⇟\n⇿cd", start: 7, end: 7 }), "Ctrl+Enter splits the line at the caret: the text after it starts the next page with the line's alignment");
    ok(fn(brk) && same(brk("ab\ncd", 3, 3, "⇟"), { value: "ab\n⇟\ncd", start: 5, end: 5 }) && same(brk("abc", 1, 2, "⇥"), { value: "a\n⇥\nc", start: 4, end: 4 }), "a break at a line's start leaves no empty line, and Ctrl+Shift+Enter puts a column break in place of the selection");
    ok(fn(enter) && same(enter("⇿abcd", 3, 3), { value: "⇿ab\n⇿cd", start: 5, end: 5 }), "Enter keeps the line's alignment on the new line");
    ok(fn(enter) && same(enter("• ab", 4, 4), { value: "• ab\n• ", start: 7, end: 7 }) && same(enter("x\n• ", 4, 4), { value: "x\n", start: 2, end: 2 }), "Enter continues a bullet, and Enter on an empty bullet ends the list");
    ok(fn(auto) && same(auto("ab\n-", 4), { value: "ab\n• ", start: 5, end: 5, undo: { value: "ab\n- ", start: 5 } }) && auto("a-", 2) === null && same(auto("⇿-x", 2), { value: "⇿• x", start: 3, end: 3, undo: { value: "⇿- x", start: 3 } }), "a typed - then space at a line's start becomes a bullet (after an alignment mark too), and Ctrl+Z gives back the - and the space");
    ok(fn(back) && same(back("• ab", 2), { value: "ab", start: 0, end: 0 }) && same(back("a\n⇟\nb", 4), { value: "a\nb", start: 2, end: 2 }) && back("ab", 1) === null, "Backspace right after a bullet takes the bullet off, at a line's start right after a break it removes the break, elsewhere it is the browser's");
    ok(fn(tab) && same(tab("ab", 1, 1, false), { value: "a\tb", start: 2, end: 2 }) && same(tab("a\tb", 2, 2, true), { value: "ab", start: 1, end: 1 }) && tab("ab", 1, 1, true) === null, "Tab puts a tab at the caret, and Shift+Tab takes the one just before it back out (else focus moves on)");
    ok(fn(point) && same(point("⇿a**b**\ncd", 5, true), { line: 0, vis: 2 }) && same(point("⇿a**b**\ncd", 8, true), { line: 1, vis: 0 }) && same(point("a\n**b**", 5, false), { line: 0, vis: 3 }), "classGuideTextPoint counts the shown characters before an offset: no bold markers, no alignment mark, a line break is a shown character only in the notes box");
    ok(fn(para) && para("⇿**A**\n⇟\n⇾b\n• c\n• **d** e") === '<span class="cg-para is-center"><strong>A</strong></span><span class="cg-para is-pagebreak" aria-hidden="true">⇟</span><span class="cg-para is-right">b</span><span class="cg-para is-bullet"><span class="cg-bullet">• </span>c</span><span class="cg-para is-bullet"><span class="cg-bullet">• </span><strong>d</strong> e</span>', "the guide page draws the alignment, page break and bullet lines");
    ok(editHtml("⇿a\n⇟\n• c") === '<div class="is-center">a</div><div class="is-pagebreak" contenteditable="false">⇟</div><div class="is-bullet"><span class="cg-bullet" contenteditable="false">• </span>c</div>', "the editor draws the same lines as blocks, the break and the bullet dot not typed into");
    { const el = (tagName, className, ...childNodes) => ({ nodeType: 1, tagName, className, childNodes });
      ok(readEditor(tag("ROOT", el("DIV", "is-center", tx("a")), el("DIV", "is-pagebreak", tx("⇟")), el("DIV", "is-bullet", el("SPAN", "cg-bullet", tx("• ")), tx("c")), el("DIV", "is-right", tag("BR")))) === "⇿a\n⇟\n• c\n⇾", "the editor reads each line's alignment back as its mark (an empty aligned line too)"); }
    ok(fn(trim) && trim("a\n⇟\n⇿\n") === "a" && trim("\n\tb") === "\tb", "a saved description ends without a page break or an empty aligned line, and keeps a tab at its start");
    ok(fn(space) && space("⇿**b** c") === "⇿**b** c" && space("x\n⇾**b**") === "x\n⇾**b**", "Ctrl+B adds no space between a line's alignment mark and its bold text");
    ok(fn(imgDesc) && same(imgDesc("⇿a\n⇟\n⇾b\n⇥\nc", false), { text: "a\nb\nc", align: ["center", "right", ""], bullet: [false, false, false] }) && same(imgDesc("⇿a\n⇥\nb", true), { text: "a\n⇥\nb", align: ["center", "", ""], bullet: [false, false, false] }) && same(imgDesc("• a\n⇿• b", false), { text: "a\nb", align: ["", "center"], bullet: [true, true] }), "the picture drops page breaks (it has no pages) and carries each line's alignment and bullet (the dot drawn on its own)");
    // the page wiring: icons and keys on the description box, undo back to the change, page breaks laid out, the looks
    ok(/<span class="cg-desc-align" data-cg-role="descAlign" role="group" aria-label="[^"]+">(<button type="button" data-cg-align="(|center|right)"[^>]*>[\s\S]*?<\/button>){3}<\/span><span class="cg-desc-size" data-cg-role="descSize" role="group" aria-label="[^"]+">(<button type="button" data-cg-size="(s||l|xl|xxl)"[^>]*>ก<\/button>){5}<\/span><span class="cg-desc-tools"/.test(html), "the ชิดซ้าย / กึ่งกลาง / ชิดขวา icons, then the five size icons (user 2026-10-30), sit in the description's heading row, before คอลัมน์");
    ok(html.includes("classGuideDescBreak(v, a, b, e.shiftKey ? classGuideColBreak() : classGuidePageBreak())") && html.includes('const alignKey = { KeyL: "", KeyE: "center", KeyR: "right" }[e.code];'), "Ctrl+Enter / Ctrl+Shift+Enter and Ctrl+Shift+L / E / R work in the description box");
    ok(html.includes('editor.addEventListener("mousedown", () => { typing = false; });') && html.includes('if (/^(Arrow|Home$|End$|Page)/.test(e.key)) typing = false;'), "a typing burst ends where the caret moves away (a click or a cursor key), so one Ctrl+Z never undoes typing in two places");
    ok(html.includes("render(e.v); typing = false; changed(); editor.focus(); setSel(e.s || diffSel(e.v, was));"), "Ctrl+Z / Ctrl+Y put the selection back where the change was (never the end of the text, so the live box stays on its page)");
    ok(html.includes('box.querySelectorAll(":scope > .is-pagebreak")') && html.includes("d.style.height = Math.max(0, colH - y + rest * colH) + \"px\";"), "a page break fills the rest of its page, on the guide page and in the live box alike");
    ok(html.includes(".cg-description.is-live .cg-rich-editor > div.is-pagebreak{position:relative;overflow:visible}") && html.includes(".cg-description.is-live .cg-rich-editor > div.is-pagebreak::before{position:absolute;"), "the live box lays a page break out like the guide page: its ขึ้นหน้าใหม่ mark takes no room (it pushed a break on a full page onto an extra blank page)");
    ok(html.includes('d.classList.toggle("is-tight", colH - y < 24);') && html.includes('.cg-description.is-live .cg-rich-editor > div.is-pagebreak.is-tight::before{content:"";'), "a page break with no room left on its page shows the dashed line alone (its text ran over onto the next page's top)");
    ok(html.includes("return { pages: Math.max(1, Math.ceil((box.scrollWidth - 1) / Math.max(1, box.clientWidth))), height: P.h };"), "a last page that uses only some of its columns still counts (rounding said 2000 / 1500 px = 1 page, so a 3-column description's second page could not be reached)");
    ok(html.includes(".cg-desc-ref:not(.is-paged) > .cg-para.is-pagebreak{height:0 !important}") && html.includes(".cg-rich-editor:not(.is-paged) > div.is-pagebreak{height:auto !important}"), "a page break drops its stretched height where the description is not paged (phones, a narrowed window: it hid the text after it)");
    ok(html.includes(".cg-desc-ref:not(.is-paged) > :first-child{counter-reset:cgpg 1}") && !html.includes(":has(> .cg-desc-ref:not(.is-paged))")
      && html.includes(".cg-desc-ref:not(.is-paged) > .cg-para.is-pagebreak:not(:first-child):not(:last-child){counter-increment:cgpg;")
      && html.includes('content:"หน้า " counter(cgpg)'),
      "on phones a page break between two sections shows a หน้า N divider (user 2026-11-30, design 2026-11-30-guide-phone-page-numbers)");
    ok(fn(back) && same(back("• ab", 0), { value: "ab", start: 0, end: 0 }) && html.includes('descEd.select([at + 2, at + 2]); return; }'), "the caret never rests before a bullet's dot (Home put it there), and Backspace there takes the bullet off too");
    ok(html.includes("if ((dot && s[0] === at) || inDot(r.startContainer) || inDot(r.endContainer)){ const a = dot && s[0] <= at + 2 ? at + 2 : s[0]; descEd.select([a, Math.max(a, s[1])]); }"), "a selection never starts or ends inside a bullet's dot either (Shift+Home put an end there, and Chrome then refused Ctrl+B and Enter)");
    ok(html.includes('if (s[0] === s[1]){ if (dot && (s[0] === at || inDot(r.startContainer))) descEd.select([at + 2, at + 2]); return; }'), "a caret inside a bullet's dot (a click on the dot) goes to the text too");
    ok(html.includes(".cg-para.is-center,.cg-rich-editor > div.is-center{text-align:center}") && html.includes(".cg-prose,.cg-rich-editor{tab-size:4em}") && html.includes(".cg-bullet{display:inline-block;"), "the alignment, tab stops and bullet dot have their looks");
    ok(html.includes("const off = colW && ln.align ? Math.max(0, (colW - lineW(ln)) * (ln.align === \"center\" ? 0.5 : 1)) : 0;"), "the picture draws each description line with its alignment");
    { const wrap = get("classGuideImageWrap"), rows = fn(wrap) ? wrap([{ text: "ab\n   cd", gold: false }, { text: "\n  ef", gold: true }], 99, s => s.length, null).map(l => l.map(s => s.text).join("")) : null;
      ok(same(rows, ["ab", "   cd", "  ef"]), "the picture keeps a row's leading spaces (bold ones too), as the page's pre-wrap does: authors centre lines by hand with them (guide #83, user 2026-10-30)"); }
    ok(html.includes(".cg-desc-pager > button:first-child{right:100%}") && html.includes(".cg-desc-pager > button:last-child{left:100%}") && /\.cg-desc-pager button\{[^}]*border:0;background:none;/.test(html)
      && html.includes("descK(parseFloat(desc.style.width) - side)") && html.includes("(liveLabel.clientWidth - (livePages > 1 ? 2 * CLASS_GUIDE_PAGER_SIDE : 0)) / P.w") && html.includes('</span><span class="cg-desc-pager" data-cg-role="descLivePager" hidden>'),
      "the description pager is a bare < > just outside the box's sides, with room kept for it on the guide page and step 1's live box, whose pager sits outside the clipping wrap (user 2026-10-30)");
    // Character formats (user 2026-10-30): __underline__ (Ctrl+U, one undo step like Ctrl+B) and five font sizes for the selected characters only
    { const runs = get("classGuideInlineRuns"), size = get("classGuideDescSize"), sizeAt = get("classGuideDescSizeAt"), wrap = get("classGuideImageWrap"), imgRuns = get("classGuideImageRuns");
      const R = (text, b, u, z) => ({ text, b, u, z });
      ok(fn(runs) && same(runs("a**b__c**d__⇯e⇳"), [R("a", false, false, ""), R("b", true, false, ""), R("c", true, true, ""), R("d", false, true, ""), R("e", false, false, "xxl")]), "bold, underline and sizes read as stretches of one look, overlapping freely");
      ok(rich("**a__b**c__") === "<strong>a</strong><strong><u>b</u></strong><u>c</u>" && para("⇿⇡**A**⇳\n• __b__") === '<span class="cg-para is-center"><span class="cg-fs-l"><strong>A</strong></span></span><span class="cg-para is-bullet"><span class="cg-bullet">• </span><u>b</u></span>', "each stretch carries its own tags (well-formed HTML however the formats overlap); a line's alignment mark and bullet stay outside them");
      ok(fn(size) && same(size("⇿ab\n• cd", 1, 3, "l"), { value: "⇿⇡ab⇳\n• cd", start: 2, end: 4 }) && same(size("⇡abcdef⇳", 3, 5, "xl"), { value: "⇡ab⇳⇮cd⇳⇡ef⇳", start: 5, end: 7 }) && same(size("ab\ncd", 1, 4, "xl"), { value: "a⇮b⇳\n⇮c⇳d", start: 2, end: 7 }), "a size goes on the selected characters only (the rest of the line and a size around them kept), closed at each line's end, after a line's alignment mark");
      ok(fn(size) && same(size("**abc**", 2, 5, "l"), { value: "**⇡abc**⇳", start: 3, end: 6 }) && same(size("**⇡abc**⇳", 3, 6, ""), { value: "**abc**", start: 2, end: 5 }) && size("ab", 1, 1, "l") === null, "ปกติ takes the size back off, bold stays as it was, and with nothing selected the icons do nothing (as Ctrl+B)");
      ok(fn(sizeAt) && sizeAt("a⇡bc⇳d", 2, 4) === "l" && sizeAt("a⇡bc⇳d", 0, 4) === null && sizeAt("a⇡bc⇳d", 4, 4) === "l" && sizeAt("ab", 1, 1) === "", "the lit size icon follows the selection (none when it mixes sizes; a caret: the letter before it)");
      ok(readEditor(tag("ROOT", tag("U", tx("u")), { nodeType: 1, tagName: "SPAN", className: "cg-fs-xl", childNodes: [tag("STRONG", tx("b"))] })) === "__u__⇮**b**⇳", "the editor reads underline and a size stretch back as their marks");
      { const ln = fn(wrap) && fn(imgRuns) ? wrap(imgRuns("a⇯__b__⇳"), 99, s => s.length, null)[0] : null;
        ok(ln && ln.h === 2 && same(ln.map(s => [s.text, !!s.u, s.z || ""]), [["a", false, ""], ["b", true, "xxl"]]), "the picture keeps underline and size per stretch, and a line with bigger letters is taller"); }
      ok(html.includes('format(isB ? "bold" : "underline")') && html.includes("descEd.edit((v, a, z) => classGuideDescSize(v, a, z, b.dataset.cgSize))"), "Ctrl+U underlines like Ctrl+B (never the browser's own toggle, one undo step) and the size icons edit through the box's undo"); }
    ok(html.includes("const GUIDE_ZOOM_STEPS = [1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4];") && html.includes('html.tool-guide-reader.guide-zoomed .cg-page[data-mode="reader"]{transform:scale(var(--guide-zoom,1));transform-origin:0 0}')
      && html.includes("zoom = (bounds.width / guidePage.clientWidth || 1) / own;") && html.includes("(guide ? setGuideZoom : setToolZoom)(next,"),
      "the guide page (not the editor) zooms to 400 % like Skill Details (Ctrl + / - / 0, Ctrl + wheel, the pill), and fitReader divides the zoom out so it only magnifies (user 2026-10-30)");
    { const a = html.indexOf("function classGuideMountEditor("), body = a < 0 ? "" : html.slice(a, html.indexOf("\nfunction ", a + 10)), api = /const api = \{([^}]*)\}/.exec(body);
      const names = api ? api[1].split(",").map(s => s.trim()).filter(s => /^[A-Za-z_$][\w$]*$/.test(s)) : [];
      const missing = names.filter(n => !new RegExp("(const|let|var|function)\\s+" + n.replace(/\$/g, "\\$") + "\\b|[,{(]\\s*" + n.replace(/\$/g, "\\$") + "\\s*(=|,|\\))").test(body.replace(/const api = \{[^}]*\}/, "")));
      ok(api && names.length > 3 && !missing.length, "every shorthand name in the description editor's api object is defined (user 2026-10-30: a renamed bold() left `bold` there, and the ReferenceError stopped the whole class guide tool): " + missing.join(", ")); }
    // Column sections (user 2026-10-30, Word's): คอลัมน์ 1 / 2 / 3 for the selected lines, a ⇻n line starting each section
    { const cols = get("classGuideDescCols"), colsAt = get("classGuideDescColsAt"), secs = get("classGuideImageSections"), kind = get("classGuideBreakKind");
      ok(fn(kind) && kind("⇻2") === "sec" && kind(" ⇻3 ") === "sec" && kind("⇻4") === "" && kind("⇻") === "", "a line holding only ⇻1 / ⇻2 / ⇻3 is a column section line");
      ok(fn(cols) && same(cols("a\nb\nc", 2, 3, 2, 1), { value: "a\n⇻2\nb\n⇻1\nc", start: 5, end: 6 }) && same(cols("a\n⇻2\nb\n⇻1\nc", 5, 6, 1, 1), { value: "a\nb\nc", start: 2, end: 3 }), "the selected lines get their own columns (the old count back after them), and setting them back takes the section lines out");
      ok(fn(cols) && same(cols("a\n⇻2\nb", 6, 6, 3, 1), { value: "a\n⇻3\nb", start: 6, end: 6 }) && same(cols("a\n⇻2\nb", 0, 0, 3, 1), { base: 3 }) && same(cols("a\nb", 0, 3, 2, 1), { value: "⇻2\na\nb", start: 3, end: 6 }), "a caret changes the section it is in; in the first section it is the guide's own count, as before");
      ok(fn(colsAt) && colsAt("a\n⇻2\nb", 6, 6, 1) === 2 && colsAt("a\n⇻2\nb", 0, 0, 1) === 1 && colsAt("a\n⇻2\nb", 0, 6, 1) === null, "the lit คอลัมน์ button follows the cursor's section (none when the selection spans two counts)");
      ok(para("a\n⇻2\nb\n⇟\nc") === '<span class="cg-sec is-base"><span class="cg-para">a</span></span><span class="cg-sec" data-cols="2"><span class="cg-para is-secbreak" aria-hidden="true">⇻2</span><span class="cg-para">b</span></span><span class="cg-para is-pagebreak" aria-hidden="true">⇟</span><span class="cg-sec" data-cols="2"><span class="cg-para">c</span></span>'
        && para("a\nb") === '<span class="cg-para">a</span><span class="cg-para">b</span>', "with a section line the guide page wraps each section (a page break between wrappers, the section going on after it); without one, the lines as before");
      ok(editHtml("⇻3\nx") === '<section class="cg-sec" data-cols="3"><div class="is-secbreak" contenteditable="false">⇻3</div><div>x</div></section>'
        && readEditor(tag("ROOT", tag("SECTION", tag("DIV", tx("a"))), tag("SECTION", tag("DIV", tx("⇻2")), tag("DIV", tx("b")), tag("DIV", tag("BR"))), tag("DIV", tx("⇟")))) === "a\n⇻2\nb\n\n⇟", "the editor draws sections as <section> wrappers and reads them back line for line (a blank last line too)");
      ok(fn(secs) && same(secs("a\n⇻2\nb\n⇥\nc\n⇟\n⇻1\nd", 1).map(s => [s.n, s.text]), [[1, "a"], [2, "b\n⇥\nc"], [1, "d"]]) && same(get("classGuideImageDesc")("a\n⇻2\nb", false).text, "a\nb"), "the picture splits the text at its section lines (column breaks kept only where there are columns; page breaks dropped)");
      ok(html.includes('.cg-page[data-mode="reader"] > .cg-prose > .cg-desc-ref > .cg-sec[data-cols="2"],.cg-page[data-mode="author"] .cg-description.is-live .cg-rich-editor > .cg-sec[data-cols="2"]{column-count:2}')
        && html.includes("secs = Array.from(box.querySelectorAll(\":scope > .cg-sec\")), n = secs.length ? 1 : n0;") && html.includes("const [s, t] = a === z ? livePageSpan(v, a) : [a, z], r = s < t ? classGuideDescCols(v, s, t, n, base, a === z ? a : undefined) : null;")
        && fn(cols) && same(cols("a\nb\nc", 2, 3, 2, 1, 3), { value: "a\n⇻2\nb\n⇻1\nc", start: 6, end: 6 }) && html.includes("layoutDescLive(); } });   // at once, not next frame")
        && html.includes("last = value; if (api.onRender) api.onRender(); };") && html.includes("editors.description.onRender = () => { if (liveOn) layoutDescLive(); };")
        && html.includes('lineEls().length !== (last ? last.split("\\n").length : 0)) render(last);') && html.includes("|| sel.focusNode === liveEd) return fallback;") && !/descTools\.addEventListener\("click"[^\n]*\n[^\n]*\n[^\n]*\n[^\n]*setDescCols\(/.test(html),
        "sections get their columns only on the reference page (phones show plain blocks), the page outside them is one column, and the คอลัมน์ buttons edit the selected lines or the cursor's page through the box's undo, never the whole description (user 2026-10-30)");
      ok(html.includes("if (dragging) liveEd.scrollLeft = livePage * liveEd.clientWidth; else showLivePage(livePage, true);") && html.includes("if (edge) sel.extend(edge, p < livePage ? 0 : edge.childNodes.length);"), "a drag selection in the live box stays on its page: no scrolling while the button is down, its moving end held to the page (user 2026-10-30)");
      ok(html.includes("if (liveOn && e.button === 0 && e.detail < 2 && liveEd.querySelector(\":scope > .cg-sec\")){ if (secColClick(e)) e.preventDefault(); return; }"), "a click in an empty column of a section starts the text there, as without sections (user 2026-10-30: the cursor could not reach columns 2 and 3)"); }
    // Copy / cut / paste keep the formatting (user 2026-10-30): guide markup on the clipboard, pasted so it keeps exactly its own formats
    { const P = get("classGuidePasteAt");
      ok(fn(P) && same(P("**abc**", 3, "X"), { value: "**a**X**bc**", caret: 6 }) && same(P("**abc**", 2, "X"), { value: "X**abc**", caret: 1 }) && same(P("**abc**", 5, "**X**"), { value: "**abc****X**", caret: 12 }) && same(P("⇡abc⇳", 2, "X"), { value: "⇡a⇳X⇡bc⇳", caret: 4 }),
        "a paste inside bold or a size keeps its own look (the run closes before it and opens again after it), and at a run's edge it goes outside the run (no empty ** pair)");
      ok(fn(P) && same(P("ab", 1, "⇿X"), { value: "aXb", caret: 2 }) && same(P("ab\ncd", 3, "⇾X\nY"), { value: "ab\n⇾X\nYcd", caret: 7 }), "a pasted line's alignment mark stays only where the paste starts a line");
      ok(html.includes('editor.addEventListener("copy", putClip);') && html.includes("e.clipboardData.setData(CLASS_GUIDE_CLIP, md);") && html.includes("const md = e.type === \"paste\" && transfer ? transfer.getData(CLASS_GUIDE_CLIP) : \"\"; if (md){ pasteMarked(md); return; }"),
        "Ctrl+C / Ctrl+X put the guide markup on the clipboard and a paste of it in a guide box keeps the formats (one Ctrl+Z step); other pastes stay plain text"); }
    ok(html.includes(".rsim-cell{container-type:inline-size}") && /\.rsim-plus\{--rsim-plus:clamp\(7px,35cqi,15px\);[^}]*width:var\(--rsim-plus\); height:var\(--rsim-plus\);/.test(html), "the unspent-point ↑ marker is sized with its cell, as the note star is (user 2026-10-30: a fixed 15 px looked too big on the guide view's small cells)");
  }
  const shotDoc = sandbox.document, createBefore = shotDoc.createElement, dots=[];
  try {
    shotDoc.createElement = () => { const d={style:{},removed:false,remove(){this.removed=true;},animate(frames,opts){this.frames=frames;this.opts=opts;return this.animation={cancel(){this.cancelled=true;}};}};dots.push(d);return d; };
    let hits=0;const host={appendChild(){}};
    const cancel=vm.runInContext("fireShot",sandbox)({x:10,y:20},{x:110,y:20},false,()=>hits++,host);
    ok(dots.length === 3 && dots.every(d=>d.className === "sk-shot") && dots[0].frames[5].transform.includes("-35px"), "shared light ball has two trailing dots and an arcing flight");
    dots[1].animation.onfinish();dots[2].animation.onfinish();ok(hits === 0,"trailing balls cannot reveal the note early");
    dots[0].animation.onfinish();ok(hits === 1,"head arrival reveals the note exactly once");
    cancel();ok(dots.every(d=>d.removed && d.animation.cancelled && !d.animation.onfinish),"closing a note cancels and removes every light ball");
  } finally { shotDoc.createElement=createBefore; }
  const embedded = vm.runInContext("CLASS_GUIDES", sandbox);
  ok(Array.isArray(embedded), "embedded guides use a data array");
  { const ids = embedded.map((g, i) => Number.isInteger(g.id) && g.id > 0 ? String(g.id) : String(i + 1)); ok(new Set(ids).size === ids.length, "embedded guide numbers are unique (link #skill-simulator/<number>): " + ids.join(", ")); embedded.forEach((g, i) => ok(Number.isInteger(g.id) && g.id > 0, "embedded guide " + (i + 1) + " has a running number id (1, 2, 3 ...)")); }
  { // new guides are numbered by the Worker from GUIDE_NUM_FLOOR + 1 (2026-11-13), so no embedded number (tombstones included) may pass the floor
    const floor = +((fs.readFileSync(path.join(repoRoot, "12t_projects/donate-worker/wrangler.toml"), "utf8").match(/^GUIDE_NUM_FLOOR = "(\d+)"/m) || [])[1]);
    const nums = [...embedded.map((g) => g.id), ...[...html.matchAll(/^\s*\/\/ #(\d+) removed/gm)].map((m) => +m[1])];
    ok(floor > 0, "GUIDE_NUM_FLOOR is read from 12t_projects/donate-worker/wrangler.toml");
    nums.filter((id) => !(id <= floor)).forEach((id) => ok(false, `guide #${id} is above GUIDE_NUM_FLOOR ${floor}: a new embedded guide number would collide with live numbers`));
  }
  { // classGuideSameGuide (ส่งไกด์'s identical-guide warning, 2026-11-13): the same content in any key order is the same guide; id, PVE / PVP and the
    // upload stamp (date, published) are left out; any real change counts. Fixed pairs (it was compared with the retired guide manager's gmSameGuide).
    const same = vm.runInContext("typeof classGuideSameGuide === 'function' ? classGuideSameGuide : null", sandbox), g = embedded[0];
    const reordered = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(g).reverse())));
    const yes = [[g, reordered], [g, { ...g, modes: ["pvp"], id: 999 }], [g, { ...g, published: "2020-01-01T00:00:00Z", date: "2020-01-01" }]];
    const no = [[g, { ...g, title: g.title + " v2" }], [g, { ...g, build: { ...g.build, level: g.build.level - 1 } }], [g, { ...g, notes: { ...(g.notes || {}), 101: "x" } }]];
    ok(!!same && yes.every(([a, b]) => same(a, b) === true) && no.every(([a, b]) => same(a, b) === false), "classGuideSameGuide: same content in any key order (id, PVE / PVP and the upload stamp left out) is the same guide, any real change is not");
  }
  embedded.forEach((guide,i) => { try { norm(guide); ok(true,"embedded guide " + (i+1) + " validates"); } catch(e){ ok(false,"embedded guide " + (i+1) + ": " + e.message); } });
  const fixture = { cover:[101],modes:["pve"],format:"12t-class-guide",version:1,title:"Wolf guide",author:"ผู้เขียน 🐺",date:"2026-10-16",description:"First line\nSecond line",build:{server:"tot",classKey:"wolf",level:100,learned:[451,101,102,103]},notes:{"103":"Why this rank\n<script>alert('x')</script>","201":"Why I skipped this skill"} };
  const round = decode(encode(fixture));
  ok(round.author === fixture.author && round.description === fixture.description && round.notes[103] === fixture.notes[103] && round.notes[201] === fixture.notes[201], "UTF-8, multiline notes and skipped-skill notes round-trip as plain text");
  ok(round.build.learned.join() === "101,102,103,451", "export normalizes build ordering");
  for (const server of ["og", "tot", "tto"]){
    const tagged = {...fixture, build:{...fixture.build,server,level:server === "tot" ? 100 : 95,learned:[101,102,103]}};
    const code = encode(tagged), restored = decode(code);
    ok(JSON.parse(code).build.server === server && restored.build.server === server && restored.build.level === tagged.build.level, "export/import preserve " + server + " server tag and level");
  }
  const change = patch => ({...fixture,...patch});
  rejects(()=>decode("not JSON"),"reject malformed codes"); rejects(()=>decode("x".repeat(131073)),"limit import size");
  rejects(()=>norm(change({version:2})),"reject unsupported format version"); rejects(()=>norm(change({author:""})),"require author for export"); ok(norm(change({date:""})).date === "" && !html.includes('data-cg-field="date"'), "a guide needs no date from the author, the editor has no date field (the upload stamps it, user 2026-10-23)");rejects(()=>norm(change({date:"2026-02-30"})),"reject an impossible date");rejects(()=>norm(change({date:"16/10/2026"})),"reject a date in the wrong format");
  ok(html.split('<span>คัดลอกรูป</span></button>').length - 1 === 2 && html.includes('{ act: "copyImage", icon: "copy"') && vm.runInContext("CLASS_GUIDE_COPY_MAX", sandbox) < 10e6 && vm.runInContext("typeof classGuideCopyImage", sandbox) === "function", "คัดลอกรูป sits in the reader row, step 6 and the guide menu, and its 2K fallback starts below Discord's 10 MB");
  { const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);   // the embedded date is the upload day: no later than tomorrow (UTC), which also stops a Buddhist-era year
    ok(norm(change({date:"2569-10-20"})).date === "", "a Buddhist-era year (20/10/2569 wrapped to 2031-07-05 in two codes) is dropped, not kept"); ok(norm(change({date:day(2)})).date === "", "a guide date after tomorrow (UTC) is dropped");
    ok(norm(change({date:day(0)})).date === day(0) && norm(change({date:day(1)})).date === day(1), "today and tomorrow (UTC) pass, so a guide uploaded today in Thailand never looks future");
    ok(norm(change({date:day(0)}),{draft:true}).date === "" && norm(change({date:"2569-10-20"}),{draft:true}).date === "", "the author's draft carries no date: an imported code's date is dropped (the upload stamps it)");
    const isNew = vm.runInContext("classGuideIsNew", sandbox), t0 = Date.parse("2026-10-23T05:00:00Z"), at = (ms) => new Date(t0 + ms).toISOString().slice(0, 19) + "Z";
    ok(isNew({ published: at(0) }, t0) && isNew({ published: at(0) }, t0 + 864e5 - 1000) && !isNew({ published: at(0) }, t0 + 864e5) && !isNew({ published: at(0) }, t0 + 864e5 + 1000), "a guide is new for 24 hours after its upload stamp");
    ok(!isNew({ date: day(0) }, Date.now()) && !isNew({}, Date.now()) && !isNew(null, Date.now()) && !isNew({ published: "soon" }, Date.now()) && !isNew({ published: at(3 * 36e5) }, t0), "a guide with no stamp (every guide before 2026-10-23), a broken one or one stamped in the future is never new");
    ok(isNew({ published: at(-1000) }, t0 - 5000) && !isNew({ published: at(3 * 36e5) }, t0), "a clock a few seconds behind the stamp still shows the badge");
    ok(/const isNew = g => classGuideIsNew\(g\);/.test(html) && !/isToday|localDay\(/.test(html), "the home slide's ใหม่ badge and ordering use the 24-hour check, not the calendar day");
    const bkk = (iso) => new Date(Date.parse(iso) + 7 * 36e5).toISOString().slice(0, 10);
    vm.runInContext("CLASS_GUIDES", sandbox).forEach(g => { if (g && g.published !== undefined) ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(g.published) && !isNaN(Date.parse(g.published)) && g.date === bkk(g.published), "guide #" + g.id + " has a valid upload stamp whose date is that moment's day in Thailand"); }); }
  // ✅'d guides live from Discord (2026-11-13): classGuideMergeLive joins GET /api/guides ({ floor, guides: [{ num, replaces, guide, published }] }) to
  // CLASS_GUIDES; #class-guide/<N> waits for classGuideLiveReady before calling N missing; #class-guide/code/<code> shows a code read-only, never as the draft
  { const merge = vm.runInContext("typeof classGuideMergeLive === 'function' ? classGuideMergeLive : null", sandbox);
    ok(!!merge, "classGuideMergeLive(embedded, live, floor) exists (the ✅'d guides from GET /api/guides)");
    if (merge){
      const base = [{ ...fixture, id: 49, title: "Guide 49" }, { ...fixture, id: 50, title: "Old 50" }], copy = JSON.stringify(base);
      const lv = (num, replaces, extra) => ({ num, replaces, published: "2026-11-13T10:00:00Z", msg: "1", guide: { ...fixture, id: num, published: "2026-11-13T10:00:00Z", date: "2026-11-13", ...extra } });
      const run = (live, floor = 106) => { try { return merge(base, live, floor); } catch (e) { return { err: e.message }; } };
      const ids = (r) => Array.isArray(r) ? r.map((g) => g.id + ":" + g.title).join(", ") : JSON.stringify(r);
      ok(run(null) === base, "classGuideMergeLive(embedded, null) returns the embedded array itself");
      ok(ids(run([lv(107, null, { title: "New 107" })])) === "49:Guide 49, 50:Old 50, 107:New 107", "classGuideMergeLive adds a live guide numbered 107 with id 107 (got " + ids(run([lv(107, null, { title: "New 107" })])) + ")");
      ok(ids(run([lv(50, 50, { title: "New 50" })])) === "49:Guide 49, 50:New 50", "classGuideMergeLive: a live guide numbered 50 takes embedded guide 50's place, one entry (got " + ids(run([lv(50, 50, { title: "New 50" })])) + ")");
      ok(ids(run([lv(30, null, { title: "Low 30" }), lv(49, null, { title: "Takeover 49" }), lv(50, 49, { title: "Wrong 50" })])) === "49:Guide 49, 50:Old 50", "classGuideMergeLive skips a live guide numbered at or below the floor unless it replaces the embedded guide of that number (a blank Worker floor must never take #1's place; got " + ids(run([lv(30, null, { title: "Low 30" }), lv(49, null, { title: "Takeover 49" }), lv(50, 49, { title: "Wrong 50" })])) + ")");
      ok(/!\(Number\.isInteger\(ans\.floor\) && ans\.floor > 0\)/.test(html), "classGuideLoadLive ignores an answer whose floor is not a whole number of 1 or more");
      ok(ids(run([lv(40, 40, { title: "Back 40" })])) === "49:Guide 49, 50:Old 50", "classGuideMergeLive skips a live guide replacing 40 (at or below the floor 106) when no embedded guide 40 exists: a removed number (got " + ids(run([lv(40, 40, { title: "Back 40" })])) + ")");
      ok(ids(run([{ num: 108, replaces: null, published: "2026-11-13T10:00:00Z", guide: { format: "garbage" } }, { num: 109, replaces: null, guide: "TG3garbage" }, { num: 110, replaces: null, guide: { ...fixture, id: 110, modes: [] } }])) === "49:Guide 49, 50:Old 50", "classGuideMergeLive skips a live guide that fails classGuideNormalize (got " + ids(run([{ num: 108, guide: { format: "garbage" } }])) + ")");
      ok(ids(run([lv(111, null, { title: "First 111" }), lv(111, null, { title: "Second 111" })])) === "49:Guide 49, 50:Old 50, 111:First 111", "classGuideMergeLive keeps only the first of two live guides with the same number");
      ok(ids(run([null, { num: "112", guide: { ...fixture } }, { num: 0, guide: { ...fixture } }, lv(113, null, { title: "Ok 113" })])) === "49:Guide 49, 50:Old 50, 113:Ok 113", "classGuideMergeLive skips a live item with no positive integer number");
      ok(JSON.stringify(base) === copy, "classGuideMergeLive must not change the embedded array or its guides");
      ok(merge(embedded, [], 106).length === embedded.length, "classGuideMergeLive with an empty live list keeps every embedded guide");
    }
    ok(/^let classGuideLiveDone = [^\n]*; const classGuideLiveReady = new Promise\(/m.test(html) && /^async function classGuideLoadLive\(\)\{[\s\S]*?DONATE_API \+ "\/api\/guides"[\s\S]*?finally \{ classGuideLiveDone\(\); \}\r?\n\}/m.test(html),
      "classGuideLoadLive fetches DONATE_API/api/guides and settles classGuideLiveReady on success and on failure");
    ok(/^if \(typeof requestIdleCallback === "function"\) requestIdleCallback\(\(\) => classGuideLoadLive\(\), \{ timeout: \d+ \}\); else setTimeout\(classGuideLoadLive, \d+\);/m.test(html) && (html.match(/classGuideLoadLive\(/g) || []).length === 2,
      "classGuideLoadLive must be started once, after first paint (requestIdleCallback, else setTimeout), and called nowhere else");
    const routeSrc = (html.match(/^function route\(\)\{[\s\S]*?\n\}/m) || [""])[0];
    ok(/deepSkill === "code"[^\n]*\._classGuide\.openCode\(/.test(routeSrc), "route() has a #class-guide/code/<code> branch that opens the code with openCode");
    ok(/deepSkill && [^\n]*classGuideLiveReady\.then\(/.test(routeSrc), "route(): #class-guide/<N> for a number not embedded waits for classGuideLiveReady before showing the list");
    const openCodeSrc = (html.match(/^  const openCode = async [\s\S]*?\n  \};/m) || [""])[0];
    ok(openCodeSrc && /classGuideUnpack\(/.test(openCodeSrc) && /openGuide\([^\n]*"code"[,)]/.test(openCodeSrc) && !/storageKey|stepKey|saveDraft|localStorage|draft =|startAuthor/.test(openCodeSrc),
      "openCode decodes with classGuideUnpack and opens the guide read-only (openGuide ..., \"code\"), never writing the author's draft key");
    ok(/currentId = preview \|\| code \? null : id;/.test(html), "a code preview has no guide number, so it counts no GoatCounter view and saves no tries");
    // final review 2026-11-13: a shared #class-guide/code/ link must not pass for a published guide, and the owner sees why a guide would be dropped after ✅
    ok(/const json = await classGuideUnpack\(code\); guide = classGuideImport\(json\); try \{ classGuideNormalize\(JSON\.parse\(json\)\); \} catch \(e\) \{ why = e\.message; \}/.test(openCodeSrc) && /openGuide\(guide, "code", null, false, why\)/.test(openCodeSrc),
      "openCode runs the strict classGuideNormalize (the check classGuideMergeLive makes after ✅) on the decoded code and passes its reason to openGuide");
    const fillSrc = (html.match(/^  function fillReader\(preview, unreviewed = null\)\{[^\n]*\n[^\n]*\n[^\n]*\n/m) || [""])[0];
    ok(/fillReader\(preview, code \? why : null\);/.test(html) && /kind\.classList\.toggle\("is-unreviewed", unreviewed !== null\);/.test(fillSrc) && fillSrc.includes('unreviewed !== null ? "ตัวอย่างไกด์ ยังไม่ผ่านการตรวจ" + (unreviewed ? " · ขึ้นเว็บไม่ได้: " + unreviewed : "")'),
      "a #class-guide/code/ preview's top line says ตัวอย่างไกด์ ยังไม่ผ่านการตรวจ (never PLAYER GUIDE), plus · ขึ้นเว็บไม่ได้: <reason> when the strict check fails");
    ok(/\.cg-page\[data-mode="reader"\] \.cg-reader \.cg-kicker\.is-unreviewed\{display:block;/.test(html), "the unreviewed line is shown in reader mode, where the plain kicker is hidden");
    { const norm = vm.runInContext("classGuideNormalize", sandbox); let why = ""; try { norm({ ...fixture, cover: [] }); } catch (e) { why = e.message; }
      ok(/[฀-๿]/.test(why), "the strict classGuideNormalize gives a Thai reason for a guide that would be dropped (got " + JSON.stringify(why) + ")"); } }
  // ส่งไกด์ (2026-11-13): step 6 posts the guide code to the Worker's POST /guide (fields code and replaces); a guide whose title and author match one on
  // the site (embedded or live) goes as its update (#N filled for the author, who may clear it); an identical one gets a warning; one send at a time
  { const find = vm.runInContext("typeof classGuideFindSame === 'function' ? classGuideFindSame : null", sandbox);
    ok(!!find, "classGuideFindSame(guides, draft) exists (ส่งไกด์'s อัปเดตไกด์เดิม #N)");
    if (find){
      const gs = [{ ...fixture, id: 49, title: "Wolf  PVE   Guide", author: "Kong" }, { ...fixture, id: 50, title: "Other", author: "Kong" }, { ...fixture, id: 107, title: "Live one", author: "Mew" }];
      ok(find(gs, { title: "  wolf pve guide ", author: " KONG" }) === 49, "classGuideFindSame finds a guide by title and author, ignoring case, the ends' spaces and runs of spaces (got " + find(gs, { title: "  wolf pve guide ", author: " KONG" }) + ")");
      ok(find(gs, { title: "LIVE ONE", author: "mew" }) === 107, "classGuideFindSame finds a live guide (numbered 107) too");
      ok(find(gs, { title: "Wolf PVE Guide", author: "Someone" }) === null && find(gs, { title: "Wolf PVE Guide 2", author: "Kong" }) === null && find(gs, { title: "", author: "" }) === null && find(gs, null) === null && find([], { title: "Other", author: "Kong" }) === null,
        "classGuideFindSame returns null when no guide has both the title and the author (or the draft has none)");
      ok(find([...gs, { ...fixture, id: 112, title: "other", author: "kong" }], { title: "Other", author: "Kong" }) === 112, "classGuideFindSame picks the last of two matching guides (the newest)");
    }
    const sendCode = vm.runInContext("typeof classGuideSendCode === 'function' ? classGuideSendCode : null", sandbox), submit = vm.runInContext("typeof classGuideSendSubmit === 'function' ? classGuideSendSubmit : null", sandbox);
    const errs = vm.runInContext("typeof CLASS_GUIDE_SEND_ERRORS === 'object' ? CLASS_GUIDE_SEND_ERRORS : null", sandbox), errText = vm.runInContext("typeof donateErrorText === 'function' ? donateErrorText : null", sandbox);
    ok(!!sendCode && !!submit && !!errs, "classGuideSendCode(code, replaces), classGuideSendSubmit(ui) and CLASS_GUIDE_SEND_ERRORS exist");
    if (errs && errText){
      ok(["rate", "closed", "upstream", "origin", "method", "network"].every((k) => typeof errs[k] === "string" && /[\u0E00-\u0E7F]/.test(errs[k])) && !/สลิป/.test(JSON.stringify(errs)), "CLASS_GUIDE_SEND_ERRORS has a Thai text for rate, closed, upstream, origin, method and network, none about a slip");
      ok(errText({ ok: false, error: "rate" }, errs) === errs.rate && errText({ ok: false, error: "closed" }, errs) === errs.closed && errText({ ok: false, error: "invalid", message: "โค้ดไกด์ไม่ถูกต้อง" }, errs) === "โค้ดไกด์ไม่ถูกต้อง" && errText({ ok: false, error: "teapot" }, errs) === errs.network && errText(null, errs) === errs.network,
        "the guide send's errors map like donateErrorText: its own text per code, the Worker's message for invalid, network for anything else");
      ok(errText({ ok: false, error: "rate" }) === vm.runInContext("DONATE_ERRORS", sandbox).rate, "donateErrorText without a map still gives the ☕ slip texts");
    }
    if (sendCode && submit){
      const calls = []; sandbox.FormData = FormData; sandbox.fetch = (url, opts) => { calls.push({ url, opts }); return new Promise(() => {}); };
      try {
        sendCode("TG3\u4E00\u4E01", 52); sendCode("TG3\u4E02", null);
        const b = (i) => calls[i] && calls[i].opts && calls[i].opts.body, keys = (i) => b(i) && typeof b(i).keys === "function" ? JSON.stringify([...b(i).keys()]) : "";
        ok(calls.length === 2 && calls.every((c) => c.url === vm.runInContext("DONATE_API", sandbox) + "/guide" && c.opts.method === "POST" && !("headers" in c.opts) && c.opts.body instanceof FormData) && keys(0) === '["code","replaces"]' && b(0).get("code") === "TG3\u4E00\u4E01" && b(0).get("replaces") === "52" && b(1).get("replaces") === "",
          "classGuideSendCode posts FormData with exactly code and replaces (empty for a new guide) to DONATE_API/guide, no custom headers (got " + JSON.stringify(calls.map((c) => [c.url, keys(calls.indexOf(c))])) + ")");
        let codes = 0;
        const mk = (busy) => ({ busy, btn: { disabled: false }, status: { textContent: "เดิม", dataset: {} }, num: { value: "" }, code: () => { codes++; return Promise.resolve("TG3\u4E00"); }, confirm: () => Promise.resolve(false) });
        const idle = mk(true); submit(idle);
        ok(codes === 0 && idle.status.textContent === "เดิม" && idle.btn.disabled === false, "the ส่งไกด์ handler (classGuideSendSubmit) returns at once while a send is running (ui.busy)");
        const ui = mk(false); submit(ui); const during = [ui.busy, ui.btn.disabled]; submit(ui);
        ok(during[0] === true && during[1] === true && codes === 1, "classGuideSendSubmit marks the send busy and disables ส่งไกด์ before its first wait, so a second tap sends nothing (got busy " + during[0] + ", disabled " + during[1] + ", " + codes + " code reads)");
      } finally { delete sandbox.fetch; delete sandbox.FormData; }
      // the press in time (review 2026-11-13): run in a child process (the validator cannot wait); the page's sendWho / sendPaint source with stub fields
      const paintSrc = (html.match(/^  const sendWho = [^\n]*\n  async function sendPaint\(code\)\{[\s\S]*?\n  \}/m) || [""])[0];
      ok(!!paintSrc, "the editor's sendWho / sendPaint source is found (for the ส่งไกด์ timing checks)");
      if (paintSrc){
        const fn = (n) => String(vm.runInContext(n, sandbox)), json = (n) => JSON.stringify(vm.runInContext(n, sandbox));
        const script = [
          "(async () => {",
          "  let release; const classGuideLiveReady = new Promise((r) => { release = r; }); const tick = () => new Promise((r) => setTimeout(r, 0));",
          "  const nodes = { sendNum: { value: '' }, sendHint: { textContent: '', hidden: true }, sendName: { textContent: '', hidden: true } }, el = (r) => nodes[r];",
          "  let draft = { title: 'Wolf Guide', author: 'Kong' }, sendTyped = null; const CLASS_GUIDES = [{ id: 49, title: 'Other', author: 'X' }];",
          "  const classGuideUnpack = async () => JSON.stringify({ title: 'changed' });",
          "  const bodies = []; const fetch = async (url, opts) => { bodies.push(opts.body); return { json: async () => ({ ok: true }) }; };",
          "  const DONATE_API = 'https://worker.test', DONATE_ERRORS = " + json("DONATE_ERRORS") + ", CLASS_GUIDE_SEND_ERRORS = " + json("CLASS_GUIDE_SEND_ERRORS") + ";",
          ...["classGuideId", "classGuideFindSame", "classGuideSameGuide", "donateErrorText", "classGuideSendCode", "classGuideSendSubmit", "classGuideSendUnlock"].map(fn),
          paintSrc,
          "  const out = [], status = { textContent: '', dataset: {} }, ui = { busy: false, btn: { disabled: false, lastElementChild: { textContent: 'ส่งไกด์' } }, status, num: nodes.sendNum, code: async () => 'TG3\\u4E00', confirm: (code) => sendPaint(code), key: () => JSON.stringify(draft) + '\\n' + nodes.sendNum.value };",
          "  const shown = await classGuideSendSubmit({ ...ui, confirm: async () => true });",
          "  out.push({ pass: shown === false && bodies.length === 0, msg: 'a ส่งไกด์ press whose confirm step reports a #N just filled or a warning just shown sends nothing (got ' + bodies.length + ' sends)' });",
          "  const entry = sendPaint(null), press = classGuideSendSubmit(ui); await tick(); await tick();",
          "  out.push({ pass: status.textContent === 'กำลังตรวจ…', msg: 'while ส่งไกด์ waits for the live guide list its status line says กำลังตรวจ… (got ' + JSON.stringify(status.textContent) + ')' });",
          "  CLASS_GUIDES.push({ id: 107, title: 'wolf  guide', author: 'KONG' }); release();",
          "  const first = await press; await entry;",
          "  out.push({ pass: first === false && bodies.length === 0 && nodes.sendNum.value === '107' && !nodes.sendHint.hidden && nodes.sendHint.textContent.includes('#107'), msg: 'a ส่งไกด์ press made while the live guide list loads (classGuideLiveReady pending), where the list then fills #107, does not send on that press but shows the hint (got ' + JSON.stringify({ first, sends: bodies.length, num: nodes.sendNum.value, hint: nodes.sendHint.textContent }) + ')' });",
          "  out.push({ pass: !nodes.sendName.hidden && nodes.sendName.textContent.includes('#107') && nodes.sendName.textContent.includes('wolf') && nodes.sendName.textContent.includes('Kong'.toUpperCase()), msg: 'the send card names the guide #N replaces (title and author, got ' + JSON.stringify(nodes.sendName.textContent) + ')' });",
          "  const second = await classGuideSendSubmit(ui);",
          "  out.push({ pass: second === true && bodies.length === 1 && bodies[0].get('replaces') === '107' && status.textContent === 'ส่งแล้ว ไกด์จะขึ้นหลังตรวจ', msg: 'the next press sends the guide as the update of #107 (got ' + JSON.stringify({ second, sends: bodies.length, status: status.textContent }) + ')' });",
          "  const after = [ui.btn.disabled, ui.btn.lastElementChild.textContent]; classGuideSendUnlock(ui); const still = [ui.btn.disabled, status.textContent];",
          "  out.push({ pass: after[0] === true && after[1] === 'ส่งแล้ว' && still[0] === true && still[1] === 'ส่งแล้ว ไกด์จะขึ้นหลังตรวจ', msg: 'after a send ส่งไกด์ stays disabled as ส่งแล้ว while nothing changed, so a second press cannot post the guide twice (got ' + JSON.stringify({ after, still }) + ')' });",
          "  draft = { ...draft, title: 'Wolf Guide v2' }; classGuideSendUnlock(ui);",
          "  out.push({ pass: ui.btn.disabled === false && ui.btn.lastElementChild.textContent === 'ส่งไกด์' && status.textContent === '', msg: 'an edit after the send (classGuideSendUnlock) enables ส่งไกด์ again and clears ส่งแล้ว (got ' + JSON.stringify({ disabled: ui.btn.disabled, label: ui.btn.lastElementChild.textContent, status: status.textContent }) + ')' });",
          "  await classGuideSendSubmit(ui); const third = await classGuideSendSubmit(ui), sentAgain = ui.btn.disabled; nodes.sendNum.value = '108'; classGuideSendUnlock(ui);",
          "  out.push({ pass: third === true && bodies.length === 2 && sentAgain === true && ui.btn.disabled === false, msg: 'changing #N after a send enables ส่งไกด์ again too (got ' + JSON.stringify({ third, sends: bodies.length, sentAgain, disabled: ui.btn.disabled }) + ')' });",
          "  process.stdout.write(JSON.stringify(out));",
          "})().catch((e) => { process.stdout.write(JSON.stringify([{ pass: false, msg: 'the ส่งไกด์ timing checks threw: ' + String(e && e.stack || e) }])); });",
        ].join("\n");
        let results = null;
        try { results = JSON.parse(execFileSync(process.execPath, ["-"], { input: script, encoding: "utf8", timeout: 30000 })); }
        catch (e) { ok(false, "the ส่งไกด์ timing checks did not run: " + String(e.message).split("\n").slice(0, 3).join(" ")); }
        if (Array.isArray(results)) results.forEach((r) => ok(r.pass, r.msg));
      }
    }
    ok(/data-cg-role="send"[^\n]*data-cg-act="send"[^\n]*<span>ส่งไกด์<\/span>/.test(html) && /data-cg-role="send"[^\n]*อัปเดตไกด์เดิม #<input type="number"[^>]*data-cg-role="sendNum"/.test(html) && /data-cg-role="send"[^\n]*data-cg-role="sendStatus"/.test(html),
      "step 6 has the ส่งไกด์ button, the อัปเดตไกด์เดิม # number field and the send status line");
    ok(html.includes('"พบไกด์ชื่อและผู้เขียนเดียวกัน #" + ') && html.includes('" จะส่งเป็นการอัปเดต ลบเลขออกถ้าจะส่งเป็นไกด์ใหม่"') && html.includes('"ไกด์นี้เหมือน #" + ') && html.includes('" ทุกอย่าง"') && html.includes('"ส่งแล้ว ไกด์จะขึ้นหลังตรวจ"'),
      "ส่งไกด์'s hint, identical-guide warning and success texts are the brief's (2026-11-13)");
    const lines = html.split(/\r?\n/), checkLine = (needle) => lines.some((l) => l.includes(needle) && /act === "send"/.test(l));
    ok(["classGuideStatsProblem(draft.stats) || statTypo()))", "!(draft && draft.title && draft.title.trim() && draft.author", "!(draft && draft.modes && draft.modes.length)", "!(draft && draft.cover && draft.cover.length)", "buildProblems().length)) guardBuild();"].every(checkLine),
      "ส่งไกด์ runs the same checks as คัดลอกโค้ดไกด์ (stats, title and author, PVE / PVP, cover, build)");
    ok(/data-cg-role="send"[^\n]*data-cg-act="export" hidden>/.test(html) && /else if \(act === "send"\)\{ saveDraft\(\); showSendCopy\(\);/.test(html) && /sendCopyBtn\(\)\.hidden = !sendTried;/.test(html), "the send card's คัดลอกโค้ดไกด์ starts hidden and shows once ส่งไกด์ has been pressed (the send button then fills the column)");
    ok(/\.cg-send-num input::-webkit-inner-spin-button\{-webkit-appearance:none/.test(html) && /\.cg-send-num input\{[^}]*appearance:textfield/.test(html) && /data-cg-role="sendName" hidden/.test(html), "the update-existing-guide # field has no up / down stepper, and the send card has its name line for the guide being replaced");
    ok(/else if \(act === "send"\)\{[^\n]*classGuideSendSubmit\(sendUi\)/.test(html) && /code: \(\) => classGuidePack\(collect\(\)\)[^\n]*key: \(\) => JSON\.stringify\(draft\) \+ "\\n" \+ el\("sendNum"\)\.value/.test(html) && /draft = collect\(\); [^\n]*classGuideSendUnlock\(sendUi\);/.test(html) && /el\("sendNum"\)\.addEventListener\("input", [^\n]*classGuideSendUnlock\(sendUi\)/.test(html) && /await classGuideLiveReady;/.test((html.match(/async function sendPaint\([\s\S]*?\n  \}/) || [""])[0]),
      "the ส่งไกด์ branch sends classGuidePack(collect()) (the code คัดลอกโค้ดไกด์ copies) through classGuideSendSubmit, #N waits for the live guides, and every draft or #N edit runs classGuideSendUnlock"); }
  rejects(()=>norm(change({build:{...fixture.build,server:"og"}})),"reject ToT EX on BB");
  rejects(()=>norm(change({build:{...fixture.build,learned:[102]}})),"reject orphan rank");
  rejects(()=>norm(change({build:{...fixture.build,learned:[101,101]}})),"reject duplicate learned ids");
  rejects(()=>norm(change({build:{...fixture.build,classKey:"constructor"}})),"reject inherited class names");
  rejects(()=>norm(change({build:{...fixture.build,server:["tot"]}})),"require a string server key");
  rejects(()=>norm(change({build:{...fixture.build,server:undefined}})),"require server tag");
  rejects(()=>norm(change({build:{...fixture.build,server:"unknown"}})),"reject unknown server tag");
  rejects(()=>norm(change({notes:{"999":"unknown"}})),"reject unknown note anchor");
  rejects(()=>norm(change({notes:{"451":"x".repeat(3001)}})),"limit per-skill note length");
  { const slot = vm.runInContext("SKILL_SIM_EX.cat[1]", sandbox); slot.placeholder = true;   // every ToT slot is published since 2026-10-31; the guard stays for one the site blanks again
    rejects(()=>norm(change({build:{...fixture.build,classKey:"cat",learned:[]},notes:{"452":"not published"}})),"reject unpublished EX note anchor"); slot.placeholder = false; }
  ok(norm(change({title:"",author:"",date:""}),{draft:true}).title === "", "allow unfinished local drafts");
  rejects(()=>norm(change({modes:undefined})),"require PVE / PVP for export (user 2026-10-20)"); rejects(()=>norm(change({modes:[]})),"an empty PVE / PVP list is not a choice"); rejects(()=>norm(change({modes:["pvx"]})),"reject an unknown mode");
  ok(norm(change({modes:undefined}),{draft:true}).modes === undefined && norm(change({modes:["pvx"]}),{draft:true}).modes === undefined, "a draft may lack PVE / PVP, and drops an unknown one");
  ok(norm(change({modes:["pvp","pve"]})).modes.join() === "pve,pvp" && decode(encode(change({modes:["pve","pvp"]}))).modes.join() === "pve,pvp", "both modes are kept, in CLASS_GUIDE_MODES order, and survive export / import");
  ok(decode(encode(change({description:"⇿Title\n⇾right\n⇟\n\tTab\n• one\n• **two**"}))).description === "⇿Title\n⇾right\n⇟\n\tTab\n• one\n• **two**", "the description's line marks, tabs and bullets survive export / import (user 2026-10-29)");
  ok(embedded.every(g => Array.isArray(g.modes) && g.modes.length), "every embedded guide has PVE / PVP (user 2026-10-20)");
  { const old = {...fixture, patch:"1.57"}; delete old.date; const opened = decode(JSON.stringify(old)); ok(opened.date === "" && !("patch" in opened), "an old code with a patch and no date still opens in the editor"); ok(typeof encode(opened) === "string", "and exports without asking for a date"); }
  // Short code (user 2026-10-16): the page's compact form and scripts/guide_code.js agree, and every embedded guide survives the round trip.
  { if (!sandbox.btoa) sandbox.btoa = btoa; if (!sandbox.atob) sandbox.atob = atob;
    const compact = vm.runInContext("classGuideCompact", sandbox), expand = vm.runInContext("classGuideExpand", sandbox), gc = require(path.join(__dirname, "guide_code.js"));
    const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    const withStats = norm({...fixture, stats:{agi:120,lck:40}});
    ok(same(expand(compact(norm(fixture))), norm(fixture)) && same(expand(compact(withStats)), withStats), "compact guide form expands back to the same guide (page)");
    ok(same(gc.expand(compact(withStats)), withStats) && same(expand(gc.compact(withStats)), withStats), "page and scripts/guide_code.js use the same compact form");
    ok(same(norm(gc.decode(gc.encode1(withStats))), withStats) && /^12TG1\.[A-Za-z0-9_-]+$/.test(gc.encode1(withStats)), "format 1 codes (12TG1.) still decode");
    ok(gc.encode(withStats).length < gc.encode1(withStats).length * 0.7, "format 2 codes are well under the format 1 length (fixture)");
    // A long text-heavy guide deflates well in both formats (guide 12: 0.72), so an embedded guide only has to be shorter than its format 1 code (user 2026-10-17).
    embedded.forEach((g, i) => { const n = norm(g); ok(same(norm(gc.decode(gc.encode(n))), n) && gc.encode(n).length < gc.encode1(n).length, "embedded guide " + (i + 1) + " round-trips through a format 2 code, shorter than its format 1 code"); });
    // Format 2 (TG2., binary): the page and scripts/guide_code.js write the same bytes and read each other back, emoji and non-Thai text included.
    { const bin = vm.runInContext("classGuideBinary", sandbox), fromBin = vm.runInContext("classGuideFromBinary", sandbox);
      const odd = norm({...fixture, title:"Guide 🐺 **ทอง** ñ é 中文", author:"ผู้เขียน 🐺", description:"บรรทัด 1\nline 2 ✓", stats:{atk:0,lck:512}});
      ok(same(Array.from(bin(odd)), Array.from(gc.classGuideBinary(odd))), "page and scripts/guide_code.js write identical format 2 bytes");
      rejects(()=>bin({...odd, date:"2569-10-20"}), "the page's format 2 encoder refuses a date its 2 bytes cannot hold (never wraps)"); rejects(()=>gc.classGuideBinary({...odd, date:"2569-10-20"}), "guide_code.js refuses it too");
      ok(same(norm(fromBin(bin(odd))), odd) && same(norm(gc.classGuideFromBinary(Buffer.from(bin(odd)))), odd), "format 2 binary reads back emoji, accents, CJK, bold markers, newlines, stat 0 and 512");
      // description columns (user 2026-10-21): 2 or 3 in block 0x43, 1 not stored (older codes unchanged); both codecs and format 1 agree
      const cols3 = norm({...fixture, descCols:3});
      ok(cols3.descCols === 3 && norm({...fixture, descCols:1}).descCols === undefined && same(Array.from(bin(norm(fixture))), Array.from(bin(norm({...fixture, descCols:1})))) && same(Array.from(bin(cols3)), Array.from(gc.classGuideBinary(cols3))) && same(norm(fromBin(bin(cols3))), cols3) && same(norm(gc.classGuideFromBinary(Buffer.from(bin(cols3)))), cols3) && same(expand(gc.compact(cols3)), cols3) && same(gc.expand(compact(cols3)), cols3), "description columns round-trip in both codecs and format 1; one column writes nothing");
      const brk = norm({...fixture, descCols:3, description:"⇥\n⇥\nสาม\n⇥\n\n"});
      ok(brk.description === "⇥\n⇥\nสาม" && same(norm(fromBin(bin(brk))), brk) && same(norm(gc.classGuideFromBinary(Buffer.from(bin(brk)))), brk) && norm({...fixture, description:"⇥\n ⇥ \n"}).description === "", "column breaks: leading ones survive both codecs, trailing ones and a text of only breaks are dropped");
      rejects(()=>norm({...fixture, descCols:4}), "a finished guide refuses 4 description columns"); ok(vm.runInContext("classGuideNormalize", sandbox)({...fixture, descCols:"x"}, { draft:true }).descCols === undefined, "a draft drops a bad column count");
      ok(/^TG2\.[A-Za-z0-9_-]+$/.test(gc.encode2(odd)) && same(norm(gc.decode(gc.encode2(odd))), odd), "guide_code encode2 writes a TG2. code that still decodes to the same guide");
      let threw = false; try { fromBin(bin(odd).subarray(0, 30)); } catch (e) { threw = true; } ok(threw, "a cut-off format 2 code is rejected, not misread");
      // Shares, ตัน / ตาม and the author's order (user 2026-10-18): bit 14 = share, bit 13 = word, an optional 0x4F order block; older codes read the same.
      const OLD = "TG2.AdNNYWdAAwIMDJZqC3UYfzUwMHCF5-ekKaSXZqakMjoyMHgyMgAA";   // written by the pre-flask encoder: wolf, stats {atk:300,cha:250,lck:0}, statsPlus ["cha"]
      const od = gc.decode(OLD);
      ok(JSON.stringify(od.stats) === '{"atk":300,"cha":250,"lck":0}' && od.statsPlus.join() === "cha" && gc.encode2(od) === OLD, "a pre-flask TG2 code decodes the same and re-encodes to the same string");
      // Format 3 (user 2026-10-20: Discord ate "_" pairs as italics): "TG3" + the same bytes at 14 bits per CJK character (U+4E00 + n) + one check character.
      { const toCjk = vm.runInContext("classGuideToCjk", sandbox), fromCjk = vm.runInContext("classGuideFromCjk", sandbox), CJK = /^[一-跿]+$/;
        let agree = true, back = true;
        for (let len = 1; len <= 60; len++){
          const bytes = Array.from({ length: len }, (_, i) => (i * 97 + len * 31) & (i ? 255 : 1));   // byte 0 is the flag byte: 0 or 1
          const p = toCjk(Uint8Array.from(bytes)), n = gc.toCjk(Buffer.from(bytes));
          if (p !== n || !CJK.test(p)) agree = false;
          if (!same(Array.from(fromCjk(p)), Array.from(gc.fromCjk(n)).map(Number)) || !same(Array.from(fromCjk(p)).slice(1), bytes.slice(1)) || (fromCjk(p)[0] & 1) !== bytes[0]) back = false;
        }
        ok(agree, "page and scripts/guide_code.js write the same TG3 characters for 1-60 bytes, all in U+4E00-U+8DFF");
        ok(back, "TG3 characters read back to the same bytes for every length 1-60 (the padding byte is dropped)");
        const code = gc.encode(odd);
        ok(code.startsWith("TG3") && CJK.test(code.slice(3)) && !/[_*~|`>#:\\-]/.test(code), "guide_code encode writes a TG3 code: CJK only, nothing Discord formats");
        ok(same(norm(gc.decode(code)), odd), "a TG3 code decodes to the same guide");
        const pasted = "ไกด์หมาของผม > " + "`" + code.slice(0, 20) + " \n " + code.slice(20, 40) + "\n" + code.slice(40) + "`" + " ขอบคุณครับ";
        ok(same(norm(gc.decode(pasted)), odd), "a TG3 code still decodes inside a Discord message: text around it, backticks, spaces and line breaks");
        const at = 3 + Math.floor((code.length - 3) / 2), broken = code.slice(0, at) + String.fromCharCode(code.charCodeAt(at) ^ 1) + code.slice(at + 1);
        let msg = ""; try { gc.decode(broken); } catch (e) { msg = e.message; }
        ok(/คัดลอกใหม่/.test(msg), "a TG3 code with one changed character is refused with the copy-again message (guide_code.js)");
        rejects(() => fromCjk(broken.slice(3)), "the page refuses it too");
        rejects(() => gc.decode(code.slice(0, -5)), "a TG3 code cut short is refused");
        ok(embedded.every(g => { const n = norm(g), c3 = gc.encode(n); return c3.length < gc.encode2(n).length * 0.5 && c3.length <= 2000; }), "every embedded guide's TG3 code is under half its TG2 length and fits one Discord message (2000 characters)");
      }
      const flask = norm({...fixture, stats:{cha:"ตาม", agi:250, atk:"ตัน", vit:"70%", lck:"30%"}, statsPlus:["agi"]});
      ok(same(Array.from(bin(flask)), Array.from(gc.classGuideBinary(flask))), "page and guide_code.js write the same bytes for shares, words and author order");
      ok(same(norm(fromBin(bin(flask))), flask) && same(norm(gc.decode(gc.encode(flask))), flask), "shares, words, 250+ and the author's order round-trip through TG2");
      const flaskNoPlus = norm({...fixture, stats:flask.stats});   // the decode-only 12TG1 compact form never carried statsPlus (250+), only stats
      ok(same(expand(compact(flaskNoPlus)), flaskNoPlus), "the compact (12TG1) form keeps shares, words and order");
      const base = bin(norm({...fixture, stats:{agi:250}}));   // byte 24 = stats mask (checked 2026-10-18), bytes 25-26 = AGI's value
      ok(base[24] === 1 << 3, "TG2 layout: the stats mask is byte 24");
      ok([0x6001, 0xC032, 0x4000, 0x4065, 0x2002].every(v => { const b = Uint8Array.from(base); b[25] = v & 255; b[26] = v >> 8; try { fromBin(b); return false; } catch (e) { return true; } }), "invalid share / word bits in a TG2 code are rejected");
      // the order block is written last: [0x4F, 5, cha, agi, atk, vit, lck] for the flask guide (indices in CLASS_GUIDE_STAT_KEYS order)
      { const fb = Array.from(bin({ ...flask, modes: undefined })), at = fb.length - 7,   /* checked without the PVE / PVP block, which comes after it (user 2026-10-20) */ head = fb.slice(0, at), blk = fb.slice(at), throws = arr => { try { fromBin(Uint8Array.from(arr)); return false; } catch (e) { return true; } };
        ok(blk[0] === 0x4F && blk[1] === 5 && !throws(fb), "TG2 layout: the flask guide ends with its 7-byte order block");
        const bad = { duplicate: [...head, 0x4F, 5, blk[2], blk[2], blk[4], blk[5], blk[6]], indexEight: [...head, 0x4F, 5, blk[2], blk[3], blk[4], blk[5], 8], missingStat: [...head, 0x4F, 4, blk[2], blk[3], blk[4], blk[5]], extraUnsetStat: [...head, 0x4F, 6, ...blk.slice(2), 1], countZero: [...head, 0x4F, 0], twoBlocks: [...fb, ...blk] };
        ok(Object.values(bad).every(throws), "malformed stat order blocks are rejected (duplicate, index 8, a missing or extra stat, count 0, two blocks)"); }
      for (const v of ["max", "250", 513, -1, "0%", "ตัน "]) rejects(() => gc.encode({...flask, stats:{agi:v}}), "guide_code.js encode refuses stat value " + JSON.stringify(v));
    }
    const all = [101,102,103,104,111,121,131,141,191,194,201,294,301,394,401,411,421,431,441,451,454,461,491,494];
    ok(same(expand(compact({...norm(fixture), build:{...norm(fixture).build, learned:all}})).build.learned, all), "the 160-bit skill set keeps every slot from 101 to 494");
  }
  { const dt = vm.runInContext("classGuideDateText", sandbox); ok(dt("2026-10-16") === "16 ต.ค. 2026" && dt("") === "ยังไม่ระบุวันที่", "guide date shows as day, Thai month, year"); }
  // ความครบถ้วนของเนื้อหา (user 2026-10-20): 3 stars, + half a star each for a description of 70+ letters, 3+ skill notes, any stat, any gear; gallery cards only
  { const comp = vm.runInContext("classGuideCompleteness", sandbox), starsHtml = vm.runInContext("classGuideStarsHtml", sandbox), tipTop = vm.runInContext("classGuideRatingTip", sandbox);
    const base = { description: "", notes: {} }, three = { 101: "a", 102: "b", 111: "c" };
    ok(comp(base).stars === 3 && comp({ ...base, description: "ก".repeat(70), notes: three, stats: { atk: 100 }, gear: { weapon: [{ item: "x" }] } }).stars === 5, "a build-only guide gets 3 stars, one with all four parts 5");
    ok(comp({ ...base, description: "ก".repeat(69) }).stars === 3 && comp({ ...base, description: "ก".repeat(70) }).stars === 3.5, "a description counts from 70 letters");
    ok(comp({ ...base, description: "กิ่".repeat(30) + "**" + " \n ".repeat(20) + "**" }).stars === 3, "Thai vowel and tone marks, ** and runs of spaces or line breaks don't make a description count");
    ok(comp({ ...base, notes: { 101: "a", 102: "b" } }).stars === 3 && comp({ ...base, notes: three }).stars === 3.5, "skill notes count from 3 notes");
    ok(comp({ ...base, stats: { agi: 250 } }).stars === 3.5 && comp({ ...base, gear: { pet: [{ item: "x" }] } }).stars === 3.5, "any recommended stat or gear adds half a star");
    const c45 = comp({ ...base, description: "ก".repeat(70), notes: three, gear: { pet: [{ item: "x" }] } });
    ok(c45.stars === 4.5 && /4\.5\/5/.test(c45.label) && /สเตตัส/.test(c45.label) && /ความครบถ้วนของเนื้อหา/.test(c45.label), "the stars' label names the score and what is still missing");
    const h45 = starsHtml(4.5), h3 = starsHtml(3);
    ok((h45.match(/is-full/g) || []).length === 4 && (h45.match(/is-half/g) || []).length === 1 && !/is-empty/.test(h45), "4.5 stars draw as 4 full and 1 half");
    ok((h3.match(/is-full/g) || []).length === 3 && (h3.match(/is-empty/g) || []).length === 2 && !/is-half/.test(h3), "3 stars draw as 3 full and 2 empty");
    ok(embedded.every(g => [3, 3.5, 4, 4.5, 5].includes(comp(norm(g)).stars)), "every embedded guide gets 3-5 stars in half steps");
    // ดาวฟ้า (ละเอียดยิบ) (user 2026-10-30): all five stars plus 1000+ letters of description and 6+ skill notes
    { const six = { 101: "a", 102: "b", 111: "c", 112: "d", 121: "e", 122: "f" }, full = { ...base, notes: six, stats: { atk: 100 }, gear: { weapon: [{ item: "x" }] } };
      ok(comp({ ...full, description: "ก".repeat(1000) }).top === true && comp({ ...full, description: "ก".repeat(999) }).top === false && comp({ ...full, description: "ก".repeat(1000), notes: three }).top === false && comp({ ...full, description: "ก".repeat(1000), gear: {} }).top === false,
        "aqua stars need all five stars, 1000+ letters of description and 6+ skill notes");
      const topDone = comp({ ...full, description: "ก".repeat(1000) }), near = comp({ ...full, description: "ก".repeat(640), notes: { 101: "a", 102: "b", 111: "c", 112: "d" } });
      ok((starsHtml(5, true).match(/is-top/g) || []).length === 5 && !/is-top/.test(starsHtml(5)) && /ดาวฟ้า \(ละเอียดยิบ\)/.test(topDone.label) && /ดาวฟ้า \(ละเอียดยิบ\)/.test(tipTop(topDone, false)) && /640\/1000 · 4\/6/.test(tipTop(near, true)) && !/ดาวฟ้า \(ละเอียดยิบ\)/.test(tipTop(comp(base), true)),
        "aqua stars draw as five aqua stars, the label and pop-up name them, and from five stars the editor's pop-up shows how far to them (640/1000 · 4/6)"); }
    ok(/function guideCard\([^]{0,2500}classGuideStarsHtml\(/.test(html) && /function updateSteps\(\)\{[^]{0,4000}classGuideStarsHtml\(/.test(html) && html.split("classGuideStarsHtml(").length - 1 === 3, "the stars are drawn on the gallery card and the editor's live line, nowhere else (not the reader)");
    // The page's own pop-up, not the browser's tooltip (user 2026-10-20); in the editor it shows how far each part is from counting
    const part = (c, key) => c.parts.find(p => p.key === key), mid = comp({ ...base, description: "ก".repeat(25), notes: { 101: "a", 102: "b" }, gear: { pet: [{ item: "x" }] } });
    ok(part(mid, "desc").now === 25 && part(mid, "desc").min === 70 && !part(mid, "desc").ok && part(mid, "notes").now === 2 && part(mid, "notes").min === 3 && part(mid, "gear").ok && !part(mid, "stats").ok, "each part reports whether it counts and, for the description and notes, how far it is");
    const tip = vm.runInContext("classGuideRatingTip", sandbox), tEd = tip(mid, true), tGal = tip(mid, false);
    ok(/ความครบถ้วนของเนื้อหา/.test(tEd) && /3\.5/.test(tEd) && /25\/70/.test(tEd) && /2\/3/.test(tEd) && (tEd.match(/is-miss/g) || []).length === 3 && (tEd.match(/is-ok/g) || []).length === 1, "the editor pop-up names the score and shows 25/70 letters and 2/3 skills");
    ok(!/\/70|\/3 /.test(tGal) && (tGal.match(/is-miss/g) || []).length === 3, "the gallery pop-up lists the parts without the progress numbers");
    ok(!/\.title = done\.label/.test(html) && /data-cg-role="ratingStars"/.test(html), "no browser tooltip on the stars; the editor has its live stars line");
    ok(!/requestFullscreen|cgEnterFullscreen/.test(html), "the app never enters full screen by itself (user 2026-10-30: the guide reader's auto full screen was removed)");
    ok(html.includes('.cg-page[data-mode="reader"] [data-cg-role="guideDescription"]:hover,.cg-page[data-mode="reader"] .cg-note-item:hover{transform:translateY(-2px);filter:brightness(1.08)}')
      && html.includes("const chip = e.target.closest(\".cg-note-item\"); if (chip && guidePage.contains(chip)){ zoomNote(chip); return; }") && html.includes("if (e.target.closest('[data-cg-role=\"guideDescription\"]')) zoomDesc();")
      && html.includes("lay = classGuideDescLayout(box, current.descCols);") && html.includes("e.target.closest(\".cg-note-frame[data-card]\")) return;"),
      "the reader's description and skill notes lift on hover and open huge in the middle of the screen on a click (the description its own reference page scaled to the window), never on the note's skill icon (user 2026-10-30)");
    // The description's reference page is frozen (user 2026-10-30: changing its size, type or paging would move the lines and pages of every published guide):
    // CLASS_GUIDE_DESC_PAGE, its CSS (the guide page and step 1's live box share it) and classGuideDescLayout. A deliberate change must re-check every guide's pages first.
    { const fn = (() => { const i = html.indexOf("function classGuideDescLayout("); if (i < 0) return ""; let d = 0, j = html.indexOf("){", i) + 1; for (; j < html.length; j++){ if (html[j] === "{") d++; else if (html[j] === "}" && !--d) break; } return html.slice(i, j + 1).replace(/\r\n/g, "\n"); })();
      ok(html.includes("const CLASS_GUIDE_DESC_PAGE = { w: 1500, h: 330 };") && html.includes("width:1500px;min-height:0;margin:0;padding:11px 16px;font-size:19px;line-height:1.85;white-space:pre-wrap;overflow-wrap:anywhere;")
        && html.includes('.cg-desc-ref.is-paged,.cg-page[data-mode="author"] .cg-description.is-live .cg-rich-editor.is-paged{column-fill:auto;padding:11px 46px 34px}') && html.includes(".cg-desc-ref > .cg-para,.cg-description.is-live .cg-rich-editor > div{display:block;break-inside:avoid}")
        && require("crypto").createHash("sha1").update(fn).digest("hex").slice(0, 16) === "05169c6d59cf0a05",
        "the guide description's reference page (1500 x 330, 19 px, its padding, line height and paging in classGuideDescLayout) is unchanged: a change moves the lines and pages of every published guide (user 2026-10-30)"); }
    ok(html.includes('const f = frame.cloneNode(true); ["data-card", "role", "tabindex", "title"].forEach(a => f.removeAttribute(a));') && html.includes(".cg-zoom-note-head .cg-note-frame{flex:none;width:3.2em;height:3.2em}"), "the note big view shows the chip's own ring frame, not a square icon cropped to a circle (user 2026-10-30)");
    ok(html.includes(".cg-zoom strong,.cg-zoom b{color:var(--gold);font-weight:700}") && html.includes("i += e.key === \"ArrowLeft\" ? -1 : 1; show(); return true; } };") && html.includes('aria-label="โน้ตถัดไป"'),
      "the big view keeps the description's formatting (gold bold, underline looks) and steps through the notes with < > or the arrow keys (user 2026-10-30)");
    ok(html.includes("const uN = Math.max(u, 0.8);") && html.includes("if (stepped && fsPx * uN < 11) break;") && html.includes("{zoom:var(--cg-note-u,var(--cg-u,1))}") && html.includes("const panelCap = descOn && sheetInfo.descH ?") && html.includes('panel.style.removeProperty("--cg-u");'),
      "a windowed Chrome (user 2026-10-30: 99% of the use): the notes keep a readable floor and scroll past it, and the info panel shrinks to its row so the description keeps its planned size");
    { const m = /function classGuideSpaceBold\(value, before\)\{[\s\S]*?\r?\n\}/.exec(html), sb = m && new Function("CLASS_GUIDE_ALIGN_MARKS", m[0] + "; return classGuideSpaceBold;")({});
      ok(sb && sb("**a**x y **b**z", "**a**x y bz") === "**a**x y **b** z" && sb("**a**x **bc**y", "**a**x b**c**y") === "**a**x **bc** y" && sb("**a**x **b**y", "**a**x **b**y") === "**a**x **b**y" && sb("**a**x") === "**a** x", "Ctrl+B spaces only the bold part it changed, never the other bold words of the text (user 2026-10-30)"); }
    ok(html.includes('data-cg-role="topPick" aria-label="ดาวฟ้า" aria-pressed="false">') && !/data-cg-role="topPick"[^>]*title=/.test(html) && html.includes("(filterTop && !classGuideCompleteness(guide).top)) continue;") && html.includes('row2.className = "cg-guide-stats"') && html.includes('name.className = "cg-guide-name"'), "the gallery has an icon-only ดาวฟ้า filter with no pop-up, and every card's foot is two rows: name and date, then stars and readers (user 2026-10-30)");
    ok(html.includes("const descPage = classGuideFirstPage(guide.description, guide.descCols);") && html.includes("const infoK = Math.min(1, row1 / Math.max(1, infoH));") && html.includes("19 * textW / (CLASS_GUIDE_DESC_PAGE.w - (descPage.more ? 92 : 32))"), "the PNG draws the description's first page in room kept for it, at the page's own ratio, and the info column shrinks as one piece to the row left (user 2026-10-30)");
    ok(!html.includes('panel.style.overflowY = "auto"') && html.includes("const panelFits = u => {") && !html.includes("cg-stat-add-pill") && html.includes("@media(hover:hover){.cg-stat-tile ~ .cg-stat-add-wrap .cg-stat-add-dial{opacity:0;"), "the guide reader's stats and equipment never scroll on a desktop, the panel shrinks to fit, and the try-a-stat + is an invisible flask with a dashed outline on hover (user 2026-10-30)");
    ok(/when\.className = "cg-guide-date";[^\n]*\n[^\n]*classGuideTipBind\(when, \(\) => '<div class="cg-tip-h">วันที่อัพเดทล่าสุด<\/div>'\)/.test(html), "the gallery card's date shows the page's pop-up วันที่อัพเดทล่าสุด on hover (user 2026-10-30)");
    // the readers badge gets the same pop-up (user 2026-10-20); its "10 นาที" must match the counter query's 10-minute bucket (600000 ms)
    ok(/const viewBadge = [^]{0,1500}classGuideTipBind\(v,/.test(html) && html.includes("อัปเดตทุก 10 นาที หรือนานกว่านั้นถ้าเปิด ad blocker") && html.includes("Math.floor(Date.now() / 600000)"), "the readers badge's pop-up says it updates every 10 minutes, longer with an ad blocker (matches the 600000 ms counter bucket)");
  }
  // The gallery's dashed gap card (user 2026-10-29): classGuideGaps ranks the holes in the ToT + TTO guides (empty before thin, wider first, the class
  // with fewer guides, ties rotate). Checked on a fixed guide list, never the live one, so a newly published guide cannot fail the check.
  { const gaps = vm.runInContext("classGuideGaps", sandbox), topOf = vm.runInContext("classGuideGapTop", sandbox), text = vm.runInContext("classGuideGapText", sandbox);
    const G = (classKey, server, modes) => ({ build: { classKey, server }, modes });
    const lib = [G("mole", "tto", ["pve"]), G("mole", "og", ["pvp"]), G("mole", "reborn", ["pvp"]), G("whale", "tto", ["pve"]), G("whale", "tto", ["pve"])];
    for (const cls of ["panda", "cat", "wolf", "penguin", "bison", "chameleon", "rabbit", "sheep", "bat", "monkey"]) for (const server of ["tot", "tto"]) for (const m of ["pve", "pvp"]) for (let k = 0; k < 4; k++) lib.push(G(cls, server, [m]));
    const key = (g) => [g.cls, g.srv, g.mode].join(":"), top = (f) => topOf(gaps(lib, f)).map(key).sort().join(" | ");
    ok(top({}) === "mole::pvp | mole:tot:", "no filters: the top gaps are Mole PVP and Mole on ToT (BB and Reborn guides do not count; Mole has fewer ToT + TTO guides than Whale), tied, so they rotate; got " + top({}));
    ok(top({ cls: "whale" }) === "whale::pvp | whale:tot:", "filtered to Whale: Whale PVP and Whale on ToT; got " + top({ cls: "whale" }));
    { const t = topOf(gaps(lib, { cls: "whale", srv: "tto", mode: "pve" })); ok(t.length === 1 && t[0].n === 2 && text(t[0]) === "ไกด์วาฬ PVE บน TTO ยังมีแค่ 2 ไกด์", "a full filter with 1-3 guides is its own thin gap: ไกด์วาฬ PVE บน TTO ยังมีแค่ 2 ไกด์"); }
    ok(!gaps(lib, { srv: "og" }).length && !gaps(lib, { srv: "reborn" }).length && !gaps(lib, { cls: "panda" }).length, "no gap card on a BB or Reborn filter, nor for a class with 4+ guides in every ToT / TTO combination");
    ok(text({ cls: "mole", srv: "", mode: "pvp", n: 0 }) === "ยังไม่มีไกด์ตุ่น PVP" && text({ cls: "mole", srv: "tot", mode: "", n: 0 }) === "ยังไม่มีไกด์ตุ่น บน ToT" && text({ cls: "", srv: "tot", mode: "pvp", n: 0 }) === "ยังไม่มีไกด์ PVP บน ToT", "gap texts: ยังไม่มีไกด์ตุ่น PVP, ยังไม่มีไกด์ตุ่น บน ToT, ยังไม่มีไกด์ PVP บน ToT");
    ok(/const gap = gapCard\(validCount\);[^\n]*\r?\n\s*if \(gap\)\{ if \(validCount > 0 && validCount <= CLASS_GUIDE_GAP_FEW\) cards\.push\(gap\); else cards\.unshift\(gap\); \}/.test(html) && html.includes("if (!validCount && !gap){") && /if \(filterTitle\) return null;/.test(html), "renderGallery places the gap card: after 1-3 matching guides, otherwise first; no empty-gallery text beside it; none during a title search");
    ok(/else if \(act === "gapWrite"\)\{[^]{0,600}classKey: cls \|\| b\.classKey, level: Math\.min\(b\.level, SKILL_SIM_SERVERS\[server\]\.cap\)[^]{0,200}modes: \[gm\]/.test(html) && /act === "gapWrite"[^]{0,400}askReplace\(/.test(html), "the gap card opens a new guide with its class, server (level clamped to the cap) and PVE / PVP preset, asking before it replaces a draft");
  }
  // Recommended stats (user 2026-10-15): optional, any of the 8, only filled ones stored. Since 2026-10-18 a value is an integer 0-512, a share "N%"
  // (the shares of a finished guide total 100) or ตัน / ตาม, and the stats keep the author's order (docs/superpowers/specs/2026-10-18-guide-stat-flasks-design.md).
  { const gs = norm(change({stats:{lck:40,agi:77}}));
    ok(Object.keys(gs.stats).join() === "lck,agi" && gs.stats.agi === 77 && gs.stats.lck === 40, "recommended stats keep the author's order");
    const kind = vm.runInContext("classGuideStatKind", sandbox), level = vm.runInContext("classGuideStatLevel", sandbox);
    const numeric = vm.runInContext("classGuideNumericStats", sandbox), problem = vm.runInContext("classGuideStatsProblem", sandbox);
    const mixed = {agi:250, atk:"ตัน", vit:"70%", lck:"30%", cha:"ตาม"};
    ok(JSON.stringify(norm(change({stats:mixed})).stats) === JSON.stringify(mixed), "numbers, shares and ตัน / ตาม mix in one guide, order kept");
    for (const bad of [{agi:"0%"},{agi:"101%"},{agi:"050%"},{agi:"ตัน "},{agi:"max"},{agi:"50"},{agi:513},{agi:1.5},{agi:null}]) rejects(()=>norm(change({stats:bad})), "reject stat value " + JSON.stringify(bad));
    rejects(()=>norm(change({stats:{atk:"50%",vit:"30%"}})), "a finished guide's shares must total 100");
    ok(norm(change({title:"",author:"",date:"",stats:{atk:"50%"}}),{draft:true}).stats.atk === "50%", "drafts keep shares that do not total 100 yet");
    ok(!("statsPlus" in norm(change({stats:{atk:"ตัน",agi:250},statsPlus:["atk"]}))) && norm(change({stats:{agi:250},statsPlus:["agi"]})).statsPlus.join() === "agi", "250+ applies to numbers only");
    ok(kind(0) === "num" && kind(512) === "num" && kind("100%") === "pct" && kind("ตาม") === "word" && kind("250") === null && kind(513) === null, "stat kinds");
    ok(level("100%") === 1 && level("30%") === 0.3 && level("ตัน") === 1 && level("ตาม") === 0.2 && level(250) === null, "flask levels");
    ok(JSON.stringify(numeric(mixed)) === '{"agi":250}' && numeric({atk:"ตัน"}) === null, "only numbers reach the hover timings");
    ok(problem({atk:"ตัน",vit:"70%",lck:"30%"}) === null && problem({vit:"70%"}) === "สเตตัสแนะนำแบบ % ต้องรวมได้ 100" && problem({agi:250}) === null, "the % total ignores numbers and words");
    const tile = vm.runInContext("classGuideStatTile", sandbox), S = {key:"atk", label:"ATK"};
    ok(/is-flask/.test(tile(S, "70%", false, false)) && /data-cg-level="0.7"/.test(tile(S, "70%", false, false)) && !/is-flask/.test(tile(S, 250, true, false)), "shares and words render as flasks, numbers as dials");
    ok(/class="cg-crown"/.test(tile(S, "ตัน", false, false)) && !/class="cg-crown"/.test(tile(S, "ตาม", false, false)), "only ตัน wears the crown");
    ok(/value="250\+"/.test(tile(S, 250, true, false)), "250+ still shows its plus");
    { const id = h => (/linearGradient id="([^"]+)"/.exec(h) || [])[1]; const a = id(tile(S, "ตัน", false, false)), b = id(tile(S, "ตัน", false, false)); ok(a && b && a !== b, "every crown has its own gradient id (a crown in the hidden editor must not blank the guide view's)"); }
    const parse = vm.runInContext("classGuideStatParse", sandbox);
    ok(JSON.stringify([parse(""), parse(" 050% "), parse("250+"), parse("0"), parse("ตาม"), parse("101%"), parse("513"), parse("abc")]) === JSON.stringify(["", {value:"50%",plus:false}, {value:250,plus:true}, {value:0,plus:false}, {value:"ตาม",plus:false}, null, null, null]), "editor input parsing");
    ok(!("stats" in norm(fixture)) && !("stats" in JSON.parse(encode(change({stats:{}})))) && !JSON.stringify(fixture).includes("stats"), "a guide without stats has no stats key (old guides export unchanged)");
    const sr = decode(encode(change({stats:{atk:300,def:0,tal:120,agi:120,vit:90,cha:60,int:96,lck:40}})));
    ok(Object.keys(sr.stats).join() === "atk,def,tal,agi,vit,cha,int,lck" && sr.stats.def === 0 && sr.stats.int === 96, "all 8 recommended stats round-trip through export / import (0 is a real value)");
    for (const bad of [{foo:1},{agi:513},{agi:-1},{agi:1.5},{agi:"10"},{agi:null}]) rejects(()=>norm(change({stats:bad})),"reject stats " + JSON.stringify(bad));
    rejects(()=>norm(change({stats:[120]})),"reject stats as an array"); rejects(()=>norm(change({stats:null})),"reject null stats");
    ok(norm(change({title:"",author:"",date:"",stats:{cha:5}}),{draft:true}).stats.cha === 5, "drafts keep recommended stats");
    // gallery title box (user 2026-11-20): every title gets the biggest size from 13 to 22 px that fits a box 3 lines of 13 px tall (the CSS height); fake boxes
    // wrap the text by a width model (300 px wide, a character 0.55 em) so the fit can be checked without a layout engine
    { const fitTitles = vm.runInContext("typeof classGuideFitTitles === \"function\" ? classGuideFitTitles : null", sandbox), H = 3 * 1.3 * 13;
      // a fake box: lines from the text length; scrollWidth = the widest word, capped at the line like .cg-word{max-width:100%} unless the box has is-fitting
      const box = (chars, word = 8) => { const cls = new Set(), b = { style: { fontSize: "" }, clientHeight: H, clientWidth: 300, title: "", classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) } }, px = () => parseFloat(b.style.fontSize) || 17;
        b.inner = { textContent: "x".repeat(chars), get offsetHeight(){ return Math.ceil(chars * px() * 0.55 / 300) * px() * 1.3; }, get scrollWidth(){ const w = word * px() * 0.55; return cls.has("is-fitting") ? w : Math.min(w, 300); } }; b.querySelector = () => b.inner; return b; };
      const bs = [box(5), box(40), box(70), box(300), box(30, 30)]; if (fitTitles) fitTitles(bs);
      const sz = bs.map((b) => parseFloat(b.style.fontSize));
      ok(!!fitTitles && sz[0] === 22 && sz[1] >= 18 && sz[1] <= 20 && sz[2] >= 13 && sz[2] <= 15.5 && bs[2].inner.offsetHeight <= H + 0.5 && sz[3] === 13 && bs.every((b) => /^\d+(\.5)?px$/.test(b.style.fontSize)), "classGuideFitTitles must size a guide title to its box (13-22 px), got " + JSON.stringify(sz));
      ok(sz[4] === 18 && !bs.some((b) => b.classList.contains("is-fitting")) && /\.cg-guide > strong\.is-fitting \.cg-word\{max-width:none;overflow-wrap:normal\}/.test(html), "classGuideFitTitles must measure whole title words (is-fitting lifts the .cg-word line cap, then comes off), so one wide word shrinks the title instead of breaking mid-word (YYF_LV100_Longrun_v001), got " + sz[4]);
      ok(bs[3].classList.contains("is-long") && bs[3].title === bs[3].inner.textContent && !bs[0].classList.contains("is-long") && bs[0].title === "" && /strong\.is-long > \.cg-title-in\{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden\}/.test(html), "a title too long even at 13 px gets is-long (clamped to 3 lines, so it never covers the author line) and its full text as a tooltip; the others do not");
      ok(html.includes(".cg-page .cg-guide > strong{height:calc(3 * 1.3 * 13px);") && html.includes("align-items:safe center"), "the gallery title box must be 3 lines of 13 px tall (the longest live title, 87 characters, fits at the 13 px floor) and centre safely (a title too long even then spills down, not over the icons)");
    ok(html.includes(".cg-page .cg-guide > strong{height:calc(3 * 1.3 * 13px);width:100%;min-width:0;"), "the gallery title box needs min-width:0: as a grid item it otherwise stretches to a wide word while classGuideFitTitles measures, the word seems to fit and then breaks mid-word (YYF_LV100_Longrun_v001 at 1920 x 1080)");
    ok(html.includes(".cg-page .cg-gallery.is-compact .cg-guide .cg-guide-meta{margin-top:0;padding:4px 2px 0}") && html.includes(".cg-page .cg-gallery.is-compact .cg-guide > strong{height:auto;display:flex;align-items:center;justify-content:center}") && html.includes('if (compact){ for (const t of list.querySelectorAll(".cg-guide > strong")) t.style.minHeight = ""; classGuideAlignRowTitles([...list.querySelectorAll(".cg-guide > strong")]); }') && html.includes('else classGuideFitTitles([...list.querySelectorAll(".cg-guide > strong")]);'), "compact mode (a short window) must trim the Soft tile foot and drop the title box and its fit (titles at their natural size), or 1280 x 600 falls back to one row of 4 (user 2026-10-19) or zooms its text below today's size (user 2026-10-30: 9 px)");
    }
    ok(/.cg-guide .cg-title-in{[^}]*font-size:inherit;color:inherit/.test(html), "the title wrapper .cg-title-in must outrank the card's 12 px grey \".cg-guide span\" rule (selector .cg-guide .cg-title-in), or titles render and fit at 12 px");
  }
  // Recommended gear (user 2026-10-16): up to 3 ranked picks per slot, a game item the class can use or a typed name; Replica + one upgrade stat only on weapon / armor / hat.
  { const GD = vm.runInContext("GEAR_DATA", sandbox), GI = vm.runInContext("GEAR_ICONS", sandbox), gc = require(path.join(__dirname, "guide_code.js"));
    const bin = vm.runInContext("classGuideBinary", sandbox), fromBin = vm.runInContext("classGuideFromBinary", sandbox), same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    ok(["weapon","armor","hat","trinket","boot","pet"].every(k => Array.isArray(GD[k]) && GD[k].length) && GD.weapon.length > 500 && GD.pet.some(([id]) => id === "p_lcr"), "gear data covers all six slots (weapons 500+, pets as families)");
    const mv = vm.runInContext("classGuideGearMove", sandbox);   // drag within a slot column (user 2026-10-18)
    ok(JSON.stringify(mv(["a","b","c"], 0, 2)) === '["b","c","a"]' && JSON.stringify(mv(["a","b","c"], 2, 0)) === '["c","a","b"]' && JSON.stringify(mv(["a","b"], 0, 5)) === '["b","a"]', "gear moves within its column, others shift, no gaps");
    ok(Object.values(GD).every(list => list.every(e => e.length === 2 && typeof e[0] === "string" && typeof e[1] === "string" && e[1])), "gear data holds only id and name (no stats or levels, user 2026-10-16)");
    // gear picker order and nicknames (user 2026-10-16): GEAR_LV only orders the picker, GEAR_NICKNAMES replace the shown name but the game name still finds the item
    { const LV = vm.runInContext("GEAR_LV", sandbox), NK = vm.runInContext("GEAR_NICKNAMES", sandbox), list = vm.runInContext("classGuideGearList", sandbox), key = vm.runInContext("classGuideGearSortKey", sandbox), gname = vm.runInContext("classGuideGearName", sandbox);
      const allIds = new Set(Object.values(GD).flatMap(l => l.map(e => e[0])));
      ok(Object.keys(LV).length > 1400 && Object.entries(LV).every(([id, lv]) => allIds.has(id) && Number.isInteger(lv)) && LV.w_wlf1 === 0 && LV.w_wlf44 === -58 && !("p_sob" in LV), "GEAR_LV: decoded itemClass.lv for listed items (negative = rank), pet families have none");
      ok(Object.entries(NK).every(([id, n]) => allIds.has(id) && typeof n === "string" && n.trim() && n.length <= 60), "GEAR_NICKNAMES: listed items, non-empty names up to 60 characters");
      const sorted = l => l.every((e, i) => { if (!i) return true; const x = key(l[i - 1][0]), y = key(e[0]); return x[0] < y[0] || (x[0] === y[0] && (x[1] < y[1] || (x[1] === y[1] && x[2] <= y[2]))); });
      const w = list("weapon", "wolf");
      ok(["weapon","armor","hat","trinket","boot","pet"].every(s => sorted(list(s, "wolf"))) && w.findIndex(e => e[0] === "w_wlf44") < w.findIndex(e => e[0] === "w_wlf41") && w[w.length - 1][0] === "w_wlf1" && w.findIndex(e => !NK[e[0]]) === w.filter(e => NK[e[0]]).length && NK.w_wlf62 === "70 ดด" && w[0][0] === "w_wlf58" && w.findIndex(e => e[0] === "w_wlf44") < w.findIndex(e => e[0] === "w_wlf62"), "gear picker: nicknamed first, then no level data, then rank, then level, highest first");
      NK.w_wlf1 = "ไม้ตีหมา"; const w2 = list("weapon", "wolf"); const nickOk = w2.findIndex(e => e[0] === "w_wlf1") < w2.findIndex(e => !NK[e[0]]) &&gname({ item: "w_wlf1" }) === "ไม้ตีหมา"; delete NK.w_wlf1;
      ok(nickOk && html.includes('(GEAR_NICKNAMES[id] || "").toLowerCase().includes(q)') && html.includes("name.toLowerCase().includes(q) ||"), "a nicknamed item is listed first, shown by its nickname, and the search matches both names");
    }
    const ids = new Set(Object.values(GD).flatMap(l => l.map(e => e[0]))); ok(Object.keys(GI).every(id => ids.has(id) && /^data:image\/webp;base64,/.test(GI[id])) && Object.keys(GI).length > 1400, "every gear icon belongs to a listed item and is an embedded WebP");
    // server-specific gear (user 2026-10-25): GEAR_SERVERS items show only in that server's guides
    { const GS = vm.runInContext("GEAR_SERVERS", sandbox), glist = vm.runInContext("classGuideGearList", sandbox), gclean = vm.runInContext("classGuideGearClean", sandbox), allIds2 = new Set(Object.values(GD).flatMap(l => l.map(e => e[0])));
      const slotOf = (id) => Object.keys(GD).find(k => GD[k].some(e => e[0] === id)), has = (slot, cls, srv, id) => glist(slot, cls, srv).some(e => e[0] === id);
      ok(Object.entries(GS).every(([id, srvs]) => allIds2.has(id) && Array.isArray(srvs) && srvs.length && srvs.every(x => ["og", "tot", "tto", "reborn"].includes(x))) && GS.b_all_tto_shadowstrider && GS.b_all_tto_shadowstrider.join() === "tto", "GEAR_SERVERS: listed items with real server keys, Shadow Strider is TTO only");
      ok(has("boot", "wolf", "tto", "b_all_tto_shadowstrider") && !has("boot", "wolf", "og", "b_all_tto_shadowstrider") && !has("boot", "wolf", "tot", "b_all_tto_shadowstrider") && has("boot", "wolf", undefined, "b_all_tto_shadowstrider"), "the gear picker lists a TTO-only item for TTO guides and hides it for BB and ToT");
      const strict = (srv) => { try { gclean({ boot: [{ item: "b_all_tto_shadowstrider" }] }, "wolf", false, srv); return true; } catch (e) { return false; } };
      ok(strict("tto") && !strict("tot") && !strict("og") && JSON.stringify(gclean({ boot: [{ item: "b_all_tto_shadowstrider" }] }, "wolf", true, "tot")) === "{}" && gclean({ boot: [{ item: "b_all_tto_shadowstrider" }] }, "wolf", true, "tto").boot[0].item === "b_all_tto_shadowstrider", "a guide accepts a TTO-only item on TTO, refuses it on BB and ToT, and a draft drops it there");
      ok(html.includes("classGuideGearClean(value.gear, b.classKey, draft, b.server)") && html.includes("classGuideGearList(gearPick.slot, classKey, bd.server)") && html.includes("else if (draft.build.server !== build.server)"), "the guide check, the picker and the editor's server change all pass the guide's server to the gear functions");
    }
    const gear = { weapon:[{ item:"w_wlf10", replica:{ name:"ดาบใหม่ 🐺" }, stat:"atk" }, { name:"Brand New Blade" }, { item:"w_wlf11", replica:{ item:"w_wlf12" } }], hat:[{ item:"c_all1" }], trinket:[{ item:"t_all1" }], pet:[{ item:"p_lcr" }] };
    const withGear = norm(change({gear}));
    ok(same(withGear.gear, gear), "a valid gear set normalizes unchanged (order item / name, replica, stat)");
    ok(same({ ...norm(decode(encode(change({gear})))), date: "" }, { ...withGear, date: "" }), "gear round-trips through export / import (the import drops the date, user 2026-10-23)");
    ok(same(Array.from(bin(withGear)), Array.from(gc.classGuideBinary(withGear))) && same(norm(fromBin(bin(withGear))), withGear) && same(norm(gc.decode(gc.encode(withGear))), withGear), "gear round-trips through the format 2 code, page and scripts/guide_code.js identical");
    ok(same(norm(fromBin(bin(norm(fixture)))), norm(fixture)) && !("gear" in norm(fixture)), "a guide without gear has no gear key and its code has no gear block (old codes decode unchanged)");
    // support skills (user 2026-10-17): up to two (ids 901-912), three on Reborn (user 2026-10-28), a note and a cover icon on one; a guide without them has no support key and no code block
    { const base = norm(fixture), withSup = norm(change({ build: { ...base.build, support: [903, 911] }, notes: { ...base.notes, 903: "ซัพพอร์ต" }, cover: [903] }));
      ok(same(withSup.build.support, [903, 911]) && withSup.notes[903] === "ซัพพอร์ต" && same(withSup.cover, [903]), "support skills, a note and a cover icon on one normalize unchanged");
      ok(same(Array.from(bin(withSup)), Array.from(gc.classGuideBinary(withSup))) && same(norm(fromBin(bin(withSup))), withSup) && same(norm(gc.decode(gc.encode(withSup))), withSup), "support skills round-trip through the format 2 code, page and scripts/guide_code.js");
      ok(!("support" in base.build) && !("support" in norm(fromBin(bin(base))).build), "a guide without support skills has no support key, before and after its code");
      rejects(() => norm(change({ build: { ...base.build, support: [901, 902, 903] } })), "reject three support skills off Reborn (the fixture is ToT)");
      { const rb = vm.runInContext("CLASS_GUIDES", sandbox).find((g) => g.build.server === "reborn");
        if (!rb) ok(false, "no embedded Reborn guide to try three support skills on");
        else { const { id: _rbId, published: _rbPub, ...rg } = rb, three = norm({ ...rg, build: { ...rg.build, support: [901, 905, 912] } });
          ok(same(three.build.support, [901, 905, 912]) && same(norm(fromBin(bin(three))), three) && same(norm(gc.decode(gc.encode(three))), three), "a Reborn guide keeps three support skills through the page's code and scripts/guide_code.js");
          rejects(() => norm({ ...rg, build: { ...rg.build, support: [901, 902, 903, 904] } }), "reject four support skills on Reborn");
          ok(same(norm({ ...rg, build: { ...rg.build, support: [901, 902, 903, 904] } }, { draft: true }).build.support, [901, 902, 903]) && same(norm(change({ build: { ...norm(fixture).build, support: [901, 905, 912] } }), { draft: true }).build.support, [901, 905]), "a draft keeps the first three support skills on Reborn and the first two elsewhere"); } }
      ok(html.includes("show = building ? [...Array(classGuideSupportMax(srv)).keys()]") && html.includes("state.support = state.support.slice(0, classGuideSupportMax(srv));"), "the guide editor shows the server's support slots and trims them when the server changes");
      rejects(() => norm(change({ build: { ...base.build, support: [901, 901] } })), "reject the same support skill twice");
      rejects(() => norm(change({ build: { ...base.build, support: [913] } })), "reject an unknown support skill");
      // "250+" (user 2026-10-18): the number stays a number, statsPlus lists the "or more" stats; bit 15 in the code, so older codes read the same
      const withPlus = norm(change({ stats: { atk: 250, vit: 120 }, statsPlus: ["vit", "atk", "lck"] }));
      ok(same(withPlus.stats, { atk: 250, vit: 120 }) && same(withPlus.statsPlus, ["atk", "vit"]), "statsPlus keeps only set stats, in the fixed stat order");
      ok(same(Array.from(bin(withPlus)), Array.from(gc.classGuideBinary(withPlus))) && same(norm(fromBin(bin(withPlus))), withPlus) && same(norm(gc.decode(gc.encode(withPlus))), withPlus), "250+ round-trips through the format 2 code, page and scripts/guide_code.js");
      rejects(() => norm(change({ stats: { atk: 250 }, statsPlus: "atk" })), "reject statsPlus that is not a list");
    }
    rejects(()=>norm(change({gear:{weapon:[{item:"w_cat10"}]}})), "reject another class's weapon");
    rejects(()=>norm(change({gear:{weapon:[{item:"w_wlf10"},{item:"w_wlf11"},{item:"w_wlf12"},{item:"w_wlf14"}]}})), "reject a fourth pick");
    rejects(()=>norm(change({gear:{trinket:[{item:"t_all1", stat:"atk"}]}})), "reject an upgrade stat on a trinket");
    rejects(()=>norm(change({gear:{boot:[{item:"b_all1", replica:{name:"x"}}]}})), "reject a Replica on boots");
    rejects(()=>norm(change({gear:{weapon:[{item:"w_wlf10", stat:"str"}]}})), "reject an unknown upgrade stat");
    rejects(()=>norm(change({gear:{weapon:[{name:""}]}})), "reject an empty typed name"); rejects(()=>norm(change({gear:{weapon:[{name:"x".repeat(61)}]}})), "limit typed names to 60 characters");
    rejects(()=>norm(change({gear:{ring:[{name:"x"}]}})), "reject an unknown gear slot");
    ok(same(norm(change({title:"",author:"",date:"",gear:{weapon:[{item:"w_cat10"},{item:"w_wlf10"}]}}),{draft:true}).gear, {weapon:[{item:"w_wlf10"}]}), "drafts drop gear the class cannot use (class switched in the editor)");
    // cover icons (user 2026-10-16; up to 5 since 2026-10-17): 1-5 skills of the guide's grid, in order; the codes carry them in an optional 0x49 block, page and script identical
    { const withCover = norm(change({ cover: [102, 101] }));
      ok(same(withCover.cover, [102, 101]) && same(norm(fromBin(bin(withCover))), withCover) && same(Array.from(bin(withCover)), Array.from(gc.classGuideBinary(withCover))) && same(norm(gc.decode(gc.encode(withCover))), withCover) && same({ ...norm(decode(encode(change({ cover: [102, 101] })))), date: "" }, { ...withCover, date: "" }), "cover icons round-trip through both code formats, page and scripts/guide_code.js identical");
      { const five = norm(change({ cover: [113, 101, 102, 103, 111] }));
        ok(same(five.cover, [113, 101, 102, 103, 111]) && same(norm(fromBin(bin(five))), five) && same(norm(gc.decode(gc.encode(five))), five), "five cover icons keep their order through both code formats (page and script)"); }
      rejects(() => norm(change({ cover: [101, 102, 103, 111, 112, 113] })), "reject a sixth cover icon (six real cells of the grid)");
      ok([1, 2, 3, 4, 5].every(n => { const sp = vm.runInContext("CLASS_GUIDE_COVER_SPOTS", sandbox)[n]; return sp && sp.length === n && sp.every(([x, y, d]) => x >= 0 && y >= 0 && d > 0 && x + d <= 1.001 && y + d <= 1.001); }), "every cover count 1-5 has a layout that stays inside its box");
      // cover rings (user 2026-11-20, C+D of 4 mocks): one icon keeps the full ring; 2-5 icons get one thin gold line (CSS is-multi, the PNG's drawRing thin) and bigger, tighter spots
      { const sp = vm.runInContext("CLASS_GUIDE_COVER_SPOTS", sandbox);
        ok(JSON.stringify(sp[5][0]) === "[0.09,0.04,0.41]" && JSON.stringify(sp[4][0]) === "[0.005,0.005,0.49]" && JSON.stringify(sp[2][0]) === "[0.005,0.255,0.49]" && JSON.stringify(sp[1]) === "[[0.12,0.12,0.76]]", "covers of 2-5 icons use the bigger spots (5: 0.41 / 0.355, 2-4: 0.49); one icon keeps 0.76");
        ok(html.includes('box.className = keys.length > 1 ? "cg-cover is-multi" : "cg-cover";') && html.includes(".cg-cover.is-multi .cg-cover-ring{box-shadow:0 0 0 1.5px var(--gold),0 2px 6px rgba(0,0,0,.6)}") && html.includes("drawRing(icons[coverKeys[i]], cx0 + (cx + d / 2) * rowH, y + (cy + d / 2) * rowH, d * rowH, coverKeys.length > 1 ? 1.5 * rowH / 100 : 0)"), "a cover of 2-5 icons draws one thin gold line per icon, on the page (is-multi) and in the PNG (drawRing thin)"); }
      // wide covers (user 2026-11-20, zigzag of 3 mocks): on the desktop a card's cover spans the card (80 px tall, 64 compact); 1-3 icons in one row, 4-5 zigzag, under 200 px the square stack
      { const lay = vm.runInContext("typeof classGuideCoverLayout === \"function\" ? classGuideCoverLayout : null", sandbox), G = 6, e = 0.01;
        const inside = (L, W, H) => L.every(([x, y, d]) => x >= -e && y >= -e && x + d <= W + e && y + d <= H + e);
        const apart = (L) => L.every(([x, y, d], i) => i === 0 || Math.hypot(x - L[i - 1][0], y - L[i - 1][1]) >= d + G - e);
        const z5 = lay && lay(5, 233, 80), r3 = lay && lay(3, 233, 80), one = lay && lay(1, 233, 80), z4c = lay && lay(4, 244, 64), nar = lay && lay(5, 166, 80);
        ok(!!lay && inside(z5, 233, 80) && apart(z5) && z5[0][2] >= 48 && z5[0][1] === 0 && z5[1][1] > 0 && z5.every(([x], i) => i === 0 || x > z5[i - 1][0]), "classGuideCoverLayout: 5 icons on a 233 x 80 cover zigzag (up, down, ...) inside the box, at least 48 px, never closer than the gap, left to right, got " + JSON.stringify(z5));
        ok(!!lay && inside(r3, 233, 80) && apart(r3) && r3.every(([, y, d]) => Math.abs(d - (233 - 2 * G) / 3) < e && Math.abs(y - (80 - d) / 2) < e) && Math.abs(one[0][2] - 80) < e && inside(z4c, 244, 64) && apart(z4c), "classGuideCoverLayout: 1-3 icons sit in one centred row as big as the box allows (3 on 233 px: 73.7 px; 1: the full 80 px height), and 4 on the compact 64 px cover stay inside");
        ok(!!lay && nar.length === 5 && Math.abs(nar[0][0] - ((166 - 80) / 2 + 0.09 * 80)) < e && Math.abs(nar[0][2] - 0.41 * 80) < e, "classGuideCoverLayout: a cover under 200 px wide keeps the square stack of CLASS_GUIDE_COVER_SPOTS");
        ok(html.includes("  @media(min-width:761px){.cg-page .cg-guide > .cg-cover{width:100%;height:80px}.cg-page .cg-gallery.is-compact .cg-guide > .cg-cover{height:64px}}") && html.includes('classGuideFitCovers([...list.querySelectorAll(".cg-guide > .cg-cover")]);') && html.includes('classGuideFitCovers([card.querySelector(":scope > .cg-cover")]);'), "on the desktop the gallery and step 5 covers span the card (80 px, 64 compact) and classGuideFitCovers places their icons"); }
      // phones (user 2026-11-20, P1 of 4 mocks): list rows on a cg-list grid, stars and readers top right beside class / server / PVE; step 5 (A of 3): one card at a time per view
      ok(html.includes('list.classList.toggle("cg-list", window.innerWidth <= 760);') && html.includes(".cg-page .cg-gallery.cg-list{grid-template-columns:minmax(0,1fr);") && html.includes(".cg-page .cg-list .cg-guide .cg-guide-stats{grid-column:3;grid-row:1;justify-self:end;") && html.includes(".cg-page .cg-list .cg-guide .cg-guide-chips{grid-column:2;grid-row:1;"), "phones show the gallery as list rows (cg-list): one column, the cover left, class / server / PVE top left and the stars and readers top right on the same row (user 2026-11-20)");
      ok(html.includes('const CARD_VIEWS = [["phone", "มือถือ", "cg-list", 340], ["compact", "จอเตี้ย", "cg-gallery is-compact", 264], ["desk", "จอคอม", "", 261]];') && html.includes('localStorage.setItem("12t-bible-class-guide-cardview", k)') && html.includes(".cg-card-preview{width:min(340px,100%)}"), "step 5 previews the gallery card per view (มือถือ / จอเตี้ย / จอคอม), one at a time at its real width, the pick remembered (user 2026-11-20)");
      ok(html.includes(".cg-page .cg-list .cg-guide > strong{grid-column:2 / 4;grid-row:2;align-self:center;width:100%;min-width:0;height:calc(2 * 1.2 * 14px);") && html.includes(".cg-page .cg-list .cg-guide > strong.is-long > .cg-title-in{-webkit-line-clamp:2}") && html.includes('if (!desk && list.offsetParent) classGuideFitTitles([...list.querySelectorAll(".cg-guide > strong")], 12, 19);'), "phone list rows give every title the same 2-line box (2 x 14 px at 1.2) and fit it, 12 to 19 px, like the desktop (user 2026-11-20); a title too long even at 12 px is clamped to 2 lines");
      ok(html.includes("const desk = window.innerWidth > 760, floor = desk ? cols * 2 : 20;") && html.includes('el(role).addEventListener("click", () => { galleryPage += step; renderGallery(true); galleryListTop(); });') && html.includes('b.addEventListener("click", () => { galleryPage = n; renderGallery(true); galleryListTop(); });') && html.includes(".cg-page .cg-list .cg-guide > .cg-cover{grid-column:1;grid-row:1 / 4;align-self:center;width:60px;height:60px;") && html.includes(".cg-page .cg-list .cg-gap .cg-gap-sub{display:none}"), "phones show 20 items a page (user 2026-11-20: the list rows scroll anyway) and a page change jumps back to the list; rows of a 60 px cover and the gap card as a one-line banner");
      { const align = vm.runInContext("typeof classGuideAlignRowTitles === \"function\" ? classGuideAlignRowTitles : null", sandbox);
        const t = (top, h) => ({ style: { minHeight: "" }, offsetHeight: h, parentElement: { offsetTop: top } }), bs = [t(0, 22), t(0, 44), t(0, 22), t(300, 22), t(300, 22)];
        if (align) align(bs);
        ok(!!align && bs.slice(0, 3).every((b) => b.style.minHeight === "44px") && bs.slice(3).every((b) => b.style.minHeight === "22px"), "classGuideAlignRowTitles gives every title of a grid row the height of the row's tallest title (a short window: one-line titles centred against two-line ones, user 2026-11-20), got " + JSON.stringify(bs.map((b) => b.style.minHeight))); }
      ok(html.includes("  .cg-page .cg-guide > strong{order:1}\r\n  .cg-page .cg-guide .cg-guide-chips{order:2}"), "on the desktop and in compact mode the title comes before class / server / PVE (user 2026-11-20; the fixed title box keeps the row at one height)");
      ok(html.includes("  @media(min-width:761px){.cg-page .cg-guide .cg-guide-chips{gap:6px 10px}.cg-page .cg-guide .cg-chip img{width:32px;height:32px}.cg-page .cg-guide .cg-chip.is-mode{font-size:15px;line-height:26px;padding:2px 13px}.cg-page .cg-guide .cg-guide-meta{margin-top:0}.cg-page .cg-gallery.is-compact .cg-guide .cg-chip img{width:28px;height:28px}.cg-page .cg-gallery.is-compact .cg-guide .cg-chip.is-mode{font-size:13px;line-height:22px;padding:2px 11px}}"), "desktop cards show class / server / PVE bigger (32 px icons, 28 in compact mode; user 2026-11-20: fill the row) with even spacing above and below (the foot's top margin dropped)");
      ok(html.includes("list.style.minHeight = pages > 1 ? tallest / (parseFloat(list.style.zoom) || 1) + \"px\" : \"\";") && html.includes(".cg-page .cg-gallery{align-content:start}") && html.includes('list.style.zoom = ""; list.style.minHeight = "";') && html.includes("for (let z = parseFloat(list.style.zoom) || 1; all && overflows() && z > 0.71; ){ z = Math.round((z - 0.03) * 100) / 100; list.style.zoom = z.toFixed(2); lockPages(); }"), "on the desktop every page of the gallery keeps the tallest page's height, so the pager never moves between pages (user 2026-11-20); the lock is cleared before each redraw measures, or a resize zooms the cards down");
      ok(html.includes("// A / D and the arrow keys page the gallery on the desktop (user 2026-11-20)") && html.includes("const dir = e.key === \"ArrowRight\" || e.code === \"KeyD\" ? 1 : e.key === \"ArrowLeft\" || e.code === \"KeyA\" ? -1 : 0;") && html.includes('if (document.querySelector("dialog[open], [aria-modal=\\"true\\"]:not([hidden])")) return;'), "A / D (by key position, so a Thai keyboard works) and the arrow keys page the desktop gallery, never while typing or with a pop-up open (user 2026-11-20)");
      ok(html.includes('when.textContent = classGuideDateText(guide.date);') && html.includes(".cg-page .cg-guide .cg-guide-date::before{content:\"· \"}") && html.includes(".cg-page .cg-list .cg-guide .cg-guide-date{display:inline;margin-left:auto;padding-left:10px}"), "phone list rows put the date at the right end of the author line (user 2026-11-20); the desktop keeps author · date");
      ok(html.includes(".cg-page .cg-list .cg-guide .cg-views{order:-1}"), "phone list rows show the readers before the stars, top right (user 2026-11-20)");
      rejects(() => norm(change({ cover: [999] })), "reject a cover icon that is not in the grid");
      ok(same(norm(change({ title: "", author: "", date: "", cover: [101, 999, 101] }), { draft: true }).cover, [101]), "drafts drop cover icons the grid no longer has"); }
  }
  // Hover rank: a cell's rank counts the same skill's cells before it in its tree, never the column (Penguin Dispell 2 sits in column 3, user 2026-10-16).
  { const rankOf = vm.runInContext("skillSimCellRank", sandbox), cellsOf = vm.runInContext("(k, s) => skillSimCells(SKILL_SIM[k], SKILL_SIM_SERVERS[s].patch[k], s === 'tot' ? SKILL_SIM_EX[k] : null)", sandbox);
    const badRank = []; let checkedRank = 0;
    for (const k of Object.keys(vm.runInContext("SKILL_SIM", sandbox))) for (const srv of ["og", "tot"]){
      const cells = cellsOf(k, srv);
      for (const id of Object.keys(cells).map(Number)){ const c = cells[id]; const m = c && !c.placeholder && !c.ex && /(\d+)$/.exec(c.name || ""); if (!m) continue; checkedRank++; if (rankOf(cells, id) !== Number(m[1])) badRank.push(k + " " + srv + " " + id + " " + c.name + " -> " + rankOf(cells, id)); }
    }
    ok(badRank.length === 0 && checkedRank > 1000, "cell rank (counted, not the column) matches the rank number in every cell name: " + badRank.slice(0, 5).join(" | ") + " (checked " + checkedRank + ")");
    const pc = cellsOf("penguin", "og"), dId = Object.keys(pc).map(Number).find(id => pc[id].icon === "penguin_dispell2");
    ok(dId % 10 === 3 && rankOf(pc, dId) === 2, "Penguin Dispell 2 sits in column 3 and counts as rank 2");
  }
  // Cast ladder (user 2026-11-01): fixed builds, never the live guide list. Guide #71's author wrote INT 160 for Fire Ball / Ground Lock / Stone Hammer and #81's INT 256 for All Slayer, so these numbers are the authors' as well.
  { const L = vm.runInContext("classGuideCastLadder", sandbox), Tip = vm.runInContext("classGuideCastTip", sandbox), T = vm.runInContext("classGuideTimings", sandbox), ctxOf = vm.runInContext("classGuideReaderCtx", sandbox);
    const stepOf = (l, name) => { const s = l.steps.find(x => x.skills.some(k => k.name === name)); return s ? s.int : null; };
    const monkey = { server: "tto", classKey: "monkey", level: 95, learned: [101,102,111,121,122,123,124,131,132,141,142,201,202,203,204,211,212,213,214,221,222,223,231,232,233,234,241,242,243,244,251,252,253,254,261,271,301,302,303,304,311,331,332,333,341,342,351,352,361,402,403,404,421,431,432,434,442,444], support: [901,912] };
    const m = L(monkey);
    ok(stepOf(m, "Ground Lock") === 128 && stepOf(m, "Stone Hammer") === 128 && stepOf(m, "Fire Ball") === 160 && stepOf(m, "Volcanic Eruption") === 480, "cast ladder: Monkey steps are " + JSON.stringify(m.steps.map(s => [s.int, s.skills.map(k => k.name)])));
    ok(m.never.length === 1 && m.never[0].name === "Summon Gaos" && m.never[0].left === 8 && m.cap === 512, "cast ladder: Summon Gaos should stay 8 s at the INT 512 cap: " + JSON.stringify(m.never));
    ok(m.steps.every((s, i) => !i || m.steps[i - 1].int < s.int), "cast ladder: steps must go up");
    const chm = L({ server: "reborn", classKey: "chameleon", level: 150, learned: [101,102,103,121,122,131,132,141,142,201,211,212,213,214,221,222,223,224,231,232,233,241,242,243,244,251,252,253,254,261,262,263,301,311,312,313,314,321,322,323,324,331,332,333,334,341,342,343,344,351,352,353,354,361,362,363,364,371,372,404,412,414,421,423,424,434,442,443,444,452,453,454,462,463,464] });
    ok(stepOf(chm, "All Bug Slayer") === 256 && stepOf(chm, "Bug Slayer") === 128, "cast ladder: Chameleon All Slayer should be INT 256, Slayer 128, got " + stepOf(chm, "All Bug Slayer") + ", " + stepOf(chm, "Bug Slayer"));
    const ctx = ctxOf({ build: monkey }), cell = ctx.cells[204], cast = n => T("monkey_fireBall", 4, { int: n, lck: 0 }, ctx).find(x => x.kind === "cast");
    ok(cell && cast(160) && cast(160).text === "ไร้หลอด" && cast(159) && cast(159).text !== "ไร้หลอด", "cast ladder: a step must be the first INT the hover calls ไร้หลอด (Fire Ball 4, INT 159 / 160)");
    ok(L({ server: "tto", classKey: "wolf", level: 95, learned: [101,102] }).total === 0, "cast ladder: a Wolf build has no cast INT can shorten, so no hourglass");
    const none = Tip(m), at = Tip(m, 160), past = Tip(m, 500);
    ok(!none.includes("is-here") && !none.includes("cg-cast-now") && none.includes("ไร้หลอดครบที่ INT 480 ยกเว้น Summon Gaos") && none.includes("Summon Gaos เหลือ 8 วินาที ที่ INT 512"), "cast ladder: pop-up with no INT to compare");
    ok((at.match(/is-here/g) || []).length === 1 && at.includes("อีก 32") && at.includes("cg-cast-now"), "cast ladder: pop-up at INT 160 should mark one row and count on to the next");
    ok(!past.includes("cg-cast-more") && (past.match(/is-here/g) || []).length === 1, "cast ladder: past the last step nothing is left to count");
  }
  // AGI, CHA, LCK pop-ups (user 2026-11-01): the upgraded skills at the current stats, the hover's own numbers, no thresholds.
  { const Tb = vm.runInContext("classGuideStatTable", sandbox), TT = vm.runInContext("classGuideStatTableTip", sandbox), On = vm.runInContext("classGuideStatTipOn", sandbox), Tips = vm.runInContext("classGuideStatTips", sandbox), T = vm.runInContext("classGuideTimings", sandbox), ctxOf = vm.runInContext("classGuideReaderCtx", sandbox);
    const monkey = { server: "tto", classKey: "monkey", level: 95, learned: [101,102,111,121,122,123,124,131,132,141,142,201,202,203,204,211,212,213,214,221,222,223,231,232,233,234,241,242,243,244,251,252,253,254,261,271,301,302,303,304,311,331,332,333,341,342,351,352,361,402,403,404,421,431,432,434,442,444], support: [901,912] };
    const small = { server: "tto", classKey: "monkey", level: 95, learned: [201,202,203,204] }, sm = Tb(small, "agi"), ctx = ctxOf({ build: small }), cdAt = st => T("monkey_fireBall", 4, st, ctx).find(x => x.kind === "cd").text;
    ok(sm.total === 1 && sm.rows[0].name === "Fire Ball", "stat tip: a build with only Fire Ball lists only Fire Ball: " + JSON.stringify(sm.rows.map(r => r.name)));
    const at = TT(sm, { agi: 120 }), withLck = TT(sm, { agi: 120, lck: 50 });
    ok(at.includes(">" + cdAt({ agi: 120 }) + "<") && at.includes("คูลดาวน์ ที่ AGI 120"), "stat tip: AGI 120 must show the hover's own cooldown (" + cdAt({ agi: 120 }) + ")");
    ok(withLck.includes(">" + cdAt({ agi: 120, lck: 50 }) + "<") && withLck.includes("ช่วงตัวเลขมาจาก LCK 50") && cdAt({ agi: 120, lck: 50 }) !== cdAt({ agi: 120 }), "stat tip: LCK on the dial must give the hover's range");
    ok(!at.includes(">0<") && !at.includes(">512<") && !at.includes("cg-cast-head"), "stat tip: AGI, CHA and LCK show no threshold columns");
    const a = Tb(monkey, "agi"), c = Tb(monkey, "cha"), l = Tb(monkey, "lck");
    ok(a.total > 0 && c.total > 0 && l.total > 0, "stat tip: the Monkey build should have rows for AGI, CHA and LCK: " + [a.total, c.total, l.total]);
    ok(!a.rows.some(r => /เริ่มฉาก/.test(r.label)), "stat tip: no start-of-mission cooldown rows");
    const vals = TT(a, { agi: 120 }).match(/cg-cast-val">[^<]+/g).map(x => parseFloat(x.split(">")[1]));
    ok(vals.length === a.total && vals.every((n, i) => !i || vals[i - 1] >= n), "stat tip: rows go from the highest down: " + vals);
    const tips = Tips(monkey);
    ok(On("int", tips) && !On("agi", tips) && !On("agi", tips, { cha: 100 }) && On("agi", tips, { agi: 100 }), "stat tip: the hourglass needs no number, a table needs its stat's number");
    ok(!On("lck", Tips({ server: "tto", classKey: "monkey", level: 95, learned: [] }), { lck: 50 }), "stat tip: nothing learned, no button");
  }
  // Fireball's cooldown (user 2026-11-01), Monkey.cs:25153-25170 then :25450: raw with Rapid Fire, Fire Keep's CeilToInt(0.5 × raw), then agiAdjust with no rounding. The chip is compared with the hover below.
  { const T = vm.runInContext("classGuideTimings", sandbox), cd = (rf, fk, agi, rank = 4) => { const m = new Map(); if (rf) m.set("monkey_rapidFire", rf); if (fk) m.set("monkey_fireKeep", 1); return T("monkey_fireBall", rank, { agi, lck: 0 }, { server: "og", learnedByCard: m, revisedArt: false }).find(x => x.kind === "cd").text; };
    ok(cd(0, 0, 0) === "30s" && cd(0, 0, 512) === "6s", "Fireball cooldown with no passives must not be rounded down: rank 4 is " + cd(0, 0, 0) + " at AGI 0, " + cd(0, 0, 512) + " at AGI 512, want 30s, 6s");
    ok(cd(0, 0, 120) === "15.48s" && cd(3, 0, 120) === "10.84s", "Fireball cooldown keeps its decimals: " + cd(0, 0, 120) + ", " + cd(3, 0, 120) + ", want 15.48s, 10.84s");
    ok(cd(3, 1, 0) === "11s" && cd(3, 1, 120) === "5.68s" && cd(0, 1, 0) === "15s", "Fire Keep halves the raw cooldown, rounded up, before AGI: " + [cd(3, 1, 0), cd(3, 1, 120), cd(0, 1, 0)] + ", want 11s, 5.68s, 15s");
  }
  // The Test panel (user 2026-11-01): beside the clicked button whatever panels are open; a mixed roll keeps all its colours in the history. Fixed inputs, the two pure helpers.
  { const Spot = vm.runInContext("testPanelSpot", sandbox), Past = vm.runInContext("testPastHtml", sandbox), err = (m, x) => { console.error("[TEST PANEL ERROR] " + m + (x === undefined ? "" : ": " + x)); errorCount++; };
    const b = { left: 787, right: 950, top: 387, bottom: 415, width: 163, height: 28 };
    const r = Spot(b, 200, 90, 1229, 584, false), l = Spot({ left: 900, right: 1100, top: 387, bottom: 415, width: 200, height: 28 }, 200, 90, 1229, 584, false), u = Spot(b, 200, 90, 300, 660, true), tall = Spot(b, 200, 700, 1229, 584, false);
    if (r.side !== "right" || r.x !== 960 || r.y !== 325) err("beside the button, bottoms level", JSON.stringify(r));
    if (l.side !== "left" || l.x !== 690) err("no room on the right flips left", JSON.stringify(l));
    if (u.side !== "up" || u.y !== 287 || u.x !== 94) err("a phone shows it above the button, kept on screen", JSON.stringify(u));
    if (tall.y !== 4) err("a panel taller than the window starts at its top", JSON.stringify(tall));
    const digits = h => (h.match(/dmgdigit|alt="\d"/g) || []).length, srcOf = c => vm.runInContext("SKILL_ICONS", sandbox)["dmgdigit_" + c + "1"];
    const mix = Past({ purpleMix: true, cumulativeValue: 111, white: 11, purple: 100 }, "w", "a"), noPurple = Past({ purpleMix: true, cumulativeValue: 11, white: 11, purple: 0 }, "w", "w"), onlyPurple = Past({ purpleMix: true, cumulativeValue: 11, white: 0, purple: 11 }, "w", "w"), plain = Past({ purpleMix: false, cumulativeValue: 1, white: 1, purple: 0 }, "g", "w");
    if (!mix.includes(srcOf("y")) || !mix.includes(srcOf("a")) || !mix.includes(srcOf("p")) || mix.includes(srcOf("w")) || digits(mix) !== 8) err("a mixed roll keeps its gold total, its plain part in the server's colour and its purple part");
    if (noPurple.includes(srcOf("p")) || !noPurple.includes(srcOf("w"))) err("a mixed roll with no purple drops the purple part");
    if (onlyPurple.includes(srcOf("w")) || !onlyPurple.includes(srcOf("p"))) err("a mixed roll with no white drops the white part");
    if (!plain.includes(srcOf("g")) || plain.includes(srcOf("y"))) err("a single-colour roll keeps its own colour (a heal stays green)");
    const src = html; for (const need of ["function placeTestPanel()", "function clearTestPanel()", "TEST_HOLD_MS = 5000", "multiHitGroups.slice().forEach(g => g.hits.forEach(h => revealMultiHit(g, h)))", 'closest(".sk-side")) testPanelHide()', '".sk-test-panel"]']) if (!src.includes(need)) err("missing from the page", need);
    for (const gone of ["positionCombatLedger", "pinMultiHitLayer", "sk-has-compat-left-ledger", "top:26vh !important"]) if (src.includes(gone)) err("the old lane is back", gone);
    if (!plain.includes('class="sk-test-past-n"')) err("a past roll's digits sit in a row (a bare .sk-test-past stacks them)");
    if (!src.includes('classGuideTipDim.classList.toggle("show", !!cast)') || !src.includes(".cg-tip-dim{position:fixed")) err("the class guide's stat pop-ups dim the page");
  }
  // Hover timings: the same numbers the skill-details chips show for that card and rank (revised art on, dependencies from the build).
  { const T = vm.runInContext("classGuideTimings", sandbox), cardOf = vm.runInContext("skillSimCardId", sandbox);
    const strip = h => h.replace(/<[^>]*>/g,"").replace(/\s+/g,"").trim();
    const chip = (h, cls) => { const i = h.indexOf("sk-stat " + cls); if (i < 0) return null; const m = /<div class="sk-stat-value[^"]*">([\s\S]*?)<\/div>/.exec(h.slice(i, i + 1500)); return m ? strip(m[1]) : null; };
    const inp = sandbox._statInputs, st = {agi:77,int:45,cha:33,tal:58,lck:40}, savedIn = {agi:inp.agi.value,int:inp.int.value,cha:inp.cha.value,tal:inp.tal.value,lck:inp.lck.value};
    inp.agi.value = "77"; inp.int.value = "45"; inp.cha.value = "33"; inp.tal.value = "58"; inp.lck.value = "40";
    let compared = 0; const bad = [];
    const compare = (sk, rank, ctx, depState, label) => {
      const lines = T(sk.id, rank, st, ctx); if (!lines.length) return;
      for (const id in depState) sandbox._depRanks[id] = depState[id];
      sandbox._skillRanks[sk.id] = rank; sandbox._selectSkill(sk);
      const h = sandbox._getRenderedHeroHtml(), want = { cd: chip(h, "sk-stat-cd"), cast: chip(h, "sk-stat-cast"), dur: chip(h, "sk-stat-dur"), cd2: chip(h, "sk-stat-cd-secondary"), dur2: chip(h, "sk-stat-dur2"), lck: chip(h, 'sk-stat-lck"'), lck2: chip(h, "sk-stat-lck2"), lck3: chip(h, "sk-stat-lck3"), lck4: chip(h, "sk-stat-lck4") };
      for (const l of lines){ if (want[l.kind] === l.text.replace(/\s+/g,"")) compared++; else bad.push(label + " " + sk.id + " r" + rank + " " + l.kind + " guide=" + l.text + " page=" + want[l.kind]); }
      for (const id in depState) delete sandbox._depRanks[id];
    };
    try {
      for (const sk of SKILLS){
        const maxRank = sk.maxRank || 1;
        for (const srv of ["og", "tot", "tto"]){ sandbox._setServer(srv); for (const rank of new Set([1, maxRank])) compare(sk, rank, { server:srv, learnedByCard:new Map(), revisedArt:true }, {}, srv + " no passives"); }
        sandbox._setServer("og");
        const deps = [sk.cdDep, sk.cdMultDep, sk.castDep, sk.dep].filter(Boolean);
        for (const level of ["max","mid"]){
          const learned = new Map(), depState = {};
          for (const d of deps){ const card = d.icon ? cardOf(d.icon) : ""; if (!card) continue; const target = level === "max" ? d.maxRank : Math.max(d.minRank || 0, Math.floor(((d.minRank || 0) + d.maxRank) / 2)); learned.set(card, target); depState[d.id] = target; }
          if (learned.size) compare(sk, maxRank, { server:"og", learnedByCard:learned, revisedArt:true }, depState, "passives " + level);
        }
      }
    } catch (e) { bad.push("threw: " + e.message); }
    finally { inp.agi.value = savedIn.agi; inp.int.value = savedIn.int; inp.cha.value = savedIn.cha; inp.tal.value = savedIn.tal; inp.lck.value = savedIn.lck; }
    ok(bad.length === 0, "guide hover timings differ from the skill-details chips: " + bad.slice(0, 5).join(" | "));
    ok(compared > 2400, "guide hover timings compared against " + compared + " chips (BB, ToT and TTO)");
    // Only fields whose stat is filled appear; LCK only widens; Revised Art only when the build learned it (and never for exempt skills).
    const tri = SKILLS.find(c => c.cdWrapped && c.castWrapped && c.durWrapped && !c.lckProc && !c.secondaryLckProc && !c.cdDep && !c.cdMultDep && !c.castDep && !c.dep && !c.durContested && !c.durAdjust && !c.revisedArtExempt && !/Debuff/.test(String((c.status && c.status.class) || "")) && T(c.id, 1, {agi:1,int:1,cha:1}, { server:"og", learnedByCard:new Map(), revisedArt:false }).length === 3);
    ok(!!tri, "a card with cooldown, cast time and buff duration exists for the gating checks");
    if (tri){
      const ctx0 = { server:"og", learnedByCard:new Map(), revisedArt:false }, kinds = (stats, ctx = ctx0) => T(tri.id, 1, stats, ctx).map(l => l.kind).join();
      ok(kinds({}) === "" && kinds({agi:50}) === "cd" && kinds({int:50}) === "cast" && kinds({cha:50}) === "dur" && kinds({atk:300,lck:90}) === "" && kinds({cha:50,agi:50}) === "cd,dur", "hover shows only the fields whose AGI / INT / CHA is filled");
      const val = (stats, ctx = ctx0, kind = "cd") => T(tri.id, 1, stats, ctx).find(l => l.kind === kind).text;
      ok(!val({agi:50}).includes("–") && val({agi:50,lck:100}).includes("–"), "LCK widens the cooldown into a range, no LCK is a single value");
      const withRA = parseFloat(val({agi:50}, { ...ctx0, revisedArt:true })), without = parseFloat(val({agi:50}));
      ok(withRA <= without && withRA < without || without < 8, "Revised Art in the build shortens the cooldown");
    }
    const exempt = SKILLS.find(c => c.cdWrapped && c.revisedArtExempt && typeof (Array.isArray(c.cd) ? c.cd[0] : c.cd) === "number" && !c.cdDep && !c.cdMultDep && !Object.keys(c).some(k => /^ownStats/.test(k)) && T(c.id, 1, {agi:50}, { server:"og", learnedByCard:new Map(), revisedArt:false }).length);
    if (exempt) ok(T(exempt.id, 1, {agi:50}, { server:"og", learnedByCard:new Map(), revisedArt:true })[0].text === T(exempt.id, 1, {agi:50}, { server:"og", learnedByCard:new Map(), revisedArt:false })[0].text, "Revised Art does not touch an exempt skill");
    ok(T("bat_nightmare", 1, null, {}).length === 0 && T("no_such_card", 1, st, { server:"og", learnedByCard:new Map(), revisedArt:false }).length === 0, "no stats / unknown card give no hover lines");
    const panel = vm.runInContext("classGuideStatsHtml", sandbox), editor = vm.runInContext("classGuideStatsEditorHtml", sandbox);
    // no stats: only the reader's + dial (user 2026-10-17), no tile
    ok(!/cg-stat-tile/.test(panel(undefined)) && !/cg-stat-tile/.test(panel({})) && panel(undefined).includes('data-cg-act="addStat"') && (panel({agi:120}).match(/cg-stat-tile/g) || []).length === 1 && panel({agi:120}).includes("--stat-agi") && panel({agi:120}).includes('value="120"') && panel({agi:120}).includes('data-cg-try="agi"') && !panel({agi:120}).includes("ATK"), "reader panel renders only the filled stats in their colour");
    ok((panel({atk:1,def:2,tal:3,agi:4,vit:5,cha:6,int:7,lck:8}).match(/cg-stat-tile/g) || []).length === 8 && !panel({atk:1,def:2,tal:3,agi:4,vit:5,cha:6,int:7,lck:8}).includes('data-cg-act="addStat"'), "reader panel can show all 8 stats (and then has no + dial)");
    // the reader's tries survive a refresh (user 2026-10-21): stored per guide, cleaned on load, and ↺ คืนสู่ค่าแนะนำ starts hidden (all 8 stats too)
    const triesClean = vm.runInContext("classGuideTriesClean", sandbox);
    ok(JSON.stringify(triesClean([["agi","120"],["agi","130"],["xxx","1"],["cha","250+"],["lck","5%"],["def",7],"bad",["int","1234"],["vit",""]])) === JSON.stringify([["agi","120"],["cha","250+"]]) && !triesClean(null).length && !triesClean({}).length, "stored reader tries are cleaned: known stats once each, typed numbers only");
    ok([{agi:120}, undefined, {atk:1,def:2,tal:3,agi:4,vit:5,cha:6,int:7,lck:8}].every(st => /<span class="cg-stat-reset-row" hidden><button type="button" class="cg-stat-reset" data-cg-act="resetStats"/.test(panel(st))), "the reader panel carries a hidden ↺ คืนสู่ค่าแนะนำ link");
    // Editor (user 2026-10-18): no row of 8 boxes; the author adds stats one at a time as flasks, each with × and the ตัน / ตาม pills.
    const edFlask = vm.runInContext("classGuideStatEdHtml", sandbox);
    ok(!/data-cg-stat=/.test(editor()) && editor().includes('data-cg-role="statEd"') && editor().includes('data-cg-role="statSum"'), "the editor starts with no stat boxes, only the flask row and the % total line");
    ok(["atk","lck"].every(k => { const h = edFlask({key:k, label:k.toUpperCase()}, "30%", false); return h.includes('data-cg-stat="' + k + '"') && h.includes("--stat-" + k) && h.includes('data-cg-act="statDel"') && /data-word="ตัน"[^>]*aria-pressed="false"/.test(h) && /is-flask/.test(h); }) && /data-word="ตาม"[^>]*aria-pressed="true"/.test(edFlask({key:"cha", label:"CHA"}, "ตาม", false)), "an editor flask carries its colour, ×, and the ตัน / ตาม pills");
    ok(/inputmode="text"/.test(edFlask({key:"atk", label:"ATK"}, "30%", false)) && /inputmode="numeric"/.test(vm.runInContext("classGuideStatTile", sandbox)({key:"atk", label:"ATK"}, 250, false, false)), "an editor flask opens the full keyboard (a phone's number pad has no %), the reader's try input stays numeric");
    const hover = vm.runInContext("classGuideHoverLines", sandbox);
    ok(hover(null, {}, {icon:"wolf_x",id:101}, true) === null && hover({stats:{agi:50}}, {}, {icon:"wolf_x",id:101}, false) === null && hover({}, {}, {icon:"wolf_x",id:101}, true) === null, "hover lines only for a learned skill of a guide with stats");
  }

  // Mount the same real simulator in reader mode: clicks, controls, hold and level changes cannot mutate it.
  const doc = sandbox.document, saved = {create:doc.createElement,add:doc.addEventListener,storage:sandbox.localStorage};
  const mk = () => {
    const e=makeEl(),classes=new Set(),registry=new Map();e.children=[];e.listeners={};
    e.appendChild=c=>{e.children.push(c);return c;};e.append=(...cs)=>cs.forEach(e.appendChild);
    Object.defineProperty(e,"textContent",{get:()=>e._text||"",set:v=>{e._text=v;e.children=[];}});
    e.classList={add:c=>classes.add(c),remove:c=>classes.delete(c),toggle:(c,v)=>v?classes.add(c):classes.delete(c),contains:c=>classes.has(c)||e.className?.split(" ").includes(c)};
    e.querySelectorAll=sel=>{if(registry.has('[data-role="trees"]'))return registry.get('[data-role="trees"]').querySelectorAll(sel);const found=[];const walk=n=>{for(const c of n.children){if(sel.startsWith(".")&&c.classList.contains(sel.slice(1)))found.push(c);walk(c);}};walk(e);return found;};
    e.querySelector=sel=>{const child=e.querySelectorAll(sel)[0];if(child)return child;if(!registry.has(sel))registry.set(sel,mk());return registry.get(sel);};
    e.addEventListener=(k,fn)=>{(e.listeners[k]||=[]).push(fn);};return e;
  };
  const root=mk(),select=root.querySelector;
  const cell=id=>root.querySelectorAll(".rsim-cell").find(b=>+b.dataset.id===id),reveals=[];
  const click=target=>root.listeners.click.forEach(fn=>fn({target:{closest:sel=>sel===".rsim-cell"?(target.dataset.id?target:null):sel==="[data-act]"?target:null}}));
  const keys=[];
  try {
    doc.createElement=mk;doc.addEventListener=(type,fn)=>{if(type==="keydown")keys.push(fn);};sandbox.localStorage={getItem:()=>null,setItem:()=>{}};
    vm.runInContext("mountSkillSimulator",sandbox)(root,{onNote:info=>reveals.push(info)});
    root._skillSim.loadBuild(round.build);root._skillSim.setNotes(round.notes);root._skillSim.setInteraction("read");
    const before=JSON.stringify(root._skillSim.getBuild());
    click(cell(101));click(cell(103));click(cell(103));click(cell(201));
    ok(reveals.length===3&&reveals[0].first&& !reveals[1].first&&cell(103).classList.contains("note-seen"),"first star reveal dims it; later clicks reopen the note");
    ok(reveals[2].text===fixture.notes[201],"reader can open a note on a skipped skill");
    for(const act of ["reset","undo","server","pick"])click({dataset:{act}});
    const lv=select('[data-role="lv"]');lv.value="1";lv.listeners.change.forEach(fn=>fn());
    keys.forEach(fn=>fn({ctrlKey:true,shiftKey:false,key:"z",target:{closest:()=>null},preventDefault:()=>{}}));
    root.listeners.pointerdown.forEach(fn=>fn({target:{closest:()=>cell(103)},pointerType:"mouse",button:0,clientX:0,clientY:0}));
    ok(JSON.stringify(root._skillSim.getBuild())===before,"reader clicks, level edits, undo and controls leave expert build unchanged");
    ok(lv.disabled,"reader disables level editing");
    root._skillSim.setInteraction("annotate");click(cell(202));
    ok(reveals[reveals.length-1].id===202&&JSON.stringify(root._skillSim.getBuild())===before,"annotation selection does not learn skills");
    root._skillSim.setInteraction("build");click(cell(201));
    ok(root._skillSim.getBuild().learned.includes(201),"author build mode retains ordinary learning");
    // Hover tip with timing lines (options.tipExtra): reader view only, for learned skills.
    { const tip = mk(), savedGet = doc.getElementById, hadWidth = "innerWidth" in sandbox; doc.getElementById = id => id === "rsimTip" ? tip : makeEl(); sandbox.innerWidth = 1280;
      try {
        const root2 = mk(), calls = [];
        vm.runInContext("mountSkillSimulator",sandbox)(root2,{tipExtra:(c,learned)=>{calls.push(c.id+":"+learned);return learned?[{label:"คูลดาวน์",text:"27s",stat:"agi"},{label:"เวลาร่าย",text:"1s",stat:"int"}]:null;}});
        root2.querySelector('[data-role="lv"]');
        root2._skillSim.loadBuild(round.build);
        const cell2 = id => root2.querySelectorAll(".rsim-cell").find(b => +b.dataset.id === id);
        const over = id => root2.listeners.mouseover.forEach(fn => fn({ target:{ closest: sel => sel === ".rsim-cell" ? cell2(id) : null }, sourceCapabilities:null }));
        root2._skillSim.setInteraction("build"); over(101);
        ok(calls.length === 0 && tip.children.length === 0, "builder hover shows only the name (no timing lines)");
        root2._skillSim.setInteraction("read"); over(101);
        const lines2 = () => tip.children.filter(c => c.className === "rsim-tip-line"), hint2 = () => tip.children.filter(c => c.className === "rsim-tip-hint");
        ok(lines2().length === 2 && lines2()[0].children[1].textContent === "27s" && hint2().length === 1 && hint2()[0].textContent === "คลิกค้างเพื่อดูรายละเอียดเพิ่มเติม", "view hover of a learned skill shows its timing lines and the long-press hint");
        over(201);
        ok(lines2().length === 0 && hint2().length === 1 && calls[calls.length - 1] === "201:false", "view hover of a skipped skill shows the name and the long-press hint only");
      } finally { doc.getElementById = savedGet; if (!hadWidth) delete sandbox.innerWidth; }
    }
  } catch(e){ok(false,"reader UI threw: "+e.message);}
  finally{doc.createElement=saved.create;doc.addEventListener=saved.add;sandbox.localStorage=saved.storage;}
}
console.log(`Verified ${checkedRsim} skill simulator checks.`);

// The ☕ donor list (DONORS in index.html, edited by Claude by hand since the guide manager was retired, 2026-11-13): one approved donation per line, in the exact form
// donors.js writes it, so a hand-edited spacing or key order shows up here. Reads the same page text as everything above (--index works).
{
  const donors = require('./donors.js');
  const bad = (msg) => { console.error("[DONOR ERROR] " + msg); errorCount++; };
  let parsed = null;
  try { parsed = donors.parseDonors(html); } catch (e) { bad(e.message); }
  if (parsed) {
    const seen = new Set();
    parsed.lines.forEach((l, i) => {
      const at = "DONORS line " + (i + 1);
      if (!l.trim().startsWith("{")) { bad(at + " is not a donation"); return; }
      let x;
      try { x = JSON.parse(l.trim().replace(/,$/, "")); } catch (e) { bad(at + " does not parse: " + e.message); return; }
      if (!/^[0-9a-f]{8}$/.test(x.k)) bad(at + " has a bad k (8 hex characters)");
      else if (seen.has(x.k)) bad(at + " repeats the key " + x.k); else seen.add(x.k);
      if (!/^[0-9a-f]{8}$/.test(x.id)) bad(at + " has a bad id (8 hex characters)");
      try { donors.checkDonation(x); } catch (e) { bad(at + ": " + e.message); return; }
      if (l !== donors.donorLine(x)) bad(at + " is not in the form donors.js writes (spacing, key order or escaping)");
    });
    console.log(`Verified ${parsed.donations.length} donation(s) in DONORS.`);
  }
}

// The ☕ pop-up (user 2026-10-23): three tabs under the thank-you text, QR โอนเงิน (the QR card to scan or save, picked on every open),
// ส่งสลิป (an optional slip form of name, message, amount and slip, sent through the Worker, 12t_projects/donate-worker; the owner approves it
// with a ✅ in Discord) and รายชื่อผู้สนับสนุน (the donor list: DONORS plus the ✅'d slips the Worker serves at GET /api/donors, donorMergeLive and
// donateLoadLive). Its copies of scripts/donors.js (DONOR_LIMITS, donorSlipCheck, donorAmountCheck, donorRows) must agree with it; a slip
// straight from a phone camera is redrawn as a small JPEG (Review Focus 2); the send
// button stays disabled while a send runs (Review Focus 4) and any error keeps what was typed; donor values go in as text only; the text asks
// for ค่าพัฒนา and never mentions AI; the QR card is in assets.js. The async code (shrinkSlip, the send, the download) runs in a child Node
// process (donateChildTests below), because this validator is synchronous: the page's own functions, read from the sandbox as source, with
// stubs for document, navigator, fetch and createImageBitmap.
async function donateChildTests(env) {
  const { S, log, anchors, shares } = env, out = [], check = (pass, msg) => out.push({ pass: !!pass, msg });
  const tick = () => new Promise((r) => setImmediate(r));
  const settle = async (p) => { try { return { ok: await p }; } catch (e) { return { err: String(e && e.message) }; } };
  // shrinkSlip turns a big image into a small JPEG: at most 1600 px on the long side, never upscaled, image/jpeg at quality 0.85
  const shrink = async (w, h) => {
    S.bmp = { width: w, height: h }; log.length = 0;
    const r = await settle(env.shrinkSlip({ name: "IMG_0001.HEIC", type: "image/heic", size: 12e6 }));
    return { r, blob: log.find((x) => x[0] === "toBlob"), draw: log.find((x) => x[0] === "draw"), closed: log.some((x) => x[0] === "close") };
  };
  for (const [w, h, W, H, what] of [[4000, 3000, 1600, 1200, "a 4000×3000 photo"], [3000, 4000, 1200, 1600, "a 3000×4000 photo"], [800, 600, 800, 600, "an 800×600 screenshot (never upscaled)"]]) {
    const { r, blob, draw, closed } = await shrink(w, h);
    check(r.ok && r.ok.type === "image/jpeg" && blob && blob[1] === "image/jpeg" && blob[2] === 0.85 && blob[3] === W && blob[4] === H && draw && draw[1].join() === "0,0," + W + "," + H && closed,
      `shrinkSlip turns a big image into a small JPEG: ${what} must be drawn at ${W}×${H} and saved as image/jpeg at quality 0.85 (got ${JSON.stringify({ toBlob: blob, draw, closed, err: r.err })})`);
  }
  S.bmpFail = true; const undecodable = await settle(env.shrinkSlip({ name: "x.heic" })); S.bmpFail = false;
  S.blobNull = true; const noBlob = (await shrink(4000, 3000)).r; S.blobNull = false;
  env.dropBitmap(); const noApi = await settle(env.shrinkSlip({ name: "x.jpg" })); env.restoreBitmap();
  check([undecodable, noBlob, noApi].every((r) => r.err === env.READ_ERROR), `shrinkSlip throws "${env.READ_ERROR}" when the browser cannot decode the file, gives no JPEG or has no createImageBitmap (got ${JSON.stringify([undecodable, noBlob, noApi])})`);

  // downloadQr: the share sheet with the PNG on iPhones and iPads (บันทึกรูปภาพ puts it in Photos), a download link everywhere else
  const iphone = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1", platform: "iPhone", maxTouchPoints: 5, canShare: (d) => !!(d && d.files && d.files.length), share: async (d) => { shares.push(d); } };
  const ipad = { ...iphone, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15", platform: "MacIntel" };
  const pc = { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36", platform: "Win32", maxTouchPoints: 0, canShare: () => true, share: async (d) => { shares.push(d); } };
  const save = async (nav) => { env.setNav(nav); anchors.length = 0; shares.length = 0; let threw = ""; try { env.downloadQr(); } catch (e) { threw = String(e && e.message); } await tick(); return threw; };
  for (const [nav, what] of [[iphone, "an iPhone"], [ipad, "an iPad"]]) {
    const threw = await save(nav), f = shares[0] && shares[0].files && shares[0].files[0];
    check(!threw && shares.length === 1 && !anchors.length && f && f.name === "12tails-bible-qr.png" && f.type === "image/png" && f.size > 0, `downloadQr on ${what} opens the share sheet with one file 12tails-bible-qr.png (image/png) (got ${JSON.stringify({ threw, shares: shares.length, anchors })})`);
  }
  for (const [nav, what] of [[pc, "a PC (canShare true, still a download)"], [{ ...iphone, canShare: () => false }, "an iPhone that cannot share files"]]) {
    const threw = await save(nav);
    check(!threw && !shares.length && anchors.length === 1 && anchors[0].download === "12tails-bible-qr.png" && /^(blob|data):/.test(anchors[0].href), `downloadQr on ${what} downloads 12tails-bible-qr.png through a link (got ${JSON.stringify({ threw, shares: shares.length, anchors })})`);
  }
  env.setQr(""); const threwEmpty = await save(iphone); const emptySaves = shares.length + anchors.length; await save(pc); env.restoreQr();
  check(!threwEmpty && !emptySaves && !shares.length && !anchors.length, "downloadQr does nothing when DONATE_QR is empty (assets.js did not load)");

  // donateSubmit: checks first (nothing obviously wrong leaves the page), the button disabled while a send runs, every error keeps the form.
  // The form is the display name, the message, the amount and the slip (2026-11-13: the owner approves with a ✅ in Discord, so the donor types the amount).
  const mkUi = (v = {}) => {
    const x = { name: "ก้อง 🐱", msg: "สู้ ๆ ครับ", amount: "1,500", file: { name: "IMG_0001.HEIC", type: "image/heic", size: 12e6 }, ...v };
    return { busy: false, name: { value: x.name }, msg: { value: x.msg }, amount: { value: x.amount },
      slip: { value: x.file ? "C:\\fakepath\\" + x.file.name : "", files: x.file ? [x.file] : [] }, btn: { disabled: false }, status: { textContent: "", dataset: {} } };
  };
  const typed = (ui) => JSON.stringify([ui.name.value, ui.msg.value, ui.amount.value, ui.slip.value, ui.slip.files.length]);
  const reply = (body) => ({ ok: !!body.ok, status: body.ok ? 200 : 400, json: async () => body });
  S.bmp = { width: 4000, height: 3000 }; S.blobBytes = 300000;
  {
    const calls = []; let answer = null;
    S.fetch = (url, opts) => { calls.push({ url, opts }); return new Promise((r) => { answer = r; }); };
    const ui = mkUi(), before = typed(ui), first = env.donateSubmit(ui);
    for (let i = 0; i < 50 && !calls.length; i++) await tick();
    const during = ui.btn.disabled;
    await env.donateSubmit(ui); await tick();
    check(calls.length === 1 && during === true, `the send button is disabled while a send runs and a second tap sends nothing (Review Focus 4) (got ${calls.length} sends, disabled ${during})`);
    const c = calls[0] || { opts: {} }, b = c.opts.body, slip = b && typeof b.get === "function" ? b.get("slip") : null;
    const keys = b && typeof b.keys === "function" ? [...b.keys()] : [];
    check(c.url === env.DONATE_WORKER_URL && c.opts.method === "POST" && !("headers" in c.opts) && b instanceof FormData && JSON.stringify(keys) === '["name","msg","amount","slip"]' && b.get("name") === "ก้อง 🐱" && b.get("msg") === "สู้ ๆ ครับ" && b.get("amount") === "1500" && slip && slip.type === "image/jpeg" && slip.size === 300000 && slip.name === "slip.jpg",
      `the send is one POST of FormData with exactly name, msg, amount (the checked number, "1,500" sent as 1500) and the redrawn slip.jpg (no date) to DONATE_WORKER_URL with no custom headers (got ${JSON.stringify(keys)}, amount ${JSON.stringify(b && typeof b.get === "function" ? b.get("amount") : null)})`);
    if (answer) answer(reply({ ok: false, error: "rate" }));
    await first;
    check(ui.status.textContent === env.DONATE_ERRORS.rate && ui.btn.disabled === false && !ui.busy && typed(ui) === before, `a rate reply shows "${env.DONATE_ERRORS.rate}", enables the send button again and keeps every field (got ${JSON.stringify(ui.status.textContent)})`);
  }
  const send = async (v, answer) => { const calls = []; S.fetch = async (url, opts) => { calls.push(opts); return answer(); }; const ui = mkUi(v), before = typed(ui); await env.donateSubmit(ui); return { ui, before, sent: calls.length, body: calls[0] && calls[0].body }; };
  for (const [answer, want, what] of [
    [() => reply({ ok: false, error: "invalid", field: "name", message: "ชื่อยาวเกิน 40 ตัวอักษร" }), "ชื่อยาวเกิน 40 ตัวอักษร", "an invalid reply shows the Worker's message"],
    [() => reply({ ok: false, error: "discord" }), env.FAIL_TEXT, "a discord reply"],
    [() => { throw new TypeError("Failed to fetch"); }, env.FAIL_TEXT, "a network failure"],
    [() => ({ ok: false, status: 502, json: async () => { throw new SyntaxError("Unexpected token <"); } }), env.FAIL_TEXT, "a reply that is not JSON"],
  ]) {
    const { ui, before, sent } = await send({}, answer);
    check(sent === 1 && ui.status.textContent === want && typed(ui) === before && !ui.btn.disabled && !ui.busy, `${what} shows "${want}" and keeps every field (got ${JSON.stringify({ sent, status: ui.status.textContent })})`);
  }
  {
    const { ui, sent, body } = await send({ msg: "  สู้ ๆ\n ครับ " }, () => reply({ ok: true }));
    check(sent === 1 && body.get("msg") === "สู้ ๆ ครับ" && ui.status.textContent === env.THANKS && !ui.name.value && !ui.msg.value && !ui.amount.value && !ui.slip.value && !ui.btn.disabled,
      `a sent slip (the message cleaned as checkSlipDetails does) shows "${env.THANKS}" and clears the form for the next one (got ${JSON.stringify({ sent, status: ui.status.textContent, msg: body && body.get("msg") })})`);
  }
  {
    const { ui, sent, body } = await send({ msg: "" }, () => reply({ ok: true }));
    check(sent === 1 && body.get("msg") === "" && ui.status.textContent === env.THANKS, `a slip with no message is sent (msg is optional) (got ${JSON.stringify({ sent, status: ui.status.textContent })})`);
  }
  const refusals = [
    [{ name: " \n " }, env.MSG.name, "no name"], [{ name: "🐱".repeat(41) }, env.MSG.longName, "a 41-emoji name (refused with the limit, never cut)"], [{ msg: "ก".repeat(201) }, env.MSG.longMsg, "a 201-letter message"],
    [{ file: null }, env.DONATE_ERRORS.missing, "no slip"],
    [{ amount: "" }, env.MSG.amount, "no amount"], [{ amount: "150 บาท" }, env.MSG.amount, "an amount with words"], [{ amount: "0" }, env.MSG.amount, "a zero amount"], [{ amount: "12.345" }, env.MSG.amount, "an amount with 3 decimals"],
  ];
  for (const [v, want, what] of refusals) {
    const { ui, before, sent } = await send(v, () => reply({ ok: true }));
    check(sent === 0 && ui.status.textContent === want && typed(ui) === before && !ui.btn.disabled, `${what} is refused on the page with "${want}", nothing sent, the form kept (got ${JSON.stringify({ sent, status: ui.status.textContent })})`);
  }
  S.bmpFail = true; const unread = await send({}, () => reply({ ok: true })); S.bmpFail = false;
  check(unread.sent === 0 && unread.ui.status.textContent === env.READ_ERROR && typed(unread.ui) === unread.before && !unread.ui.btn.disabled, `a slip the browser cannot read is refused with "${env.READ_ERROR}" and the form kept (Review Focus 2) (got ${JSON.stringify(unread.ui.status.textContent)})`);
  S.blobBytes = 5242881; const big = await send({}, () => reply({ ok: true })); S.blobBytes = 300000;
  check(big.sent === 0 && big.ui.status.textContent === env.DONATE_ERRORS["file-size"] && typed(big.ui) === big.before, `a redrawn slip still over 5 MB is refused with "${env.DONATE_ERRORS["file-size"]}" without sending (got ${JSON.stringify(big.ui.status.textContent)})`);
  {
    const { sent, body } = await send({ amount: " 99.5 " }, () => reply({ ok: true }));
    check(sent === 1 && body.get("amount") === "99.5", `an amount typed with spaces around it is sent as the checked number (got ${JSON.stringify(body && body.get("amount"))})`);
  }

  // donateLoadLive (2026-11-13): one GET of DONATE_API/api/donors after first paint; offline, a 503, bad JSON or the 8 s timeout leave DONORS
  // and the names line exactly as they are; a good answer merges the ✅'d slips (donorMergeLive) and refreshes the names line once
  {
    const before = JSON.stringify(env.DONORS), calls = [], refreshes = () => log.filter((x) => x[0] === "refresh").length;
    const failures = [
      [() => { throw new TypeError("Failed to fetch"); }, "offline"],
      [() => ({ ok: false, status: 503, json: async () => ({ ok: false, error: "discord" }) }), "a 503"],
      [() => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("Unexpected token <"); } }), "a reply that is not JSON"],
      [() => ({ ok: true, status: 200, json: async () => ({ donors: "x" }) }), "a reply without a donors list"],
      [() => ({ ok: true, status: 200, json: async () => null }), "a null reply"],
    ];
    for (const [answer, what] of failures) {
      S.fetch = async (url, opts) => { calls.push({ url, opts }); return answer(); }; log.length = 0;
      const r = await settle(env.donateLoadLive());
      check(!r.err && JSON.stringify(env.DONORS) === before && !refreshes(), `donateLoadLive on ${what} never throws and leaves DONORS and the names line as they are (got ${JSON.stringify({ r, refreshes: refreshes() })})`);
    }
    check(calls.length === failures.length && calls.every((c) => c.url === env.DONATE_API + "/api/donors" && c.opts && c.opts.signal && typeof c.opts.signal.aborted === "boolean" && !c.opts.method && !c.opts.headers),
      `donateLoadLive makes one plain GET of DONATE_API + "/api/donors" with an abort signal (got ${JSON.stringify(calls.map((c) => c.url))})`);
    S.fetch = (url, opts) => new Promise((res, rej) => opts.signal.addEventListener("abort", () => rej(new DOMException("The operation was aborted.", "AbortError")))); log.length = 0;
    const hang = env.donateLoadLive(); await tick();
    const timer = log.find((x) => x[0] === "timer");
    if (timer) timer[2]();
    const late = await Promise.race([settle(hang), new Promise((r) => setImmediate(() => r({ err: "still waiting after the timer fired" })))]).catch((e) => ({ err: String(e) }));
    await tick();
    check(timer && timer[1] >= 5000 && timer[1] <= 10000 && !late.err && JSON.stringify(env.DONORS) === before && !refreshes(), `donateLoadLive gives up after about 8 s (an abort timer) and leaves the page as it is (got ${JSON.stringify({ ms: timer && timer[1], late })})`);
    const row = { k: "1438000000000000001", name: "Live Donor", msg: "จาก Discord", amount: 120, date: "2026-11-13T09:30" };
    S.fetch = async () => ({ ok: true, status: 200, json: async () => ({ donors: [row] }) }); log.length = 0;
    const n = env.DONORS.length, r = await settle(env.donateLoadLive()), last = env.DONORS[env.DONORS.length - 1];
    check(!r.err && env.DONORS.length === n + 1 && last.k === row.k && last.id === "m" + row.k && last.amount === 120 && last.date === row.date && refreshes() === 1,
      `donateLoadLive merges a good answer into DONORS in place (a new name gets id m+k) and refreshes the names line once (got ${JSON.stringify({ r, n: env.DONORS.length, last, refreshes: refreshes() })})`);
  }
  return out;
}
{
  const dl = require('./donors.js');
  let donateChecked = 0;
  const ok = (pass, msg) => { if (pass) donateChecked++; else { console.error("[DONATE ERROR] " + msg); errorCount++; } };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const kind = (name) => { try { return vm.runInContext("typeof " + name, sandbox); } catch (e) { return "undefined"; } };
  const page = (name) => vm.runInContext(name, sandbox);
  const FAIL_TEXT = "ส่งไม่สำเร็จ ลองใหม่อีกครั้ง", THANKS = "ได้รับแล้ว ขอบคุณครับ ชื่อจะขึ้นในรายชื่อผู้สนับสนุนหลังตรวจสลิป", READ_ERROR = "อ่านรูปสลิปไม่ได้ ลองถ่ายหน้าจอสลิปแล้วส่งใหม่";
  const need = { DONATE_QR: "string", DONATE_WORKER_URL: "string", DONOR_LIMITS: "object", DONATE_ERRORS: "object", donorSlipCheck: "function", donorRows: "function",
    shrinkSlip: "function", downloadQr: "function", donateErrorText: "function", donateSend: "function", donateSubmit: "function", renderDonorList: "function",
    renderDonorThanks: "function", donorTicker: "function", donateThanksFit: "function", donateCountFill: "function", donateTabsNudge: "function", DONATE_TICKER_SPEED: "number",
    donorRecent: "function", donorListPages: "function", donateListPage: "function", donateListFit: "function", donateListUi: "object", donateTabShown: "function",
    donateShowTab: "function", donateTabKey: "function", openDonateModal: "function", closeDonateModal: "function", donateTabs: "object", donatePanels: "object",
    donorAmountCheck: "function", donorMergeLive: "function", donateLoadLive: "function", DONATE_API: "string", donateThanksRefresh: "function" };
  const missing = Object.keys(need).filter((n) => kind(n) !== need[n]);
  ok(!missing.length, "the pop-up's code is missing from the main script: " + missing.join(", "));
  const have = (...names) => names.every((n) => !missing.includes(n));

  // DONATE_QR: the QR card in assets.js (a MANIFEST string container), declared like the other string containers
  ok(bibleAssets.MANIFEST.some((m) => m.name === "DONATE_QR" && m.empty === ""), 'scripts/bible_assets.js MANIFEST has no { name: "DONATE_QR", empty: "" }');
  ok(/^const DONATE_QR = BIBLE_ASSETS_IN\.DONATE_QR \|\| "";\r?$/m.test(html), 'index.html does not declare const DONATE_QR = BIBLE_ASSETS_IN.DONATE_QR || "";');
  if (have("DONATE_QR")) { const q = page("DONATE_QR"), head = /^data:image\/png;base64,/.test(q) ? Buffer.from(q.slice(22, 54), "base64") : Buffer.alloc(0);
    ok(/^data:image\//.test(q) && q.length > 1000 && head.subarray(0, 8).equals(pngHeader), "DONATE_QR is not a non-empty data:image/ PNG (the QR card goes in assets.js)"); }

  // the Worker address and the error texts (every code the Worker answers has one; invalid shows the Worker's own message)
  if (have("DONATE_WORKER_URL")) ok(page("DONATE_WORKER_URL") === "https://12tails-donate.jumpthai.workers.dev/slip", "DONATE_WORKER_URL is not https://12tails-donate.jumpthai.workers.dev/slip");
  ok(have("DONATE_API") && page("DONATE_API") === "https://12tails-donate.jumpthai.workers.dev" && /^const DONATE_API = DONATE_WORKER_URL\.replace\(\/\\\/slip\$\/, ""\);/m.test(html),
    'DONATE_API must be declared as DONATE_WORKER_URL.replace(/\\/slip$/, "") (the Worker\'s root, for GET /api/donors)');
  // the live donors start once a page load, after first paint (an idle moment), and nowhere else
  ok(/^if \(typeof requestIdleCallback === "function"\) requestIdleCallback\(\(\) => donateLoadLive\(\), \{ timeout: \d+ \}\); else setTimeout\(donateLoadLive, \d+\);/m.test(html)
    && (html.match(/donateLoadLive\(/g) || []).length === 2,   // its definition and that one call
    "donateLoadLive must be started once, after first paint (requestIdleCallback, else setTimeout), and called nowhere else");
  if (have("DONATE_ERRORS", "donateErrorText")) {
    const E = page("DONATE_ERRORS"), t = page("donateErrorText");
    const want = { missing: "กรอกให้ครบทุกช่องและแนบสลิป", "file-type": "สลิปต้องเป็นรูป JPG, PNG หรือ WebP", "file-size": "รูปสลิปใหญ่เกิน 5 MB", rate: "ส่งถี่เกินไป รอสักครู่แล้วลองใหม่", origin: FAIL_TEXT, method: FAIL_TEXT, discord: FAIL_TEXT };
    for (const [code, text] of Object.entries(want)) ok(t({ ok: false, error: code }) === text, `donateErrorText for ${code} gives ${JSON.stringify(t({ ok: false, error: code }))}, expected ${JSON.stringify(text)}`);
    ok(t({ ok: false, error: "invalid", field: "name", message: "ชื่อยาวเกิน 40 ตัวอักษร" }) === "ชื่อยาวเกิน 40 ตัวอักษร", "donateErrorText for invalid does not show the Worker's message");
    ok([null, undefined, {}, { ok: false }, { ok: false, error: "toString" }, { ok: false, error: "invalid" }, { ok: false, error: "invalid", message: 5 }].every((r) => t(r) === FAIL_TEXT), `donateErrorText gives "${FAIL_TEXT}" for an unknown or empty reply`);
    const codes = [...new Set([...["handler.js", "discord.js"].map((f) => fs.readFileSync(path.join(__dirname, "../12t_projects/donate-worker/src/" + f), "utf8")).join("\n").matchAll(/error: "([a-z-]+)"/g)].map((m) => m[1]))];
    const uncovered = codes.filter((c) => c !== "invalid" && !Object.prototype.hasOwnProperty.call(E, c));
    ok(codes.length >= 7 && !uncovered.length, "DONATE_ERRORS has no text for the Worker's error code(s) " + uncovered.join(", "));
  }

  // the page's copies of scripts/donors.js
  if (have("DONOR_LIMITS")) {
    ok(same(page("DONOR_LIMITS"), dl.LIMITS), "DONOR_LIMITS differ from LIMITS in scripts/donors.js");
    ok(/^const DONOR_LIMITS = \{[^\r\n]*\};\r?$/m.test(html), "DONOR_LIMITS is not declared on one line");
  }
  if (have("donorRows")) {
    const rows = page("donorRows"), gd = (id, name, msg, amount, date) => ({ k: id + date, id, name, msg, amount, date });
    const sets = [[gd("A", "old", "hi", 100, "2026-10-02T10:00"), gd("B", "bee", "", 150, "2026-10-01T10:00"), gd("A", "new", "", 50, "2026-10-05T10:00")], [gd("C", "c", "", 0.1, "2026-10-01T00:00"), gd("C", "c", "", 0.2, "2026-10-02T00:00")], []];
    ok(sets.every((s) => same(rows(s), dl.groupDonors(s))), "donorRows gives other rows than groupDonors on donors.js's test data (merged by id, latest name and message, total in satang, biggest first)");
    let real = null; try { real = dl.parseDonors(html).donations.map((t) => t.x); } catch (e) {}
    ok(real !== null && same(rows(page("DONORS")), dl.groupDonors(real)), "donorRows(DONORS) gives other rows than groupDonors on the page's DONORS");
    // the list tab (user 2026-10-23): newest first by each donor's latest donation, the same minute keeping the bigger total first; the names line keeps donorRows' order
    if (have("donorRecent")) {
      const recent = page("donorRecent"), r = (id, total, date) => ({ id, name: id, msg: "", total, count: 1, date, first: date });
      const input = [r("big", 500, "2026-10-23T15:29"), r("mid", 185, "2026-10-23T14:28"), r("tie", 100, "2026-10-24T09:00"), r("new", 50, "2026-10-24T09:00"), r("old", 20, "2026-10-01T00:00")], copy = JSON.stringify(input);
      ok(same(recent(input).map((x) => x.id), ["tie", "new", "big", "mid", "old"]) && JSON.stringify(input) === copy && same(recent([]), []),
        "donorRecent sorts the list rows newest first (a tie keeps the bigger total first) without changing the rows it was given");
    }
  }
  if (have("donorListPages")) {
    const pages = page("donorListPages");
    const cases = [[[], 100, [0]], [[50, 50, 50], 150, [0]], [[50, 50, 50], 120, [0, 2]], [[50, 50, 50], 60, [0, 1, 2]], [[200, 30], 100, [0, 1]], [[30, 200, 30], 100, [0, 1, 2]], [[40, 40, 40, 40, 40], 100, [0, 2, 4]]];
    const wrong = cases.filter(([h, room, want]) => !same(pages(h, room), want)).map(([h, room, want]) => `${JSON.stringify(h)} in ${room}: ${JSON.stringify(pages(h, room))}, expected ${JSON.stringify(want)}`);
    ok(!wrong.length, "donorListPages (rows in order, as many as fit a page, at least one row a page, each page's first row) gives " + wrong.join("; "));
  }
  // donorSlipCheck = checkSlipDetails: the name and message rules the Worker applies (since 2026-11-13 the donor also sends the amount, checked
  // apart by checkAmount; the date is the send time the Worker stamps)
  const res = (fn, d) => { try { return { ok: fn(d) }; } catch (e) { return { err: String(e.message) }; } };
  if (have("donorSlipCheck")) {
    const cases = [{ name: "A" }, null, {}, { name: "  ก้อง\n 🐱 " }, { name: "🐱".repeat(40) }, { name: "🐱".repeat(41) }, { name: " \n " }, { name: 5 }, { name: "" },
      ...["ก".repeat(200), "ก".repeat(201), "a\r\n\r\n b", null, undefined, 5, ""].map((msg) => ({ name: "A", msg })), { name: "A", msg: "m", amount: "abc", date: 5 }, { name: "A", amount: 50, date: "2026-10-23T14:05" }];
    let agree = 0;
    for (const d of cases) { const a = res(page("donorSlipCheck"), d), b = res(dl.checkSlipDetails, d); if (same(a, b)) agree++; else ok(false, `donorSlipCheck and checkSlipDetails disagree on ${JSON.stringify(d).slice(0, 60)}: ${JSON.stringify(a).slice(0, 90)} vs ${JSON.stringify(b).slice(0, 90)}`); }
    ok(agree === cases.length, `donorSlipCheck gives the same result or message as checkSlipDetails on ${agree} of ${cases.length} cases`);
  }
  // donorAmountCheck = checkAmount (2026-11-13: the donor types the amount on the slip form), on donors.js's own selftest cases and a few more
  if (have("donorAmountCheck")) {
    const cases = [50, "1,500", "12.5", 0, -1, 1.234, "150 บาท", "1,50", "", "abc", 1000000.01, NaN, "1000000", "1,000,000.00", "0.01", 0.1 + 0.2, Infinity, null, undefined, "50", " 50", "1,5000"];
    const amt = page("donorAmountCheck"), wrong = cases.filter((a) => !same(res(amt, a), res(dl.checkAmount, a)));
    ok(!wrong.length && res(amt, "1,500").ok === 1500 && res(amt, "12.5").ok === 12.5 && /ยอดเงิน/.test(res(amt, "").err || ""),
      "donorAmountCheck gives another result or message than checkAmount on " + wrong.map((a) => JSON.stringify(a) || String(a)).join(", "));
  }
  // donorMergeLive: the ✅'d slips from GET /api/donors joined to DONORS; a k already there is skipped, a name matching a donor's latest name
  // (whitespace runs as one space, trimmed, case-insensitive) takes that donor's id, else "m" + k; nothing it is given changes
  if (have("donorMergeLive")) {
    const merge = page("donorMergeLive"), dn = (k, id, name, date) => ({ k, id, name, msg: "", amount: 100, date }), lv = (k, name, extra) => ({ k, name, msg: "สู้ ๆ", amount: 50, date: "2026-11-13T10:00", ...extra });
    const base = [dn("aaaaaaaa", "11111111", "old name", "2026-10-01T10:00"), dn("bbbbbbbb", "11111111", "Prime  Code", "2026-10-05T10:00"), dn("cccccccc", "22222222", "Mai", "2026-10-02T10:00")], copy = JSON.stringify(base);
    const added = (live) => merge(base, live).slice(base.length), ids = (live) => added(live).map((x) => x.id);
    const liveIn = [lv("901", "Ton")], liveCopy = JSON.stringify(liveIn);
    ok(merge(base, null) === base, "donorMergeLive(donors, null) must return the donors array itself");
    ok(same(added(liveIn), [{ k: "901", id: "m901", name: "Ton", msg: "สู้ ๆ", amount: 50, date: "2026-11-13T10:00" }]), `donorMergeLive: a live row with a new name becomes a donation with id "m" + k (got ${JSON.stringify(added(liveIn))})`);
    ok(same(ids([lv("902", "  prime code "), lv("903", " MAI")]), ["11111111", "22222222"]), `donorMergeLive: a live name matching a donor's latest name (other case and spaces) takes that donor's id (got ${JSON.stringify(ids([lv("902", "  prime code "), lv("903", " MAI")]))})`);
    ok(same(ids([lv("904", "old name")]), ["m904"]), "donorMergeLive matches only a donor's latest name, not an older one");
    ok(same(ids([lv("905", "Bee"), lv("906", " bee ")]), ["m905", "m905"]), `donorMergeLive: two live rows with the same new name share one id (got ${JSON.stringify(ids([lv("905", "Bee"), lv("906", " bee ")]))})`);
    ok(same(added([lv("aaaaaaaa", "x"), lv("907", "y"), lv("907", "y")]).map((x) => x.k), ["907"]), "donorMergeLive skips a live row whose k is already present (embedded or an earlier live row)");
    ok(same(added([null, lv("908", ""), lv("909", "z", { amount: "50" }), lv("910", "z", { date: "13/11/2026" }), { name: "z", amount: 5, date: "2026-11-13T10:00" }, lv("911", "z", { msg: null })]).map((x) => [x.k, x.msg]), [["911", ""]]),
      "donorMergeLive skips a live row that is not a donation (no k, no name, an amount that is not a number, a bad date) and reads a missing message as empty");
    ok(JSON.stringify(base) === copy && JSON.stringify(liveIn) === liveCopy, "donorMergeLive must not change the arrays it is given");
  }
  ok(["parseAmountInput", "donateNow", "donorCheck"].every((n) => kind(n) === "undefined"), "parseAmountInput, donateNow and donorCheck must go: the slip form sends no date, and its amount goes through donorAmountCheck");

  // the pop-up's text: support for the development cost (user 2026-10-23: one line, no server-cost mention, no Discord line), never AI; the brief's texts;
  // no one-line (nowrap) message any more
  const modal = (html.match(/<div class="donate-backdrop" id="donateModal"[\s\S]*?\r?\n<\/div>\r?\n/) || [""])[0], modalText = modal.replace(/<[^>]*>/g, " ");
  ok(modal && modalText.includes("ค่าใช้จ่ายในการพัฒนา") && !/\bAI\b/i.test(modalText) && !/\bAI\b/.test(modal), "the ☕ pop-up must ask for ค่าใช้จ่ายในการพัฒนา and never mention AI");
  for (const s of ["ร่วมสนับสนุนค่าใช้จ่ายในการพัฒนา 12 Tails Bible ขอบคุณทุกการสนับสนุนครับ 🙏", "ดาวน์โหลด QR", "อยากให้ชื่อขึ้นในรายชื่อผู้สนับสนุน?", "สลิปจะส่งถึงผู้ดูแลเท่านั้น ไม่เผยแพร่ ชื่อที่แสดง ข้อความ ยอด และวันที่จะขึ้นในรายชื่อหลังตรวจสลิป ชื่อที่แสดงเป็นข้อมูลสาธารณะ", "รายชื่อผู้สนับสนุน"])
    ok(modalText.replace(/\s+/g, " ").includes(s) || modal.includes(s), "the ☕ pop-up is missing " + JSON.stringify(s));
  // switching tabs never moves the pop-up (user 2026-10-23): the panels sit in .donate-panels, the QR panel keeps its space while hidden,
  // the slip and list panels lie on top of it
  ok(/<div class="donate-panels">\s*<div class="donate-tabpanel"[^>]*id="donatePanelQr"/.test(modal)
    && /\.donate-panels\{position:relative;/.test(html) && /#donatePanelQr\[hidden\]\{display:block; visibility:hidden\}/.test(html)
    && /#donatePanelSlip, #donatePanelList\{position:absolute;[^}]*max-height:100%;[^}]*overflow-y:auto/.test(html),
    "the ☕ tab panels must sit in .donate-panels with the QR panel setting the height (hidden = visibility:hidden) and the other two on top of it, so switching tabs never moves the pop-up");
  // it never opens by itself (user 2026-11-02: the supporter line is prominent enough; it opened once per device from 2026-10-23)
  ok(!/donateAutoOnce|donateAutoBlocked|DONATE_AUTO_KEY/.test(html), "the ☕ pop-up must not open by itself");
  // the ☕ note instead (user 2026-11-10): a small card, first on a device's 5th visit day, then resting 7 days after it shows or any ☕ open, 90 after a slip
  {
    const fns = ["donateNudgeDay", "donateNudgeAdd", "donateNudgeClean", "donateNudgeVisit", "donateNudgeDue", "donateNudgeRest", "donateNudgeMark", "donateNudgeShow", "donateNudgeHide", "donateNudgeTry"];
    const gone = fns.filter((n) => kind(n) !== "function");
    ok(!gone.length && kind("DONATE_NUDGE") === "object", "the ☕ note's code is missing: " + gone.join(", "));
    if (!gone.length) {
      const C = page("donateNudgeClean"), V = page("donateNudgeVisit"), D = page("donateNudgeDue"), R = page("donateNudgeRest"), A = page("donateNudgeAdd"), N = page("DONATE_NUDGE");
      ok(N.days === 5 && N.rest === 7 && N.thanks === 90, "DONATE_NUDGE is not { days: 5, rest: 7, thanks: 90 }");
      ok(A("2026-12-25", 14) === "2027-01-08" && A("2028-02-28", 1) === "2028-02-29", "donateNudgeAdd does not add calendar days");
      let st = C(null);
      ok(same(st, { days: 0, last: "", next: "" }) && same(C({ days: -3, last: "x", next: 5 }), st) && same(C("junk"), st), "donateNudgeClean keeps stored garbage");
      st = V(V(st, "2026-11-10"), "2026-11-10");
      ok(st.days === 1, "two loads on one day count as two visit days");
      for (const d of ["2026-11-11", "2026-11-12", "2026-11-13"]) st = V(st, d);
      ok(st.days === 4 && !D(st, "2026-11-13"), "the ☕ note is due before the 5th visit day");
      st = V(st, "2026-11-14");
      ok(D(st, "2026-11-14"), "the ☕ note is not due on the 5th visit day");
      st = R(st, "2026-11-14", N.rest);
      ok(!D(st, "2026-11-20") && D(st, "2026-11-21"), "the ☕ note does not rest 7 days after it shows");
      st = R(R(st, "2026-11-14", N.thanks), "2026-11-15", N.rest);
      ok(st.next === "2027-02-12", "a later ☕ open shortens the 90-day rest after a slip");
      if (kind("donateNudgeSeed") === "function") {   // the head start: a returning visitor counts today as day 4 and sees it on the next visit day
        const Sd = page("donateNudgeSeed"), back = V(Sd(C(null), true), "2026-11-10"), fresh = V(Sd(C(null), false), "2026-11-10");
        ok(back.days === 4 && !D(back, "2026-11-10") && D(V(back, "2026-11-12"), "2026-11-12") && fresh.days === 1, "the ☕ note's head start is not day 4 today, due on the next visit day (a new visitor starts at 1)");
        ok(same(Sd(st, true), st) && same(Sd(V(C(null), "2026-11-09"), true), V(C(null), "2026-11-09")), "the ☕ note's head start changes a state that already counted a day");
      } else ok(false, "donateNudgeSeed (the ☕ note's head start) is missing");
    }
    ok(/function openDonateModal\(\) \{[\s\S]*?donateNudgeHide\(\);\r?\n  donateNudgeMark\(DONATE_NUDGE\.rest\);[^\n]*\n\}/.test(html), "opening ☕ must hide the note and rest it 7 days");
    ok(/say\("ได้รับแล้ว[^\r\n]*\r?\n\s*donateNudgeMark\(DONATE_NUDGE\.thanks\);/.test(html), "a sent slip must rest the ☕ note 90 days");
    ok(/popup: \[[^\]]*"\.donate-nudge"/.test(html), "THEME_SURFACES popup must list .donate-nudge");
  }
  // closing it turns it into a light ball that flies back into the ☕ button (user 2026-10-23): closeDonateModal → donateFlyHome → fireShot to btnDonate
  ok(/function closeDonateModal\(\) \{[\s\S]*?donateFlyHome\(from\);[\s\S]*?\n\}/.test(html)
    && /function donateFlyHome\(from\) \{[\s\S]*?btnDonate[\s\S]*?fireShot\(a, b, false,[\s\S]*?\n\}/.test(html) && /\.donate-fly-ghost\{position:fixed;/.test(html),
    "closing the ☕ pop-up must fly a light ball into the ☕ button (closeDonateModal → donateFlyHome → fireShot to btnDonate, .donate-fly-ghost)");
  // the three tabs (user 2026-10-23: the slip form and the donor list each get a tab, so they never crowd the QR card): role tab / tabpanel,
  // in this order, QR โอนเงิน selected in the markup; each panel holds its part (QR card, slip form with its intro and note, donor list)
  {
    const attr = (tag, a) => (tag.match(new RegExp("\\s" + a + '="([^"]*)"')) || [])[1];
    const tabs = [...modal.matchAll(/<button\b[^>]*\srole="tab"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => ({ tag: m[0].slice(0, m[0].indexOf(">") + 1), label: m[1].replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim() }));
    const panels = [...modal.matchAll(/<(?:div|section)\b[^>]*\srole="tabpanel"[^>]*>/g)].map((m) => ({ tag: m[0], at: m.index }));
    const inside = (i) => panels[i] ? modal.slice(panels[i].at, i + 1 < panels.length ? panels[i + 1].at : modal.length) : "";
    ok(/<div\b[^>]*\srole="tablist"/.test(modal) && same(tabs.map((t) => t.label), ["QR โอนเงิน", "ส่งสลิป", "รายชื่อผู้สนับสนุน"]), `the ☕ pop-up has a tablist of three tabs QR โอนเงิน, ส่งสลิป, รายชื่อผู้สนับสนุน (got ${JSON.stringify(tabs.map((t) => t.label))})`);
    ok(tabs.length === 3 && same(tabs.map((t) => attr(t.tag, "aria-selected")), ["true", "false", "false"]) && same(tabs.map((t) => attr(t.tag, "tabindex") || "0"), ["0", "-1", "-1"]), "the QR โอนเงิน tab is the selected one in the markup (aria-selected, roving tabindex)");
    ok(panels.length === 3 && tabs.length === 3 && tabs.every((t, i) => attr(t.tag, "aria-controls") && attr(t.tag, "aria-controls") === attr(panels[i].tag, "id") && attr(panels[i].tag, "aria-labelledby") === attr(t.tag, "id")), "each tab's aria-controls names its tabpanel (same order) and the panel is labelled by its tab");
    ok(panels.length === 3 && !/\shidden\b/.test(panels[0].tag) && panels.slice(1).every((p) => /\shidden\b/.test(p.tag)), "only the QR panel shows in the markup; the slip and list panels start hidden");
    ok(inside(0).includes('id="donateQrImg"') && inside(0).includes('id="btnDonateQr"'), "the QR card and ดาวน์โหลด QR are in the QR โอนเงิน panel");
    ok(inside(1).includes('id="donateForm"') && inside(1).includes("อยากให้ชื่อขึ้นในรายชื่อผู้สนับสนุน?") && inside(1).includes('class="donate-note"'), "the slip form, its intro line and the privacy note are in the ส่งสลิป panel");
    ok(inside(2).includes('id="donateList"'), "the donor list is in the รายชื่อผู้สนับสนุน panel");
    ok(!/<details\b/.test(modal), "the slip form's <details> wrapper must go (the form has its own tab)");
    const form = (modal.match(/<form\b[^>]*\sid="donateForm"[\s\S]*?<\/form>/) || [""])[0];
    ok(same([...form.matchAll(/<(?:input|textarea|select)\b[^>]*\sname="([^"]+)"/g)].map((m) => m[1]), ["name", "msg", "amount", "slip"]), "the slip form's fields are exactly name, msg, amount and slip (the date is the owner's, from the slip)");
    ok(/<label class="donate-field[^"]*">ยอดเงิน \(บาท\)<input type="text" id="donateAmount" name="amount" inputmode="decimal"[^>]*><\/label>/.test(form),
      'the slip form\'s amount field is a text input #donateAmount with inputmode="decimal", labelled ยอดเงิน (บาท)');
  }
  if (have("donateShowTab", "donateTabKey", "openDonateModal", "closeDonateModal", "donateTabs", "donatePanels")) {
    const stub = () => ({ attrs: {}, tabIndex: 0, hidden: false, focused: false, value: "typed", setAttribute(k, x) { this.attrs[k] = String(x); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }, focus() { this.focused = true; } });
    const tabs = [stub(), stub(), stub()], panels = [stub(), stub(), stub()], show = page("donateShowTab"), key = page("donateTabKey");
    const picked = () => tabs.findIndex((t) => t.attrs["aria-selected"] === "true");
    const state = () => JSON.stringify([tabs.map((t) => [t.attrs["aria-selected"], t.tabIndex]), panels.map((p) => [p.hidden, p.value])]);
    show(tabs, panels, 1);
    ok(state() === JSON.stringify([[["false", -1], ["true", 0], ["false", -1]], [[true, "typed"], [false, "typed"], [true, "typed"]]]), `donateShowTab picks one tab (aria-selected, tabindex) and only hides the other panels, so what was typed stays (got ${state()})`);
    const press = (from, k) => { show(tabs, panels, from); tabs.forEach((t) => { t.focused = false; }); let prevented = false, stopped = false; key({ key: k, target: tabs[from], preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } }, tabs, panels); return [picked(), prevented, stopped, picked() >= 0 && tabs[picked()].focused]; };
    const keys = [[0, "ArrowRight", 1], [2, "ArrowRight", 0], [0, "ArrowLeft", 2], [2, "ArrowLeft", 1], [2, "Home", 0], [0, "End", 2]];
    ok(keys.every(([from, k, to]) => same(press(from, k), [to, true, true, true])) && same(press(1, "a"), [1, false, false, false]) && same(press(1, "toString"), [1, false, false, false]) && same(press(1, "Enter"), [1, false, false, false]),
      "donateTabKey: the arrow keys (wrapping), Home and End move to a tab, pick it and focus it, and stop there (preventDefault + stopPropagation, so the skill page behind never sees them); other keys are left alone");
    {
      const seen = [], ev = (k, from) => ({ key: k, target: tabs[from], preventDefault() {}, stopPropagation() {} });
      show(tabs, panels, 1); key(ev("ArrowRight", 1), tabs, panels, (at) => seen.push([at, picked()])); key(ev("a", 2), tabs, panels, (at) => seen.push([at, picked()]));
      ok(same(seen, [[2, 2]]), `donateTabKey calls its shown(at) after a switch, with the new tab already picked, and not for other keys (got ${JSON.stringify(seen)})`);
    }
    // the skill details page's document ← / → (navigateSkill) must stand down behind an open pop-up and for a key already handled
    const skillKeys = (html.match(/document\.addEventListener\("keydown", \(e\) => \{[^\n]*\r?\n(?:[^\n]*\r?\n){0,8}?[^\n]*navigateSkill\(-1\)/) || [""])[0];
    ok(skillKeys.includes("e.defaultPrevented") && skillKeys.includes(`document.querySelector('[aria-modal="true"]:not([hidden])')`), "the skill details page's ← / → handler must return for e.defaultPrevented and while an [aria-modal=\"true\"]:not([hidden]) pop-up is open (the ☕ tabs use the arrows)");
    const live = page("donateTabs"), livePanels = page("donatePanels"), was = [live.slice(), livePanels.slice()];
    try {
      live.splice(0, live.length, ...tabs); livePanels.splice(0, livePanels.length, ...panels);
      show(tabs, panels, 2); page("openDonateModal")();
      const first = picked();
      show(tabs, panels, 1); page("closeDonateModal")(); page("openDonateModal")(); page("closeDonateModal")();
      ok(first === 0 && picked() === 0 && !panels[0].hidden && panels[1].hidden && panels[2].hidden, `every open of the pop-up picks QR โอนเงิน (got tab ${first}, then ${picked()})`);
    } catch (e) { ok(false, "opening the pop-up threw: " + e.message); }
    finally { live.splice(0, live.length, ...was[0]); livePanels.splice(0, livePanels.length, ...was[1]); }
  }
  // the donors' names line left the pop-up (user 2026-10-23: "this is already everywhere", the hub bar on every page and the phone menu
  // carry it): the thank-you line is followed by the tabs, and the list tab still carries the donor count, filled on the first open
  ok(/<\/p>\s*<div class="donate-tabs"/.test(modal) && !/donate-thanks|donateThanks/.test(modal) && !/donateThanksUi/.test(html)
    && /id="donateTabList"[^>]*><span class="donate-tab-icon donate-tab-heart"><svg [^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg><span class="donate-tab-count" id="donateTabCount" hidden><\/span><\/span><span>รายชื่อผู้สนับสนุน<\/span><\/button>/.test(modal),
    "the ☕ pop-up must go straight from the thank-you line to the tabs (no names line, no donateThanksUi) and keep the list tab's #donateTabCount inside its heart");
  // the tabs are icon cards (user 2026-10-23, "การ์ดไอคอน" of three mocks, without its sub-lines): an aria-hidden icon over each label (QR, slip,
  // heart), every card its own box; opened from the thanks line onto รายชื่อผู้สนับสนุน, the QR and slip icons hop once (a plain open stays still)
  ok(/id="donateTabQr"[^>]*><svg class="donate-tab-icon" [^>]*aria-hidden="true"[\s\S]*?<\/svg><span>QR โอนเงิน<\/span><\/button>/.test(modal)
    && /id="donateTabSlip"[^>]*><svg class="donate-tab-icon" [^>]*aria-hidden="true"[\s\S]*?<\/svg><span>ส่งสลิป<\/span><\/button>/.test(modal)
    && /\.donate-tabs\{display:flex; gap:8px; width:100%\}/.test(html) && /\.donate-tab\{flex:1 1 0;[^}]*border:1px solid var\(--line\); border-radius:8px;[^}]*background:var\(--panel-2\)/.test(html)
    && /\.donate-tab\[aria-selected="true"\]\{background:var\(--gold\); border-color:var\(--gold\); color:#141311\}/.test(html),
    "the ☕ tabs must be icon cards: an aria-hidden icon over the label on QR โอนเงิน and ส่งสลิป (the heart on the list), each card its own --panel-2 box, the picked one gold");
  ok(/\.donate-tabs\.is-nudge \.donate-tab:nth-child\(-n\+2\) \.donate-tab-icon\{animation:donateTabHop \.5s [^;}]* \.35s 2 both\}/.test(html) && /@keyframes donateTabHop\{/.test(html)
    && /\.donate-tabs\.is-nudge \.donate-tab:nth-child\(2\) \.donate-tab-icon\{animation-delay:1\.35s\}/.test(html)
    && /function openDonateModal\(\) \{[\s\S]*?donateShowTab\(donateTabs, donatePanels, 0\);[^\n]*\r?\n  if \(donateTabBar\) donateTabBar\.classList\.remove\("is-nudge"\);[\s\S]*?\n\}/.test(html)
    && /function mountMenuThanks\(root\)\{[\s\S]*?donateShowTab\(donateTabs, donatePanels, at\); donateTabShown\(at\); donateTabsNudge\(\); \}\);/.test(html)
    && /function donateTabsNudge\(\)\{[\s\S]*?classList\.remove\("is-nudge"\);[\s\S]*?classList\.add\("is-nudge"\);[\s\S]*?\n\}/.test(html),
    "the QR โอนเงิน icon must hop twice, then the ส่งสลิป icon twice (user 2026-10-23), when the thanks line opens ☕ on รายชื่อผู้สนับสนุน (donateTabsNudge), and every plain open must clear it");
  ok(/function openDonateModal\(\) \{[\s\S]*?donateListUi\.rows = donorRecent\(donorRows\(DONORS\)\);[\s\S]*?if \(donateTabCount\) donateCountFill\(donateTabCount, donateListUi\.rows\.length\);[\s\S]*?\n\}/.test(html),
    "the list tab's count must be filled on the first open (donateCountFill with the number of donors)");
  // ขอบคุณผู้ร่วมสนับสนุน (user 2026-10-23): the same names line behind a label, mounted right after the launcher, in two copies: desktop
  // .hub-thanks at the very top, taking turns with the Discord note on every page (20 s: thanks 70 % first, note 30 %, paused on hover / focus;
  // the note hidden until the script decides, so a reload never flashes it first); phones .ln-thanks on the menu under the hub bar; no donors =
  // the note stays still (html.has-thanks off); a click opens ☕ on the list tab
  ok(/^mountMenuThanks\(\$\("#launch"\)\);/m.test(html) && /function mountMenuThanks\(root\)\{[\s\S]*?ขอบคุณผู้ร่วมสนับสนุน[\s\S]*?renderDonorThanks\(ui\);[\s\S]*?donateShowTab\(donateTabs, donatePanels, at\); donateTabShown\(at\);[\s\S]*?make\("ln-thanks", root, root\.firstChild\)[\s\S]*?make\("hub-thanks", hub, note \? note\.nextSibling : null\)[\s\S]*?classList\.toggle\("has-thanks", !uis\[0\]\.box\.hidden\);\r?\n\s*document\.documentElement\.classList\.add\("thanks-ready"\);[\s\S]*?\n\}/.test(html)
    && /if \(!root\)\{ document\.documentElement\.classList\.add\("thanks-ready"\); return null; \}/.test(html)
    && /@media \(min-width:901px\)\{\r?\n\s*\.donate-thanks\.ln-thanks\{display:none\}\r?\n\s*html:not\(\.thanks-ready\) \.hub-note\{visibility:hidden\}[^\n]*\r?\n\s*html\.has-thanks \.donate-thanks\.hub-thanks:not\(\[hidden\]\)\{display:inline-flex; animation:hubThanksTurn 20s linear infinite\}\r?\n\s*html\.has-thanks \.hub-note\{animation:hubNoteTurn 20s linear infinite\}/.test(html)
    && /@keyframes hubThanksTurn\{\s*0%, 67%\{opacity:1; visibility:visible; transform:translate\(-50%, -50%\);[^}]*\}\s*70%\{opacity:0; visibility:hidden; transform:translate\(-50%, calc\(-50% - 14px\)\)\}\s*70\.1%, 97%\{opacity:0; visibility:hidden; transform:translate\(-50%, calc\(-50% \+ 14px\)\);[^}]*\}\s*100%\{opacity:1; visibility:visible; transform:translate\(-50%, -50%\)\}\s*\}/.test(html)
    && /@keyframes hubNoteTurn\{\s*0%, 67\.5%\{opacity:0; visibility:hidden; transform:translate\(-50%, calc\(-50% \+ 14px\)\);[^}]*\}\s*70\.5%, 97%\{opacity:1; visibility:visible; transform:translate\(-50%, -50%\);[^}]*\}\s*99\.9%\{opacity:0; visibility:hidden; transform:translate\(-50%, calc\(-50% - 14px\)\)\}/.test(html)
    && /:has\(\.hub-note:hover, \.hub-note:focus-within, \.hub-thanks:hover, \.hub-thanks:focus-visible\) :is\(\.hub-note, \.hub-thanks\)\{animation-play-state:paused\}/.test(html)
    && /\.donate-thanks\.hub-thanks\{display:none; position:absolute; left:50%; top:50%;/.test(html),
    "the ขอบคุณผู้ร่วมสนับสนุน line (mountMenuThanks after mountLauncher): at the very top taking turns with the Discord note on every desktop page (thanks first, 70 / 30, paused on hover), under the hub bar on phones, opening the list tab");
  // the list tab's pages (user 2026-10-23): a hidden ‹ n / N › pager under the list; laid out whenever the tab shows (click, arrow keys, the
  // names line) and on resize; every open starts on the newest page
  ok(/<ol class="donate-list" id="donateList"><\/ol>\s*<div class="donate-pager" id="donatePager" hidden><button type="button" class="donate-pager-btn" id="btnDonatePrev" aria-label="หน้าก่อน">‹<\/button><span class="donate-pager-num" id="donatePagerNum" aria-live="polite"><\/span><button type="button" class="donate-pager-btn" id="btnDonateNext" aria-label="หน้าถัดไป">›<\/button><\/div>\s*<\/div>/.test(modal),
    "the รายชื่อผู้สนับสนุน panel needs its pager (#donatePager, hidden, ‹ หน้าก่อน, #donatePagerNum, › หน้าถัดไป) right under the list");
  ok(/t\.addEventListener\("click", \(\) => \{ donateShowTab\(donateTabs, donatePanels, i\); donateTabShown\(i\); \}\);/.test(html)
    && /t\.addEventListener\("keydown", \(e\) => donateTabKey\(e, donateTabs, donatePanels, donateTabShown\)\);/.test(html)
    && /function donateTabShown\(at\)\{\r?\n  if \(donatePanels\[at\] && donatePanels\[at\] === donateListUi\.box\) donateListFit\(donateListUi\);/.test(html)
    && /window\.addEventListener\("resize", \(\) => \{ if \(donateModal && !donateModal\.hidden\) donateListFit\(donateListUi\); \}\);/.test(html)
    && /function openDonateModal\(\) \{[\s\S]*?donateListUi\.rows = donorRecent\(donorRows\(DONORS\)\);[\s\S]*?donateListUi\.page = 0;[\s\S]*?\n\}/.test(html),
    "the list must lay out its pages whenever its tab shows (click, arrow keys, the menu's thanks line: donateTabShown → donateListFit) and on resize, hold its rows newest first (donorRecent) and open on page 1");
  if (have("donorTicker", "DONATE_TICKER_SPEED")) {
    const tick = page("donorTicker"), v = page("DONATE_TICKER_SPEED");
    ok(tick(100, 200, 16) === null && tick(200, 200, 16) === null && same(tick(201, 200, 16), { shift: 217, dur: 217 / v }) && same(tick(500, 120, 16), { shift: 516, dur: 516 / v }) && v > 0,
      "donorTicker: names that fit stand still (null); wider ones move by one set plus the gap to its copy, at DONATE_TICKER_SPEED px a second");
  }
  ok(/function donateThanksFit\(ui\)\{[\s\S]*?ui\.copy = ui\.set\.cloneNode\(true\);\r?\n  ui\.copy\.setAttribute\("aria-hidden", "true"\);[\s\S]*?\n\}/.test(html)
    && /\.donate-thanks:hover \.donate-thanks-track, \.donate-thanks:focus-visible \.donate-thanks-track\{animation-play-state:paused\}/.test(html),
    "the names ticker must hide its second copy from screen readers and pause under the mouse and keyboard focus");
  ok(!/\.donate-msg\{[^}]*white-space:nowrap/.test(html),"the .donate-msg{white-space:nowrap} rule must go (the message wraps now)");
  ok(/\.donate-qr img\[hidden\]\{display:none\}/.test(html), ".donate-qr img[hidden]{display:none} is missing: .donate-qr img{display:block} would keep an empty QR image on screen when assets.js did not load");
  ok(["DONATE_ERRORS", "donateSubmit", "renderDonorList"].every((n) => !missing.includes(n) && !/\bAI\b/.test(n === "DONATE_ERRORS" ? JSON.stringify(page(n)) : String(page(n)))), "the pop-up's script texts must not mention AI");
  const inSurfaces = (list, group) => { const m = html.match(new RegExp("\\n\\s*" + group + ": \\[([^\\]]*)\\]")); return !!m && list.every((s) => m[1].includes(JSON.stringify(s))); };
  ok(inSurfaces([".donate-form-box", ".donate-list-box"], "panel") && inSurfaces([".donate-form input", ".donate-form textarea"], "field") && !html.includes('".donate-tabs"')
    && /\n\s*raised: \[[^\n]*"\.donate-tab:not\(\[aria-selected=\\"true\\"\]\)"/.test(html),
    "the pop-up's panels (.donate-form-box, .donate-list-box), its tab cards not picked (.donate-tab:not([aria-selected=\"true\"]), raised; the bar itself has no box) and fields (.donate-form input / textarea) must be in THEME_SURFACES");

  // the donor list: donorRows(DONORS) as text only (names and messages are typed by donors), ×N only for a repeat donor, a Thai date
  if (have("renderDonorList")) {
    const doc = sandbox.document, savedCreate = doc.createElement;
    let htmlWrites = 0;
    const node = (tag) => {
      const n = { tagName: String(tag).toUpperCase(), className: "", children: [], _t: "", dataset: {}, attrs: {}, setAttribute(k, x) { this.attrs[k] = String(x); }, appendChild(c) { this.children.push(c); return c; }, append(...cs) { cs.forEach((c) => this.children.push(typeof c === "string" ? { textContent: c, children: [], className: "" } : c)); }, insertAdjacentHTML() { htmlWrites++; } };
      Object.defineProperty(n, "textContent", { get() { return this._t + this.children.map((c) => c.textContent).join(""); }, set(x) { this._t = String(x); this.children = []; } });
      Object.defineProperty(n, "innerHTML", { get() { return ""; }, set() { htmlWrites++; } });
      return n;
    };
    const find = (n, cls) => { if (String(n.className).split(" ").includes(cls)) return n; for (const c of n.children || []) { const f = find(c, cls); if (f) return f; } return null; };
    doc.createElement = node;
    try {
      const evil = '<img src=x onerror="alert(1)">', list = node("ol"), empty = node("ol");
      page("renderDonorList")(list, [{ id: "a", name: evil, msg: "<b>สู้ ๆ</b> 🐱", total: 1000, count: 2, date: "2026-10-23T14:05", first: "2026-10-01T10:00" }, { id: "b", name: "Mai", msg: "", total: 0.3, count: 1, date: "2026-10-01T09:00", first: "2026-10-01T09:00" }]);
      page("renderDonorList")(empty, []);
      const [r1, r2] = list.children, txt = (r, cls) => { const f = r && find(r, cls); return f ? f.textContent : null; };
      ok(htmlWrites === 0, "renderDonorList writes HTML: donor names and messages must go in with textContent only");
      ok(list.children.length === 2 && txt(r1, "donate-row-name") === evil && txt(r1, "donate-row-msg") === "<b>สู้ ๆ</b> 🐱" && txt(r2, "donate-row-name") === "Mai" && txt(r2, "donate-row-msg") === null, "renderDonorList shows each name and message as typed (no message line when there is none)");
      ok(txt(r1, "donate-row-amt") === "฿1,000" && txt(r2, "donate-row-amt") === "฿0.30" && txt(r1, "donate-row-count") === "×2" && txt(r2, "donate-row-count") === null, `renderDonorList amounts and repeat counts: ${JSON.stringify([txt(r1, "donate-row-amt"), txt(r2, "donate-row-amt"), txt(r1, "donate-row-count"), txt(r2, "donate-row-count")])}`);
      ok(txt(r1, "donate-row-date") === "23 ต.ค. 2026" && txt(r2, "donate-row-date") === "1 ต.ค. 2026", `renderDonorList dates: ${JSON.stringify([txt(r1, "donate-row-date"), txt(r2, "donate-row-date")])}`);
      ok(empty.children.length === 1 && empty.textContent === "ยังไม่มีรายชื่อ มาเป็นคนแรกกันครับ", `an empty list shows ยังไม่มีรายชื่อ มาเป็นคนแรกกันครับ (got ${JSON.stringify(empty.textContent)})`);
      if (have("renderDonorThanks")) {
        const ui = () => ({ box: node("button"), list: node("span") }), two = ui(), none = ui(), real = ui();
        const all = (n, cls, out = []) => { if (String(n.className).split(" ").includes(cls)) out.push(n); (n.children || []).forEach((c) => all(c, cls, out)); return out; };
        const names = (u) => all(u.list, "donate-thanks-name").map((c) => c.textContent);
        page("renderDonorThanks")(two, [{ id: "a", name: evil, msg: "", total: 1000, count: 2 }, { id: "b", name: "Mai", msg: "", total: 0.3, count: 1 }]);
        page("renderDonorThanks")(none, []);
        page("renderDonorThanks")(real);
        const set = two.set, heart = set && set.children[0];
        ok(htmlWrites === 0 && same(names(two), [evil, "Mai"]) && two.list.children.length === 1 && two.list.children[0] === two.track && two.track.children.length === 1 && two.track.children[0] === set
          && heart && heart.className === "donate-thanks-heart" && heart.textContent === "♥" && heart.attrs["aria-hidden"] === "true" && two.copy === null,
          "renderDonorThanks builds one set in the ticker's track: an aria-hidden ♥, then each name as typed (textContent only) in the rows' order");
        ok(two.box.hidden === false && none.box.hidden === true && names(none).length === 0,
          `renderDonorThanks shows the line only when there is someone to thank (got ${JSON.stringify([two.box.hidden, none.box.hidden])})`);
        if (have("donateCountFill")) {
          const c2 = node("span"), c0 = node("span");
          const c3 = node("span");
          page("donateCountFill")(c2, 2); page("donateCountFill")(c0, 0); page("donateCountFill")(c3, 120);
          ok(c2.textContent === "2" && c2.hidden === false && c0.textContent === "" && c0.hidden === true && c2.dataset.len === "1" && c3.textContent === "120" && c3.dataset.len === "3",
            `donateCountFill shows the number of donors in the list tab's heart, hidden at 0, with its digit count for the font (got ${JSON.stringify([c2.textContent, c2.hidden, c0.textContent, c0.hidden, c2.dataset.len, c3.dataset.len])})`);
        }
        ok(same(names(real), page("donorRows(DONORS)").map((r) => r.name)), "renderDonorThanks without rows shows donorRows(DONORS): every donor's latest name, biggest total first");
      }
      if (have("donateListPage")) {
        const btn = () => ({ disabled: false, focused: false, focus() { this.focused = true; } });
        const rowsN = (n) => Array.from({ length: n }, (_, i) => ({ id: "d" + i, name: "n" + i, msg: "", total: 10, count: 1, date: "2026-10-23T10:00", first: "2026-10-23T10:00" }));
        const lui = { list: node("ol"), pager: { hidden: true }, num: node("span"), prev: btn(), next: btn(), rows: rowsN(5), pages: [0, 2, 4], page: 1 };
        const shownNames = () => lui.list.children.map((li) => { const f = find(li, "donate-row-name"); return f ? f.textContent : null; });
        const state = () => [shownNames(), lui.num.textContent, lui.pager.hidden, lui.prev.disabled, lui.next.disabled];
        page("donateListPage")(lui); const mid = state();
        lui.page = 2; page("donateListPage")(lui); const last = state();
        lui.page = 0; lui.pages = [0]; page("donateListPage")(lui); const one = state();
        ok(same(mid, [["n2", "n3"], "2 / 3", false, false, false]) && same(last, [["n4"], "3 / 3", false, false, true]) && same(one, [["n0", "n1", "n2", "n3", "n4"], "1 / 1", true, true, true]),
          `donateListPage shows one page's rows, n / N, the arrows off at the ends and no pager for a single page (got ${JSON.stringify([mid, last, one])})`);
      }
    } catch (e) { ok(false, "renderDonorList threw: " + e.message); }
    finally { doc.createElement = savedCreate; }
  }

  // the async code in a child process: the page's functions as source, the stubs they see, donateChildTests(env)
  const childNames = ["DONATE_WORKER_URL", "DONOR_LIMITS", "DONATE_ERRORS", "donorSlipCheck", "shrinkSlip", "donateErrorText", "donateSend", "donateSubmit", "downloadQr",
    "DONATE_NUDGE", "DONATE_NUDGE_KEY", "donateNudgeDay", "donateNudgeAdd", "donateNudgeClean", "donateNudgeRest", "donateNudgeLoad", "donateNudgeSave", "donateNudgeMark",   // donateSubmit rests the ☕ note (no storage in the child: a no-op)
    "donorAmountCheck", "DONATE_API", "DONORS", "donorRows", "donorMergeLive", "donateLoadLive"];   // donateLoadLive's names line refresh and pop-up are stubs in the child
  if (have(...childNames)) {
    const decl = (name) => { const x = page(name); if (typeof x !== "function") return `const ${name} = ${JSON.stringify(x)};`; const s = String(x); return /^(async\s+)?function\b/.test(s) ? s : `const ${name} = ${s};`; };
    const msg = (d) => res(dl.checkSlipDetails, { name: "A", msg: "", ...d }).err;
    const env = { READ_ERROR, FAIL_TEXT, THANKS, MSG: { name: msg({ name: " " }), longName: msg({ name: "🐱".repeat(41) }), longMsg: msg({ msg: "ก".repeat(201) }), amount: res(dl.checkAmount, "").err } };
    const script = [
      "(async () => {",
      "  const S = { bmp: { width: 4000, height: 3000 }, bmpFail: false, blobBytes: 1234, blobNull: false, fetch: async () => { throw new Error('no fetch stub'); } }, log = [], anchors = [], shares = [];",
      "  const realBitmap = async (file) => { if (S.bmpFail) throw new DOMException('The source image could not be decoded.', 'InvalidStateError'); return { width: S.bmp.width, height: S.bmp.height, close(){ log.push(['close']); } }; };",
      "  let createImageBitmap = realBitmap;",
      "  const canvas = () => { const c = { width: 0, height: 0, getContext(){ return { fillStyle: '', fillRect(){}, drawImage(img, ...a){ log.push(['draw', a]); } }; }, toBlob(cb, type, q){ log.push(['toBlob', type, q, c.width, c.height]); cb(S.blobNull ? null : new Blob([new Uint8Array(S.blobBytes)], { type })); } }; return c; };",
      "  const document = { createElement(tag){ if (String(tag).toLowerCase() === 'canvas') return canvas(); return { tagName: String(tag).toUpperCase(), style: {}, href: '', download: '', rel: '', click(){ anchors.push({ href: this.href, download: this.download }); }, remove(){} }; }, body: { appendChild(){}, removeChild(){}, style: {} } };",
      "  let navigator = {};",
      "  const fetch = (...a) => S.fetch(...a);",
      "  const setTimeout = (f, ms) => { log.push(['timer', ms, f]); return 0; };",
      "  let donateThanksRefresh = () => { log.push(['refresh']); };",
      "  const donateReady = false;",
      "  const QR = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';",
      "  let DONATE_QR = QR;",
      ...childNames.map(decl),
      "  const env = Object.assign(" + JSON.stringify(env) + ", { S, log, anchors, shares, shrinkSlip, donateSubmit, downloadQr, DONATE_ERRORS, DONATE_WORKER_URL, DONATE_API, DONORS, donateLoadLive,",
      "    setNav: (n) => { navigator = n; }, setQr: (q) => { DONATE_QR = q; }, restoreQr: () => { DONATE_QR = QR; }, dropBitmap: () => { createImageBitmap = undefined; }, restoreBitmap: () => { createImageBitmap = realBitmap; } });",
      "  const results = await (" + String(donateChildTests) + ")(env);",
      "  process.stdout.write(JSON.stringify(results));",
      "})().catch((e) => { process.stdout.write(JSON.stringify([{ pass: false, msg: 'the async checks threw: ' + String(e && e.stack || e) }])); });",
    ].join("\n");
    let results = null;
    try { results = JSON.parse(execFileSync(process.execPath, ["-"], { input: script, encoding: "utf8", timeout: 60000, maxBuffer: 1 << 24 })); }
    catch (e) { ok(false, "the async pop-up checks did not run: " + String(e.message).split("\n").slice(0, 3).join(" ")); }
    if (Array.isArray(results)) results.forEach((r) => ok(r.pass, r.msg));
  }
  console.log(`Verified ${donateChecked} ☕ pop-up checks (donors.js copies, tabs, slip redraw, send and errors, QR download, text-only donor list).`);
}

// Server balance + BB issues pages (mountNotePage, redesign 2026-10-18): one row per card with a servers.<srv>.changeNote, every
// line tagged, rows open #skill-details/<id>?server=<srv>, inline status / skill links do not navigate, and picking a type keeps the
// other type chips' counts (user 2026-10-18: a picked chip zeroed the others).
{
  const fail = (msg) => { console.error(`[SERVER PAGE ERROR] ${msg}`); errorCount++; };
  let checked = 0;
  const mount = (fn) => {
    const reg = new Map();
    const mk = () => { const e = makeEl(); e.listeners = {}; e.addEventListener = (t, f) => { e.listeners[t] = f; }; e.querySelectorAll = () => []; return e; };
    const root = mk(); root.querySelector = (sel) => { if (!reg.has(sel)) reg.set(sel, mk()); return reg.get(sel); };
    vm.runInContext(fn, sandbox)(root);
    const act = (a, v) => root.listeners.click({ target: { closest: (sel) => sel === "button[data-act]" ? { dataset: { act: a, v } } : null } });
    const chips = () => Object.fromEntries([...reg.get(".nl-kinds").innerHTML.matchAll(/data-v="(\w+)".*?<b>(\d+)<\/b><\/button>/g)].map(m => [m[1], +m[2]]));
    return { root, act, chips, list: () => reg.get(".nl-list").innerHTML, kinds: () => reg.get(".nl-kinds").innerHTML, fix: () => (reg.get(".nl-fixsum") || { innerHTML: "" }).innerHTML };
  };
  // picking one type leaves every other type chip's count as it was (and above 0), marks the pick, and a second click goes back to all
  const facets = (p, kind) => {
    const before = p.chips(); p.act("kind", kind); const after = p.chips(), others = Object.keys(before).filter(k => k !== "all" && k !== kind);
    if (!others.length || others.some(k => after[k] !== before[k] || !(after[k] > 0))) fail(`picking ${kind} changed the other type counts: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`); else checked++;
    if (!new RegExp(`data-v="${kind}" class="is-on"`).test(p.kinds())) fail(`the picked type chip (${kind}) is not marked`); else checked++;
    p.act("kind", kind);
    if (!/data-v="all" class="is-on"/.test(p.kinds())) fail(`clicking ${kind} again did not go back to all`); else checked++;
  };
  const savedHash = sandbox.location && sandbox.location.hash;
  if (!sandbox.location) sandbox.location = { hash: "" };
  try {
    const p = mount("mountServerChanges"), api = p.root._serverChanges;
    for (const srv of ["tto", "tot"]) {
      api.setServer(srv);
      const want = SKILLS.filter(s => { const o = (s.servers && s.servers[srv]) || (srv === "tot" ? s.ps : null); return o && o.changeNote; }).length;
      const common = sandbox.commonServerNotes(srv).length, rows = (p.list().match(/class="nl-row[ "]/g) || []).length;
      if (rows !== want + common || want === 0) fail(`${srv}: ${rows} rows, want ${want} + ${common} Common`); else checked++;
      if (srv === "tto" ? common !== 7 : common !== 1) fail(`${srv}: ${common} Common rows`); else checked++;   // TTO: LCK, gear LCK, Magic Damage (2026-10-26), a target lost mid-cast (2026-11-02), run speed and gear status resist (แอบ, 2026-11-04), getting up keeps lock statuses (TTO1102, 2026-11-08)
      const opens = [...p.list().matchAll(/data-open="([^"]+)"/g)].map(m => m[1]);
      if (opens.length !== want || !opens.every(h => /^#skill-details\/[^?"]+\?server=/.test(h) && h.endsWith("?server=" + srv))) fail(`${srv}: rows do not open the card on this server`); else checked++;
      if (!/class="nl-tag is-svc" style="--kc:var\(--(pro|seal|tip)\)"/.test(p.list())) fail(`${srv}: no change-note tags rendered`); else checked++;
    }
    api.setServer("tto");
    facets(p, "nerf");
    // a server fixing its own bug is no [Fix] line (user 2026-11-04): a server-only card has no BB bug to fix
    { const bad = SKILLS.filter(s => s.onlyServer && [s].concat(Object.values(s.servers || {})).some(t => t && typeof t.changeNote === "string" && /\[fix\]/i.test(t.changeNote))).map(s => s.id);
      if (bad.length) fail(`[Fix] on a server-only card (the server's own bug, not BB's): ${bad.join(", ")}`); else checked++; }
    // [แอบ Buff] / [แอบ Nerf] lines have their own chips (user 2026-11-04), one per line, and none falls into Adjust
    { const notes = SKILLS.map(s => s.servers && s.servers.tto && s.servers.tto.changeNote).filter(Boolean).concat(sandbox.commonServerNotes("tto").map(c => c.note)).join("\n");
      const c = p.chips(), want = k => (notes.match(new RegExp("\\[แอบ\\s*" + k + "\\]", "gi")) || []).length;
      if (!(want("buff") > 0) || c.sneakbuff !== want("buff") || c.sneaknerf !== want("nerf")) fail(`tto: แอบ chips ${c.sneakbuff} / ${c.sneaknerf}, want ${want("buff")} / ${want("nerf")}`); else checked++;
      if (/\[แอบ/.test(p.list())) fail("tto: a [แอบ …] tag left in the line text"); else checked++;
      facets(p, "sneakbuff"); }
    const row = { dataset: { open: "#skill-details/wolf_counter?server=tot" } };
    p.root.listeners.click({ target: { closest: (sel) => sel === "[data-open]" ? row : null } });
    if (sandbox.location.hash !== row.dataset.open) fail(`row click sets hash ${sandbox.location.hash}`); else checked++;
    sandbox.location.hash = "";
    p.root.listeners.click({ target: { closest: (sel) => sel.includes(".sk-status") ? {} : sel === "[data-open]" ? row : null } });
    if (sandbox.location.hash !== "") fail("clicking a status inside a note navigated away"); else checked++;
    // BB issues page: one tagged line per bbIssueItems() entry, the same facet rule
    const b = mount("mountBbIssues"), items = sandbox.bbIssueItems();
    const lineCount = () => (b.list().match(/class="nl-line has-fix"/g) || []).length, lines = lineCount();
    if (lines !== items.length || !lines) fail(`BB issues: ${lines} lines, want ${items.length}`); else checked++;
    facets(b, "bug");
    // the BB logo at the top right; the hidden Reborn list behind it is gone (user 2026-11-08): the Reborn column replaces it
    if (!/class="nl-logo"[^>]*><img src="data:image\//.test(b.root.innerHTML)) fail("BB issues: no BB logo in the header"); else checked++;
    if (b.root._bbIssues.setMode || typeof sandbox.rebornIssueItems !== "undefined" || /onLogoHold|nlLogoSwap/.test(html)) fail("BB issues: the hidden Reborn view is still there"); else checked++;
    // every line: three state cells (TTO, ToT, Reborn), each a known state; a card line's cells open the card on that server
    { const S = ["fixed", "open", "unsure"], L = b.list(), cells = (L.match(/class="nl-fx"/g) || []).length, srvs = ["tto", "tot", "reborn"];
      if (cells !== 3 * lines) fail(`BB issues: ${cells} state cells for ${lines} lines`); else checked++;
      if (items.some(i => !i.fix || srvs.some(k => !S.includes(i.fix[k])))) fail("BB issues: an item without a state on every server"); else checked++;
      const opens = [...L.matchAll(/class="nl-fx" style="[^"]*" data-open="([^"]+)"/g)].map(m => m[1]), cardLines = items.filter(i => i.s).length;
      if (srvs.some(k => opens.filter(h => /^#skill-details\/[^?"]+\?server=/.test(h) && h.endsWith("?server=" + k)).length !== cardLines)) fail(`BB issues: state cells do not open each server's card (${opens.length} links for ${cardLines} card lines)`); else checked++;
      // every class panel opens with a strip of the three server icons (no names; user 2026-11-08), and the summary has three rows
      const grps = (L.match(/class="nl-grp"/g) || []).length, heads = [...L.matchAll(/<div class="nl-fxhead" aria-hidden="true">(.*?)<\/div>/g)];
      if (!grps || heads.length !== grps || heads.some(h => (h[1].match(/<img /g) || []).length !== 3 || /<\/img>|[A-Za-z]{3,}<\/span>/.test(h[1])) || /nl-fixhead/.test(html) || (b.fix().match(/class="nl-fs-row"/g) || []).length !== 3) fail(`BB issues: ${heads.length} icon strips for ${grps} class panels, or a strip with names, or not three summary rows`); else checked++; }
    // the state rules (the old hidden Reborn list's rules give the Reborn column; TTO / ToT: cleared or [Fix] = fixed, own words = open, inherited = unsure)
    { const fx = sandbox.bbIssueFix, get = (id, kind) => items.find(i => i.s && i.s.id === id && (!kind || i.kind === kind)), errs = [];
      const TIP_RB = vm.runInContext("GAME_TOOLTIP_TH_RB", sandbox);
      if (items.some(i => i.s && i.s.onlyServer)) errs.push("a line from a server-only card");
      const bp = get("mole_barrelBot_punch", "tip"); if (!bp || bp.fix.reborn !== "open") errs.push("a BB note its Reborn tab keeps is not open on Reborn (Barrel Bot Punch)");
      const ho = items.filter(i => i.s && i.s.id === "whale_honor"); if (!ho.length || ho.some(i => i.fix.reborn !== "fixed")) errs.push("a note its Reborn tab clears is not fixed on Reborn (Honor)");
      const di = get("bat_darkIntention", "tip"); if (!TIP_RB.bat_darkIntention || !di || di.fix.reborn !== "fixed") errs.push("a tooltip note of a tooltip Reborn rewrote is not fixed on Reborn (Dark Intention)");
      const probe = (o, kind) => fx({ s: Object.assign({ id: "zz_probe", name: "Probe", class: "Wolf", bbBug: "probe bug", tooltipNote: "probe tip" }, o), kind, text: kind === "bug" ? "probe bug" : "probe tip" });
      const p0 = probe({}, "bug"); if (p0.tto !== "unsure" || p0.tot !== "unsure" || p0.reborn !== "open") errs.push(`no server data: ${JSON.stringify(p0)}`);
      const p1 = probe({ servers: { tto: { bbBug: "" }, tot: { changeNote: "• [Fix] x" }, reborn: { bbBug: "other words" } } }, "bug");
      if (p1.tto !== "fixed" || p1.tot !== "fixed" || p1.reborn !== "open") errs.push(`cleared / [Fix] / own words: ${JSON.stringify(p1)}`);
      const p2 = probe({ servers: { tto: { tooltipNote: "tto words" }, tot: { desc: "x" }, reborn: { desc: "x" } } }, "tip");
      if (p2.tto !== "open" || p2.tot !== "unsure" || p2.reborn !== "open") errs.push(`own tooltip note / inherited: ${JSON.stringify(p2)}`);
      const e0 = sandbox.bbExtraFix({}), e1 = sandbox.bbExtraFix({ rbFixed: true, fix: { tto: "fixed" } });
      if (e0.tto !== "unsure" || e0.tot !== "unsure" || e0.reborn !== "open" || e1.tto !== "fixed" || e1.tot !== "unsure" || e1.reborn !== "fixed") errs.push("extras: fix / rbFixed not honoured");
      const pet = items.find(i => !i.s && /เฟรมเรต/.test(i.title || "")); if (!pet || pet.fix.tto !== "fixed" || pet.fix.reborn !== "fixed" || pet.fix.tot !== "unsure") errs.push("the pet frame-rate row: TTO and Reborn fixed, ToT unsure");
      // the TTO1102 check (BB_ISSUE_TTO, 12t_reference/tto-bb-issues.md): every key a real card with BB notes of that kind, arrays as long as those notes
      const TT = vm.runInContext("BB_ISSUE_TTO", sandbox), noteItems = vm.runInContext("noteItemsOf", sandbox), ttoOf = vm.runInContext("bbIssueTto", sandbox), S = ["fixed", "open", "unsure"];
      for (const [k, val] of Object.entries(TT)) {
        const [id, kind] = k.split(":"), s = SKILLS.find(x => x.id === id), n = s ? noteItems(s, s).filter(x => x.kind === kind).length : 0;
        if (!s || s.onlyServer || !n) errs.push(`BB_ISSUE_TTO ${k}: no such card or no ${kind} note`);
        else if (Array.isArray(val) ? val.length !== n || val.some(x => x !== null && !S.includes(x)) : !S.includes(val)) errs.push(`BB_ISSUE_TTO ${k}: ${JSON.stringify(val)} does not fit its ${n} note(s)`);
      }
      const wantTto = { "bat_nightmare:unintended": "fixed", "wolf_crusader:tip": "fixed", "bison_overlord:unintended": "open", "mole_stunMine:bug": "open", "whale_bubbleBurst:bug": "open", "rabbit_gorgonShot:unintended": "fixed" };
      for (const [k, st] of Object.entries(wantTto)) { const [id, kind] = k.split(":"), it = items.find(i => i.s && i.s.id === id && i.kind === kind); if (!it || it.fix.tto !== st) errs.push(`TTO state of ${k}: ${it && it.fix.tto}, want ${st}`); }
      if (items.filter(i => !i.s && /ATK ในหน้าต่างสเตตัส|atkAdjust|Germanotta/.test(i.title || "")).some(i => i.fix.tto !== "open")) errs.push("the ATK row, atkAdjust and Germanotta extras must be open on TTO (TTO1102)");
      const wc = SKILLS.find(x => x.id === "wolf_crusader"), wcTip = wc && noteItems(wc, wc).find(x => x.kind === "tip");
      if (!wcTip || ttoOf(wc, "tip", wcTip.text) !== "fixed" || ttoOf(wc, "tip", "not a note") !== "fixed" && !Array.isArray(TT["wolf_crusader:tip"])) errs.push("bbIssueTto lookup");
      // the skill page's TTO tab hides a BB game bug / unintended note fixed on TTO; tooltip notes stay (TTO kept BB's description sentence; bible-card-fields, ttoTip)
      if (!/const ttoFixedNote = \(kind, text\) => currentServer === "tto"/.test(html) || !/bbBugText && !ttoFixedNote\("bug"/.test(html) || !/noteSrc\.unintended && !ttoFixedNote\("unintended"/.test(html)) errs.push("the TTO tab does not hide bug / unintended notes fixed on TTO");
      if (/ttoFixedNote\("tip"/.test(html) || !/const tipNoteHtml = tipNoteRaw \? /.test(html)) errs.push("the TTO tab must keep BB tooltip notes (TTO still prints BB's description sentence)");
      if (errs.length) errs.forEach(e => fail("BB issues states: " + e)); else checked++;
      const tally = {}; ["tto", "tot", "reborn"].forEach(k => { tally[k] = { fixed: 0, open: 0, unsure: 0 }; items.forEach(i => { tally[k][i.fix[k]]++; }); });
      // the summary shows exactly these counts; picking a state filters the list, rail and type chips but leaves the summary alone; a second click goes back
      const sum = () => [...b.fix().matchAll(/data-v="(\w+):(\w+)"[^>]*>(?:(?!<\/button>).)*?<b>(\d+)<\/b><\/button>/g)].map(m => m[1] + ":" + m[2] + "=" + m[3]).join(",");
      const want = ["tto", "tot", "reborn"].map(k => ["fixed", "open", "unsure"].map(x => k + ":" + x + "=" + tally[k][x]).join(",")).join(",");
      if (sum() !== want) fail(`BB issues: summary ${sum()} != ${want}`); else checked++;
      b.act("fix", "reborn:fixed");
      if (!tally.reborn.fixed || lineCount() !== tally.reborn.fixed) fail(`BB issues: Reborn แก้แล้ว shows ${lineCount()} lines, want ${tally.reborn.fixed}`); else checked++;
      if (sum() !== want) fail("BB issues: picking a state changed the summary counts"); else checked++;
      if (b.chips().all !== tally.reborn.fixed) fail(`BB issues: the type chips do not follow the state filter (${b.chips().all} vs ${tally.reborn.fixed})`); else checked++;
      if (!/data-v="reborn:fixed" class="is-on" aria-pressed="true"/.test(b.fix())) fail("BB issues: the picked state is not marked"); else checked++;
      b.act("fix", "reborn:fixed");
      if (lineCount() !== items.length) fail("BB issues: clicking the state again did not go back to all"); else checked++;
      console.log("BB issues states: " + ["tto", "tot", "reborn"].map(k => `${k} fixed ${tally[k].fixed} / open ${tally[k].open} / unsure ${tally[k].unsure}`).join(" · ")); }
  } catch (e) { fail("page threw: " + e.message); }
  if (savedHash !== undefined) sandbox.location.hash = savedHash;
  console.log(`Verified ${checked} server balance / BB issues page checks.`);
}

// TTO look (user 2026-11-15): TTO wears the BB look again (night sky, TailsTopia's star sheet, warm solid panels with the harlequin texture), so the wallpaper look of 2026-10-25
// (veil, see-through glass, cr. fuWaa caption, mirrored showcase) is gone. TTO_WALLPAPER stays in assets.js, unused, so it can come back.
{
  let n = 0; const bad = (m) => { console.error(`[TTO THEME ERROR] ${m}`); errorCount++; }, good = (c, m) => { if (c) n++; else bad(m); };
  good(bibleAssets.MANIFEST.some((m) => m.name === "TTO_WALLPAPER" && m.empty === ""), 'scripts/bible_assets.js MANIFEST has no { name: "TTO_WALLPAPER", empty: "" }');
  good(/^const TTO_WALLPAPER = BIBLE_ASSETS_IN\.TTO_WALLPAPER \|\| "";\r?$/m.test(html), 'index.html does not declare const TTO_WALLPAPER = BIBLE_ASSETS_IN.TTO_WALLPAPER || "";');
  good(html.includes(':root[data-theme][data-sk-server="tto"],\r\n  :root[data-theme][data-sk-server="og"]{'), "the TTO look must share the BB token block (:root[data-theme][data-sk-server=\"tto\"], then the og selector)");
  good(!/:root\[data-theme\]\[data-sk-server="tto"\]\{/.test(html) && !/--th-page:[^;]*var\(--tto-wallpaper/.test(html), "TTO has its own wallpaper token block again: it must wear the BB look");
  good(html.includes('html:is([data-sk-server="og"],[data-sk-server="tto"]) body::after{'), "the star sheet layer (body::after) must cover TTO as well as BB");
  good(!/skTtoSky|--tto-stars|--tto-lantern|ensureServerBackdrops/.test(html), "the old TTO stars / lanterns code is still in index.html");
  good(!/skWallCredit/.test(html), "the cr. fuWaa wallpaper caption is back (#skWallCredit): TTO no longer shows the wallpaper");
  good(!/html\[data-sk-server="tto"\] \.ln-/.test(html), "the mirrored hub showcase of the TTO wallpaper look is back (html[data-sk-server=\"tto\"] .ln-...)");
  good(html.includes('const bbLook = look === "og" || look === "tto";'), "the guide image export must draw the BB night sky and harlequin panels for TTO too (bbLook)");
  good(html.includes(':not([data-sk-server="og"]):not([data-sk-server="tto"]) :is(.nl-grp-rows, .nl-rail){--th-solid:92%}'), "the notes page's nearly solid panel rule must skip TTO as well as BB (both are solid)");
  console.log(`Verified ${n} TTO look checks (the BB look again).`);
}
// BB look (user 2026-10-29): the TTO look from before its wallpaper (night sky, TailsTopia's star sheet, warm solid panels with the harlequin texture), without its jack-o-lanterns.
{
  let n = 0; const bad = (m) => { console.error(`[BB THEME ERROR] ${m}`); errorCount++; }, good = (c, m) => { if (c) n++; else bad(m); };
  const i0 = html.indexOf(':root[data-theme][data-sk-server="og"]{'), blk = i0 < 0 ? "" : html.slice(i0, html.indexOf("\n  }", i0));
  good(blk.includes("--gold:#d0913e") && blk.includes("repeating-linear-gradient(45deg") && blk.includes("linear-gradient(#0b0c17 0%, #100e18 45%, #171009 100%)") && !/--th-solid:0%/.test(blk), "the BB look must keep the old TTO palette, the harlequin --th-texture on solid panels and the night sky --th-page");
  const sv = (/--bb-stars:url\("data:image\/svg\+xml,([^"]+)"\)/.exec(blk) || [])[1] || "";
  good((decodeURIComponent(sv).match(/<circle/g) || []).length === 65, "the BB look must embed TailsTopia's star sheet (--bb-stars, 65 circles)");
  good(/html:is\(\[data-sk-server="og"\],\[data-sk-server="tto"\]\) body::after\{[^}]*var\(--bb-stars\)/.test(html), "the BB / TTO star sheet layer (html:is([data-sk-server=\"og\"],[data-sk-server=\"tto\"]) body::after) is missing");
  good(!/--[\w-]*lantern|data:image\/webp/.test(blk) && !/skTtoSky|ensureServerBackdrops|\.lan-i\{/.test(html), "the BB look must not bring back the jack-o-lanterns (user 2026-10-29: no pumpkins)");
  good(html.includes('urlOf("--bb-stars")') && html.includes("// BB's harlequin (--th-texture)"), "the guide image export must draw the BB night sky with stars and the harlequin bands on its panels");
  console.log(`Verified ${n} BB look checks.`);
}
// Reborn as the 4th server, infrastructure (user 2026-10-25): SERVER_INFO lists og / tot / tto / reborn, reborn is W.I.P. and its logo must be the stamped one while it is,
// the server tab shows Reborn only for a card that has servers.reborn, and the hard-coded server name maps are gone. The look is enabled (2026-10-25); class guides, the Chameleon simulator and the
// BB issues page are NOT enabled for Reborn yet (checked here so nobody enables one half way).
{
  let n = 0; const bad = (m) => { console.error(`[REBORN SERVER ERROR] ${m}`); errorCount++; }, good = (c, m) => { if (c) n++; else bad(m); };
  let info = {}; try { info = vm.runInContext("SERVER_INFO", sandbox); } catch (e) {}
  const keys = Object.keys(info);
  good(keys.join() === "og,tot,tto,reborn" && keys.every((k) => info[k].short && info[k].full), "SERVER_INFO must list og, tot, tto and reborn (in that order) with short and full names");
  const ic = (k) => String(SKILL_ICONS[k] || "");
  good(/^data:image\/webp;base64,/.test(ic("server_reborn")) && /^data:image\/webp;base64,/.test(ic("server_reborn_clean")), "server_reborn and server_reborn_clean must both be WebP icons in assets.js");
  good(info.reborn && (info.reborn.wip === true ? ic("server_reborn") !== ic("server_reborn_clean") : ic("server_reborn") === ic("server_reborn_clean")), "SERVER_INFO.reborn.wip and the logo must agree: wip true = server_reborn is the stamped logo, wip false = server_reborn equals server_reborn_clean (change both together)");
  good(!/\{ og: "BB", tot: "ToT", tto: "TTO" \}/.test(html) && !html.includes('og: "BB (BigBugStudio)", tot: "Tales of Tail (ToT)"'), "a hard-coded server name map is back in index.html: use SERVER_INFO / SERVER_FULL / SERVER_SHORT");
  { const plain = SKILLS.find((s) => !(s.servers && s.servers.reborn) && !s.ps), probe = Object.assign({}, plain, { servers: Object.assign({}, plain.servers, { reborn: { cd: 777 } }) });
    const gas = sandbox._getAvailableServers, gact = sandbox._getActiveSkill;
    good(typeof gas === "function" && !gas(plain).includes("reborn") && gas(probe).includes("reborn") && gas(probe).includes("og"), "a card lists Reborn as a server only when it has servers.reborn (and always keeps BB)");
    good(typeof gact === "function" && gact(probe, "reborn").cd === 777 && gact(plain, "reborn") === plain, "the Reborn overrides apply to the active skill, and a card without Reborn data falls back to the base card"); }
  good(!SKILLS.some((s) => s.servers && s.servers.reborn) || html.includes('SKILL_SIM_SERVERS = {') && /reborn: \{ name:/.test(html), "a card has servers.reborn: the page must also carry the Reborn simulator data (SKILL_SIM_SERVERS.reborn) before cards use it");
  good(vm.runInContext('THEME_CHOICES.join()', sandbox) === "auto,og,tot,tto,reborn" && vm.runInContext('CLASS_GUIDE_SERVER_KEYS.join()', sandbox) === "og,tot,tto,reborn", "THEME_CHOICES must be auto,og,tot,tto,reborn and the class guide server keys og,tot,tto,reborn (index 3 of the guide code)");
  // the Reborn look (user 2026-10-25): REBORN_WALLPAPER (WebP) under a dark veil, see-through glass, orange accent, in every shared surface selector
  good(bibleAssets.MANIFEST.some((m) => m.name === "REBORN_WALLPAPER" && m.empty === "") && html.includes('const REBORN_WALLPAPER = BIBLE_ASSETS_IN.REBORN_WALLPAPER || "";'), "REBORN_WALLPAPER must be a MANIFEST string container declared in index.html");
  { let rw = ""; try { rw = vm.runInContext("REBORN_WALLPAPER", sandbox); } catch (e) {}
    const rb = rw.startsWith("data:image/webp;base64,") ? Buffer.from(rw.slice(23), "base64") : Buffer.alloc(0);
    good(rb.length > 50000 && rb.toString("latin1", 0, 4) === "RIFF" && rb.toString("latin1", 8, 12) === "WEBP", "REBORN_WALLPAPER is not a WebP data URI of a real picture (assets.js)"); }
  { const i0 = html.indexOf(':root[data-theme][data-sk-server="reborn"]{'), blk = i0 < 0 ? "" : html.slice(i0, html.indexOf("\n  }", i0));
    good(blk.includes("var(--reborn-wallpaper") && blk.includes("--th-veil:") && blk.includes("--th-solid:0%") && blk.includes("--gold:#ef8a2a"), "the Reborn look must put --reborn-wallpaper under --th-veil, use see-through surfaces and the #ef8a2a orange"); }
  good(!html.includes('html:is([data-sk-server="tto"],[data-sk-server="tot"]) ') && !html.includes('html:is([data-sk-server="tto"],[data-sk-server="tot"],[data-sk-server="reborn"])') && html.includes("var G = 'html:is([data-sk-server=\"og\"],[data-sk-server=\"tto\"],[data-sk-server=\"tot\"],[data-sk-server=\"reborn\"]) ';") && html.includes('st === "tot" || st === "tto" || st === "reborn"'), "the theme selectors (THEME_SURFACES G, backdrop, boot script) must include reborn next to tto and tot, and og (the BB look, user 2026-10-29)");
  good(html.includes('urlOf("--" + look + "-wallpaper")') && html.includes('if (!bbLook){ ctx.fillStyle = v("--th-wash")'), "the guide image export must draw the wallpaper and glass for every look but BB and TTO (Reborn included)");
  // TTO (user 2026-10-31, TailsTopia's simulator read that day): the C pool stops at 9; cells 452-454 need Lv 100, 7 C skills and their required skills; each has a card.
  // Patch 1.6.2.1: C pool 10 at Lv 100 and each Lv 100 skill costs a C point; the TTO1106 client (2026-11-06) no longer limits them to one at a time.
  { const X = vm.runInContext("SKILL_SIM_TTO_EXTRA", sandbox), cf = vm.runInContext("skillSimCellsFor", sandbox), valid = vm.runInContext("skillSimValid", sandbox), probs = vm.runInContext("skillSimProblems", sandbox), auto = vm.runInContext("skillSimAutoLearn", sandbox);
    const P = vm.runInContext("SKILL_SIM_POOLS", sandbox), magicSet = vm.runInContext("TTO_MAGIC_DMG", sandbox), over = vm.runInContext("CLASS_GUIDE_TTO_OVER_C", sandbox), isOver = vm.runInContext("classGuideIsOverC", sandbox), cgs = vm.runInContext("CLASS_GUIDES", sandbox), normG = vm.runInContext("classGuideNormalize", sandbox);
    good(P.tto.c(94) === 8 && P.tto.c(95) === 9 && P.tto.c(99) === 9 && P.tto.c(100) === 10 && P.tto.c(110) === 10 && P.tto.exInC === true && P.bb.c(110) === 12 && P.tto.normal(110) === 49, "TTO C pool: 8 at Lv 94, 9 at Lv 95-99, 10 from Lv 100 with the Lv 100 skill spending one (patch 1.6.2.1); BB / ToT still 12 at Lv 110");
    good(Object.keys(X).length === 12 && Object.values(X).every(a => a.map(e => e[0]).join() === "452,453,454"), "every class has TTO cells 452, 453, 454 and nothing else (Penguin 463 is left out, user 2026-10-31)");
    for (const key in X){
      const cs = cf("tto", key), names = [0, 1, 2, 3].map(String), rulesOf = (id, set, lv) => probs(cs, names, new Set(set), lv).filter(p => p.id === id || p.id === null).map(p => p.rule);
      const c7 = Object.keys(cs).map(Number).filter(i => i > 400 && !cs[i].ex).slice(0, 7);
      for (const e of X[key]){
        const id = e[0], base = [...new Set([...c7, ...e[3]])], cSpent = base.filter(i => i > 400).length, card = SKILLS.find(s => s.id === e[1].replace(/[0-9]+$/, ""));
        good(cs[id] && cs[id].ex && cs[id].lv === 100 && cs[id].bn === 7 && !cf("og", key)[id], key + " " + id + ": a TTO-only free cell, Lv 100, 7 C skills");
        good(!rulesOf(id, [...base, id], 100).some(r => ["level", "req", "cbn", "choice", "pool"].includes(r)) || cSpent > 9, key + " " + id + ": Lv 100, 7 C skills and its required skills are enough");
        good(rulesOf(id, [...base, id], 99).includes("level"), key + " " + id + ": refused below Lv 100");
        good(rulesOf(id, [id, ...e[3], ...c7.filter(i => !e[3].includes(i)).slice(0, Math.max(0, 6 - e[3].filter(i => i > 400).length))], 100).includes("cbn"), key + " " + id + ": refused with 6 C skills");
        e[3].forEach(r => good(rulesOf(id, [...base.filter(i => i !== r), id], 100).includes("req"), key + " " + id + ": needs " + r));
        { const two = rulesOf(id, [...base, id, X[key].find(o => o[0] !== id)[0]], 100);
          good(!two.includes("choice") && (cSpent > 8 || !two.includes("pool")), key + " " + id + ": a second Lv 100 skill is allowed, one C point each (TTO1106 dropped TTO1102's one-at-a-time check, ForbiddenSkillGui::LearnBlocker)"); }
        good(card && card.onlyServer === "tto" && card.class === vm.runInContext("SKILL_SIM_NAMES", sandbox)[key] && !!card.passive === !!e[4] && (!card.soon || (card.soon === "tto" && typeof card.desc === "string" && card.desc.startsWith(e[8]) && (e[7] === "None") === !card.desc.includes("ประเภทดาเมจ"))) && (e[5] || e[6] ? card.cost.mp === e[5] && card.cost.sp === e[6] && card.cost.spType === "red" : !card.cost), key + " " + id + ": a stub with the site's text and damage type, or a real card, with the site's MP and SP");
        good(magicSet.has(card && card.id) === (e[7] === "Magic"), key + " " + id + ": in TTO_MAGIC_DMG exactly when the site tags it Magic");
        good(!!SKILL_ICONS[e[1]], key + " " + id + ": icon " + e[1] + " is embedded");
      }
      good(!cs[463] || !cs[463].ex, key + ": no free cell 463");
    }
    { const cs = cf("tto", "wolf"); let s = new Set(); for (const t of [254, 204, 214, 224, 234]){ s = auto(cs, 4, s, 100, t); if (!s) break; }
      const legal = s && [404, 402, 414, 412, 424, 422, 432].reduce((acc, id) => { acc.add(id); return acc; }, new Set(s));
      good(legal && valid(cs, 4, new Set([...legal, 452]), 100), "a legal Lv 100 Wolf build learns Wind Bound Domain with a C point on top of 7 C skills");
      good(legal && !valid(cs, 4, new Set([...legal, 452]), 99) && !valid(cs, 4, new Set([...legal, 452, 453]), 100), "the same build is refused at Lv 99 and with a second free skill");
      if (legal) { const six = new Set(legal); six.delete(432); good(!valid(cs, 4, new Set([...six, 452]), 100), "the same build is refused with 6 C skills"); }
    }
    { const cs = cf("tto", "wolf"), set = new Set(Object.keys(cs).map(Number).filter(i => i > 400 && !cs[i].ex).slice(0, 10)), budget = vm.runInContext("skillSimBudgetOk", sandbox), cBB = cf("tot", "wolf");
      good(budget(cs, set, 100) && !budget(cs, set, 99) && !budget(cs, new Set([...set, 452]), 100) && budget(cBB, set, 110), "TTO: 10 C skills fit from Lv 100, not at Lv 99, and 10 C plus the Lv 100 skill is over (patch 1.6.2.1)"); }
    { const list = cgs.filter(g => { if (g.build.server !== "tto") return false; const cs = cf("tto", g.build.classKey); return isOver(g.build) || g.build.learned.filter(i => i > 400 && i < 500 && (!(cs[i] || {}).ex || (i >= 452 && i <= 454))).length > (g.build.level >= 100 ? 10 : 9); });   // patch 1.6.2.1: one more C point from Lv 100, and a Lv 100 skill (452-454) costs one (guide #72's 10 C skills at Lv 100 are legal)
      good(list.map(g => g.id).join() === "4,6,30,31,58,70" && list.every(g => isOver(g.build)) && over.size === list.length, "the outdated TTO guides are exactly #4, #6, #30, #31, #58, #70 (a replaced or removed guide takes its CLASS_GUIDE_TTO_OVER_C line with it)");
      good(list.every(g => { try { return normG(g).build.learned.length === g.build.learned.length; } catch (e) { return false; } }), "an outdated TTO guide still opens as written");
      const copy = JSON.parse(JSON.stringify(list[0])); copy.build.learned = copy.build.learned.concat(copy.build.learned.includes(424) ? 414 : 424).filter((v, i, a) => a.indexOf(v) === i);
      let refused = false; try { if (!isOver(copy.build)) normG(copy); } catch (e) { refused = true; } good(refused, "a changed over-cap TTO build is refused"); }
    { const model = vm.runInContext("classGuideImageModel", sandbox), ttoC = model("wolf", "tto")[3].rows, totC = model("wolf", "tot")[3].rows, bbC = model("wolf", "og")[3].rows;
      const last = ttoC[ttoC.length - 1].slots;
      good(last.length === 4 && last[0] === null && last.slice(1).map(c => c.id).join() === "452,453,454" && ttoC.every(r => !r.heading), "the TTO grid draws 452-454 as one row under C5, with no heading");
      good(totC.some(r => r.heading === "ToT EX") && totC.filter(r => r.slots).length === 7 && bbC.filter(r => r.slots).length === 5, "ToT keeps its EX heading and two rows, BB has none"); }
    { const wolf = SKILLS.find(s => s.id === "wolf_resonanceClaw");
      sandbox._setServer("tto"); sandbox._skillRanks[wolf.id] = 1; sandbox._selectSkill(wolf); const h = sandbox._getRenderedHeroHtml();
      good(!h.includes("sk-soon") && h.includes("ฟาดดาบคู่") && h.includes("เวทมนตร์") && h.includes(">55 MP<") && h.includes("sk-cost-sp"), "the Resonance Claw stub renders its text, damage type and MP without the big coming-soon look");
      good(html.includes('class="sk-roster-tab-srv"') && !/name: "(C|Common) \((ToT|RB|TTO)\)"/.test(html) && ['name: "C", srv: "tot"', 'name: "C", srv: "reborn"', 'name: "C", srv: "tto"', 'name: "Common", srv: "tot"'].every(x => html.includes(x)), "server-only roster tabs show the server logo, not (ToT) / (RB) / (TTO)");
      const pan = ["panda_wind&cloud", "panda_rain&storm"]; good(pan.every(id => magicSet.has(id) && SKILLS.some(s => s.id === id)), "Panda Wind & Cloud and Rain & Storm are Magic on TTO");
      const sooner = SKILLS.find(s => s.soon === "reborn" && s.desc === "เร็วๆนี้"); if (sooner){ sandbox._setServer("reborn"); sandbox._selectSkill(sooner); good(sandbox._getRenderedHeroHtml().includes("sk-soon"), "a plain coming-soon stub keeps its big look"); }
      // the ToT / TTO data warning (user 2026-11-02)
      const heroOn = (srv, card) => { sandbox._setServer(srv); sandbox._skillRanks[card.id] = 1; sandbox._selectSkill(card); return sandbox._getRenderedHeroHtml(); };
      const WARN_TOT = 'sk-data-warn">ข้อมูลคุณภาพต่ำ อาจมีผิดพลาด ข้อมูลมาจากโค้ดที่ไม่สมบูรณ์<', WARN_TTO = 'sk-data-warn">ข้อมูลคุณภาพต่ำ อาจมีผิดพลาด ข้อมูลมาจาก Tooltips ในเกม<';
      const fullMoon = SKILLS.find(s => s.id === "tot_ex_fullmoon"), moon = SKILLS.find(s => s.id === "cat_moonBlade"), totStub = SKILLS.find(s => s.soon === "tot" && s.desc === "เร็วๆนี้");
      const ttoWarned = SKILLS.find(s => s.onlyServer === "tto" && s.dataWarn !== false && s.desc !== "เร็วๆนี้");   // a TTO Lv 100 card not yet checked against decoded code (none once every class is done)
      good(!heroOn("tot", fullMoon).includes("sk-data-warn"), "ToT C6 cards have no data warning (user 2026-11-03, from the ToT1103 code)");
      if (ttoWarned) good(heroOn("tto", ttoWarned).includes(WARN_TTO), "a TTO Lv 100 card not checked against code opens with the TTO data warning (" + ttoWarned.id + ")");
      good(!heroOn("tto", SKILLS.find(s => s.id === "cat_royalFlush")).includes("sk-data-warn"), "Royal Flush (dataWarn: false, checked against the TTO decompile) has no data warning");
      good([["tto", ttoWarned]].filter(p => p[1]).every(([srv, k]) => heroOn(srv, k).includes('sk-data-warn-sub">หากเจอข้อมูลส่วนไหนของสกิลนี้ ที่ไม่ได้ระบุไว้ในเว็บนี้ สามารถช่วยกันแจ้งมาได้ เดี๊ยวจะใส่เครดิตไว้ให้<')), "both data warnings carry the smaller line asking players to report what is missing");
      good(!totStub || !heroOn("tot", totStub).includes("sk-data-warn"), "a plain coming-soon stub has no data warning");
      good(["og", "tot", "tto", "reborn"].every(srv => !heroOn(srv, moon).includes("sk-data-warn")), "an original card with no C6 toggle on has no data warning");
      // TTO Lv 100 Panda cards checked against the TTO client decompile (TTO1102, 2026-11-02; panda-skill-reference.md "TTO Lv 100 skills"): Nine Dragons, Tempest Dance, Yin Yang Fist
      { const yy = SKILLS.find(s => s.id === "panda_yinYangFist"), R = sandbox._depRanks, ins = sandbox._statInputs; R.yinTarget = 0; const h = heroOn("tto", yy);
        good(yy.dataWarn === false && !yy.liveCheck && !h.includes("sk-data-warn") && !h.includes("sk-soon") && h.includes("sk-magic-badge") && h.includes("ติด CD เริ่มฉาก") && h.includes(">55 MP<") && SKILLS.filter(s => s.id === yy.id).length === 1, "Yin Yang Fist: one real TTO card, Magic, the start-of-mission cooldown (Panda::Start), no data warning, no red line");
        const [yin, yang] = yy.dmgGroups, part = (g, atk, tal, on) => { R.yinTarget = on; return yy.rawModel.parts(1, { ATK: atk, TAL: tal, LV: 100, group: g }).crit; };
        good(yy.dmgGroups.length === 2 && yin.hitCount() === 3 && yang.hitCount() === 1 && yin.ko === "0" && yang.ko === "25" && yang.ttoPhysical === true && !yin.ttoPhysical, "Yin Yang Fist: 3 Yin hits KO 0, then one physical Yang burst KO 25");
        good(part(yin, 500, 100, 1) === 136 && part(yang, 500, 100, 0) === 1120 && part(yang, 500, 100, 1) === 1456 && part(yin, 500, 100, 0) === 136, "the worked example (ATK 500, TAL 100): Yin 136, Yang 1,120 and 1,456 on this Panda's yinYang; the x1.3 leaves the Yin hits alone");
        good(part(yang, 45, 1, 0) === 205 && part(yang, 20, 1, 0) === 170 && part(yang, 20, 1, 1) === 220, "float32 like the client: floor(1.4f x 45) = 63 (+ 142), FloorToInt(170 x 1.3f) = 220, not 221");
        // TTO's talAdjust is float32 too (TTO1102:CharacterControl::talAdjust@0x24ebdc0: mulss, addss, mulss, cvttss2si), read through pgnTal: talAdjust(140) at TAL 30 = 223, a double gives 224
        good(part(yang, 100, 30, 0) === 363 && part(yang, 100, 30, 1) === 471 && part(yin, 100, 30, 0) === 39, "float32 talAdjust like the client: at ATK 100, TAL 30 the Yang burst is 140 + 223 = 363 and 471 on this Panda's yinYang (a double talAdjust gives 364 and 473)");
        R.yinTarget = 1; const hOn = heroOn("tto", yy); good((hOn.match(/⌊/g) || []).length === 1 && !hOn.includes("⌈") && hOn.includes("(เป้าติดหยินของเรา)"), "the x1.3 is one floor bracket, on the Yang burst only");
        // per hit() damageType: the Yin hits take half DEF on TTO (magic), the Yang burst full DEF (TTO1102:Panda::SealYang@0x1d5caf0 calls hit() with damageType 0)
        const magic = sandbox._ttoMagic.ids, savedDef = ins.enemyDef.value, finAt = (g, def) => { ins.enemyDef.value = String(def); heroOn("tto", yy); return JSON.stringify(sandbox._finalRangeForRange(sandbox._calcRangeFor(g.dmg, sandbox._resolveGroupAtkCoeff(yy, g), g))); };
        const yinMagic = finAt(yin, 102), yangMagic = finAt(yang, 102); magic.delete(yy.id); const yinHalf = finAt(yin, 51), yangFull = finAt(yang, 102), yangHalf = finAt(yang, 51); magic.add(yy.id); ins.enemyDef.value = savedDef;
        good(yinMagic === yinHalf && yangMagic === yangFull && yangFull !== yangHalf, "on TTO the Yin hits take half DEF and the Yang burst full DEF: " + [yinMagic, yinHalf, yangMagic, yangFull].join(" "));
        const rp = yy.reach(), tY = rp[0].steps().at || []; good(rp[0].r === 7 && rp[0].h === 5 && tY.join() === "0.55,0.95,1.35" && rp[1].r === 7.5 && rp[1].h === 6 && rp[1].at === 1.75, "Yin Yang Fist reach: Yin r 7 h 5 at 0.55 / 0.95 / 1.35 s, Yang r 7.5 h 6 at 1.75 s"); delete R.yinTarget; }
      { const td = SKILLS.find(s => s.id === "panda_tempestDance"), inputs = vm.runInContext("DMG_INPUT_VALS", sandbox), R = sandbox._depRanks, [storm, counter, last] = td.dmgGroups; inputs.tempestHits = 16; R.shadowFist = 0; const h = heroOn("tto", td);
        good(td.dataWarn === false && !td.liveCheck && !td.cdMapStart && !h.includes("sk-data-warn") && !h.includes("ติด CD เริ่มฉาก") && h.includes("sk-magic-badge") && h.includes(">35 MP<") && !h.includes("fixed 50%") && td.lckProc.chance === 50 && td.lckProc.simulate === false && ["พายุ", "สวนกลับ", "ระเบิดปิดท้าย"].every(l => h.includes(l)), "Tempest Dance: three damage rows, an evade chip that rises with LCK (lckAdjust 50), no start-of-mission cooldown (not in Panda::Start), no data warning, no red line");
        good(storm.hitCount === 16 && [storm, counter, last].map(g => g.ko).join() === "1,5,15" && counter.effectProc === null && td.dmgInputs[0].max === 30 && td.secondaryDuration.duration === 3 && td.duration === 5, "Tempest Dance: 16 pulses, KO 1 / 5 / 15, no Shadow Fist on the counter, hits landed capped at 30, a 5 s dance and Cut for 3 s");
        const lastAt = (n) => { inputs.tempestHits = n; heroOn("tto", td); return sandbox._calcRangeFor(last.dmg, last.atkCoeff, last)[0]; }, base = sandbox._calcRangeFor("talAdjust(50)", last.atkCoeff, last)[0]; good(lastAt(10) === base && lastAt(0) < base, "Tempest Dance's closing blast: 10 hits = 0.8 x ATK + talAdjust(30 + 2 x 10)"); inputs.tempestHits = 16;
        R.shadowFist = 4; const rows = heroOn("tto", td).split('<div class="sk-dmg-row">').slice(1), finHue = (row) => { const i = row.indexOf("sk-stat sk-dmg-final"); return i < 0 ? null : ((row.slice(i).match(/class="sk-stat-value[^"]*?sk-hue-([a-z]+)/) || [])[1] || null); };
        good(rows.length === 3 && finHue(rows[0]) === "mix" && finHue(rows[1]) === "a" && finHue(rows[2]) === "mix", "Shadow Fist adds its purple to the storm and the closing blast rows, not to the counter row: " + rows.map(finHue).join(" "));
        R.shadowFist = 0; const rp = td.reach(), tT = rp[0].steps().at || []; R.shadowFist = 5; const rSf = td.reach()[0].r; delete R.shadowFist;
        good(rp[0].r === 3.5 && rp[0].h === 3 && rSf === 4.5 && tT.length === 16 && tT[0] === 0.3 && tT[15] === 4.8 && rp[1].r === 8 && rp[2].r === 5.5 && rp[2].h === 4 && rp[2].at === 5.75, "Tempest Dance reach: storm r 3.5 h 3 (4.5 with Spirit Fist) at 0.3-4.8 s, counter ring 8 m, blast r 5.5 h 4 at 5.75 s"); }
      { const nd = SKILLS.find(s => s.id === "panda_nineDragons"), R = sandbox._depRanks, inputs = vm.runInContext("DMG_INPUT_VALS", sandbox), ins = sandbox._statInputs; inputs.nineFoes = 1; const h = heroOn("tto", nd);
        good(nd && nd.onlyServer === "tto" && nd.dataWarn === false && !nd.liveCheck && !nd.cdMapStart && !nd.castTime && !h.includes("sk-data-warn") && !h.includes("sk-soon") && !h.includes("sk-magic-badge") && h.includes(">40 MP<") && !magicSet.has(nd.id) && vm.runInContext("SKILL_INTERNAL_ID", sandbox).panda_nineDragons === 452 && SKILLS.filter(s => s.id === nd.id).length === 1, "Nine Dragons: one real TTO card (cell 452), Physical, cooldown with no start-of-mission timer, no data warning, no red line");
        good(nd.dmgGroups.map(g => g.hitCount()).join() === "8,1,8,1" && nd.hitCount() === 18 && nd.dmgGroups.map(g => g.ko).join() === "1,3,1,25" && nd.dmgGroups.map(g => g.atkCoeff).join() === "0.25,0.5,0.12,0.6", "Nine Dragons on a lone target: 8 bites, the dash, 8 strikes and the slam, 18 hits, KO 1 / 3 / 1 / 25");
        inputs.nineFoes = 3; const bites3 = nd.dmgGroups[0].hitCount(), steps3 = nd.reach()[2].steps().length; inputs.nineFoes = 1;
        good(bites3 === 3 && steps3 === 3 && nd.reach()[2].steps().length === 8, "three enemies in reach: the target gets dragons 1, 4 and 7, and the reach plays those three bites");
        const saved = [ins.atk.value, ins.tal.value, ins.lck.value, sandbox._pandaSp.get()]; ins.atk.value = "500"; ins.tal.value = "100"; ins.lck.value = "0"; R.focusedArt = 2; sandbox._pandaSp.set(100); heroOn("tto", nd);
        const raw = nd.dmgGroups.map(g => sandbox._calcRangeFor(g.dmg, sandbox._resolveGroupAtkCoeff(nd, g), g)[0]).join();
        [ins.atk.value, ins.tal.value, ins.lck.value] = saved; sandbox._pandaSp.set(saved[3]); delete R.focusedArt;
        good(raw === "174,360,87,600", "Nine Dragons' worked example (ATK 500, TAL 100, SP 100, Focused Art 2): 174 / 360 / 87 / 600, got " + raw);
        const rp = nd.reach(), tB = rp[2].steps().at || [], tS = rp[4].steps().at || [];
        good(rp[0].shape === "ring" && rp[0].r === 10 && rp[2].r === 1.6 && rp[2].h === 4 && rp[3].shape === "box" && rp[3].w === 3 && rp[3].at === 2 && rp[4].r === 3 && rp[4].h === 6 && tS.join() === "2.017,2.15,2.3,2.45,2.6,2.75,2.9,3.05" && rp[5].r === 4 && rp[5].at === 3.35 && tB.length === 8 && tB[0] === 0.836, "Nine Dragons reach: the 10 m ring, bites r 1.6 h 4 from 0.836 s, the dash at 2 s, strikes r 3 h 6 from landing (the first drawn 1/60 s after the dash so both show) to 3.05 s, the slam r 4 at 3.35 s");
        good(/(^|[^0-9])1\.6 วินาที\*\* ราชามังกรไม่ออก/.test(nd.desc) && nd.tooltipNote.includes("[lock] นาน **2 วินาที**") && nd.tooltipNote.includes("[noForce] นาน **3 วินาที**"), "Nine Dragons: no Dragon King if the Panda is interrupted before 1.6 s (TTO1102:Panda.<RPC_nineDragons>d__331::MoveNext@0x1d899a0), and a tooltip note for what the Thai tooltip leaves out (the lock, the self noForce, the shared bites)");
        good(SKILLS.find(s => s.id === "panda_tempestDance").desc.includes("ถูกขัดจังหวะก่อนระเบิด (ระหว่างหมุน หรือช่วงรอ **0.75 วินาที** หลังหมุนจบ) ไม่มีระเบิดปิดท้าย"), "Tempest Dance: no closing blast when the Panda is interrupted during the dance or the 0.75 s after it (TTO1102:Panda.<RPC_tempestDanceEnd>d__355::MoveNext@0x1d9ad20 checks Row6Doing before TempestEye)");
        const cpTto = (id) => SKILLS.find(s => s.id === id).servers.tto; good(cpTto("panda_focusedArt").compatSkills.includes("panda_nineDragons") && cpTto("panda_comboPlus").compatSkills.includes("panda_nineDragons") && cpTto("panda_shadowFist").compatSkills.includes("panda_tempestDance") && cpTto("panda_spiritFist").compatSkills.includes("panda_tempestDance") && cpTto("panda_comboPlus").desc(4).includes("**Nine Dragons**") && cpTto("panda_shadowFist").desc(4).includes("**Tempest Dance**") && cpTto("panda_focusedArt").changeNote === "", "Focused Art, Combo Plus, Shadow Fist and Spirit Fist name the TTO skills they change on their TTO tab, with no change note"); }
      // a number box on a dmgModes card (user 2026-11-02: typing drew every mode into the first row): the box sits on its own row, and the box listener redraws the rows
      good([["panda_tempestDance", "tempestHits"], ["monkey_jaAscension", "jaSunburn", 3], ["rabbit_coinRicochet", "coinGilded", 2]].every(([id, key, n = 1]) => { const boxes = heroOn("tto", SKILLS.find(s => s.id === id)).split('data-role="dmg-input"').length - 1; return boxes === n; })   /* Coin Ricochet: one box on each of its two rows (hop, Gilded); Ja Ascension: flares on the first row, stacks and distance on the closing blast's */ && /if \(!activeSelected\.dmgModes\) \{ refreshLiveDamage\(\); return; \}/.test(html) && /modeBoxBusy = true; renderHero\(\); modeBoxBusy = false;/.test(html), "a dmgModes card shows each number box once, and typing redraws its rows instead of the one-row live update");
      { const ss = SKILLS.find(s => s.id === "mole_skyShaker"), inputs = vm.runInContext("DMG_INPUT_VALS", sandbox), box = (ss.dmgInputs || [])[0] || {}, ko = () => typeof ss.ko === "function" ? ss.ko() : ss.ko;
        const at = (n) => { inputs.skyDigSec = n; heroOn("og", ss); return ss.dmg ? sandbox._calcRangeFor(ss.dmg, ss.atkCoeff, ss).join() + "|" + ko() : "none"; }, want = (n) => sandbox._calcRangeFor(String(8 + n), undefined, ss).join() + "|" + (8 + n), h = heroOn("og", ss), tn = (ss.servers.tto || {}).tooltipNote || "";
        good(box.key === "skyDigSec" && box.min === 3 && box.max === 12 && box.def === 3 && at(3) === want(3) && at(12) === want(12) && h.split('data-role="dmg-input"').length - 1 === 1 && /บอกแค่ว่า/.test(ss.tooltipNote || "") && /ดาเมจ/.test(ss.tooltipNote || "") && tn && !/ดาเมจ/.test(tn) && /\*\*3 วินาที\*\*/.test(ss.desc) && /\*\*12 วินาที\*\*/.test(ss.desc), "Sky Shaker: damage and KO = 8 + whole seconds underground, one box 3-12 (default 3; Mole.cs:32120, :31795, :9993, :21553); the BB tooltip note names the missing damage, TTO's tooltip states it, so its note only covers the counting"); inputs.skyDigSec = 3; }
      { const sd = SKILLS.find(s => s.id === "mole_skyDrill"), R = sandbox._depRanks, inputs = vm.runInContext("DMG_INPUT_VALS", sandbox), quake = () => (sd.dmgGroups || []).find(g => String(g.dmg) === "8+in_skyDigSec"), boxes = (h) => h.split('data-key="skyDigSec"').length - 1;
        R.reachSkyShaker = 1; inputs.skyDigSec = 3; const hOn = heroOn("og", sd), q = quake(), on = q ? [q.hitCount(), q.ko(), q.atkCoeff, sandbox._calcRangeFor(q.dmg, q.atkCoeff, q).join()].join("|") : "none"; inputs.skyDigSec = 12; const on12 = q ? q.ko() : 0; inputs.skyDigSec = 3;
        R.reachSkyShaker = 0; const hOff = heroOn("og", sd), off = q ? q.hitCount() : -1; delete R.reachSkyShaker; const rb = ((sd.servers || {}).reborn || {}).dmgControls || [];
        good(on === "1|11|0|" + sandbox._calcRangeFor("11", 0, q || {}).join() && on12 === 20 && off === 0 && boxes(hOn) === 1 && boxes(hOff) === 0 && hOn.includes("แผ่นดินไหว (Sky Shaker)") && !hOff.includes("แผ่นดินไหว (Sky Shaker)") && (sd.dmgControls || []).some(d => d.id === "reachSkyShaker") && rb.some(d => d.id === "reachSkyShaker") && rb.some(d => d.id === "rebornMoleOverdriveTal" || d === vm.runInContext("REBORN_MOLE_OVERDRIVE_TAL_DEP", sandbox)), "Sky Drill: the Sky Shaker toggle adds the quake row (8 + seconds underground, 1 hit, no ATK) and the เวลาใต้ดิน box; off = no row, no box; Reborn keeps Overdrive beside it"); }
      // Constant first, merged (user 2026-11-20): a custom formulaItems draws the talAdjust base and any flat constant as one dmg-num term captioned "base + flat",
      // then the TAL part, like the generic renderer (Support Fire: 250 (50 + 200) + 128 (1TAL)); never a constant after the TAL term or two separate constants beside it.
      { const ctx0 = { ATK: 200, LV: 100, TAL: 128, INT: 128, LCK: 128 }, isTal = (it) => it.cls === "dmg-tal" || /TAL/.test(String(it.sub || "")), bad = [];
        const isConst = (it) => !isTal(it) && (it.sub == null || it.sub === "ค่าคงที่" || /^\d+( \+ \d+)*$/.test(String(it.sub))) && !/ATK|INT|LCK|HP|SP|×/.test(String(it.sub || ""));
        for (const c0 of SKILLS) for (const srv of ["og", "tot", "tto", "reborn"]) { const ov = srv === "og" ? null : (c0.servers || {})[srv]; if (srv !== "og" && !ov) continue; const sk = ov ? Object.assign({}, c0, ov) : c0; if (typeof sk.formulaItems !== "function") continue; sandbox._setServer(srv);
          for (const g of (sk.dmgGroups && sk.dmgGroups.length ? sk.dmgGroups : [undefined])) for (let r = 1; r <= (sk.maxRank || 1); r++) { let it; try { it = sk.formulaItems(r, Object.assign({}, ctx0, { group: g })); } catch (e) { continue; } if (!Array.isArray(it)) continue;
            const v = it.filter(x => x && x.value !== undefined), t = v.findIndex(isTal); if (t >= 0 && (v.slice(t + 1).some(isConst) || v.filter(isConst).length > 1)) bad.push(c0.id + "@" + srv); } }
        sandbox._setServer("og"); const mt = SKILLS.find(s => s.id === "rabbit_medicTurret"), mi = mt.dmgGroups.map(g => mt.formulaItems(1, Object.assign({}, ctx0, { group: g })).filter(x => x.value !== undefined).map(x => x.value + "(" + x.sub + ")").join(" + "));
        good(!bad.length && /^40\(10 \+ 30\) \+ \d+\(0\.2TAL\)$/.test(mi[0]) && /^65\(15 \+ 50\) \+ \d+\(0\.3TAL\)$/.test(mi[1]), "custom formulas draw the merged constant before the TAL part (Medic Turret 40 (10 + 30) + 0.2TAL, capsule 65 (15 + 50) + 0.3TAL)" + (bad.length ? ": " + [...new Set(bad)].join(", ") : "") + " | " + mi.join(" ; ")); }
      // the TTO patch notes the user pasted (2026-11-02), on the TTO tab only
      { const c = (id) => SKILLS.find(s => s.id === id), R = sandbox._depRanks, tto = (id) => c(id).servers.tto;
        const ids = ["cat_nineLives", "cat_nAttack", "cat_openWound", "penguin_novaFlare", "penguin_cosmicRift", "penguin_giantStar", "penguin_fallingStars", "rabbit_miracleBlend", "bison_ironSkin", "bison_diamondSkin", "bat_mimic", "whale_wallPuncture", "whale_gourmetHeart"];
        ids.forEach(id => good(/\[Fix\]/.test(tto(id).changeNote), id + ": a [Fix] line on its TTO tab"));
        good(!/\[Fix\]/.test(tto("rabbit_contract").changeNote) && !(c("mole_gigaCannon").servers || {}).tto && !/\[Fix\]/.test(tto("monkey_summonSoul").changeNote), "TTO fixing its own bugs is no [Fix] line: Contract double Gil, Giga Cannon, Summon Soul with Ja Ascension (user 2026-11-04)");
        good(tto("cat_nineLives").cd === 60 && tto("cat_nineLives").cdWrapped === false && tto("cat_nineLives").bbBug === "" && !tto("cat_nineLives").desc(1).includes("ไม่ถูกเรียกใช้") && c("cat_nineLives").bbBug, "Nine Lives: 60 s and no bug on TTO, the BB card keeps its note");
        [["bison_ironSkin", 1, "**8%**"], ["bison_ironSkin", 2, "**16%**"], ["bison_ironSkin", 3, "**24%**"], ["bison_diamondSkin", 1, "**8%**"], ["bison_diamondSkin", 2, "**16%**"]].forEach(([id, r, want]) => good(tto(id).desc(r).includes(want), id + " rank " + r + " reads " + want));
        good(c("bison_ironSkin").desc(1).includes("**16%**"), "the BB Iron Skin stays 16% at rank 1");
        good(tto("bison_diamondSkin").tooltipNote === "" && tto("bison_ironSkin").tooltipNote(1).includes("6m") && !tto("bison_ironSkin").tooltipNote(1).includes("โค้ดจริงลด"), "the Skin tooltip notes keep only what is still wrong");
        R.giantStar = 0; good(tto("penguin_fallingStars").reach(2)[0].r === 16, "Falling Stars 16 m without Giant Star"); R.giantStar = 1; good(tto("penguin_fallingStars").reach(1)[0].r === 18 && tto("penguin_fallingStars").reach(2)[0].r === 24, "18 / 24 m with it on TTO"); delete R.giantStar; good(c("penguin_giantStar").bbBug && tto("penguin_giantStar").bbBug === "", "Giant Star's bug is cleared on TTO only");
        good(tto("cat_nAttack").bbBug === "" && !tto("cat_nAttack").unintended && !tto("cat_nAttack").effectProc.hits && typeof c("cat_nAttack").effectProc.hits === "function" && /Hidden Blade/.test(c("cat_nAttack").bbBug) && /Hidden Blade/.test(c("cat_openWound").bbBug) && /Finishing Blow/.test(c("cat_openWound").bbBug) && !c("cat_openWound").unintended && /ฮิตที่ 3/.test(c("cat_finishingBlow").bbBug) && !c("cat_finishingBlow").unintended && /Finishing Blow/.test(tto("cat_openWound").bbBug) && !/Hidden Blade/.test(tto("cat_openWound").bbBug), "Open Wound reaches the Hidden Blade hit on TTO, not on BB; both gaps (Combo's stage-2 backstab, Finishing Blow's hits 1, 2, 4) are BB bugs (user 2026-11-17), and the TTO tab keeps only Finishing Blow");
        good(tto("cat_nAttack").changeNote.includes("Power Seven") && tto("rabbit_contract").changeNote.includes("เดินตามเจ้าของ"), "the fixes add to the cards' earlier TTO notes");
        good(!tto("whale_wallPuncture").desc(4).includes("ไม่ติดผลพิเศษ") && tto("rabbit_miracleBlend").desc(1, 0).includes("ตอนที่โยนขวด"), "Wall Puncture and Miracle Blend's TTO text follow the fixes");
        good(!tto("cat_openWound").liveCheck && !tto("whale_gourmetHeart").liveCheck && c("whale_gourmetHeart").unintended, "the code settled both vague patch lines, so no red line is left: Gourmet Heart by TTO1102 (2026-11-04), Open Wound by TTO1114 (2026-11-17)");
        good(!heroOn("tto", c("cat_openWound")).includes("sk-live-check") && /Finishing Blow/.test(tto("cat_openWound").bbBug) && /\[Fix\][^\n]*Hidden Blade/.test(tto("cat_openWound").changeNote), "Open Wound on TTO (TTO1114): the Hidden Blade [Fix] line, Finishing Blow still hit 3 only (TTO1114:Cat.<RPC_finishingBlow2>d__229), no red line"); }
      // the rest of the tooltip cards, and the pictures as the in-game tooltip pop-up (user 2026-11-02)
      { const card = (id) => SKILLS.find(s => s.id === id), R = sandbox._depRanks, inputs = vm.runInContext("DMG_INPUT_VALS", sandbox);
        const pics = ["panda_yinYangFist", "panda_tempestDance", "monkey_jaAscension", "monkey_buitenBastion", "whale_leviathanBreach", "whale_oceansResilience", "rabbit_medicTurret", "rabbit_coinRicochet", "rabbit_bountyHunt", "bat_crimsonVerdict", "chameleon_venomPhantom", "chameleon_apexHunt", "chameleon_chainLightning", "sheep_lucentBarrier", "sheep_grandCodex", "mole_twinWarhead", "mole_barrelRailgun", "cat_royalFlush"];
        pics.filter(id => !card(id).ttoTip).forEach(id => { const h = heroOn("tto", card(id)); good(h.includes("data-gametip") && h.includes('class="sk-gametip-pic"') && h.includes("ภาพ Tooltip จากเกม TTO") && (card(id).dataWarn === false ? !h.includes("sk-data-warn") : h.includes(WARN_TTO)) && !h.includes("sk-gametip-canvas"), id + ": a real TTO card whose in-game tooltip is the picture, with the banner (none on a dataWarn: false card)"); });
        good(!heroOn("tto", card("monkey_ja")).includes("sk-gametip-pic"), "an original card keeps its drawn tooltip on TTO");
        // TTO's own tooltip text (card field ttoTip, user 2026-11-02; read from the TTO1102 client): drawTtoTip draws it in TTO's layout on the TTO tab,
        // over the card's picture, under the TTO source line; never on another server
        { const rf = card("cat_royalFlush"), h = heroOn("tto", rf), m = h.match(/data-tt="([^"]+)"/); let tt = null; try { tt = m && JSON.parse(decodeURIComponent(m[1])); } catch (e) { }
          good(!!rf.ttoTip && !!tt && tt.n === "RoyalFlush5" && tt.y === "Active" && tt.s === -50 && tt.m === 55 && tt.dmgType === "Magical" && tt.req === 100 && tt.rows.length === 5 && tt.rows[0][1] === "140% LCK" && tt.rows[2][1] === "7 m" && tt.fx[2] === "Royal Flush: ดาบไพ่ 440% LCK (8 m)" && tt.fx.length === 3 && /^ปาไพ่ยักษ์ 5 ใบ/.test(tt.desc) && h.includes('class="sk-gametip-canvas sk-tto-tip"') && h.includes('<div class="sk-gt-src">ข้อความจากโค้ดเกม TTO อัปเดตล่าสุด (18 พ.ย. 2026)</div>') && !h.includes("sk-gametip-pic") && !h.includes(" data-gt="), "Royal Flush: TTO's own in-game tooltip text (ttoTip) drawn in TTO's layout on the TTO tab, over its picture");
          good(/function drawTtoTip\(cv\)/.test(html) && html.includes('root.querySelectorAll("canvas[data-tt]").forEach(drawTtoTip)') && !heroOn("og", card("panda_shadowFist")).includes("data-tt="), "drawTtoTip draws every canvas[data-tt]; a ttoTip shows only on the TTO tab"); }
        // every TTO Lv 100 card (cells 452-454) carries TTO's own tooltip text, copied from DecompiledSource_TTO_2026-11-02/tooltips/<class>.json, and draws it on the TTO tab instead of a picture (tooltip text pass, 2026-11-02);
        // the card is the one whose id is its icon key without the rank digit (a child card such as King Kaiser - Kaiser Arsenal shares the cell and the icon)
        { const cellOf = vm.runInContext("SKILL_INTERNAL_ID", sandbox), lv100 = SKILLS.filter(s => s.onlyServer === "tto" && !s.soon && [452, 453, 454].includes(cellOf[s.id]) && s.id === String(s.icon).replace(/\d+$/, ""));
          good(lv100.length === 36, "36 TTO Lv 100 cards in cells 452-454 (found " + lv100.length + ")");
          lv100.forEach(c => { const h = heroOn("tto", c), m = h.match(/data-tt="([^"]+)"/); let tt = null; try { tt = m && JSON.parse(decodeURIComponent(m[1])); } catch (e) { }
            const t = c.ttoTip || {};
            good(!!c.ttoTip && !!tt && tt.s === t.sp && tt.m === t.mp && tt.req === 100 && tt.dmgType === (t.dmgType || "") && JSON.stringify(tt.rows) === JSON.stringify(t.rows) && JSON.stringify(tt.fx) === JSON.stringify(t.fx) && tt.desc === t.desc && tt.rows.length > 0 && h.includes('class="sk-gametip-canvas sk-tto-tip"') && h.includes("ข้อความจากโค้ดเกม TTO อัปเดตล่าสุด") && !h.includes("sk-gametip-pic"), c.id + ": TTO's own in-game tooltip text (ttoTip) drawn on the TTO tab, no picture"); }); }
        // Rabbit's three TTO Lv 100 cards, checked against the TTO client decompile (TTO1102, 2026-11-02; rabbit-skill-reference.md "TTO Lv 100 skills")
        { const mt = card("rabbit_medicTurret"), cr = card("rabbit_coinRicochet"), bh = card("rabbit_bountyHunt"), [coin, cash] = cr.dmgGroups;
          good([mt, cr, bh].every(c => c.dataWarn === false && !c.liveCheck && !!c.tooltipNote) && !mt.cdMapStart && !cr.cdMapStart && bh.cdMapStart === true, "Rabbit TTO Lv 100 cards: no data warning, no red line, a tooltip note each; only Bounty Hunt starts a map on cooldown (TTO1102:Rabbit::Start@0x1E12CC0)");
          // Coin Ricochet: the worked numbers of TTO1102:Rabbit::CoinHit@0x1E060B0 (float32, floor): coins 1-3 as the 1st / 2nd / 3rd target, the Cash Out at Gilded 0-4.
          // TAL 30 pins the client's float32 talAdjust (TTO1102:CharacterControl::talAdjust@0x24EBDC0: talAdjust(25) = 39, talAdjust(60) = 95; the double formula gives 40 / 96)
          const coinAt = (ATK, TAL, g, k) => { if (g === coin) inputs.coinHop = k; else inputs.coinGilded = k; return cr.rawModel.parts(1, { ATK, TAL, LV: 100, group: g }).crit; };
          [[200, 100, "165/206/247", "380/456/532/608/684"], [200, 30, "129/161/193", "295/354/413/472/531"], [333, 250, "299/373/448", "693/831/970/1108/1247"], [1, 1, "25/31/37", "62/74/86/99/111"], [512, 512, "511/638/766", "1186/1423/1660/1897/2134"]].forEach(([A, T, c3, c4]) => good([1, 2, 3].map(k => coinAt(A, T, coin, k)).join("/") === c3 && [0, 1, 2, 3, 4].map(k => coinAt(A, T, cash, k)).join("/") === c4, `Coin Ricochet at ATK ${A}, TAL ${T}: coins ${c3}, Cash Out ${c4}`));
          good([4, 5, 6].map(k => coinAt(200, 100, coin, k)).join("/") === "247/247/247" && cr.dmgInputs.find(d => d.key === "coinHop").max === 6 && cr.cost.mp === 35 && cr.cost.sp === 35, "Coin Ricochet (1.7.0): six targets a coin, targets 4-6 keep the 3rd's x1.5 (CoinHops 6, CoinHopBonusMax 2, TTO1118:Rabbit::CoinHit@0x1E2FB30); MP 35, SP 35");
          inputs.coinHop = 1; inputs.coinGilded = 3;
          good(coin.hitCount === 3 && cash.hitCount === 1 && coin.ko === "2" && cash.ko === "8" && cr.hitCount() === 4 && !cr.dmgPostScale && !cr.atkCoeff && cr.duration === 6 && cr.durWrapped === false, "Coin Ricochet: 3 coins + the Cash Out on one target, KO 2 / 8, Gilded 6 s flat");
          const crP = cr.reach(), crT = crP[1].steps().at || []; good(crP[0].r === 18 && crP[2].r === 9 && [0.82, 1.02, 1.22, 1.42].every((t, i) => Math.abs((crT[i] ?? -1) - t) < 1e-9), "Coin Ricochet reach: 18 m to the first target, hits on it at 0.82-1.42 s, 9 m bounces");
          // Bounty Hunt: KO 4; the poster's [bounty] (+0.15 hitMod) lands before its own shots, on by default (hitModAdd, added in rollOneHit and the Final range)
          R.bountyMark = 1; const bhOn = heroOn("tto", bh); R.bountyMark = 0; const bhOff = heroOn("tto", bh); delete R.bountyMark;
          const finOf = (h) => Number(((h.match(/sk-dmg-final[\s\S]*?<div class="sk-stat-value[^"]*">([\s\S]*?)<\/div>/) || [])[1] || "").replace(/<[^>]+>/g, "").replace(/,/g, "").split("~")[0]);
          good(bh.hitCount() === 3 && bh.ko === "4" && bhOn.includes(">35 MP<") && bhOn.includes('data-dep-id="bountyMark"') && bh.hitModAdd() === 0.2 && finOf(bhOn) > finOf(bhOff) && /enemyHitModCalc\(\) \+ skillHitModAdd\(skill\)/.test(html) && /enemyHitModCalc\(\) \+ skillHitModAdd\(activeSelected\)/.test(html), "Bounty Hunt: 3 hits, KO 4, the Bounty toggle (on by default) raises its Final: " + finOf(bhOff) + " -> " + finOf(bhOn));
          const bhP = bh.reach(), bhT = bhP[1].steps().at || []; good(bhP[0].r === 30 && bhP.length === 2 && [1.15, 1.35, 1.55].every((t, i) => Math.abs((bhT[i] ?? -1) - t) < 1e-9), "Bounty Hunt reach (1.7.0): the 30 m gate, shots at 1.15 / 1.35 / 1.55 s, no reward circle (the whole team, any distance: TTO1118:Rabbit::BountyClaim@0x1E2F180)");
          { const si = sandbox._statInputs, c0 = si.cha.value, l0 = si.lck.value; si.cha.value = "100"; si.lck.value = "0"; const h100 = heroOn("tto", bh); si.cha.value = "512"; const h512 = heroOn("tto", bh); si.cha.value = c0; si.lck.value = l0;
            good(bh.duration === 12 && bh.durWrapped === true && bh.durCap === 35 && bh.cost.sp === 40 && h100.includes(">30s<") && h512.includes(">35s<") && h512.includes("· สูงสุด 35s"), "Bounty (1.7.0): clamp(chaAdjust(12), 12, 35), 30 s at CHA 100, 35 at CHA 512 (TTO1118:Rabbit::BountyDuration@0x1E2F530); SP 40"); }
          // a shot is floor(0.7f x ATK) + talAdjust(40) in the client's float32 (TTO1102:Rabbit::HiredGunHit@0x1E084A0): ATK 700 -> 490 (double 489), TAL 30 -> talAdjust(40) = 63 (double 64)
          good(!bh.atkCoeff && bh.dmg === "0" && [[200, 100, 260], [700, 100, 610], [100, 30, 133], [90, 100, 183]].every(([ATK, TAL, v]) => bh.rawModel.parts(1, { ATK, TAL, LV: 100 }).crit === v), "Bounty Hunt: one shot 260 / 610 / 133 / 183 at ATK 200 TAL 100, ATK 700 TAL 100, ATK 100 TAL 30, ATK 90 TAL 100 (float32 like the client)");
          // Medic Turret: heal rows 30 + talAdjust(10) and 50 + talAdjust(15) (float32 talAdjust), 10 each (a heal card with several hits totals them, with the hit tab), beats 1.3 + 1.5 k s, 1.8 m ahead
          const mtH = heroOn("tto", mt), mtP = mt.reach(), mtT = mtP[0].steps().at || [], mtAt = (TAL) => mt.dmgGroups.map(g => mt.rawModel.parts(1, { TAL, LV: 100, group: g }).crit + " x" + g.hitCount).join();
          good(mt.isHeal && mt.dmgModes && mtAt(100) === "60 x10,95 x10" && mtAt(30) === "45 x10,73 x10" && mtAt(512) === "142 x10,218 x10" && (mtH.match(/sk-dmg-hits-tab"><b>\d+</g) || []).length === 2, "Medic Turret: two heal rows, pulses and capsules (60 / 95 at TAL 100, 45 / 73 at TAL 30), each with its hit tab");
          // 1.7.0: life clamp(chaAdjust(15), 15, 45) (TTO1118:Rabbit::TurretLife@0x1E3B5C0), beats max(1, floor((life - 0.75) / 1.5) + 1) (TTO1118:RabbitMedicTurret::BeatsFor@0x1E82390):
          // CHA 1 -> 15 s, 10; CHA 7 -> 16 s, 11 (floor(16 / 1.5) would give 10); CHA 100 -> 37 s, 25; CHA 134 -> 45 s, 30; CHA 300 -> 82 capped 45, 30. LCK 0: no chaAdjust roll.
          { const si = sandbox._statInputs, c0 = si.cha.value, l0 = si.lck.value; si.lck.value = "0";
            const tabs = [1, 7, 100, 134, 300].map(c => { si.cha.value = String(c); const m = heroOn("tto", mt).match(/sk-dmg-hits-tab"><b>(\d+)</g) || []; return m.map(x => x.replace(/\D+/g, "")).join("+"); }).join(); si.cha.value = c0; si.lck.value = l0;
            good(mt.durWrapped === true && mt.durCap === 45 && mt.hitCountDuration === 1.5 && mt.hitCountDurAdd === 0.75 && tabs === "10+10,11+11,25+25,30+30,30+30", "Medic Turret (1.7.0): life 15 s + CHA, at most 45; both rows take its beats 10 / 11 / 25 / 30 / 30 at CHA 1 / 7 / 100 / 134 / 300 (got " + tabs + ")"); }
          good(mtP[0].r === 8 && mtP[0].z0 === 1.8 && String(mtP[0].rangeMod) === "r" && mtT.length === 30 && Math.abs(mtT[0] - 1.3) < 1e-9 && Math.abs(mtT[29] - 44.8) < 1e-9 && mtP[1].r === 8 && !mtP[1].rangeMod, "Medic Turret reach (1.7.0): pulses r 8 x rangeMod around the turret 1.8 m ahead at 1.3-44.8 s (30 beats at most), capsules to a random ally within 8 m (TTO1118:Rabbit::MedicTurretPulse@0x1E32BF0, RabbitMedicTurret::Beat@0x1E820F0)");
          good([1, 2, 3, 4].map(r => { R.turretCapsuleLv = r; return mt.secondaryDuration.duration(1); }).join() === "35,40,45,50" && !mt.lckProc && !mt.secondaryLckProc && !mt.tertiaryLckProc && !mt.quaternaryLckProc, "Medic Turret capsules: 35-50 s by level, no level odds since 1.7.0 (level 1, +1 on a repeat: TTO1118:Rabbit::MedicTurretShotHit@0x1E33210)"); delete R.turretCapsuleLv;
          // the originals: TTO-only toggles on Bunny Bargain, Skill Bargain and Contract (their line while on, no banner), links back from the medical shots and Extravagance
          [["rabbit_bunnyBargain", "coinRicochet", "(ปัดขึ้น)"], ["rabbit_skillBargain", "coinRicochet", "ที่เรียนไว้ (ปัดขึ้น)"], ["rabbit_contract", "bountyHunt", "ต่อศัตรูที่ติดประกาศ"], ["rabbit_shootingArray", "gildedTarget", "ของกระต่ายตัวไหนก็ได้"]].forEach(   /* markers in plain text: the page wraps loanwords such as สกิล in their own span */([id, dep, line]) => { R[dep] = 0; const off = heroOn("tto", card(id)); R[dep] = 1; const on = heroOn("tto", card(id)); delete R[dep]; good(off.includes('data-dep-id="' + dep + '"') && !off.includes(line) && on.includes(line) && !off.includes("sk-data-warn") && !on.includes("sk-data-warn") && !heroOn("og", card(id)).includes('data-dep-id="' + dep + '"'), id + ": the " + dep + " toggle on TTO only, its line while on, no banner"); });
          // Shooting Array on a Gilded target (1.7.0): FloorToInt(1.35f x dmg) on each hit before hit() (TTO1118:Rabbit::GildedArray@0x1E31F50); rank 1 at ATK 200, TAL 100: 145 / 290 -> 195 / 391
          { const sa = card("rabbit_shootingArray"), st = sa.servers.tto, si = sandbox._statInputs, s0 = [si.atk.value, si.tal.value, si.lck.value]; si.atk.value = "200"; si.tal.value = "100"; si.lck.value = "0";
            const raw = (on) => { R.gildedTarget = on; heroOn("tto", sa); const v = sa.dmgGroups.map(g => sandbox._calcRangeFor(g.dmg, g.atkCoeff, g)[0]).join(); return v; }, rOff = raw(0), rOn = raw(1), psOn = st.dmgPostScale(); delete R.gildedTarget; [si.atk.value, si.tal.value, si.lck.value] = s0;
            good(rOff === "145,290" && rOn === "195,391" && psOn === Math.fround(1.35) && st.dmgPostScale() === 1 && st.dmgPostScaleRound === "floor" && st.compatSkills.includes("rabbit_coinRicochet") && cr.compatSkills.includes("rabbit_shootingArray"), "Shooting Array on TTO: the Gilded toggle floors x1.35 on every hit (rank 1, ATK 200, TAL 100: " + rOff + " -> " + rOn + "), linked both ways"); }
          good(["rabbit_lifeShot", "rabbit_boostShot", "rabbit_heatShot", "rabbit_immuneShot", "rabbit_medicalEnhancement"].every(id => card(id).servers.tto.compatSkills.includes("rabbit_medicTurret") && !(card(id).compatSkills || []).includes("rabbit_medicTurret")) && ["rabbit_coinRicochet", "rabbit_bountyHunt"].every(id => card("rabbit_extravagance").servers.tto.compatSkills.includes(id)), "Medic Turret and Extravagance links come back on the TTO tabs only"); }
        good(card("panda_tempestDance").dmgGroups[1].atkCoeff === 0.6, "Tempest Dance's counter is 0.6 x ATK");
        // a C6 toggle on an original card brings the banner while on, unless its C6 card was checked against the client code (dataWarn: false: no banner either way)
        [["bat_massCast", "crimsonVerdict"], ["chameleon_bugSlayer", "apexHunt"], ["chameleon_nAttack", "chainLightning"], ["chameleon_venomShock", "venomPhantom"], ["sheep_reverse", "lucentBarrier"], ["sheep_worldEncarta", "grandCodex"], ["sheep_revive", "gleamingBreath"], ["mole_missile", "twinWarhead"], ["mole_barrelBot_missile", "twinWarhead"], ["mole_autoGyroGun", "twinWarhead"], ["mole_kingKaiser", "twinWarhead"], ["mole_kingKaiser_missile", "twinWarhead"], ["mole_fireBarrage", "warArea"], ["mole_bombardment", "warArea"], ["mole_extraPowder", "warArea"]].forEach(([id, dep]) => { const c6 = card(id.split("_")[0] + "_" + dep), warn = !c6 || c6.dataWarn !== false; R[dep] = 0; const off = heroOn("tto", card(id)); R[dep] = 1; const on = heroOn("tto", card(id)); good(!off.includes("sk-data-warn") && off.includes('data-dep-id="' + dep + '"') && (warn ? on.includes(WARN_TTO) : !on.includes("sk-data-warn")), id + ": the " + dep + " toggle, the banner only while on (" + (warn ? "tooltip-based C6 card" : "none at all: the C6 card is dataWarn: false") + ")"); delete R[dep]; good(!heroOn("reborn", card(id)).includes('data-dep-id="' + dep + '"'), id + ": it stays on TTO"); });
        const miss = card("mole_missile").servers.tto; good(miss.hitCount(4) === 4, "Missile: 4 at rank 4"); R.twinWarhead = 1; good(miss.hitCount(4) === 8, "Twin Warhead doubles it"); const bb = heroOn("tto", card("mole_barrelBot_missile")); good(bb.includes("40"), "Barrel Bot's missile cooldown is 40"); delete R.twinWarhead;
        const ah = card("chameleon_apexHunt"), rg = card("mole_barrelRailgun"), gc = card("sheep_grandCodex"); good(rg.dmgGroups.map(g => g.hitCount).join() === "8,24,40" && gc.hitCountDuration === 4.5 && gc.durCap === 25 && gc.duration === 6 && gc.durWrapped === true, "Barrel Railgun 8 + 24 + 40 per ride (TTO1102); Grand Codex: one spear round per 4.5 s of min(25, chaAdjust(6)) (TTO1118, pages every 1.5 s, every third a spear page)");
        { const sp = (ATK, INT) => gc.rawModel.parts(1, { ATK, INT, TAL: 0, LV: 100 }).crit, off = [sp(200, 100), sp(0, 3)]; R.codexEncarta = 1; const on = [sp(200, 100), sp(0, 3)]; delete R.codexEncarta;
          good(off.join() === "270,52" && on.join() === "338,65" && !gc.atkCoeff && !gc.dmgPostScale && gc.rawModel.usedStats().join() === "atk,int", "Grand Codex spear (TTO1118): ceil((TalPower(50, INT) + floor(0.6 ATK)) x 1.25) with World Encarta inside, TTO's float32 formula (ATK 200 INT 100: 270 / 338; INT 3: 52, where the page's double formula gives 53)"); }
        // Mole War Area / Twin Warhead / Barrel Railgun and the Kaiser Arsenal child card, checked against TTO's client (TTO1102, 2026-11-02): goldens worked out by hand (mole-skill-reference.md, "TTO Lv 100 skills")
        { const wa = card("mole_warArea"), tw = card("mole_twinWarhead"), ka = card("mole_kingKaiser_arsenal"), mr = card("mole_barrelRailgun"), ids = vm.runInContext("SKILL_INTERNAL_ID", sandbox), shot = (g, ATK, TAL) => mr.rawModel.parts(1, { ATK, TAL, LV: 100, group: g }).crit;
          good([wa, tw, mr, ka].every(c => c && c.onlyServer === "tto" && c.dataWarn === false && !c.liveCheck && !heroOn("tto", c).includes("sk-data-warn")) && ids.mole_warArea === 452 && ids.mole_kingKaiser_arsenal === 453, "Mole C6: War Area, Twin Warhead, Barrel Railgun and Kaiser Arsenal are TTO cards checked against the decompile (no banner, no red line)");
          good(wa.cd === 150 && !wa.cdMapStart && !wa.castTime && wa.cost.mp === 75 && wa.cost.sp === 70 && wa.dmgGroups.map(g => g.dmg + " x" + g.hitCount + " KO " + g.ko).join() === "talAdjust(35) x24 KO 1,talAdjust(55) x24 KO 1,talAdjust(10) x36 KO 1", "War Area: 150 s from the cast, no cast bar, no start-of-mission cooldown; 12 strikes on one target = 24 shots, 24 bombs, 36 burns, KO 1");
          { const ps = sandbox._reachNormalize(wa.reach, 1), times = new Set(ps.filter(p => typeof p.at === "number").map(p => p.at)); good(times.size === 80 && Math.max(...times) === 13.433 && ps.filter(p => p.final !== false).length === 14, "War Area's reach plays the nominal 12 strikes (80 distinct hit times, the last at 13.43 s); the final picture keeps one strike of each kind: " + times.size); }
          [[200, 100, 530], [30, 100, 386], [10, 100, 368], [201, 100, 531]].forEach(([A, T, want]) => good(shot(mr.dmgGroups[0], A, T) === want, "Barrel Railgun shot at ATK " + A + ", TAL " + T + ": RoundToInt(0.85f x ATK, half to even) + talAdjust(120) = " + want + ", got " + shot(mr.dmgGroups[0], A, T)));
          good(shot(mr.dmgGroups[1], 200, 100) === 45 && shot(mr.dmgGroups[2], 200, 100) === 30 && mr.castWrapped === false && mr.cdMapStart === true && mr.secondaryDuration.durContested === true, "Barrel Railgun: Overload 45 and Trench 30 at TAL 100 (no ATK term), a fixed 6 s cast, on cooldown at mission start, CHA-contested paralysis");
          R.warArea = 1; const fb = card("mole_fireBarrage").servers.tto, bo = card("mole_bombardment").servers.tto; good(fb.dmg(2) === "talAdjust(35)" && fb.dmg(1) === "talAdjust(15)" && bo.dmg(2) === "talAdjust(55)" && bo.hitCount(2) === 5 && fb.reach(2)[1].r === 7, "War Area: Fire Barrage and Bombardment rank 2 hit as level 3 (r 7, talAdjust(35) / all 5 bombs, talAdjust(55))");
          R.warArea = 0; good(fb.dmg(2) === "talAdjust(25)" && bo.dmg(2) === "talAdjust(40)" && bo.hitCount(2) === 3 && fb.reach(2)[1].r === 5, "without War Area they stay level 2"); delete R.warArea;
          R.twinWarhead = 1; good(card("mole_kingKaiser_missile").servers.tto.hitCount() === 8 && card("mole_barrelBot_missile").servers.tto.atkCoeff() === 0.2 && card("mole_barrelBot_missile").servers.tto.cdDep.replaceValue === 40, "Twin Warhead: Kaiser Cannon 8 warheads; Barrel Bot missiles + 0.2 x bot ATK and a permanent 40 s"); delete R.twinWarhead;
          good(tw.ko === "5" && tw.dmg === "talAdjust(40)", "Twin Warhead: gold blast talAdjust(40), KO 5 (TTO1118:Mole::TwinImpact@0x1c8bed0 / BarrelBot::TwinImpact@0x1ce4360, 1.7.0; KO 20 before)");
          good(ka.atkCoeff === 0.4 && ka.ko === "4" && ka.hitCount() === 16 && ka.cd === 6 && ka.ownStatsKaiser && tw.compatSkills.includes(ka.id), "Kaiser Arsenal: 16 warheads of 0.4 x Kaiser ATK, KO 4, attack lock 6 s, the Kaiser's own stats");
          // second pass against TTO1102 (2026-11-02): the move needs Kaiser Cannon (KingKaiser::doNormalAttack@0x1CB36E0, mLv > 1), the paralysis keeps max(1, getDebuff) (Mole::RailHit@0x1C3B780), the Kaiser's warheads never call TwinImpact
          { const kl = R.kaiserLv; R.kaiserLv = 1; heroOn("tto", ka); good(ka.kaiserLvMin === 2 && R.kaiserLv === 2, "Kaiser Arsenal opens on King Kaiser level 2 or more (kaiserLvMin: it needs Kaiser Cannon), never on a level-1 Kaiser's ATK"); if (kl === undefined) delete R.kaiserLv; else R.kaiserLv = kl; }
          good(mr.secondaryDuration.durMin === 1 && /ยกเว้นของ King Kaiser/.test(tw.desc), "Barrel Railgun's paralysis chip keeps the code's 1 s floor (durMin); Twin Warhead's lead says King Kaiser's warheads make no gold blast"); }
        // Bat Crimson Verdict / Evil Twin / Nightfall Swarm, checked against TTO's client (TTO1102, 2026-11-02): goldens worked out by hand from the code (bat-skill-reference.md, "TTO Lv 100 skills")
        { const cv = card("bat_crimsonVerdict"), et = card("bat_evilTwin"), ns = card("bat_nightfallSwarm"), at = (sk, g, TAL) => sk.rawModel.parts(1, { ATK: 0, TAL, LV: 100, group: g }).crit, SC = vm.runInContext("STATUS_CLASS_MAP", sandbox);
          good([cv, et, ns].every(c => c && !c.soon && c.onlyServer === "tto" && c.dataWarn === false && !c.liveCheck && !heroOn("tto", c).includes("sk-data-warn")), "Bat's TTO Lv 100 cards: real cards (no stub), no data warning, no red line");
          const [h1, h2, sp] = cv.dmgGroups, cvAt = (L, g, TAL = 100) => { inputs.crimsonCurse = L; return at(cv, g, TAL); };
          good([0, 5, 10, 20].map(L => cvAt(L, h1)).join() === "270,585,900,1530" && cvAt(20, h2) === 1530 && [0, 5, 10, 20].map(L => cvAt(L, sp)).join() === "144,312,480,816", "Crimson Verdict at TAL 100: 270 / 585 / 900 / 1,530 a hit, splash 144 / 312 / 480 / 816 at 0 / 5 / 10 / 20 curse levels");
          good(cvAt(0, h1, 1) === 91 && cvAt(0, sp, 1) === 48 && cvAt(20, h1, 1) === 519, "Crimson Verdict floors the 75% and the 40% (TAL 1: talAdjust(120) = 122 -> 91, the old ceil gave 92; splash 48)");
          // TTO's talAdjust is float32 (TTO1102:CharacterControl::talAdjust@0x24EBDC0): the Bat cards use batTtoTal, not the shared talAdjustAtRoll (double)
          good(cvAt(0, h1, 30) === 143 && vm.runInContext("batTtoTal(120, 30) === 191 && batTtoTal(450, 3) === 476 && batTtoTal(200, 3) === 211", sandbox), "Crimson Verdict at TAL 30: talAdjust(120) = 191 in float32 (192 in double) -> 143 a hit"); inputs.crimsonCurse = 0;
          good(h1.ko === "20" && h2.ko === "6" && sp.ko === "10" && cv.cd === 75 && cv.castTime === 1.2 && !cv.cdMapStart && !cv.dmgPostScale && cv.cost.mp === 55 && cv.cost.sp === 35 && !/Mass Cast/.test(cv.tooltipNote) && /amplifyDamage/.test(cv.tooltipNote) && /หายตอนฮิตแรก ก่อนฮิตจะโดน \(\[amplifyDamage\] จึงไม่เพิ่มดาเมจ/.test(cv.tooltipNote), "Crimson Verdict: KO 20 / 6 / 10, cooldown 75 with no start cooldown, MP 55 / SP 35 (TTO 1.7.0, was 50); the 1.7.0 tooltip says Mass Cast adds no damage and that the curses go, so the note keeps the four curses and their removal at the first hit, before it lands (Amplify Damage adds nothing)");
          const area = () => cv.reach().find(p => p.anchor === "target" && !p.faint); R.crimsonMass = 0; const a0 = area();
          good(a0.r === 10 && a0.h === 6 && (a0.steps().at || []).join() === "0.7,0.85" && cv.reach().some(p => p.faint && p.r === 3 && p.at === 0.7), "Crimson Verdict reach: r 10 h 6 around the target, hits 0.7 / 0.85 s after the release, the 3 m splash with the first hit");
          R.crimsonMass = 1; good(area().r === 24, "radius 24 with Mass Cast"); delete R.crimsonMass;
          const [tear, shock, burst, bsp] = et.dmgGroups, etAt = (B, g, TAL = 100) => { inputs.twinBank = B; return at(et, g, TAL); };
          good(etAt(0, tear) === 360 && etAt(0, shock) === 180 && [0, 1000, 2700, 5000].map(B => etAt(B, burst)).join() === "540,840,1350,1350" && [0, 1000, 2700].map(B => etAt(B, bsp)).join() === "270,420,675", "Evil Twin at TAL 100: tear 360, shock 180, burst 540 / 840 / 1,350 (the cap) at bank 0 / 1,000 / 2,700, burst splash 270 / 420 / 675");
          good(etAt(0, shock, 3) === 63 && etAt(7, burst, 3) === 192 && etAt(7, bsp, 3) === 96 && etAt(5000, burst, 3) === 476, "Evil Twin floors its halves and the 30% (TAL 3: tear 127 -> shock 63; bank 7 adds 2; the cap talAdjust(450) = 476 in float32)"); inputs.twinBank = 0;
          good([tear, shock, burst, bsp].map(g => g.ko).join() === "10,10,20,12" && et.cd === 90 && et.castTime === 3 && et.duration === 6 && et.durWrapped && !et.cdMapStart && et.status.name === "evilTwin" && SC.eviltwin === "Debuff, Magical, Physical" && /\[evilTwin\]/.test(et.tooltipNote) && /\[immunity\]/.test(et.tooltipNote) && /ดาเมจม่วง/.test(et.tooltipNote), "Evil Twin: KO 10 / 10 / 20 / 12, cooldown 90, cast 3, spirit 6 s (CHA), the evilTwin status (Debuff, Magical, Physical); its tooltip note gives what TTO's tooltip leaves out (no burst when the status goes, the Bat dies or it is recast; the share is purple)");
          const ep = et.reach().filter(p => p.anchor === "target"), life = vm.runInContext("evilTwinLife()", sandbox); good(ep.length === 2 && ep.every(p => p.r === 4 && p.h === 6) && ep[0].at === 0.4 && Math.abs(ep[1].at - 0.4 - life) < 1e-9 && life >= 6, "Evil Twin reach: the tear at 0.4 s and the burst " + life + " s later, both r 4 h 6 around the target");
          const nsAt = (n, TAL = 100) => { inputs.swarmDebuffs = n; return at(ns, null, TAL); };
          good([0, 2, 4, 6, 8, 10, 12].map(n => nsAt(n)).join() === "600,660,720,780,840,900,900" && nsAt(1, 5) === 230 && nsAt(0, 3) === 211, "Nightfall Swarm at TAL 100: 600 to 900, +5% a debuff (cap 10); float32: TAL 5 with 1 debuff gives 230, not 231; TAL 3 gives 211 (talAdjust(200) in float32), not 212"); inputs.swarmDebuffs = 0;
          good(!/ตามคำสาปของค้างคาว|มีโอกาสติดคำสาปหรือมายา/.test(ns.tooltipNote) && /CHA ของเป้าหมาย/.test(ns.tooltipNote) && /ทุกภารกิจ/.test(ns.tooltipNote), "Nightfall Swarm's tooltip note (TTO 1.7.0 text): the flat 10 s is CHA-contested, and the start cooldown hits every quest, PvP and arena stage, not only PvP (TTO1118:Bat::Start@0x1b383d0, mGameType > 4)");
          // TTO 1.7.0 (TTO1118): Mimic's monster cap max(Bat level, 15 x rank + 20) (Bat::MimicMonsterCap@0x1b2b750), Mass Cast always keeps the clicked target (Bat::MassCastTargets@0x1b2b5e0), Evil Twin's 6 m fit (BatEvilSpirit::MeasureShape@0x1b6d890)
          { const mi = card("bat_mimic").servers.tto, mt = card("bat_massCast").servers.tto;
            good(mi.desc(1).includes("**35** หรือไม่เกินเลเวลของตัวเอง") && mi.desc(2).includes("**50** หรือไม่เกินเลเวลของตัวเอง") && !card("bat_mimic").desc(2).includes("เลเวลของตัวเอง (ใช้") && /^• \[Buff\][^\n]*35 \/ 50[^\n]*\n• \[Fix\]/.test(mi.changeNote) && mt.desc(2).includes("รวมเป้าหมายที่เลือกเสมอ") && !card("bat_massCast").desc(2).includes("รวมเป้าหมายที่เลือกเสมอ") && /\n• \[Fix\][^\n]*โดนเสมอ$/.test(mt.changeNote) && /\*\*6m\*\*/.test(et.desc), "TTO 1.7.0 Bat: Mimic takes monsters up to Lv 35 / 50 or the Bat's level ([Buff] before the old [Fix]), Mass Cast always includes the clicked target (TTO tab only), Evil Twin's spirit shrinks to 6 m"); }
          const box = ns.reach().find(p => p.shape === "box"); good(ns.ko === "15" && ns.cd === 120 && ns.cdMapStart === true && ns.durContested && ns.duration === 10 && box && box.w === 2.5 && box.h === 6 && box.z0 === -0.5 && Math.abs(box.l - 19.3) < 1e-9, "Nightfall Swarm: KO 15, cooldown 120 at mission start, statuses 10 s contested, the 2.5 m lane from 0.5 m behind to 18.8 m");
          good(["bat_phantomBane", "bat_corruption", "bat_curse", "bat_amplifyDamage"].every(id => card(id).servers.tto.compatSkills.includes("bat_crimsonVerdict") && card(id).servers.tto.compatSkills.includes("bat_nightfallSwarm") && !(card(id).compatSkills || []).includes("bat_crimsonVerdict")) && card("bat_autoMass").servers.tto.compatSkills.includes("bat_crimsonVerdict"), "the four curses link Crimson Verdict and Nightfall Swarm on TTO only; Auto Mass links Crimson Verdict");
          R.crimsonVerdict = 1; const am = heroOn("tto", card("bat_autoMass")); delete R.crimsonVerdict; good(am.includes('data-dep-id="crimsonVerdict"') && am.includes("Crimson Verdict") && !am.includes("sk-data-warn"), "Auto Mass on TTO: the Crimson Verdict toggle and line, no banner (dataWarn: false)"); }
        // Chameleon Venom Phantom / Apex Hunt / Chain Lightning, checked against TTO's client (TTO1102, 2026-11-02): the worked examples of chameleon-skill-reference.md, "TTO Lv 100 skills"
        { const vp = card("chameleon_venomPhantom"), ah = card("chameleon_apexHunt"), cl = card("chameleon_chainLightning"), at = (sk, gi, atk, tal) => sk.rawModel.parts(1, { ATK: atk, TAL: tal, LV: 100, group: sk.dmgGroups[gi] }).crit;
          const finOf = (h) => { const m = h.match(/sk-dmg-final[\s\S]*?<div class="sk-stat-value[^"]*">([\s\S]*?)<\/div>/), v = (String(m && m[1]).replace(/<span class="sk-range-sep">~<\/span>/g, "~").replace(/<[^>]+>/g, "").replace(/,/g, "").match(/\d+(?:\.\d+)?/g) || []).map(Number); return [v[0], v.length > 1 ? v[1] : v[0]]; };
          const chaSaved = vm.runInContext("chmBurstStatsGlobal", sandbox); vm.runInContext("chmBurstStatsGlobal = () => [100, 100]", sandbox);
          try {
            good([vp, ah, cl].every(s => s.dataWarn === false && !s.liveCheck && !heroOn("tto", s).includes("sk-data-warn")) && /ตายภายใน \*\*0\.5 วินาที\*\* หลังธนูโดน/.test(ah.desc) && /• ทุกเป้าที่โดนธนูติด \[prey\]/.test(ah.desc), "Venom Phantom, Apex Hunt and Chain Lightning are checked against the TTO decompile: no banner, no red line; Apex Hunt's kill reset works since TTO 1.6.2.2 (TTO1106:Chameleon.<TrophyWatch>d__316: a target dead within 0.5 s of its arrow), Prey on every arrow target");
            good(!vp.cdMapStart && !ah.cdMapStart && cl.cdMapStart === true, "of the three only Chain Lightning starts a mission on cooldown (TTO1102:Chameleon::Start@0x1BD7F50)");
            good(at(vp, 0, 200, 100) === 175 && at(vp, 2, 200, 100) === 230 && at(vp, 0, 450, 400) === 472, "Venom Phantom: shot 175 and Rupture 230 at ATK 200 / TAL 100, shot 472 at ATK 450 / TAL 400 (float32 0.35)");
            [[1, 5, 0], [2, 3, 2], [3, 3, 1], [4, 2, 1]].forEach(([n, p, o]) => { R.phantomTargets = n; good(vp.dmgGroups[0].hitCount() === p && vp.dmgGroups[1].hitCount() === o && vp.dmgGroups[1].rowIf() === n > 1, "Venom Phantom with " + n + " target(s): " + p + " shots on the selected one, " + o + " on each other one"); }); delete R.phantomTargets;
            R.increasedPoison = 4; inputs.phantomPoison = 0; const b0 = at(vp, 3, 200, 100); inputs.phantomPoison = 3; const b3 = at(vp, 3, 200, 100); R.increasedPoison = 3; inputs.phantomPoison = 0; const ip3 = at(vp, 3, 200, 100); delete R.increasedPoison;
            good(b0 === 421 && b3 === 679 && ip3 === 257, "Venom Phantom's poison burst at equal CHA: 421 (Deadly Venom, 5 shots), 679 (from poison 3, cap 8), 257 (Increased Poison 3, cap 4)");
            good(at(ah, 0, 200, 100) === 1080 && at(ah, 1, 200, 100) === 540 && at(ah, 2, 200, 100) === 540 && at(ah, 1, 100, 1) === 227, "Apex Hunt: 1080 / 540 / splash 540 at ATK 200 / TAL 100; the other locks ceil(226.5) = 227 at ATK 100 / TAL 1");
            R.apexLowHp = 1; good(at(ah, 0, 200, 100) === 1620 && at(ah, 1, 200, 100) === 810 && at(ah, 2, 200, 100) === 810, "Apex Hunt under 30% HP: x1.5 inside the one ceil (1620 / 810, splash 810)"); delete R.apexLowHp;
            good(at(vp, 0, 200, 30) === 125 && at(vp, 2, 200, 30) === 159 && at(ah, 0, 200, 30) === 825 && at(ah, 1, 200, 30) === 413 && at(ah, 2, 200, 30) === 413, "TTO talAdjust in float32 (TTO1102:CharacterControl::talAdjust@0x24EBDC0): at TAL 30 talAdjust(35 / 50 / 60) = 55 / 79 / 95, not the double 56 / 80 / 96: shot 125, Rupture 159, Apex Hunt 825 / 413 / splash 413");
            vm.runInContext("chmBurstStatsGlobal = () => [100, 132]", sandbox); R.increasedPoison = 4; inputs.phantomPoison = 0; const bCha = at(vp, 3, 200, 100); delete R.increasedPoison; vm.runInContext("chmBurstStatsGlobal = () => [100, 100]", sandbox);
            good(bCha === 250, "Venom Phantom's burst takes TTO's float32 getDebuff (TTO1102:Damage::getDebuff@0x20F82C0): Deadly Venom at CHA 100 vs 132 lasts 11 s, not 12, so the burst is 250, not 274");
            good(cl.desc.startsWith("ติด [stormCharge] ทันทีที่ใช้") && /ถูกขัดก่อน \*\*1\.95 วินาที\*\*/.test(vp.desc) && /แตกเป็น \*\*Venom Shock\*\*/.test(vp.tooltipNote) && /ลดพลังการโจมตีของกิ้งก่าเหลือ/.test(cl.tooltipNote) && /เฉพาะจากธนูของเป้าหมายหลัก/.test(ah.tooltipNote), "the texts follow the code: Storm Charge lands at the cast, Venom Phantom's finale survives an interruption after 1.95 s, and the notes answer the Thai tooltip's Venom Shock, 70% attack and splash lines");
            R.chmComboLv = 4; const hops = [1, 2, 3, 4, 5].map(h => { inputs.chainHop = h; return at(cl, 1, 200, 100); }); inputs.chainHop = 1;
            good(at(cl, 0, 200, 100) === 32 && hops.join() === "39,31,24,19,15" && at(cl, 0, 615, 100) === 98, "Chain Lightning at ATK 200, Combo 4: arrow 70 -> 49, fork 32, chain 39 / 31 / 24 / 19 / 15; the fork constant is float32 0.65999997 (TTO1102:Chameleon::StormBounce@0x1BD88B0), so ATK 615 (arrow 215 -> 150) forks for 98, not 99"); delete R.chmComboLv;
            const na = card("chameleon_nAttack"), naTto = Object.assign({}, na, na.servers.tto); R.chainLightning = 0; const off = finOf(heroOn("tto", na)); R.chainLightning = 1; const hOn = heroOn("tto", na), on = finOf(hOn);
            let rollsIn = true; for (let n = 0; n < 400; n++) { const v = sandbox._rollOneHit(naTto, 1, 0, false); if (v < on[0] || v > on[1]) rollsIn = false; }
            good(hOn.includes('⌊<span class="dmg-crit-mult">0.7×</span>') && on[1] < off[1] && rollsIn, "nAttack on TTO with Chain Lightning: ⌊0.7 × (…)⌋ after the crit, a lower Final, and Test rolls inside it (" + on.join("~") + " vs " + off.join("~") + ")"); delete R.chainLightning;
            good(["chameleon_leftStride", "chameleon_nAttack"].every(id => card(id).servers.tto.hitOutDep.round === "floor") && ["Bug", "Tail", "Elemental", "Machine"].every(r => card("chameleon_all" + r + "Slayer").servers.tto.infoDeps.some(d => d.id === "apexHunt")), "the arrow cut sits on nAttack and Left Stride, Prey and the reset on the four All Slayers");
            R.venomPhantom = 1; good(card("chameleon_venomShock").servers.tto.reach(1).some(p => p.r === 20 && p.anchor === "target"), "Venom Shock on TTO with Venom Phantom draws the 20 m spread"); delete R.venomPhantom;
            good(card("chameleon_farReach").servers.tto.desc(4, 0).includes("**Venom Phantom:** เพิ่มระยะใช้จาก **16m** เป็น **24m**") && card("chameleon_farReach").servers.tto.desc(4, 0).includes("**Apex Hunt:** เพิ่มระยะใช้และระยะล็อกเป้าจาก **24m** เป็น **40m**"), "Far Reach on TTO gives Venom Phantom 16 + 2 x level and Apex Hunt 24 + 4 x level");
          } finally { vm.runInContext("chmBurstStatsGlobal = " + (chaSaved ? "globalThis.__chmSaved" : "null"), Object.assign(sandbox, { __chmSaved: chaSaved })); } }
        // Royal Flush: the worked example of the user's Codex decode (ATK 200, TAL 100), re-checked against the TTO decompile (TTO1102, 2026-11-02)
        { const cpSaved = R.catPower; R.catPower = 0;   // the base goldens are without Power (an earlier block leaves it on)
          const rf = card("cat_royalFlush"), [burst, last, sword] = rf.dmgGroups, at = (hand, spades, g) => { R.royalHand = hand; inputs.royalSpades = spades; return rf.rawModel.parts(1, { ATK: 200, TAL: 100, LCK: 100, LV: 100, group: g }).crit; };
          good(at(9, 5, burst) === 403 && at(9, 5, last) === 403 && at(9, 0, burst) === 224 && at(9, 0, sword) === 440, "Royal Flush at LCK 100 (TTO1118:Cat::RoyalFlushHit@0x1BED880, LCK only, float32, 1.7.0: 1.4 LCK, sword 4.4 LCK): 403 with 5 spades (every blast), 224 with none, sword 440");
          { const atL = (L, sp, g) => { R.royalHand = 9; inputs.royalSpades = sp; return rf.rawModel.parts(1, { ATK: 999, TAL: 999, LCK: L, LV: 100, group: g }).crit; }; good(atL(156, 5, burst) === 628 && atL(156, 0, sword) === 686 && atL(0, 0, burst) === 1 && atL(0, 0, sword) === 1 && atL(100, 5, burst) === 403, "Royal Flush ignores ATK / TAL: LCK 156 gives 628 a blast with 5 spades and a 686 sword (floor of 686.4); LCK 0 still does 1 (the code's floor of 1)"); }
          const total = (sp) => at(9, sp, burst) * burst.hitCount() + at(9, sp, last) * last.hitCount() + at(9, sp, sword) * sword.hitCount();
          good(total(5) === 2455 && total(0) === 1560, "Royal Flush totals 2,455 and 1,560 at LCK 100 (4 blasts + the last + the sword)");
          good(at(5, 5, burst) === 327 && at(4, 4, burst) === 240, "spades count double on a Flush, not on a Straight (LCK 100: 327 / 240)");
          // Cat Power on Royal Flush (TTO1114:CharacterControl::hit@0x24E50B0: codes 452 / 4521 keep it; FloorToInt(float(dmg) x mult), float32 like the client)
          // the probe rolls the sword (group 2): _calcRangeFor stays bound to the last mode row drawn, the sword row on a Royal Flush hand
          { const pw = (p, fn) => { R.catPower = p; try { return fn(); } finally { R.catPower = 0; } }, sw600 = () => { R.royalHand = 9; inputs.royalSpades = 0; return rf.rawModel.parts(1, { ATK: 0, TAL: 0, LCK: 600, LV: 100, group: sword }).crit; };
            good(pw(4, () => at(9, 5, burst)) === 685 && pw(4, () => at(9, 0, sword)) === 748 && pw(1, () => at(9, 5, burst)) === 443 && pw(0, () => at(9, 5, burst)) === 403 && pw(3, sw600) === 3431 && pw(0, sw600) === 2640, "Royal Flush keeps Cat Power on TTO: Power Seven turns a 403 blast into 685 and the 440 sword into 748, Power One gives 443; float32 like the client (Power Three on a 2,640 sword = 3,431, not 3,432)");
            const lckIn = sandbox._statInputs.lck, lckSaved = lckIn.value, finAt = (p) => pw(p, () => { R.royalHand = 9; inputs.royalSpades = 5; lckIn.value = "100"; try { const h = heroOn("tto", rf); return { h, fin: sandbox._finalRangeForRange(sandbox._calcRangeFor("0")), rolls: Array.from({ length: 400 }, () => sandbox._rollOneHit(rf, 1, 0, false, 2)) }; } finally { lckIn.value = lckSaved; } });
            const p0 = finAt(0), p4 = finAt(4), inside = p4.rolls.every(v => v >= p4.fin[0] && v <= p4.fin[1]);
            const unglue = (h) => h.replace(/<span class="sk-nobr">([^<]*)<\/span>/g, "$1");   // NOBR_THAI wraps ตัวเอง in a nowrap span
            good(p4.h.includes('data-dep-id="catPower"') && p4.h.includes(">(Power Seven)</span>") && !p0.h.includes(">(Power Seven)</span>") && unglue(p4.h).includes("ของตัวเองลงท้ายด้วยเลข") && !unglue(p0.h).includes("ของตัวเองลงท้ายด้วยเลข") &&p4.fin[1] > p0.fin[1] && inside, "Royal Flush on TTO: the Power toggle, and while it is on a Power Seven formula term, the Power line, a higher Final and Test rolls inside it (" + p4.fin.join("~") + " vs " + p0.fin.join("~") + ")"); }
          good([4, 4, 3, 3, 4, 5, 2, 2, 5, 5].every((m, h) => { R.royalHand = h; return rf.dmgInputs[0].max() === m; }) && at(4, 5, burst) === at(4, 4, burst), "Royal Flush spade box: at most the spades TTO1102:Cat::DealHand@0x1B805E0 can deal for the hand (5 only on the three Flush hands, 2 on Full House / Four of a Kind), and a stored 5 on a Straight counts as 4");
          good(burst.ko === "3" && last.ko === "10" && sword.ko === "20", "Royal Flush KO: 3 a blast, 10 the last, 20 the sword (TTO1102 hit() nKo)");
          R.royalHand = 7; good(burst.hitCount() === 3 && last.hitCount() === 1 && sword.hitCount() === 0, "Four of a Kind: 3 blasts + the last, no sword"); const noSword = heroOn("tto", rf); good(!noSword.includes("ดาบไพ่ Royal Flush</") && noSword.includes("Four of a Kind"), "the sword row shows on Royal Flush only");
          R.royalHand = 0; good(!burst.rowIf() && last.hitCount() === 1, "High Card: only the last-blast row (its one blast is the last)");
          R.royalHand = 9; const rp = rf.reach(), times = rp[0].steps().at || []; good(rp[0].r === 7 && rp[0].h === 6 && [1.52, 1.655, 1.79, 1.925, 2.06].every((t, k) => Math.abs((times[k] ?? -1) - t) < 1e-9) && Math.abs(rp[1].at - 2.875) < 1e-9 && rp[1].r === 8, "Royal Flush reach (TTO1118, 1.7.0): blasts r 7 h 6 at 1.52 + 0.135 k, the sword r 8 at 2.875 s");
          good(!rf.liveCheck && /paralysis1/.test(rf.tooltipNote) && rf.secondaryLckProc.label === "โอกาส Paralysis" && rf.secondaryLckProc.chance === 10, "Royal Flush: no red line left, the club tooltip note, a fixed 10% paralysis chip per club");
          good(!rf.cdMapStart && !heroOn("tto", rf).includes("ติด CD เริ่มฉาก"), "Royal Flush: no start-of-mission cooldown (TTO1102:Cat::Start@0x1B8E120 seeds only Pillage Plunge, Support Fire and Drop Anchor)");
          inputs.royalSpades = 5; const withSword = heroOn("tto", rf); good(withSword.includes("ดาบไพ่ Royal Flush") && withSword.split('data-role="dmg-input"').length - 1 === 2 && (withSword.match(/⌊/g) || []).length === 3, "Royal Flush: three rows, a spade box and a floor on every row (the sword is floor(4.4 LCK) since 1.7.0)");
          good(/sk-note-tip[^<]*<[\s\S]*?<\/button><\/span><button type="button" class="sk-credit" data-credit="liusuyang" title="ผู้ถอดสูตรดาเมจของ Royal Flush \(TTO\) : /.test(withSword) && !/<div class="sk-hero-desc[\s\S]*data-credit="liusuyang"/.test(withSword), "Royal Flush: LiuSuYang's scroll sits right after the note icons (beside the tooltip-mismatch icon) with its own label, none in the desc"); delete R.royalHand; inputs.royalSpades = 0; if (cpSaved === undefined) delete R.catPower; else R.catPower = cpSaved; }
        // Cat Crescent Eclipse / Drop Anchor, from the TTO client decompile (TTO1102, 2026-11-02; cat-skill-reference.md "TTO Lv 100 skills"): the worked examples (ATK 200, TAL 100), KO, boxes, Open Wound, reach times
        try { const ce = card("cat_crescentEclipse"), da = card("cat_dropAnchor"), [blade, land, burst, rupture] = ce.dmgGroups, [slam, smash] = da.dmgGroups, SC = vm.runInContext("STATUS_CLASS_MAP", sandbox), SDS = vm.runInContext("STATUS_DESC_SERVER", sandbox), dIn = vm.runInContext("dmgIn", sandbox), ep = sandbox._effectProc;
          const put = (o) => Object.assign(inputs, { eclipseBlades: 0, eclipseLand: 1, eclipseRecalls: 8, anchorHauled: 1 }, o || {}), ceAt = (g, o, wd) => { put(o); R.catTargetDisarm = (wd || [0, 0])[0]; R.catTargetBleed = (wd || [0, 0])[1]; try { return ce.rawModel.parts(1, { ATK: 200, TAL: 100, LV: 100, group: g }).crit; } finally { delete R.catTargetDisarm; delete R.catTargetBleed; } }, daAt = (g, n) => { put({ anchorHauled: n }); return da.rawModel.parts(1, { ATK: 200, TAL: 100, LV: 100, group: g }).crit; };
          good(ceAt(blade) === 155 && ceAt(land) === 340 && ceAt(burst) === 1087 && ceAt(burst, null, [1, 2]) === 1371 && ceAt(burst, null, [2, 2]) === 1371 && ceAt(burst, null, [1, 0]) === ceAt(burst, null, [0, 2]) && ceAt(rupture) === 280, "Crescent Eclipse: blade cut 155, dive 340, burst 1,087 (9 hits, its own Cut) / 1,371 (3 wounds: Disarm and Bleed at any level, TTO1114:Cat::EclipseWounds counts presence), death rupture 280");
          put(); good(blade.hitCount() + land.hitCount() + burst.hitCount() === 10 && ce.hitCount() === 10 && 8 * ceAt(blade) + ceAt(land) + ceAt(burst) === 2667, "Crescent Eclipse on the clicked enemy: 8 returns + the dive + the burst = 10 hits, 2,667 in all");
          good(ceAt(burst, { eclipseBlades: 3 }) === ceAt(burst, { eclipseBlades: 8 }) && ceAt(burst, { eclipseBlades: 2 }) < ceAt(burst, { eclipseBlades: 3 }), "the burst counts at most 12 landed hits");
          good(blade.ko === "2" && land.ko === "8" && burst.ko === "12" && rupture.ko === "6" && slam.ko === "8" && smash.ko === "10", "KO: blades 2, dive 8, burst 12, rupture 6; slam 8, smash 10 (TTO1102 hit() nKo)");
          put(); R.catTargetDisarm = 2; R.catTargetBleed = 1; const wfi = ce.formulaItems(1, { ATK: 200, TAL: 100, LV: 100, group: burst }); delete R.catTargetDisarm; delete R.catTargetBleed;
          good(!ce.dmgInputs.some(d => d.key === "eclipseWounds") && !ce.dmgGroups.some(g => (g.inputs || []).includes("eclipseWounds")) && wfi.some(x => x.sub === "ติด Cut + Disarm + Bleed" && x.value === 1.45), "Crescent Eclipse has no wound box: its Cut always counts, Disarm / Bleed come from their target toggles (formula term ×1.45 'ติด Cut + Disarm + Bleed')");
          good(daAt(slam, 1) === 620 && [0, 1, 2, 3, 4, 5].map(n => daAt(smash, n)).join() === "500,550,600,650,700,750", "Drop Anchor (TTO1109): slam 620 (1.6 ATK + talAdjust(100)), smash 500 / 550 / 600 / 650 / 700 / 750 for 0-5 enemies pulled in (talAdjust(80) + 1.3 ATK)");
          const tal30 = (c, g, o) => { put(o); return c.rawModel.parts(1, { ATK: 200, TAL: 30, LV: 100, group: g }).crit; };
          good(tal30(ce, blade) === 119 && tal30(da, slam) === 479 && tal30(da, smash, { anchorHauled: 0 }) === 387, "TTO's float32 talAdjust at TAL 30 (25 / 100 / 80 give 39 / 159 / 127, not 40 / 160 / 128): blade 119, slam 479, smash 387");
          put(); R.openWound = 1; R.anchorBreak = 0; R.catTargetDisarm = 2; const owOff = ep.bonus(da, 1, 0); R.anchorBreak = 1; const owOn = ep.bonus(da, 1, 0); R.catTargetDisarm = 0; const owOnD0 = ep.bonus(da, 1, 0); delete R.openWound; delete R.anchorBreak; delete R.catTargetDisarm;
          good(owOff === 0 && owOn === 120 && owOnD0 === 60 && da.effectProc.controls.some(d => d.id === "catTargetDisarm") && !da.effectProc.controls.some(d => d.id === "catTargetBleed") && !ep.hitOk(da, 1, 0) && ep.hitOk(da, 1, 1) && ce.effectProc === vm.runInContext("CAT_OPENWOUND_PROC", sandbox), "Open Wound: every Crescent Eclipse hit; on Drop Anchor only the smash (hit 2) after a chain break, whose Bleed 2 lands first: 30 x (Disarm + 2) = 60 / 120, no Bleed toggle");
          good(SC.eclipsed === "Debuff, Magical" && SC.anchored === "Debuff, Physical, Crowd Control" && SDS.tto && !SDS.tto.cut(2).includes("1 วินาที"), "eclipsed / anchored classes (TTO1102 StatusData); the TTO cut popup drops BB's flat 1 s");
          good(["anchored", "gilded", "frozenground", "windbound", "scripturebind", "yinyang"].every(k => / Crowd Control$/.test(SC[k] || "")), "the TTO-only statuses in TTO1102:StatusData::isCrowdControlStatus@0x2250F10 (refused in Blade Surge) carry the Crowd Control class word");
          good([ce, da].every(c => c.dataWarn === false && !c.liveCheck && !c.passive && c.onlyServer === "tto") && !ce.cdMapStart && ce.cd === 90 && da.cdMapStart === true && da.cd === 100 && da.duration === 5 && da.secondaryDuration.duration === 10 && da.secondaryDuration.durContested && da.lckProc.chance === 25 && da.lckProc.simulate === false, "Crescent Eclipse: 90 s, no start-of-mission cooldown (TTO1102:Cat::Start); Drop Anchor: 100 s with it, 5 s Anchored (TTO1109), contested 10 s Bleed, chain break lckAdjust(25) not rolled by Test");
          // second check against TTO1102 (2026-11-02): the haul reads the chains 0.25 s after the yank (Cat.<RPC_anchorYank>d__394), so only a recast within 5.75 s of the
          // landing is sure to pull; a target within 1 m (flat) is not aimed at (Cat::Row6Spot@0x1B8C2F0 falls back to the Cat's forward at the full 14 / 16 m)
          good(/ครบ \*\*5 วินาที\*\* หลังสมอตก สมอจะกระชากเอง/.test(da.desc) && !/กดซ้ำ/.test(da.desc) && !/กดซ้ำ/.test(da.tooltipNote) && /\*\*6\.75 วินาที\*\*/.test(da.desc) && /\*\*6 วินาที\*\* เมื่อมี \*\*Revised Art\*\*/.test(da.desc) && !ce.unintended && !da.unintended, "Drop Anchor (TTO1109): the yank comes by itself 5 s after the landing (no recast: Cat::TryRecast is BaseHero's stub), the 6.75 s lock is 6 s with Revised Art; no 1 m no-aim note on either card (TTO1106:Cat::Row6Spot@0x1B94590 aims at any target in reach since 1.6.2.3)");
          const hc = heroOn("tto", ce), hd = heroOn("tto", da);
          good(!hc.includes("sk-data-warn") && !hd.includes("sk-data-warn") && !hc.includes('data-dep-id="catPower"') && !hd.includes('data-dep-id="catPower"') && hc.split('data-role="dmg-input"').length - 1 === 3 && hc.includes('data-dep-id="catTargetDisarm"') && hc.includes('data-dep-id="catTargetBleed"') && /ไม่ขึ้นกับเลเวลของสถานะ แค่ติดอยู่ก็ได้เต็ม \*\*\+15%\*\*/.test(ce.desc) && ["ใบมีด (ปักลงและบินกลับ)", "ดิ่งลงฟัน", "ระเบิดจันทรคราส", "ระเบิดรอบศพ (ศัตรูรอบ ๆ)"].every(l => hc.includes('<span class="sk-dmg-mode-label">' + l + "</span>")) && hd.includes('data-dep-id="anchorBreak"'), "both cards: no data warning, no Cat Power; four rows, three boxes (no wound box), the target Disarm / Bleed toggles and the any-level +15% line on Crescent Eclipse, the chain-break toggle on Drop Anchor");
          const cp = sandbox._reachNormalize(ce.reach, 1), dp = sandbox._reachNormalize(da.reach, 1), at = (ps, lbl) => ps.filter(p => String(p.label).startsWith(lbl)).map(p => p.at).join();
          good(at(cp, "ใบมีดปักลง") === "0.64,0.67,0.7,0.74,0.77,0.8,0.84,0.87" && at(cp, "ใบมีดบินกลับ") === "1.68,1.72,1.76,1.8,1.84,1.88,1.92,1.96" && at(cp, "ดิ่งลงฟัน") === "1.1" && at(cp, "ระเบิดจันทรคราส") === "1.96" && at(dp, "สมอตก") === "0.75" && at(dp, "กระชากทุบ") === "6.45" && dp.find(p => p.label === "สมอตก").r === 7 && dp.find(p => String(p.label).startsWith("กระชากทุบ")).r === 5, "reach times (TTO1109): blades Cat.EclipseThrowAt + 0.2, dive 1.10, returns 1.68 + 0.04 k, burst 1.96; slam r 7 at 0.75, smash r 5 at 6.45 (yank 5.75)");
          const mid = (a, b) => [(a[0] + b[0]) / 2, (a[2] + b[2]) / 2], slots = cp.filter(p => p.shape === "cylinder" && p.r === 2.4).map(p => [p.x0, 6 + p.z0]);
          good(slots.length === 8 && cp.filter(p => p.shape === "box").every((p, k) => { const v = sandbox._reachMesh(p).verts, s = mid(v[0], v[1]), e = mid(v[2], v[3]); return Math.hypot(e[0], e[1] - 6) < 0.01 && Math.hypot(s[0] - slots[k][0], s[1] - slots[k][1]) < 0.01 && Math.abs(Math.hypot(slots[k][0], slots[k][1] - 6) - 5) < 0.01; }), "each return path runs from its blade's slot (5 m from the target) to the target");
          put(); } catch (e) { good(false, "Cat Crescent Eclipse / Drop Anchor checks threw: " + e.message); }
        // Sheep Gleaming Breath / Lucent Barrier / Grand Codex, checked against the TTO client decompile (TTO1102, 2026-11-02; patch 1.7.0 = TTO1118, 2026-11-18; sheep-skill-reference.md "TTO Lv 100 skills")
        { const gb = card("sheep_gleamingBreath"), lb = card("sheep_lucentBarrier"), gx = card("sheep_grandCodex"), rvCard = card("sheep_revive"), rv = rvCard.servers.tto, SD = vm.runInContext("STATUS_DESC_MAP", sandbox), SC = vm.runInContext("STATUS_CLASS_MAP", sandbox);
          good([gb, lb, gx].every(c => c && c.dataWarn === false && !c.liveCheck && !heroOn("tto", c).includes("sk-data-warn")), "Sheep's TTO Lv 100 cards: no data warning, no red line");
          good(SC.gleamingbreath === "Buff, Magical" && SC.lucentbarrier === "Buff, Magical" && SC.scripturebind === "Debuff, Magical, Crowd Control" && /\*\*35%\*\*/.test(SD.lucentbarrier) && SD.lucentbarrier.includes("[repel]") && /\*\*×0\.5\*\*/.test(SD.lucentbarrier) && /\*\*\+200\*\*/.test(SD.gleamingbreath) && /\*\*55%\*\*/.test(SD.scripturebind) && /\*\*40%\*\*/.test(SD.scripturebind), "the three new TTO statuses: classes and popups (Lucent 35% with reverse or repel and purple x0.5, VIT +20 = max HP +200, the slow 55% / 40% of run speed)");
          inputs.healTargetMhp = 1280; const hp1280 = gb.dmg(); inputs.healTargetMhp = 1111; const hp1111 = gb.dmg(); inputs.healTargetMhp = 1280; const gh = heroOn("tto", gb);
          good(gb.isHeal && hp1280 === "1152" && hp1111 === "1000" && gb.status.name === "noDamage" && gb.duration === 3 && gb.durWrapped === false && !gb.dep && !gb.tooltipNote && gh.includes('unwrapped">3s<') && /\*\*10%\*\*/.test(gb.desc) && /\*\*108 วินาที\*\*/.test(gb.desc), "Gleaming Breath (TTO1118): ceil(0.9f x the target's max HP), then [noDamage] 3 s flat; allies within 20 m get 10% and a full KO; Revive 2 cooldown 108; the tooltip now matches");
          R.gleamingBreath = 0; const rOff = heroOn("tto", rvCard);
          good(rv.dmg(1) === "talAdjust(sLv×50)" && rv.formulaItems === undefined && rv.dmgInputs === undefined && rv.dmgRankDep.mult === 0.15 && !rOff.includes("ระยะเวลา No Damage") && !rOff.includes('data-role="dmg-input"') && rv.cd(2) === 180, "Revive on TTO, Gleaming Breath off: the TAL / Benediction heal and cooldown as before");
          R.gleamingBreath = 1; R.benediction = 3; const rOn = heroOn("tto", rvCard);
          good(rv.dmg(1) === "1152" && typeof rv.formulaItems === "function" && rv.dmgInputs.length === 1 && rv.dmgRankDep.mult === 0 && rOn.includes("ระยะเวลา No Damage") && rOn.includes('unwrapped">3s<') && rOn.includes("ไม่มีผลกับ HP ที่ฟื้นเมื่อมี") && rOn.includes('data-role="dmg-input"') && rOn.includes(">1,152<") && rv.cd(1) === 240 && rv.cd(2) === 108, "Revive on TTO, Gleaming Breath on: the 90% heal row with its Max HP box, [noDamage] 3 s, Benediction does nothing, Revive 2 cooldown 108 before AGI"); delete R.gleamingBreath; delete R.benediction;
          { const aura = (p) => p && p.shape === "cylinder" && p.r === 20 && p.h === 6 && p.anchor === "target" && !p.faint && String(p.src).includes("TTO1118:Sheep.<BreathFly>d__N::MoveNext@0x1E8C0E0") && String(p.src).includes("Row6Allies"), gbr = gb.reach ? sandbox._reachNormalize(gb.reach, 1) : [];
            R.gleamingBreath = 0; const rOffR = rv.reach ? sandbox._reachNormalize(rv.reach, 2) : []; R.gleamingBreath = 1; const rOnR = rv.reach ? sandbox._reachNormalize(rv.reach, 2) : []; delete R.gleamingBreath;
            good(gbr.length === 1 && aura(gbr[0]) && sandbox._reachBadgeText(gbr) === "r 20m" && !/\*\*20m\*\*|\*\*6m\*\*/.test(gb.desc) && rOffR.length === 1 && rOffR[0].shape === "ring" && rOffR[0].r === 40 && rOnR.length === 2 && rOnR[0].r === 40 && aura(rOnR[1]) && (rv.reachControls || []).some(d => d.id === "gleamingBreath"), "Gleaming Breath's aura (TTO1118 BreathFly: Row6Allies r 20, h 6 round the revived) is drawn on its card (r 20m, not in the desc) and on Revive's TTO tab while its toggle is on"); }
          R.reverse = 1; const l1 = lb.desc(); R.reverse = 2; const l2 = lb.desc(); delete R.reverse;
          good(lb.durWrapped === false && lb.duration === 5 && lb.secondaryDuration.duration === 6 && lb.secondaryDuration.durWrapped === false && l1.includes("[lucentBarrier1]") && l1.includes("[reverse1]") && l1.includes("[repel1]") && l2.includes("[lucentBarrier2]") && !lb.tooltipNote && !lb.unintended, "Lucent Barrier (TTO1118): on Reverse (5 s) and Repel (6 s), flat; level = the cast skill's rank; no tooltip or float32 note left (35% floors exactly)");
          const rvs = card("sheep_reverse").servers.tto, rps = card("sheep_repel").servers.tto; R.lucentBarrier = 1; const lOn = [rvs.cd(), rvs.duration(), rvs.durWrapped(), rps.cd(), rps.durWrapped()].join(); R.lucentBarrier = 0; const lOff = [rvs.cd(), rvs.duration(), rvs.durWrapped(), rps.cd(), rps.durWrapped()].join(); delete R.lucentBarrier;
          good(lOn === "180,5,false,114,false" && lOff === "240,3,true,120,true", "Lucent Barrier toggles on Reverse / Repel: cooldowns 240 -> 180 and 120 -> 114, the flat 5 s / 6 s (TTO1118:Sheep::Row6CastCooldown@0x1E75EE0)");
          const dz = ["sheep_divinitySword", "sheep_divinitySpear", "sheep_divinityAxe"].map(id => card(id).servers.tto); R.codexZone = 1; const zOn = dz.map(t => t.dmgPostScale()); delete R.codexZone; const zOff = dz.map(t => t.dmgPostScale());
          good(zOn.every(v => v === Math.fround(1.35)) && zOff.every(v => v === 1) && dz.every(t => t.compatSkills.includes("sheep_grandCodex")) && ["sheep_divinitySword", "sheep_divinitySpear", "sheep_divinityAxe"].every(id => gx.compatSkills.includes(id)), "Divinity Sword / Spear / Axe on TTO: x1.35 (ceil, float32) on an enemy in a friendly Grand Codex circle (TTO1118:Sheep::CodexBonus@0x1E6E020), linked both ways");
          { const gp = sandbox._reachNormalize(gx.reach, 1), ring = gp.find(p => p.shape === "ring"); good(sandbox._reachBadgeText(gp) === "r 13m" && ring && ring.r === 16 && ring.noBadge === true && !ring.noZoom && sandbox._reachBadgeText([{ shape: "ring", r: 16, anchor: "self", noBadge: true }]) === "16m", "Grand Codex's header pill shows the 13 m circle; the 16 m placement ring stays in the 3D view and its zoom (noBadge, not noZoom; a part list of only noBadge parts still gets a pill)"); }
          { const si = sandbox._statInputs, c0 = si.cha.value, l0 = si.lck.value; si.cha.value = "512"; si.lck.value = "0"; const hx = heroOn("tto", gx); si.cha.value = c0; si.lck.value = l0;
            good(hx.includes(">25s<") && hx.includes("· สูงสุด 25s"), "Grand Codex duration chip: chaAdjust(6) at CHA 512 is 52 s, capped at 25 (durCap, TTO1118:Sheep::DoRow6Skill@0x1E6F460)"); }
          const gr = gx.reach(), gt = gr[0].steps().at || [];
          good(gx.ko === "3" && gx.status.name === "scriptureBind" && gx.secondaryDuration.duration === 5 && gr[0].shape === "cylinder" && gr[0].r === 13 && gr[0].h === 6 && gr[0].anchor === "target" && [5.5, 10, 14.5, 19, 23.5].every((t, k) => Math.abs((gt[k] ?? -1) - t) < 1e-9) && gr[1].shape === "ring" && gr[1].r === 16 && /\*\*3\*\*/.test(gx.tooltipNote), "Grand Codex (TTO1118): KO 3, Scripture Bind 5 s, the codex circle r 13 h 6 with spears at 5.5 / 10 / 14.5 / 19 / 23.5 s, the 16 m placing ring, the 3-targets tooltip note"); }
        const b = card("monkey_buiten"); R.buitenBastion = 0; const off = heroOn("tto", b); good(!off.includes("sk-data-warn") && off.includes('data-dep-id="buitenBastion"'), "Buiten Hou Hou on TTO: the toggle, off with no banner"); R.buitenBastion = 1; good(!heroOn("tto", b).includes("sk-data-warn"), "on = its line, no banner (Buiten Bastion is checked against the TTO client)"); delete R.buitenBastion; good(!heroOn("reborn", b).includes('data-dep-id="buitenBastion"'), "the toggle stays on TTO"); }
      // Penguin's three TTO Lv 100 cards, checked against the TTO client decompile (TTO1102, 2026-11-02): penguin-skill-reference.md's worked examples at TAL 300, KO per row, hit times, cooldown chips
      { const pc = (id) => SKILLS.find(s => s.id === id), PR = sandbox._depRanks, PI = vm.runInContext("DMG_INPUT_VALS", sandbox), saved = Object.assign({}, PI), [con, ff, em] = ["penguin_constellation", "penguin_frostField", "penguin_emperorsMarch"].map(pc), at = (c, g, o) => c.rawModel.parts(1, Object.assign({ ATK: 0, LV: 100, TAL: 300, INT: 100, group: g }, o || {})).crit; Object.assign(PI, { pgnStars: 5, pgnStarsOn: 1, pgnSplash: 0, pgnBiteHp: 100000 });
        good([con, ff, em].every(c => c && c.onlyServer === "tto" && c.dataWarn === false && !c.liveCheck && !c.soon && !!c.tooltipNote) && [con, ff, em].every(c => { const h = heroOn("tto", c); return !h.includes("sk-data-warn") && h.includes("sk-magic-badge") && h.includes("ติด CD เริ่มฉาก") === (c === em); }), "Penguin's TTO Lv 100 cards: real Magic cards, no data warning, no red line, a tooltip note each, the start-of-mission note on Emperors March only");
        good(!con.cdMapStart && !ff.cdMapStart && em.cdMapStart === true && con.cd === 100 && ff.cd === 75 && em.cd === 120 && [con, ff, em].every(c => !c.castTime), "Penguin's TTO Lv 100 cooldowns 100 / 75 / 120 s, no cast bar, only Emperors March seeded at mission start (TTO1102:Penguin::Start@0x1DB1400)");
        good(con.dmgGroups.map(g => at(con, g)).join() === "385,385,385,385,245,840" && con.dmgGroups.map(g => g.ko).join() === "10,10,10,10,0,20" && con.hitCount() === 3, "Constellation at TAL 300: star 385 (KO 10), line 245 (KO 0), Giant Star 840 (KO 20); 3 hits on a lone target");
        PR.focusIntellect = 1; good(at(con, con.dmgGroups[0], { INT: 300 }) === 1155 && at(con, con.dmgGroups[0], { INT: 100 }) === 385, "Constellation with Focus Intellect: x3 at INT 300 (float32 Scaled), no status at INT 100"); delete PR.focusIntellect;
        { const fr = vm.runInContext("PGN_FRACTURE_HITMOD", sandbox); good(fr[1] === Math.fround(1.05) && fr[2] === Math.fround(1.1) && fr[3] === Math.fround(1.15) && con.dmgGroups[4].hitModAdd() === fr[1] - 1 && con.dmgGroups[5].hitModAdd() === fr[2] - 1 && !con.dmgGroups[0].hitModAdd, "Mana Fracture: the line hits at level 1, the Giant Star at level 2 (float32 hitMod 1.05 / 1.1 / 1.15, snapped to the base since 1.7.0: TTO1118:CharacterControl::SnapModifier@0x2519F50)"); }
        PI.pgnStarsOn = 3; good(con.hitCount() === 5 && con.dmgGroups.map(g => g.hitCount()).join() === "1,1,1,0,1,1", "Constellation with 3 stars on the target: 3 stars + line + Giant Star"); PI.pgnStarsOn = 1;
        { const ts = con.reach().map(p => p.steps ? p.steps().at : p.at).filter(Boolean).flat(); good([1.7, 2, 2.3, 2.6, 2.9, 2.95, 3.55].every((x, k) => Math.abs(ts[k] - x) < 1e-9) && ts.length === 7, "Constellation reach: stars at 1.7 + 0.3 i, the line at 2.95 s, the Giant Star at 3.55 s"); }
        good(ff.dmgGroups.map(g => at(ff, g)).join() === "847,339,210,420,630" && ff.hitCount() === 8 && ff.dmgGroups.filter(g => g.effectDamage).length === 3 && ff.lckProc.chance === 20 && ff.lckProc.noLck(), "Frost Field at TAL 300 inside its field: burst 847, splash 339, Frost Bite 210 / 420 / 630 on a 100,000 HP monster; 1 + 7 hits; a fixed 20% freeze");
        PR.pgnFieldSelf = 0; good(at(ff, ff.dmgGroups[0]) === 770 && at(ff, ff.dmgGroups[1]) === 308, "Frost Field outside the field: burst 770, splash 308"); delete PR.pgnFieldSelf;
        PR.pgnBiteTarget = 1; good(ff.dmgGroups.slice(2).map(g => at(ff, g)).join() === "105,210,315", "Frost Bite on a weight-60 monster: 105 / 210 / 315"); PR.pgnBiteTarget = 2; PI.pgnBiteHp = 5000; good(ff.dmgGroups.slice(2).map(g => at(ff, g)).join() === "12,25,37", "Frost Bite on a 5,000 HP player: 12 / 25 / 37"); delete PR.pgnBiteTarget; PI.pgnBiteHp = 100000;
        { const fr = ff.reach(), ft = fr[2].steps().at || []; good(fr[2].r === 9 && fr[2].h === 6 && ft.join() === "0.8,1.8,2.8,3.8,4.8,5.8,6.8,7.8" && fr[3].r === 3 && fr[3].at === 4.8, "Frost Field reach: the r 9 field ticks at 0.8 ... 7.8 s, the r 3 burst at 4.8 s"); }
        good(em.dmgGroups.map(g => at(em, g)).join() === "1260,770,308,210,840" && em.dmgGroups.map(g => g.ko).join() === "30,10,5,0,20" && em.hitCount() === 3, "Emperors March at TAL 300: ball 1260 (KO 30), first-hit burst 770 (KO 10), Goal 840 (KO 20)");
        PR.pgnMarchFlock = 1; good(at(em, em.dmgGroups[0]) === 1562, "Emperors March after Constellation: ball 1562 (x1.24 in float32)"); delete PR.pgnMarchFlock;
        PR.pgnMarchDone = 1; good(em.hitCount() === 7 && em.dmgGroups.map(g => g.hitCount()).join() === "1,0,0,5,1", "Emperors March on a foe that already burst: no burst, Frost Bite 1 for 5 ticks"); delete PR.pgnMarchDone;
        { const er = em.reach(); good(er[1].shape === "box" && er[1].w === 2.5 && er[3].r === 4 && Math.abs(er[3].at - 1.64) < 1e-9 && !!em.unintended, "Emperors March reach: the 2.5 m lane, the r 4 Goal at 1.64 s at full range; the burst-memory unintended note"); }
        good(["penguin_constellation", "penguin_frostField", "penguin_emperorsMarch"].every(id => pc("penguin_focusIntellect").servers.tto.compatSkills.includes(id)) && !pc("penguin_focusIntellect").compatSkills.includes("penguin_constellation"), "Focus Intellect links the three on its TTO tab only");
        Object.assign(PI, saved); }
      { const lb = SKILLS.find(s => s.id === "whale_leviathanBreach"), or = SKILLS.find(s => s.id === "whale_oceansResilience"), hs = SKILLS.find(s => s.id === "whale_hardenSkin"), R = sandbox._depRanks; const h = heroOn("tto", lb);
        // Whale's three TTO Lv 100 cards, checked against the TTO client decompile (TTO1102, 2026-11-02): no data warning, no red line, the code's numbers
        const si = SKILLS.find(s => s.id === "whale_sovereignImpaler"), inputs = vm.runInContext("DMG_INPUT_VALS", sandbox), [dol, bre, tsu, poo] = lb.dmgGroups, hc = (g) => sandbox._resolveGroupHitCount(lb, g), floors = (x) => (x.match(/⌊/g) || []).length;
        good(!h.includes("sk-data-warn") && lb.dataWarn === false && !lb.liveCheck && h.includes("sk-magic-badge") && h.includes("ติด CD เริ่มฉาก") && h.includes(">60 MP<") && ["โลมา", "พุ่งขึ้น", "สึนามิ", "น้ำวน"].every(l => h.includes(l)) && !h.includes("⌈"), "Leviathan Breach (TTO1102): four damage rows, no data warning or red line, no ceiling bracket");
        good([dol, bre, tsu, poo].map(hc).join() === "1,1,1,5" && [dol, bre, tsu, poo].map(g => g.ko).join() === "8,20,30,0" && [dol, bre, tsu, poo].map(g => g.atkCoeff).join() === "0.4,0.8,1.2,0.2", "Leviathan Breach: 1 dolphin strike by default, 1 breach, 1 tsunami, 5 whirlpool ticks; KO 8 / 20 / 30 / 0; ATK 0.4 / 0.8 / 1.2 / 0.2 (TTO1102 hit() nKo)");
        inputs.levDolphinHits = 3; good(hc(dol) === 3, "the dolphin box sets the dolphin strikes"); inputs.levDolphinHits = 1;
        inputs.levHardenStacks = 15; good(tsu.defCoeff() === 0.975 && dol.defCoeff === 0.3 && bre.defCoeff === 0.4 && poo.defCoeff === 0.1, "the tsunami's DEF term is 0.6 + 0.025 per Harden Skin stack (0.975 at 15)"); inputs.levHardenStacks = 0; good(tsu.defCoeff() === 0.6, "the tsunami's DEF term is 0.6 with no stacks");
        const off = sandbox._calcRangeFor(lb.dmgGroups[0].dmg, 0, lb.dmgGroups[0])[0]; heroOn("tto", lb); good(off > 0 && sandbox._calcRangeFor(lb.dmgGroups[0].dmg, lb.dmgGroups[0].atkCoeff, lb.dmgGroups[0])[0] > off, "a damage group reads its own ATK and DEF terms");
        { // the worked numbers, read from each mode block's ดาเมจดิบ (a dmgModes card renders every mode through its own closure, so _calcRangeFor holds only the last one)
          const st = sandbox._statInputs, defE = sandbox._defInput, was = [st.atk.value, defE.value, st.tal.value];
          const rawOf = (hh, label) => { const i = hh.indexOf('<span class="sk-dmg-mode-label">' + label + "</span>"), k = i < 0 ? -1 : hh.indexOf("sk-dmg-calc", i), m = k < 0 ? null : hh.slice(k).match(/class="sk-stat-value[^"]*">([^<]+)</); return m ? m[1].replace(/,/g, "") : "?"; };
          const raws = () => { const hh = heroOn("tto", lb); return ["โลมา", "พุ่งขึ้น", "สึนามิ", "น้ำวน"].map(l => rawOf(hh, l)).join(); };
          st.atk.value = "300"; defE.value = "200"; st.tal.value = "100";
          const base = raws(); inputs.levHardenStacks = 15; const s15 = raws(); R.levShatter = 1; const s15x = raws(); inputs.levHardenStacks = 0; const s0x = raws(); delete R.levShatter;
          good(base === "360,680,1140,200" && s15 === "360,680,1215,200" && s15x === "360,680,1518,200" && s0x === "360,680,1425,200", "Leviathan Breach at ATK 300 / DEF 200 / TAL 100 (TTO1102: floor of the float32 ATK + DEF sum, + talAdjust): raw dolphin 360, breach 680, tsunami 1,140 (1,215 at 15 Harden Skin stacks; Armor Shatter x1.25 floored 1,425 / 1,518), whirlpool 200 a tick (got " + [base, s15, s15x, s0x].join(" / ") + ")");
          st.atk.value = was[0]; defE.value = was[1]; st.tal.value = was[2]; heroOn("tto", lb); }
        R.levShatter = 1; const hShat = heroOn("tto", lb); good(lb.dmgPostScale(1, tsu) === 1.25 && [dol, bre, poo].every(g => lb.dmgPostScale(1, g) === 1) && lb.dmgPostScaleRound === "floor" && floors(hShat) === floors(h) + 1 && !hShat.includes("⌈"), "a target with Armor Shatter: the tsunami alone x1.25, floored (one more floor bracket, no ceiling)"); delete R.levShatter;
        const rp = lb.reach(), dv = rp[1].steps(), cy = Math.cos(dv[8].yaw * Math.PI / 180); good(rp[0].r === 40 && dv.length === 9 && [0.99, 1.09, 1.19, 1.49, 1.59, 1.69, 1.99, 2.09, 2.19].every((t, k) => Math.abs(dv[k].at - t) < 1e-9) && Math.abs((dv[8].z0 + dv[8].l) * cy - 20.54) < 1e-2 && rp[2].r === 5 && Math.abs(rp[2].at - 2.55) < 1e-9 && rp[3].r === 8 && Math.abs(rp[3].at - 4.15) < 1e-9 && rp[4].r === 6 && [2, 3, 4].every(k => rp[k].anchor === "target" && rp[k].h === 6) && rp[4].steps().at.join() === "5.15,6.15,7.15,8.15,9.15", "Leviathan Breach reach at Boldas's 21.54 m (3 hops): dives 0.99-2.19 s ending 1 m short of him, breach r 5 at 2.55, tsunami r 8 at 4.15, whirlpool r 6 at 5.15-9.15 (TTO1102)");
        good(lb.castDep && lb.castDep.id === "reducedCast" && lb.castDep.kind === "replace" && lb.castDep.replaceValue === 0.75 && /\[wet1\]/.test(lb.tooltipNote) && lb.duration === 6 && lb.secondaryDuration.duration === 2 && lb.status.name === "wet", "Leviathan Breach: Reduced Cast halves the cast with no floor (0.75 s), wet 6 s / 2 s, the dolphin and wet tooltip note");
        const hOr = heroOn("tto", or), orR = or.reach()[0]; good(!hOr.includes("sk-data-warn") && or.dataWarn === false && !or.liveCheck && or.passive && !or.soon && /\*\*40%\*\*/.test(or.tooltipNote) && or.duration === 4 && or.secondaryDuration.duration === 2 && or.status.name === "tidalPressure" && orR.shape === "cylinder" && orR.r === 3.5 && orR.h === 6, "Oceans Resilience (TTO1102): no data warning or red line, the 30% tooltip note, Tidal Pressure 4 s / 2 s, a cylinder r 3.5 h 6");
        const hSi = heroOn("tto", si); good(si && si.onlyServer === "tto" && si.passive && si.dataWarn === false && !si.liveCheck && !hSi.includes("sk-data-warn") && si.duration === 8 && si.durWrapped === false && si.secondaryDuration.duration === 10 && si.status.name === "armorShatter" && !si.cost && /perfectArmor/.test(si.tooltipNote), "Sovereign Impaler (TTO1102): a real card, Armor Shatter 8 s flat, Impaler 10 s, no data warning, the all-barriers tooltip note");
        const SCM = vm.runInContext("STATUS_CLASS_MAP", sandbox), gsd = vm.runInContext("getStatusDesc", sandbox); good(SCM.armorshatter === "Debuff, Physical" && SCM.tidalpressure === "Debuff, State" && SCM.oceanresilience === "Buff, State" && SCM.impaler === "Buff, State" && SCM.wet === "State" && ["armorShatter", "tidalPressure", "oceanResilience", "impaler", "wet"].every(n => gsd(n, 1, 0, "tto")), "the five TTO Whale statuses have their classes (TTO1102 StatusData) and popups");
        good(gsd("hardenSkin", 4, 0, "tto").includes("**+80 DEF** เมื่อเรียน **Oceans Resilience**") && !gsd("hardenSkin", 4, 0, "og").includes("+80"), "Harden Skin's popup gives the 20-stack cap with Oceans Resilience on TTO only");
        good(gsd("armorShatter", 1, 0, "tto").includes("[bastionWard]") && !/Buiten Bastion/.test(si.tooltipNote) && /\[salvation\]/.test(si.tooltipNote), "Armor Shatter: Buiten Bastion's ward absorbs nothing while it lasts (TTO1102:CharacterControl::BastionWardSoak@0x24B1960), so the popup lists it and the tooltip note names only perfectArmor and a later Salvation as exceptions");
        for (const id of ["whale_wallPuncture", "whale_bubbleShield", "whale_salvation"]) { const c = SKILLS.find(s => s.id === id); R.sovereignImpaler = 0; const offS = heroOn("tto", c); R.sovereignImpaler = 1; const onS = heroOn("tto", c); delete R.sovereignImpaler;
          good(!offS.includes("sk-data-warn") && offS.includes('data-dep-id="sovereignImpaler"') && !offS.includes("armorShatter") && onS.includes("armorShatter") && !onS.includes("sk-data-warn") && c.servers.tto.compatSkills.includes(si.id) && si.compatSkills.includes(id) && !heroOn("og", c).includes('data-dep-id="sovereignImpaler"'), id + ": a TTO-only Sovereign Impaler toggle that shows its line, no banner, linked both ways"); }
        const rc = SKILLS.find(s => s.id === "whale_reducedCast"); R.leviathanBreach = 0; const rcOff = heroOn("tto", rc); R.leviathanBreach = 1; const rcOn = heroOn("tto", rc); delete R.leviathanBreach; good(!rcOff.includes("(ไม่ปัดลง)") && rcOn.includes("(ไม่ปัดลง)") && rc.servers.tto.compatSkills.includes(lb.id) && lb.compatSkills.includes(rc.id), "Reduced Cast's TTO tab: the Leviathan Breach line (no floor) on its toggle, linked both ways");
        R.oceansResilience = 0; const hsOff = heroOn("tto", hs); good(!hsOff.includes("sk-data-warn") && hsOff.includes('data-dep-id="oceansResilience"'), "Harden Skin on TTO: the Oceans Resilience toggle, off with no banner"); R.oceansResilience = 1; const hsOn = heroOn("tto", hs); good(!hsOn.includes("sk-data-warn") && hsOn.includes("Oceans Resilience"), "on = its line, no banner (the card is checked against the decompile)"); good((or.compatSkills || []).includes(hs.id) && hs.servers.tto.compatSkills.includes(or.id) && hs.servers.tto.compatSkills.includes(lb.id) && lb.compatSkills.includes(hs.id), "Harden Skin links Oceans Resilience and Leviathan Breach (the tsunami's stacks) on TTO"); good(!heroOn("tot", hs).includes('data-dep-id="oceansResilience"'), "the toggle stays on TTO"); delete R.oceansResilience; }
      // Monkey's three TTO Lv 100 cards, read from TTO's own client (TTO1102, 2026-11-02; monkey-skill-reference.md "TTO Lv 100 skills"): its worked numbers at TAL 100 / Lv 100
      { const card = (id) => SKILLS.find(s => s.id === id), R = sandbox._depRanks, inputs = vm.runInContext("DMG_INPUT_VALS", sandbox), st = sandbox._statInputs, was = [st.tal.value, st.lv.value], savedIn = Object.assign({}, inputs);
        const chip = (h, label) => (h.match(new RegExp(label + '</p>[\\s\\S]*?class="sk-stat-value(?: [^"]*)?">([^<]+)<')) || [])[1];
        st.tal.value = "100"; st.lv.value = "100"; R.jaAscension = 0; R.jaAscLv = 6; R.bastionBuiten = 6; Object.assign(inputs, { jaFlares: 5, jaSunburn: 0, jaDist: 0, golemDist: 0 });
        const ja = card("monkey_jaAscension"), [flare, burst, end] = ja.dmgGroups, h = heroOn("tto", ja);
        good(ja.dataWarn === false && !ja.liveCheck && JSON.stringify(ja.ttoTip.rows).includes('["ระยะเวลา","6 วิ + CHA"],["ระยะ","30 m"]') && ja.ttoTip.mp === 60 && ja.ttoTip.fx.length === 4 && !h.includes("sk-data-warn") && h.includes("sk-magic-badge") && !ja.cdMapStart && !h.includes("ติด CD เริ่มฉาก") && h.includes(">60 MP<") && ["แสงสุริยะ", "Sunburn ระเบิด", "ระเบิดตอนจบ"].every(l => h.includes(l)) && !h.includes("⌈") && !!ja.tooltipNote && h.includes("sk-tooltip-note"), "Ja Ascension (TTO1102 + patch 1.6.2.1, checked in TTO1106): no banner, no red line (aim 30 m flat, falloff from the drop point), TTO's 1106 tooltip (60 MP, 6 s + CHA, 30 m, the aim line), MP 60, Magic, no start-of-mission cooldown (TTO1102:Monkey::Start@0x1CD5030 seeds only Volcanic Eruption, Summon Gaos and Rune Golem), three damage rows, no bracket at 0 stacks / 0 m, the tooltip note");
        good([flare.ko, burst.ko, end.ko].join() === "2,20,40" && flare.hitCount() === 5 && burst.hitCount() === 1 && end.hitCount === 1 && ja.castDep2 && ja.castDep2.id === "instantCast", "Ja Ascension: KO 2 / 20 / 40, 5 flares on one enemy = 1 Sunburst, Instant Cast works");
        // a rawModel card like the Rune Golem: read each row through its parts (a mode row's own rawModel always injects its own group)
        const jp = (g, t) => ja.rawModel.parts(1, { ATK: 0, LV: 100, TAL: t || 100, group: g }).crit;
        good(jp(flare) === 135 && jp(burst) === 480 && jp(end) === 450, "Ja Ascension at TAL 100: flare 135, Sunburst 480, closing blast 450");
        const endAt = (n, d, t) => { inputs.jaSunburn = n; inputs.jaDist = d; const v = jp(end, t); inputs.jaSunburn = 0; inputs.jaDist = 0; return v; };
        good(endAt(0, 3) === 360 && endAt(0, 6) === 270 && endAt(4, 0) === 900 && endAt(4, 3) === 720 && endAt(4, 6) === 540, "Solar Collapse: +25% per live Sunburn stack, down to x0.6 at 6 m (float32 like the client)");
        inputs.jaSunburn = 2; inputs.jaDist = 3; good((heroOn("tto", ja).match(/⌈/g) || []).length === 1, "the closing blast draws one ceil around both factors"); inputs.jaSunburn = 0; inputs.jaDist = 0;
        good(jp(flare, 512) === 505 && jp(burst, 512) === 1798 && endAt(4, 0, 512) === 3372, "Ja Ascension at TAL 512: flare 505, Sunburst 1,798, collapse with 4 stacks 3,372");
        good(jp(flare, 20) === 63 && jp(burst, 30) === 255 && jp(end, 18) === 204 && endAt(2, 3, 5) === 199 && !ja.dmgPostScale && ja.rawModel.usedStats().join() === "tal", "Ja Ascension uses TTO's float32 talAdjust (TAL 20: flare 63, not 62; TAL 30: Sunburst 255, not 256; TAL 18: collapse 204, not 203) and rounds the collapse factors' product to float32 before it scales the power (TAL 5, 2 stacks, 3 m: 199, not 198; TTO1102:Monkey.<RPC_solarCollapse>d__363::MoveNext@0x1D15280)");
        const durAt = (lv) => { R.jaAscLv = lv; return chip(heroOn("tto", ja), "ระยะเวลา มงกุฎสุริยะ"); }; good(ja.duration === 6 && ja.durWrapped === true && durAt(6) === durAt(3), "the crown lasts 6 s + CHA, whatever the Ja's level (patch 1.6.2.1; was 10 + the Ja's level)"); R.jaAscLv = 6;
        const rp = ja.reach(); good(rp.length === 5 && rp[0].shape === "sphere" && rp[0].r === 30 && rp[1].r === 2 && rp[1].h === 3 && rp[1].anchor === "target" && rp[2].r === 3 && rp[2].h === 4 && rp[2].anchor === "target" && rp[3].shape === "ring" && rp[3].r === 30 && rp[4].r === 6 && rp[4].h === 6 && Math.abs(rp[4].at - 7.7) < 1e-9, "Ja Ascension reach: the 30 m Ja search, flare r 2 h 3 and Sunburst r 3 h 4 on the enemy, the 30 m aim ring (patch 1.6.2.1), collapse r 6 h 6 at 7.7 s (a 6 s crown)");
        // the crown's x0.7 on the seven sun-fire skills' final cooldown (after AGI and Revised Art, unrounded), and the flare line
        const cdOf = (x) => String(chip(x, "คูลดาวน์") || "").replace(/s$/, "").split("–").map(Number);
        for (const id of ["monkey_fireBall", "monkey_flashFire", "monkey_worldIgnition", "monkey_volcanicEruption", "monkey_instantBlaze", "monkey_blazingArrow", "monkey_runicFlame"]) { const c = card(id);
          R.jaAscension = 0; const off = heroOn("tto", c); R.jaAscension = 1; const on = heroOn("tto", c); R.jaAscension = 0; const a = cdOf(off), b = cdOf(on);
          good(!off.includes("sk-data-warn") && !on.includes("sk-data-warn") && off.includes('data-dep-id="jaAscension"') && on.includes("Ja Ascension") && a.length === b.length && a.every((v, k) => v > 0 && Math.abs(b[k] - 0.7 * v) <= 0.011), id + ": the crown cuts the final cooldown x0.7 (" + a.join("–") + " -> " + b.join("–") + "), no banner");
          good((c.servers.tto.compatSkills || []).includes(ja.id) && (ja.compatSkills || []).includes(id) && !heroOn("reborn", c).includes('data-dep-id="jaAscension"'), id + ": Ja Ascension linked both ways, on TTO only"); }
        for (const id of ["monkey_fireKeep", "monkey_fireAvatar_fireBall", "monkey_blazingFire"]) { R.jaAscension = 1; const on = heroOn("tto", card(id)); R.jaAscension = 0; good(on.includes("แสงสุริยะ") && !card(id).servers.tto.cdBuffDep, id + ": the flare line, no cooldown cut"); }
        good(["monkey_phoenix", "monkey_skyCrimson"].every(id => !heroOn("tto", card(id)).includes('data-dep-id="jaAscension"')), "Phoenix and Sky Crimson have no Ja Ascension toggle (not in the client's sun-fire set)");
        const fb = (on, keep) => { R.jaAscension = on; R.fireKeep = keep; const v = heroOn("tto", card("monkey_fireBall")).includes('data-dep-id="fireKeep"'); R.jaAscension = 0; delete R.fireKeep; return v; }; good(fb(1, 1), "Fire Ball keeps its Fire Keep toggle beside Ja Ascension");
        // learned: every Ja / Buiten +2 levels, max 6
        const jc = card("monkey_ja").servers.tto, dc = card("monkey_ja_detonate").servers.tto, bc = card("monkey_buiten").servers.tto;
        R.jaAscension = 1; good(jc.status.sLv(4) === 6 && jc.status.sLv(1) === 3 && jc.ownStatsTable(1).mhp === 300 && jc.ownStatsTable(4).mhp === 800 && jc.desc(4).includes("[ja6]") && dc.reach(4)[0].r === 16 && dc.jaRadius(1) === 10 && /\/16\)$/.test(dc.dmg(4)) && !jc.cdBuffDep, "Ja Ascension learned: Ja IV is level 6 ([ja6], Detonate r 16), Ja I level 3 (max HP 300); Ja's own cooldown is not cut");
        R.jaAscension = 0; good(jc.status.sLv(4) === 4 && jc.desc(4).includes("[ja4]") && dc.reach(4)[0].r === 12, "off: the Ja ranks as they are");
        R.buitenBastion = 1; good(bc.status.sLv(4) === 6 && bc.ownStatsTable(4).mhp === 1200 && bc.ownStatsTable(1).mhp === 600 && bc.reach(4)[0].r === 50 && bc.desc(4).includes("[buiten6]") && bc.desc(4).includes("DEF **+60**"), "Buiten Bastion learned: Buiten IV is level 6 (HP 1,200, aura r 50, DEF +60)"); R.buitenBastion = 0;
        // Buiten Bastion: the ward = the sacrificed Buiten's HP + 10 x the Monkey's level
        const bb = card("monkey_buitenBastion"), hb = heroOn("tto", bb), pool = (lv) => { R.bastionBuiten = lv; return (heroOn("tto", bb).match(/โล่ดิบ<\/p>[\s\S]*?sk-hue-shield">([^<]+)<\//) || [])[1]; };
        good(!bb.cdMapStart && !hb.includes("ติด CD เริ่มฉาก"), "Buiten Bastion: no start-of-mission cooldown (not seeded by TTO1102:Monkey::Start@0x1CD5030)");
        good(bb.dataWarn === false && !bb.liveCheck && !hb.includes("sk-data-warn") && hb.includes("ทดสอบโล่") && chip(hb, "ระยะเวลา Bastion Ward") && pool(6) === "2200" && pool(3) === "1600" && sandbox._rollOneHit(bb, 1, 0, false) === 1600, "Buiten Bastion (TTO1102): no banner or red line, the ward = the Buiten's HP (a full Buiten IV raised to 6: 1,200) + 10 x Lv 100, Test rolls it");
        st.lv.value = "90"; good(pool(6) === "2100", "the ward follows CHAR LV"); st.lv.value = "100"; R.bastionBuiten = 6;
        // Rune Golem: every move on the Monkey's TAL, physical
        // the golem's moves (2026-11-03): Rise stays on the summon card, Fist / Pound / Rune Quake have their own cards
        const rg = card("monkey_runeGolem"), hg = heroOn("tto", rg), mv = ["monkey_runeGolem_fist", "monkey_runeGolem_pound", "monkey_runeGolem_quake"].map(card), hm = mv.map(c => heroOn("tto", c)), gs = [rg.dmgGroups[0], ...mv.map(c => c.dmgGroups[0])], gp = (g, t) => rg.rawModel.parts(1, { ATK: 0, LV: 100, TAL: t || 100, group: g }).crit;
        good(rg && rg.onlyServer === "tto" && rg.dataWarn === false && !rg.liveCheck && !rg.soon && !hg.includes("sk-data-warn") && !hg.includes("sk-magic-badge") && hg.includes(">150 MP<") && hg.includes("ติด CD เริ่มฉาก") && hg.includes("Rune Golem Stats") && rg.dmgGroups.length === 1 && hg.includes("ทุบตอนปรากฏ") && vm.runInContext("SKILL_INTERNAL_ID", sandbox).monkey_runeGolem === 454 && SKILLS.filter(s => s.id === rg.id).length === 1, "Rune Golem (TTO1102): one real Physical card in cell 454, its rise row, its stats chip, no banner");
        const SID = vm.runInContext("SKILL_INTERNAL_ID", sandbox);
        good(mv.every((c, k) => c && c.onlyServer === "tto" && c.dataWarn === false && !hm[k].includes("sk-data-warn") && SID[c.id] === 454 && c.dmgGroups.length === 1 && hm[k].includes(c.dmgGroups[0].label) && rg.compatSkills.includes(c.id) && c.compatSkills.includes(rg.id) && mv.every(o => o === c || c.compatSkills.includes(o.id))) && mv.map(c => c.cd).join() === "1.6,7,12" && mv.every(c => c.cdWrapped === false && c.revisedArtExempt), "Rune Golem moves: Fist / Pound / Rune Quake cards (TTO only, cell 454, one row each, linked to the golem and to each other), the AI's fixed 1.6 / 7 / 12 s");
        good(gs.map(g => g.ko).join() === "30,8,20,40" && [0, 1, 2, 3].map(k => gp(gs[k])).join() === "405,240,360,510" && gp(gs[2], 101) === 361, "Rune Golem at TAL 100: rise 405, fist 240, pound 360 (floor(1.5 x 241) = 361 at TAL 101), quake 510; KO 30 / 8 / 20 / 40");
        inputs.golemDist = 3; good(gp(gs[2]) === 180, "the pound falls to x0.5 at its 3 m edge"); inputs.golemDist = 0;
        good(gp(gs[1], 30) === 127 && gp(gs[2], 30) === 190 && gp(gs[0], 30) === 215 && gp(gs[3], 30) === 271, "Rune Golem uses TTO's float32 talAdjust: at TAL 30 fist 127 (not 128), pound 190 (not 192), rise 215, quake 271");
        const sg = rg.statsTable(1, { LV: 100 }); good(sg.mhp === 4800 && sg.atk === 100 && sg.def === 200 && sg.vit === 400 && sg.agi === 50 && sg.tal === 50 && chip(hm[2], "ระยะเวลา Rune Fracture") === "8s" && chip(hg, "ระยะเวลา Stone Aegis") === "3s" && !chip(hg, "ระยะเวลา Rune Fracture") && rg.castDep2 && rg.castDep2.id === "autoInstant", "Rune Golem: HP 48 x Lv (4,800), ATK Lv, DEF 2 Lv, VIT 4 Lv, the rest Lv / 2; Stone Aegis 3 s on the golem, Rune Fracture 8 s on Rune Quake; instant only with Auto Instant");
        const gr = rg.reach(); good(gr[0].r === 6 && gr[0].z0 === 4.5 && Math.abs(gr[0].at - 1.3) < 1e-9 && gr[2].r === 3 && Math.abs(gr[2].z0 - 6.55) < 1e-9 && gr[3].r === 7 && gr[4].r === 8 && gr[4].faint && gr.every(p => p.shape === "line" || p.shape === "ring" || p.h === 4), "Rune Golem reach: the golem 4.5 m ahead, rise r 6 at 1.3 s, pound r 3 and quake r 7 ahead of it, the r 8 aura, height 4");
        for (const id of ["monkey_summonAttack", "monkey_summonDefense", "monkey_unsummon", "monkey_summonRelease", "monkey_autoInstant"]) { const c = card(id); R.runeGolem = 0; const off = heroOn("tto", c); R.runeGolem = 1; const on = heroOn("tto", c); R.runeGolem = 0;
          good(off.includes('data-dep-id="runeGolem"') && !off.includes("sk-data-warn") && !on.includes("sk-data-warn") && on.includes("โกเลม") !== off.includes("โกเลม") && c.servers.tto.compatSkills.includes(rg.id) && rg.compatSkills.includes(id) && !heroOn("og", c).includes('data-dep-id="runeGolem"'), id + ": the Rune Golem toggle on TTO only, its line while on, linked both ways"); }
        const SCM = vm.runInContext("STATUS_CLASS_MAP", sandbox), gsd = vm.runInContext("getStatusDesc", sandbox); good(SCM.solarcrown === "Buff, Magical" && SCM.sunburn === "Debuff, Magical" && SCM.bastionward === "Buff, Magical, Shield" && SCM.runefracture === "Debuff, Magical" && SCM.stoneaegis === "Buff, Magical" && gsd("runeFracture", 3, 0, "tto").includes("**24%**") && gsd("stoneAegis", 1, 0, "tto").includes("**15%**") && ["solarCrown", "sunburn", "bastionWard"].every(n => gsd(n, 2, 0, "tto")), "the five TTO Monkey statuses: classes from TTO1102 StatusData, popups (Rune Fracture +8% a level, Stone Aegis -15%)");
        delete R.jaAscension; delete R.buitenBastion; delete R.runeGolem; R.jaAscLv = 6; R.bastionBuiten = 6; Object.assign(inputs, savedIn); [st.tal.value, st.lv.value] = was; }
      // Bison's TTO Lv 100 cards, read from TTO's own client (TTO1102, 2026-11-02; bison-skill-reference.md "TTO Lv 100 skills"): no banner or red line, the code's numbers and times
      { const card = (id) => SKILLS.find(s => s.id === id), R = sandbox._depRanks, { atk, tal } = sandbox._statInputs, was = [atk.value, tal.value];
        const uf = card("bison_unchainedFury"), td = card("bison_titanDrop"), mq = card("bison_magmaQuake");
        [uf, td, mq].forEach(c => { const h = heroOn("tto", c); good(c.dataWarn === false && !h.includes("sk-data-warn") && !c.liveCheck && c.castTime === undefined && !c.soon && SKILLS.filter(s => s.id === c.id).length === 1 && !!c.tooltipNote && !!c.ttoTip && h.includes("sk-tto-tip"), c.id + ": one real TTO card from the decompile, no banner, no red line, no cast bar, a tooltip note, TTO's own tooltip text"); });
        good(!uf.cdMapStart && !td.cdMapStart && mq.cdMapStart === true && [uf.cd, td.cd, mq.cd].join() === "90,75,150", "Bison TTO cooldowns 90 / 75 / 150 s; only Magma Quake starts a mission on cooldown (TTO1102:Bison::Start@0x1B46960)");
        R.rageControl = 0; const u0 = heroOn("tto", uf); R.rageControl = 1; const u1 = heroOn("tto", uf); delete R.rageControl;
        good(u0.includes("[berserkerRush4]") && !u0.includes("[berserkerRush5]") && u1.includes("[berserkerRush5]") && u0.includes("[unchained1]") && !uf.dmg && !uf.dmgGroups && uf.duration === 12 && uf.secondaryDuration.duration === 3, "Unchained Fury: no hit, Berserker Rush 4 (5 with Rage Control) for 12 s x CHA, unchained for a flat 3 s");
        atk.value = "200"; tal.value = "100";
        heroOn("tto", td); const tdRaw = sandbox._calcRangeFor(td.dmg, td.atkCoeff), tr = td.reach();
        good(tdRaw[0] === 750 && tdRaw[1] === 750 && td.ko === "50" && td.hitCount() === 1, "Titan Drop: talAdjust(130) + 1.8 x ATK = 750 at ATK 200 / TAL 100 on TTO, KO 50, one damage hit: " + tdRaw.join("-"));
        good(tr[0].shape === "ring" && tr[0].r === 18 && tr.slice(1).map(p => p.r + "@" + p.at).join() === "8@1.5,13@1.9,18@2.3" && tr.slice(1).every(p => p.rangeMod === true && p.h === 3 && p.anchor === "target"), "Titan Drop reach: target range 18 m, circles r 8 / 13 / 18 (h 3, rangeMod) at 1.5 / 1.9 / 2.3 s");
        R.bisonHammer = 0; heroOn("tto", mq); const axe = sandbox._calcRangeFor(mq.dmgGroups[0].dmg, 0, mq.dmgGroups[0]), axeAt = mq.reach()[0].steps().at;
        good(axe[0] === 75 && mq.hitCount() === 12 && mq.dmgGroups.map(g => g.hitCount()).join() === "12,0" && axeAt.length === 12 && axeAt[0] === 1.4 && axeAt[11] === 6.9 && mq.duration() === 6, "Magma Quake axe: talAdjust(25) = 75 at TAL 100, 12 ticks 1.4 ... 6.9 s, 6 s");
        R.bisonHammer = 1; heroOn("tto", mq); const ham = sandbox._calcRangeFor(mq.dmgGroups[1].dmg, 0, mq.dmgGroups[1]), hamAt = mq.reach()[0].steps().at;
        good(ham[0] === 15 && mq.hitCount() === 10 && mq.dmgGroups.map(g => g.hitCount()).join() === "0,10" && mq.dmgGroups[1].ko === "8" && hamAt.length === 10 && hamAt[9] === 5.9 && mq.duration() === 5, "Magma Quake hammer: talAdjust(5) = 15, KO 8, 10 ticks to 5.9 s, 5 s"); delete R.bisonHammer;
        atk.value = was[0]; tal.value = was[1];
        [["bison_rageControl", "unchainedFury", uf], ["bison_berserkerRush", "unchainedFury", uf], ["bison_titanForm", "titanDrop", td]].forEach(([id, dep, c6]) => { const c = card(id);
          R[dep] = 0; const off = heroOn("tto", c); R[dep] = 1; const on = heroOn("tto", c); delete R[dep];
          good(off.includes('data-dep-id="' + dep + '"') && !off.includes("sk-data-warn") && !on.includes("sk-data-warn") && on.split(c6.name).length > off.split(c6.name).length, id + ": the " + c6.name + " toggle on TTO shows its line, no banner either way");
          good(c.servers.tto.compatSkills.includes(c6.id) && (c6.compatSkills || []).includes(id) && !(c.compatSkills || []).includes(c6.id) && !heroOn("og", c).includes('data-dep-id="' + dep + '"'), id + ": linked to " + c6.name + " on TTO only"); }); }
      // Wolf's TTO Lv 100 skills from the TTO client decompile (TTO1102, 2026-11-02; wolf-skill-reference.md "TTO Lv 100 skills"): real cards, no banner, no red line
      { const c = (id) => SKILLS.find(s => s.id === id), R = sandbox._depRanks, inputs = vm.runInContext("DMG_INPUT_VALS", sandbox), wbd = c("wolf_windBoundDomain"), bs = c("wolf_bladeSurge"), rc = c("wolf_resonanceClaw"), sw = c("wolf_secondWind");
        [wbd, bs, rc].forEach(k => { const h = heroOn("tto", k); good(k.onlyServer === "tto" && !k.soon && k.dataWarn === false && !k.liveCheck && !!k.ttoTip && !h.includes("sk-data-warn") && !h.includes("sk-soon") && h.includes("sk-tto-tip"), k.id + ": a real TTO card checked against the decompile, its TTO tooltip, no banner, no red line"); });
        good(wbd.cost.mp === 45 && wbd.cost.sp === 30 && wbd.cd === 300 && !wbd.cdMapStart && !wbd.castTime && wbd.duration === 2 && wbd.dep && wbd.dep.id === "perseverance" && wbd.secondaryDuration.duration === 6, "Wind Bound Domain: 45 MP / 30 SP, cd 300 with no start-of-map cooldown, the cleanse 2 s (Perseverance) and the 6 s domain");
        R.perseverance = 2; good(heroOn("tto", wbd).includes(">3s<"), "Perseverance 2 makes Wind Bound Domain's cleanse 3 s"); delete R.perseverance;
        const wr = wbd.reach(); good(wr[0].r === 15 && wr[0].h === 6 && wr[0].steps().at.join() === "0.8,2.8,4.8,6.8" && wr[1].steps().at.join() === "0.8,1.8,2.8,3.8,4.8,5.8", "Wind Bound Domain reach: r 15 h 6, the heals at 0.8 s then every 2 s, the enemy pulses every 1 s");
        good(/Second Wind/.test(wbd.tooltipNote) && /1\.7/.test(wbd.tooltipNote) && /1\.7/.test(bs.tooltipNote) && /\*\*3\*\*/.test(rc.tooltipNote), "tooltip notes: Wind Bound Domain (the shared cooldown, the regen on the Wolf, no KO while it stands), Blade Surge (paralysis restarted while cut), Resonance Claw (the burst's KO 3 per wave)");
        good(/ทุกครั้งที่ฟันโดน ศัตรูติด \[paralysis1\]/.test(bs.desc) && /1\.7 วินาที/.test(bs.desc) && !/ครั้งเดียวต่อเป้า/.test(bs.desc), "Blade Surge: paralysis on every landed cut, restarted when under 1.7 s is left (TTO1102:Wolf::BladeSurgeJudge@0x1F08840 never tests HashSet.Add), not once per target");
        const wbTip = sandbox.renderStatusKeywords("[windBound1]"); good(wbTip.includes("Debuff, Magical") && wbTip.includes("-25%") && sandbox.renderStatusKeywords("[bladeSurge1]").includes("Buff, State"), "windBound and bladeSurge have their popups");
        R.windBoundDomain = 0; const swOff = heroOn("tto", sw); R.windBoundDomain = 1; const swOn = heroOn("tto", sw); delete R.windBoundDomain;
        good(swOff.includes('data-dep-id="windBoundDomain"') && swOn.split(wbd.name).length > swOff.split(wbd.name).length && !swOn.includes("sk-data-warn") && sw.servers.tto.compatSkills.includes(wbd.id) && wbd.compatSkills.includes(sw.id) && !heroOn("og", sw).includes('data-dep-id="windBoundDomain"'), "Second Wind on TTO: the Wind Bound Domain toggle shows the shared cooldown, no banner, linked both ways, not on BB");
        ["wolf_doubleArt", "wolf_sublimeArt"].forEach(id => good([wbd, bs, rc].every(k => c(id).servers.tto.compatSkills.includes(k.id) && k.compatSkills.includes(id) && !(c(id).compatSkills || []).includes(k.id)) && c(id).servers.tto.desc(c(id).maxRank).includes("**Resonance Claw**"), id + ": the three Lv 100 skills join its Double Art list, on TTO only"));
        good(c("wolf_lunarEclipse").servers.tto.desc(2).includes("**Blade Surge**") && c("wolf_perseverance").servers.tto.compatSkills.includes(wbd.id), "TTO Lunar Eclipse lists Blade Surge; TTO Perseverance links Wind Bound Domain");
        const [cut, slam, strike] = bs.dmgGroups; good(bs.dmgGroups.map(g => g.hitCount).join() === "6,1,1" && bs.hitCount() === 8 && [cut, slam, strike].map(g => g.ko).join() === "1,4,15" && cut.atkCoeff === 0.4 && strike.atkCoeff === 0.9 && bs.duration === 2 && bs.cd === 90 && !bs.cdMapStart, "Blade Surge: 6 cuts (KO 1), the closing slam (KO 4), the judgment strike (KO 15); paralysis 2 s; cd 90");
        const strikeAt = (n) => { inputs.surgeLanded = n; heroOn("tto", bs); return sandbox._calcRangeFor(strike.dmg, strike.atkCoeff, strike)[0]; }, s0 = strikeAt(0), s30 = strikeAt(30);
        good(s0 === sandbox._calcRangeFor("talAdjust(60)", 0.9, strike)[0] && s30 === sandbox._calcRangeFor("talAdjust(150)", 0.9, strike)[0] && s30 > s0, "the judgment strike is 0.9 x ATK + talAdjust(60 + 3 x landed hits): " + s0 + " at 0, " + s30 + " at 30"); inputs.surgeLanded = 7;
        const br = bs.reach(); good(br[0].r === 7 && br[0].h === 4 && br[0].steps().at.join() === "0.3,0.45,0.6,0.75,0.9,1.05,1.2" && br[1].r === 8 && br[1].at === 2.1 && br[2].r === 20 && br[2].at === 2.1 && br.every(p => (p.rangeMod || []).includes("r")), "Blade Surge reach: cuts r 7 at 0.30-1.20 s, the strike r 8 and the 20 m follow-up at 2.1 s, all rangeMod");
        const [wave, burst] = rc.dmgGroups, lanesAt = (n) => { inputs.resonanceLanes = n; return [wave.hitCount(), burst.hitCount, rc.hitCount(), burst.atkCoeff(), burst.ko()].join(); };
        good(lanesAt(1) === "1,1,2,0.3,3" && lanesAt(3) === "3,1,4,0.9,9" && wave.ko === "6" && vm.runInContext("TTO_MAGIC_DMG", sandbox).has(rc.id) && rc.cdMapStart === true && rc.cd === 100, "Resonance Claw: n lane hits (KO 6) and one burst at 0.3n x ATK + talAdjust(30n), KO 3n; Magic; start-of-map cooldown");
        const rr = rc.reach(), mid = rr[0].steps(), side = rr[1].steps(); good(rr[0].w === 8 && rr[0].h === 8 && rr[0].z0 === -0.6 && mid.at[0] === 0.67 && mid[mid.length - 1].l === 36.6 && side.at[0] === 0.72 && side.at[side.length - 1] === 1.67 && side[side.length - 1].l === 36.6 && rr[1].yaw === -45 && rr[2].yaw === 45 && rr[3].at === 2.02 && !rr.some(p => p.rangeMod), "Resonance Claw reach: three 8 m lanes from 0.6 m behind, 36 m/s from 0.62 s (the side lanes 0.05 s later, full at 1.67 s), the bursts at 2.02 s, no rangeMod"); inputs.resonanceLanes = 3; }
      // the ToT C6 toggles on original cards (2026-11-02 from the excerpt comments, rewired from ToT1103 code 2026-11-03): off = the card as it was, on = the warning, the line and the numbers
      { const R = sandbox._depRanks, ko = (h) => (h.match(/sk-ko-value[^>]*>([^<]*)</) || [])[1], line = (name) => "**" + name + ":**", toggles = [["fullMoon", "FullMoon5", ["cat_moonBlade", "cat_moonStorm"]], ["venomSplash", "VenomSplash5", ["chameleon_poisonVolley", "chameleon_venomShock"]], ["apexPredator", "ApexPredator5", ["chameleon_bugSlayer", "chameleon_tailSlayer", "chameleon_elementalSlayer", "chameleon_machineSlayer", "chameleon_allBugSlayer", "chameleon_allTailSlayer", "chameleon_allElementalSlayer", "chameleon_allMachineSlayer", "chameleon_allSlain"]], ["piercingKnight", "PiercingKnight5", ["whale_wallPuncture", "whale_nAttack", "whale_sweep", "whale_javelin", "whale_peninsulaImpale", "whale_12thKingdomKnight"]], ["spiralShield", "SpiralShield5", ["whale_hardenSkin"]], ["missileBot", "MissileBot5", ["mole_missile", "mole_barrelBot_missile"]], ["paydayShot", "PaydayShot5", ["rabbit_fourShot", "rabbit_circleShot", "rabbit_shootingArray", "rabbit_tenShot", "rabbit_nAttack"]], ["miracleShot", "MiracleShot5", ["rabbit_medicalEnhancement", "rabbit_boostShot", "rabbit_heatShot", "rabbit_lifeShot"]]];
        for (const [dep, name, ids] of toggles) { const c6 = SKILLS.find(s => s.name === name); for (const id of ids) { const c = SKILLS.find(s => s.id === id);
          R[dep] = 0; const off = heroOn("tot", c); good(!off.includes("sk-data-warn") && off.includes('data-dep-id="' + dep + '"') && !off.includes(">" + name + ":<"), id + ": " + name + " off = its toggle, no warning, no line");
          R[dep] = 1; const on = heroOn("tot", c); good(!on.includes("sk-data-warn") && on.includes(name), id + ": " + name + " on = its line, no data warning");
          good(!heroOn("tto", c).includes("sk-data-warn") && !heroOn("og", c).includes('data-dep-id="' + dep + '"'), id + ": " + name + " stays on ToT"); R[dep] = 0;
          good((c.servers.tot.compatSkills || []).includes(c6.id) && (c6.compatSkills || []).includes(id) && !(c.compatSkills || []).includes(c6.id), id + " links " + name + " both ways, on ToT only"); } }
        const at = (id, dep, r) => { R[dep] = r; const h = heroOn("tot", SKILLS.find(s => s.id === id)); R[dep] = 0; return h; }, raw = (id, dep, r) => { const c = SKILLS.find(s => s.id === id); R[dep] = r; heroOn("tot", c); const v = sandbox._calcRangeFor(sandbox._getDmgText(c, 1))[0]; R[dep] = 0; return v; };
        good(ko(at("chameleon_bugSlayer", "apexPredator", 0)) === "5" && ko(at("chameleon_bugSlayer", "apexPredator", 1)) === "15" && ko(at("chameleon_allBugSlayer", "apexPredator", 1)) === "5", "ApexPredator5: Slayer KO 5 -> 15, All Slayer stays 5");
        good(ko(at("mole_missile", "missileBot", 0)) === "3" && ko(at("mole_missile", "missileBot", 1)) === "2", "MissileBot5: Missile KO 3 -> 2 (replaced, not +2)");
        const mb = raw("cat_moonBlade", "fullMoon", 0), mbOn = raw("cat_moonBlade", "fullMoon", 1); good(mb > 0 && mbOn === mb * 2, "FullMoon5 doubles Moon Blade's raw: " + mb + " -> " + mbOn);
        const mi = raw("mole_missile", "missileBot", 0), miOn = raw("mole_missile", "missileBot", 1), adm = (f, v) => vm.runInContext("afterDefMultAdjust({ afterDefMult: () => " + f + " }, " + v + ")", sandbox);
        good(mi > 0 && miOn === mi && adm(1.5, 5) === 8 && adm(1.5, 7) === 10 && adm(1.5, 6) === 9 && adm(1, 7) === 7, "MissileBot5's +50% is after DEF (raw unchanged " + mi + "), RoundToInt .5 to even: 5 -> 8, 7 -> 10");
        { const mt = SKILLS.find(s => s.id === "mole_missile").servers.tot; R.missileBot = 1; good(mt.afterDefMult() === 1.5 && !mt.dmgPostScale, "MissileBot5 on: afterDefMult 1.5, no pre-DEF scale"); R.missileBot = 0; good(mt.afterDefMult() === 1, "and 1 with it off"); }
        { const kk = SKILLS.find(s => s.id === "whale_12thKingdomKnight").servers.tot; R.piercingKnight = 1; good(kk.effectProc.fixed === true && kk.effectProc.chance(2) === 20 && kk.effectProc.chance(1) === 0, "PiercingKnight5: a flat 20% purple on 12th Kingdom Knight rank 2 only"); R.piercingKnight = 0; good(kk.effectProc.chance(2) === 0, "and none with it off");
          const kd = SKILLS.find(s => s.id === "whale_knightOfTheDeep"); good(!(kd.servers && kd.servers.tot && (kd.servers.tot.compatSkills || []).includes("tot_ex_piercingknight")), "Knight of the Deep has no PiercingKnight5 link"); }
        good(vm.runInContext("[0.4, 0.5, 1.5, 2.5, 94.4999].map(v => postScaleRound({ dmgPostScaleRound: 'round' })(v)).join()", sandbox) === "0,0,2,2,94", "dmgPostScaleRound round: .5 to even");
        const nb = SKILLS.find(s => s.id === "mole_missile"); R.missileBot = 1; good(nb.servers.tot.hitCount(4) === 5, "MissileBot5 adds one missile at rank 4"); R.missileBot = 0; good(nb.servers.tot.hitCount(4) === 4, "and none with it off");
        const vs = SKILLS.find(s => s.id === "chameleon_poisonVolley").servers.tot; good(vs.atkCoeff() === 0.5 && vs.hitCount() === 1, "VenomSplash5 off leaves Poison Volley at 0.5 ATK, 1 hit"); R.venomSplash = 1; good(vs.atkCoeff() === 1 && vs.hitCount() === 2 && vs.reach(1)[0].r === 15, "VenomSplash5 on: 1 ATK, 2 hits, radius 15"); R.venomSplash = 0;
        const fm = SKILLS.find(s => s.id === "cat_moonBlade").servers.tot; R.fullMoon = 1; good(fm.reach(1).every(p => p.r === (p.label === "ครั้งที่ 1" ? 3 : 4) * 1.625 && p.h === 3 * 1.625), "FullMoon5 scales both rings' radius and height by 1.625"); R.fullMoon = 0;
        const sw = SKILLS.find(s => s.id === "whale_sweep").servers.tot; R.wallPuncture = 4; good(sw.effectProc.chance() === 40, "Wall Puncture 4 without PiercingKnight5 is 40%"); R.piercingKnight = 1; good(sw.effectProc.chance() === 50, "with it 50%"); R.wallPuncture = 0; good(sw.effectProc.chance() === 0, "no Wall Puncture, no purple"); R.piercingKnight = 0; delete R.wallPuncture;
        toggles.forEach(t => { delete R[t[0]]; }); }
      sandbox._setServer("og"); }
  }
  // Reborn in the skill simulator and the class guide editor (user 2026-10-25; data read from 12tails-reborn.com/skills, Reborn-Mechanics-Reference.md section 9)
  { const pools = vm.runInContext("SKILL_SIM_POOLS", sandbox), PR = pools.reborn, PB = pools.bb;
    const at = (lv) => PR.normal(lv) + "/" + PR.c(lv);
    good(at(1) === "0/0" && at(50) === "49/0" && at(55) === "49/1" && at(60) === "50/2" && at(150) === "59/20" && PR.ex(150) === 0, "Reborn pools: Lv 1 0/0, 50 49/0, 55 49/1, 60 50/2, 150 59/20 (the site's own numbers), no EX");
    good(PR.c(70) + PR.normal(70) <= 80 && PB.normal(95) === 49 && PB.c(95) === 9 && PB.ex(100) === 2, "BB / ToT pools unchanged: 49 normal and 9 C at Lv 95, 2 EX at Lv 100");
    const forEach = vm.runInContext("(fn) => Object.keys(SKILL_SIM).forEach(fn)", sandbox), cellsFor = vm.runInContext("skillSimCellsFor", sandbox), validFn = vm.runInContext("skillSimValid", sandbox), trees = vm.runInContext("skillSimTrees", sandbox), pass = vm.runInContext("skillSimPassive", sandbox);
    let classes = 0, bad2 = 0;
    forEach((cls) => {
      classes++; const rb = cellsFor("reborn", cls), bb = cellsFor("og", cls);
      const ids = [451, 452, 453, 454, 461, 462, 463, 464];
      if (!ids.every((id) => rb[id] && rb[id].tree === 3 && !rb[id].ex && rb[id].bn === 8 && rb[id].lv === (id < 460 ? 95 : 105) && rb[id].req.length > 0 && SKILL_ICONS[rb[id].icon])) { console.error(`[REBORN SERVER ERROR] ${cls}: the C6 / C7 cells 451-454 / 461-464 are missing or incomplete on Reborn`); errorCount++; bad2++; }
      if (ids.some((id) => bb[id]) || trees("og", cls) !== vm.runInContext("SKILL_SIM", sandbox)[cls] || trees("reborn", cls)[3].rows.length !== 7) { console.error(`[REBORN SERVER ERROR] ${cls}: BB must not get the Reborn rows (C tree 5 rows on BB, 7 on Reborn)`); errorCount++; bad2++; }
      if (!Object.keys(bb).every((id) => rb[id] && rb[id].lv === bb[id].lv && rb[id].bn === bb[id].bn && (cls === "panda" && id === "443" ? true : rb[id].req.join() === bb[id].req.join()))) { console.error(`[REBORN SERVER ERROR] ${cls}: Reborn cells differ from BB beyond the known Panda patch`); errorCount++; bad2++; }
      if (pass("reborn", cls).length < pass("og", cls).length) { console.error(`[REBORN SERVER ERROR] ${cls}: passive list shrank on Reborn`); errorCount++; bad2++; }
    });
    n += classes - bad2;
    const rbp = cellsFor("reborn", "panda");
    good(rbp[443].req.join() === "344" && cellsFor("og", "panda")[443].req.join() === "334", "Reborn Panda Heaven Breath (443) needs 344, BB 334");
    { const rr = cellsFor("reborn", "rabbit"), br = cellsFor("og", "rabbit");   // Reborn Rabbit (2026-10-26): Mall gone, 341-344 = Truce Trading & Co. 1-4, same Lv / bn / req
      good([341, 342, 343, 344].every((id, i) => rr[id].icon === "rabbit_truceTrading&co" + (i + 1) && rr[id].name === "Truce Trading & Co. " + (i + 1) && SKILL_ICONS[rr[id].icon] && rr[id].lv === br[id].lv && rr[id].bn === br[id].bn && rr[id].req.join() === br[id].req.join()) && br[341].icon === "rabbit_mall1" && br[343].icon === "rabbit_truceTrading&co1",
        "Reborn Rabbit 341-344 must be Truce Trading & Co. 1-4 with BB's Lv / bn / req (BB keeps Mall 1-2 and Truce Trading 1-2)");
      const drawn = trees("reborn", "rabbit").find((t) => t.base === 300).rows[4], drawnBB = trees("og", "rabbit").find((t) => t.base === 300).rows[4];   // what the grid, guide editor and guide image draw
      good(drawn.every((c, i) => c[0] === "rabbit_truceTrading&co" + (i + 1) && c[1] === "Truce Trading & Co. " + (i + 1)) && drawnBB[0][0] === "rabbit_mall1" && drawnBB[1][1] === "Mall 2",
        "the Reborn Rabbit grid rows (skillSimTrees) must draw Truce Trading & Co. 1-4 in 341-344, BB keeps Mall 1-2"); }
    // a legal Lv 150 Wolf build using the new rows: fill every skill the rules allow in id order and check the result validates and spends no more than the pools
    const wolf = cellsFor("reborn", "wolf"), set = new Set(); let used = 0, usedC = 0; const order = Object.keys(wolf).map(Number).sort((a, b) => a - b);
    let grew = true; while (grew) { grew = false; for (const id of order) { if (set.has(id)) continue; const t = new Set(set); t.add(id); const isC = id >= 400; if ((isC ? usedC + 1 > PR.c(150) : used + 1 > PR.normal(150))) continue; if (validFn(wolf, 4, t, 150)) { set.add(id); isC ? usedC++ : used++; grew = true; } } }
    good(set.size > 0 && validFn(wolf, 4, set, 150) && !validFn(wolf, 4, new Set([...set, 464].filter((x) => x !== 454)), 150), "Reborn Wolf: a greedy Lv 150 build validates, and Shadow Pack (464) without Alpha Howl (454) does not");
    good(!validFn(wolf, 4, new Set([451]), 150) && !validFn(wolf, 4, set, 94) && validFn(wolf, 4, new Set(), 150), "Reborn: a C6 skill alone, or a Lv 150 build at Lv 94, is refused");
    const gc = require(path.join(__dirname, "guide_code.js")), g = { format: "12t-class-guide", version: 1, title: "t", author: "a", date: "2026-10-25", description: "", build: { server: "reborn", classKey: "wolf", level: 150, learned: [101, 102, 103] } };
    let back = null; try { back = gc.decode(gc.encode(g)); } catch (e) {}
    good(back && back.build.server === "reborn" && back.build.level === 150 && back.build.classKey === "wolf", "a guide code with server reborn and level 150 survives encode / decode (scripts/guide_code.js)");
    good(typeof vm.runInContext("skillSimPools", sandbox) === "function" && vm.runInContext("CLASS_GUIDE_SERVER_KEYS", sandbox).indexOf("reborn") === 3, "the guide code server index of reborn is 3 (page and scripts/guide_code.js)");
    good(gc.CLASS_GUIDE_SERVER_KEYS.join() === "og,tot,tto,reborn", "scripts/guide_code.js server keys must be og,tot,tto,reborn"); }
  // Rabbit Mix Shot (Reborn C6 452, user 2026-10-25): a Reborn-only card with the Eagle Eye range toggle (desc and reach), Rapid Trance (no cooldown) and
  // Medical Enhancement (both durations), linked to its five BB skills only on Reborn; Rapid Trance's cooldown / cast toggle on the ten BB skills it affects
  { const ms = SKILLS.find(s => s.id === "rabbit_mixshot"), set = (id, r) => { sandbox._depRanks[id] = r; };
    good(ms && ms.onlyServer === "reborn" && !ms.soon && ms.cost.mp === 10 && ms.cost.sp === 30 && ms.cost.spType === "red" && ms.cd === 60 && ms.cdDep && ms.cdDep.id === "rapidTrance" && ms.cdDep.kind === "replace" && ms.cdDep.replaceValue === 0, "Mix Shot: Reborn-only, MP 10, SP 30 consumed, cooldown 60 s that Rapid Trance sets to 0");
    good(ms && !/\*\*(24|32\.4)m\*\*/.test(ms.desc(1, 0) + ms.desc(1, 1)) && /ภายในระยะยิง/.test(ms.desc(1, 0)) && /Rapid Trance/.test(ms.desc(1, 0)) && !!ms.reach, "Mix Shot desc: no sizes (24 m / 32.4 m live in its reach), and the Rapid Trance line");
    let r0 = null, r1 = null; try { set("eagleEye", 0); r0 = ms.reach()[0].r; set("eagleEye", 1); r1 = ms.reach()[0].r; set("eagleEye", 0); } catch (e) {}
    good(r0 === 24 && r1 === 32.4 && ms.reachControls && ms.reachControls[0].id === "eagleEye", "Mix Shot reach: a 24 m sphere, 32.4 m with the Eagle Eye toggle in the range popup");
    const five = ["rabbit_medicalEnhancement", "rabbit_heatShot", "rabbit_boostShot", "rabbit_lifeShot", "rabbit_rapidTrance"].map(id => SKILLS.find(s => s.id === id));
    good(five.every(s => s && !(s.compatSkills || []).includes("rabbit_mixshot") && s.servers && s.servers.reborn && s.servers.reborn.compatSkills.includes("rabbit_mixshot")), "the five BB skills link Mix Shot only in servers.reborn.compatSkills");
    const rt = ["rabbit_mix", "rabbit_shake", "rabbit_miracleBlend", "rabbit_stickyGum", "rabbit_acidicField", "rabbit_healingField", "rabbit_immuneShot", "rabbit_boostShot", "rabbit_heatShot", "rabbit_lifeShot"].map(id => SKILLS.find(s => s.id === id));
    good(rt.every(s => s && s.cdDep && s.cdDep.id === "rapidTrance" && (s.castTime === undefined || (s.castDep && s.castDep.id === "rapidTrance"))), "Rapid Trance cooldown toggle on the ten skills it affects, and the cast toggle on the six with a cast bar");
    const ee = SKILLS.find(s => s.id === "rabbit_eagleEye");
    good(ee && ee.onlyServer === "reborn" && !ee.soon && ee.passive && (ee.compatSkills || []).includes("rabbit_mixshot") && !SKILLS.some(s => s.soon && /[0-9]$/.test(s.id)), "Eagle Eye is a real Reborn-only passive card linked to Mix Shot (no stub, SOON_EXTRA empty), and stub ids drop the rank digit"); }
  // Reborn C6 / C7 Rabbit (2026-10-26): Eagle Eye's RabReach rounding, the Combo / Charge Attack distance boxes, Reborn reach sizes, and Carron Gambit's post-DEF finalOut in the Final range and the Test roll
  { const ev = (s) => vm.runInContext(s, sandbox), dr = sandbox._depRanks, saved = { ...dr }, savedAtk = sandbox._statInputs.atk.value;
    const setDeps = (o) => { for (const k of Object.keys(dr)) delete dr[k]; Object.assign(dr, saved, o); };
    good(ev("[16, 21, 26, 31, 36, 20, 25, 30, 35, 40].map(rbEyeRound).join()") === "22,28,35,42,49,27,34,40,47,54", "Eagle Eye RabReach = RoundToInt(n x 1.35f), float32, .5 to even (30 -> 40)");
    good(ev("finalOutAdjust({ finalOut: () => 1.6 }, 101)") === 162 && ev("finalOutAdjust({ finalOut: () => 1.15 }, 100)") === 115 && ev("finalOutAdjust({}, 77)") === 77 && ev("finalOutAdjust({ finalOut: () => 1.6 }, 0)") === 0, "finalOut = CeilToInt((float)dmg x factor), nothing at 1 or 0 damage");
    setDeps({ eagleEye: 1, rabComboLv: 4 }); sandbox._setServer("reborn");
    good(ev("rabbitComboMaxDistance(4)") === 49 && ev("rabbitChargeMaxDistance()") === 54, "Reborn + Eagle Eye: Combo 4 reaches 49 m, Charge Attack 54 m");
    sandbox._setServer("og");
    good(ev("rabbitComboMaxDistance(4)") === 36 && ev("rabbitChargeMaxDistance()") === 40, "BB keeps 36 m / 40 m with the Eagle Eye toggle on");
    const rr = (id, o) => { setDeps(o); const sk = SKILLS.find(s => s.id === id); return sandbox._reachNormalize(sk.servers.reborn.reach, sk.maxRank || 1); };
    good(rr("rabbit_acidicField", { eagleEye: 1 })[0].r === 16.2 && rr("rabbit_acidicField", {})[0].r === 12 && rr("rabbit_tenShot", { eagleEye: 1 }).every(p => p.r === 32.4) && rr("rabbit_gilShot", { eagleEye: 1, rabComboLv: 4 })[0].l === 49 && rr("rabbit_statScan", { eagleEye: 1 })[0].r === 54 && rr("rabbit_bounce", { eagleEye: 1, skyfallSniper: 1 })[0].r === 10.8, "Reborn reach goldens: Acidic Field 16.2 m, Ten Shot 32.4 m, Gil Shot 49 m at Combo 4, the 54 m lock, Bounce landing 10.8 m with Skyfall Sniper");
    for (const sk of SKILLS.filter(s => s.class === "Rabbit" && s.servers && s.servers.reborn && s.servers.reborn.reach)) for (const e of [0, 1]) { let ps = []; try { ps = rr(sk.id, { eagleEye: e, skyfallSniper: e, fieldPharmacy: e, rabComboLv: 4 }); } catch (x) { ps = null; } good(Array.isArray(ps) && ps.every(p => p.src && ["r", "w", "w2", "l", "h"].every(k => p[k] === undefined || p[k] === "inf" || p[k] > 0)), sk.id + " Reborn reach (Eagle Eye " + e + "): positive sizes and a src"); }
    sandbox._setServer("reborn"); sandbox._statInputs.atk.value = "300";
    for (const id of ["rabbit_maimShot", "rabbit_tenShot", "rabbit_thousandShot", "rabbit_bulletRain", "rabbit_bounce"]) { const sk = SKILLS.find(s => s.id === id), r = sk.maxRank || 1, fin = {};
      for (const h of [0, 3]) { setDeps({ carronGambit: h, fromTheAbove: 1, skyfallSniper: 1 }); sandbox._skillRanks[id] = r; sandbox._calcRangeFor = undefined; sandbox._selectSkill(sk); const act = sandbox._activeSimSkill();
        fin[h] = sandbox._finalRangeForRange(sandbox._calcRangeFor(sandbox._getDmgText(act, r))); let lo = Infinity, hi = -Infinity; for (let i = 0; i < 300; i++) { const x = sandbox._rollOneHit(act, r); lo = Math.min(lo, x); hi = Math.max(hi, x); }
        good(lo >= fin[h][0] && hi <= fin[h][1], id + " Reborn, " + h + " heads: Test " + lo + "-" + hi + " inside the Final range " + fin[h].join("-")); }
      good(fin[3][1] > fin[0][1], id + ": 3 Carron Gambit heads raise the Final range (" + fin[0][1] + " -> " + fin[3][1] + ")"); }
    setDeps({}); sandbox._statInputs.atk.value = savedAtk; sandbox._setServer("og"); }
  // a Reborn desc is the card's base desc plus the change (bible-desc-writing): it must share most of its words with that base desc. Catches an override
  // that a patch put on the wrong card (user 2026-10-25: Mimic's Reborn text showed on Dark Intention, War Capital's on Monkey nAttack). Full reworks opt out with rebornRework:true.
  { const words = (s) => new Set(String(s || "").replace(/<[^>]+>|[*_^\[\]()]/g, " ").split(/\s+/).filter((w) => w.length > 1));
    const at = (d, r) => { try { return typeof d === "function" ? d(r, 0) : d; } catch (e) { return ""; } };
    const bad = SKILLS.filter((s) => s.servers && s.servers.reborn && s.servers.reborn.desc && s.desc && !s.servers.reborn.rebornRework && !s.onlyServer).filter((s) => {
      const a = words(at(s.desc, 1)), b = words(at(s.servers.reborn.desc, 1)); if (!a.size) return false;
      let shared = 0; a.forEach((w) => { if (b.has(w)) shared++; }); return shared / a.size < 0.5; }).map((s) => s.id);
    good(!bad.length, "Reborn desc shares less than half its words with the card's own base desc (an override on the wrong card?) on: " + bad.join(", ")); }
  // every Reborn desc renders at every rank and desc dep rank (user 2026-10-26): descSwap throws when the base wording it edits has moved, and the
  // other desc loops skip a desc that throws, so a missed swap would show the BB text on Reborn without an error.
  { const thrown = [];
    sandbox._setServer("reborn");
    SKILLS.filter((s) => s.servers && s.servers.reborn && typeof s.servers.reborn.desc === "function").forEach((s) => {
      const maxDr = s.descDep && s.descDep.maxRank !== undefined ? s.descDep.maxRank : 1;
      for (let r = 1; r <= Math.max(1, s.maxRank || 1, s.servers.reborn.maxRank || 1); r++) for (let dr = 0; dr <= maxDr; dr++) {   // a Reborn maxRank (Truce Trading 4) is rendered too
        try { s.servers.reborn.desc(r, dr); } catch (e) { thrown.push(s.id + " rank " + r + " dep " + dr + ": " + e.message); return; }
      }
    });
    sandbox._setServer("og");
    if (thrown.length) { console.error("[REBORN DESC ERROR] a Reborn desc throws (descSwap found no base text?): " + thrown.join("; ")); errorCount++; } else n++; }
  // the Reborn engine rules (user 2026-10-26; Reborn-Mechanics-Reference.md §2.1, §2.2, §2.4), worked by hand, on probe cards so the result does not
  // depend on which cards carry Reborn data: ItemChance = (130n + 99) / 100 in integers (18 -> 24, 10 -> 13, not the float 14; 21 -> 28); on a card with
  // Reborn data a player's TAL 600 gives 100 x (1 + 0.02 x 600) = 1300, CHA 600 100 x (1 + 0.015 x 600) = 1000, INT 640 a cast of 30 - 640/32 = 10;
  // a summon's own TAL, a card without Reborn data and BB stay at the 512 cap (1124, 868, 14); the belt adds 3 on Reborn only; a gear chance reads no LCK.
  { const R = (code) => vm.runInContext(code, sandbox);
    good(R("itemChance(18) === 24 && itemChance(10) === 13 && itemChance(21) === 28 && itemChance(0) === 0 && itemChance(90) === 100"), "itemChance: 18 -> 24, 10 -> 13, 21 -> 28, 0 -> 0, at most 100");
    const run = (srv) => { sandbox._setServer(srv); return R(`(() => {
      const cat = SKILLS.find((s) => s.id === "cat_nAttack"), phx = SKILLS.find((s) => s.ownStatsPhoenix);
      const pl = Object.assign({}, cat, { servers: { reborn: { cd: 1 } } }), sm = Object.assign({}, phx, { servers: { reborn: { cd: 1 } } }), bb = Object.assign({}, cat, { servers: {} });
      const out = [];
      statCapCard = pl; out.push(talAdjustAtRoll(100, 600, 0), chaAdjustAtRoll(100, 600, 0), magAdjustAtRoll(30, 640, 0), talAdjustAtRoll(100, 600, 0, false));
      _depRanks.rbCritBelt = 1; out.push(rbBelt()); _depRanks.rbCritBelt = 0;
      statCapCard = sm; out.push(talAdjustAtRoll(100, 600, 0), talAdjustAtRoll(100, 600, 0, false));
      statCapCard = bb; out.push(talAdjustAtRoll(100, 600, 0), chaAdjustAtRoll(100, 600, 0));
      out.push(critChance(18, 0, pl), critChance(18, 0, bb) === lckAdjustChance(18, 0), procChance({ itemChance: true }, 18, 200, pl), procChance({ itemChance: true }, 18, 200, bb) === lckAdjustChance(18, 200));
      out.push(lckProcLive({ itemChance: true, chance: 18 }, pl), lckProcLive({ itemChance: true, chance: 18 }, bb));
      statCapCard = null; return out.join(); })()`); };
    const rb = run("reborn"), og = run("og"); sandbox._setServer("og");
    good(rb === "1300,1000,10,1300,3,1124,1300,1124,868,24,true,24,true,false,true", "Reborn engine rules on a Reborn card (TAL / CHA / INT uncapped, belt +3, summon TAL 1124, gear crit 24% with no LCK): got " + rb);
    good(og.split(",").slice(0, 3).join() === "1124,868,14" && og.split(",")[4] === "0" && og.split(",")[9] === String(vm.runInContext("lckAdjustChance(18, 0)", sandbox)), "BB keeps the 512 caps, no belt and lckAdjust for gear crit: got " + og); }
  console.log(`Verified ${n} Reborn server infrastructure checks.`);
}
// liveCheck (GEMINI.md §2): a card value that follows the code but awaits an in-game check renders as the last line of
// the description box ("⚠ ยังไม่ยืนยันในเกม: ...").
{
  let checkedLive = 0;
  for (const sk of SKILLS.filter(s => s.liveCheck)) {
    sandbox._skillRanks[sk.id] = sk.maxRank || 1; sandbox._selectSkill(sk);
    if (!sandbox._getRenderedHeroHtml().includes('<span class="sk-live-check">⚠ ยังไม่ยืนยันในเกม: ')) { console.error(`[LIVE CHECK ERROR] ${sk.id}: liveCheck set but no marker rendered`); errorCount++; }
    else checkedLive++;
  }
  console.log(`Verified ${checkedLive} liveCheck markers.`);
}

// durAdjust:"tal" (Stun Mine on BB, Mole_stunMine.cs:60): the duration chip runs talAdjust with the player's TAL,
// ignores CHA, wears the TAL colour (.sk-stat-dur-tal) and makes TAL (not CHA) glow.
{
  let ok = 0;
  const fail = (m) => { console.error(`[DUR ADJUST ERROR] ${m}`); errorCount++; };
  for (const sk of SKILLS.filter(s => s.durAdjust === "tal")) {
    const chaEl = sandbox._root.querySelector('[data-role="cha"]');
    const saved = [sandbox._statInputs.tal.value, chaEl.value];
    const durText = () => { const h = sandbox._getRenderedHeroHtml(); const i = h.indexOf('class="sk-stat sk-stat-dur'); return i < 0 ? "" : h.slice(i, i + 2000); };
    sandbox._skillRanks[sk.id] = sk.maxRank || 1;
    sandbox._statInputs.tal.value = "0"; chaEl.value = "0"; sandbox._selectSkill(sk); const a = durText();
    sandbox._statInputs.tal.value = "200"; sandbox._selectSkill(sk); const b = durText();
    chaEl.value = "200"; sandbox._selectSkill(sk); const c = durText();
    [sandbox._statInputs.tal.value, chaEl.value] = saved;
    if (!a.includes("sk-stat-dur-tal")) fail(`${sk.id}: duration chip lacks the TAL class`);
    else if (a === b) fail(`${sk.id}: duration does not change with TAL`);
    else if (b !== c) fail(`${sk.id}: duration changes with CHA`);
    else if (!sandbox._getUsedPlayerStatKeys || ![...sandbox._getUsedPlayerStatKeys(sk)].includes("tal") || [...sandbox._getUsedPlayerStatKeys(sk)].includes("cha")) fail(`${sk.id}: stat glow should be TAL, not CHA`);
    else ok++;
  }
  console.log(`Verified ${ok} talAdjust duration chips.`);
}

// Special Pet Info (spec docs/superpowers/specs/2026-10-18-special-pet-info-design.md): PET_INFO against values
// transcribed from 12Tails-Mechanics-Reference.md §4.9, the renderers for every pet / level / LCK, and the tool wiring.
{
  const pf = (m) => { console.error(`[PET INFO ERROR] ${m}`); errorCount++; };
  try {
    const run = (code) => vm.runInContext(code, sandbox);
    const P = run("PET_INFO"), find = run("petInfoFind"), perMin = run("petInfoPerMin"), count = run("petInfoCount");
    const E = id => { const r = find(id); if (!r) pf(`no entry ${id}`); return r ? r.entry : null; };
    const roles = ["atk", "buff", "react", "res"].map(r => P.filter(p => p.role === r).length).join("/");
    if (roles !== "10/8/3/14") pf(`group sizes ${roles}, expected 10/8/3/14`);
    if (count() !== 40) pf(`count ${count()}, expected 40`);
    const FIX = [ // [id, N, every, dmg of target 1, radius, ko]
      ["p_lmc", 1, 6, 35, 1], ["p_lmc", 9, 6, 67, 5], ["p_lmn", 9, 3, 47, 5], ["p_lmo", 1, 9, 9, 4], ["p_lmo", 9, 9, 33, 12],
      ["p_msb", 1, 20, 14, 12], ["p_msb", 9, 12, 30, 12], ["p_mcb", 9, 12, 56, 8, 2], ["p_mab", 9, 12, 60, 24, 5],
      ["p_mrb", 1, 60, 60, 6], ["p_mrb", 9, 60, 220, 6], ["p_mmb", 1, 20, 5, 6, 5], ["p_mmb", 9, 12, 13, 6, 13],
      ["p_mgb", 1, 20, 20, 18, 2], ["p_mgb", 9, 12, 52, 18, 2], ["p_mnb", 1, 59, 20, 9], ["p_mnb", 9, 51, 60, 9],
    ];
    for (const [id, N, ev, d, r, ko] of FIX) {
      const e = E(id); if (!e) continue;
      if (e.every(N) !== ev) pf(`${id} N${N} every ${e.every(N)} != ${ev}`);
      if (e.hit.dmg(N, 1) !== d) pf(`${id} N${N} dmg ${e.hit.dmg(N, 1)} != ${d}`);
      const rr = e.area.blast || e.area.r(N); if (rr !== r) pf(`${id} N${N} radius ${rr} != ${r}`);
      if (ko !== undefined && (e.hit.ko ? e.hit.ko(N) : 0) !== ko) pf(`${id} N${N} ko != ${ko}`);
    }
    if (E("p_mgb") && E("p_mgb").hit.dmg(9, 4) !== 64) pf("MiniGolden 4th target at N9 != 64");
    // damage in 3,000 frames (2026-11-08: the pet timer counts frames); Mad Peppon's 3 s is 151 frames, so 47 x 3000 / 151 = 934
    if (perMin(E("p_mnb"), 9, 1) !== 282 || perMin(E("p_mgb"), 9, 5) !== 1160 || perMin(E("p_lmn"), 9, 1) !== 934) pf("per-3,000-frame values (expected 282 / 1160 / 934)");
    // Frames, not seconds (12Tails-Mechanics-Reference.md §4.9): timer += float32 0.02f per drawn frame, fires at >= T.
    const frames = run("petInfoFrames");
    for (const [T, n] of [[3, 151], [6, 301], [9, 450], [12, 600], [15, 750], [45, 2250], [60, 3000], [120, 6001]]) if (frames(T) !== n) pf(`petInfoFrames(${T}) = ${frames(T)}, expected ${n} (float32 0.02f steps)`);
    for (const p of P) if (p.every) for (const N of [1, 9]) {
      const want = frames(p.every(N)).toLocaleString("en-US") + " เฟรม";
      if (!p.desc(N, 156).includes(want)) pf(`${p.id} N${N}: desc does not give the interval as ${want}`);
    }
    for (const id of ["p_sab", "p_skm"]) { const e = E(id); if (e && !/ทุก \*\*\d[\d,]* เฟรม\*\*|อย่างน้อย \*\*\d[\d,]* เฟรม\*\*/.test(e.desc(9, 156) + (typeof e.code === "function" ? e.code(9) : e.code || ""))) pf(`${id}: its pet-timer gap is not given in frames`); }
    const CH = { 0: { res3: [4, 12], res5: [6, 14], anubi: [5, 13], karazo: 30, pirate: 4 }, 156: { res3: [9, 25], res5: [14, 29], anubi: [10, 26], karazo: 52, pirate: 9 } };
    for (const L of [0, 156]) {
      const c = CH[L];
      [[1, 0], [9, 1]].forEach(([N, i]) => {
        if (E("p_lcr").chance(N, L) !== c.res3[i]) pf(`L. Carron N${N} L${L}: ${E("p_lcr").chance(N, L)} != ${c.res3[i]}`);
        if (E("p_ldk").chance(N, L) !== c.res5[i]) pf(`L. Dead Pumpkon N${N} L${L}: ${E("p_ldk").chance(N, L)} != ${c.res5[i]}`);
        if (E("p_sab").chance(N, L) !== c.anubi[i]) pf(`S. Anubi N${N} L${L}: ${E("p_sab").chance(N, L)} != ${c.anubi[i]}`);
      });
      if (E("p_skz").chance(1, L) !== c.karazo) pf(`S. Karazo L${L}`);
      if (E("p_spf").chance(9, L) !== c.pirate) pf(`S. PirateFish L${L}`);
    }
    const B = (id, N, ev) => { const e = E(id); if (e && e.every(N) !== ev) pf(`${id} N${N} every ${e.every(N)} != ${ev}`); };
    B("p_lcs", 1, 30); B("p_lcs", 9, 14); B("p_skm", 1, 15); B("p_sfb", 9, 60); B("p_sim", 9, 45); B("p_sam", 9, 120); B("p_skr", 1, 43); B("p_skr", 9, 27); B("p_all1", 1, 60);
    const ky = find("p_sky"); if (!ky || ky.entry.id !== "p_skr" || ky.vi !== 2) pf("variant id p_sky does not open the kite family on index 2");
    if (E("p_lcp") && !E("p_lcp").flags.dead) pf("L. Carron (P) must be flagged dead");
    const GI = run("GEAR_ICONS");
    for (const p of P) for (const id of (p.vars ? p.vars.map(v => v.id) : [p.id])) if (!GI[id]) pf(`no icon for ${id}`);
    const SCM = run("STATUS_CLASS_MAP"), SDM = run("STATUS_DESC_MAP");
    for (const s of ["wash", "float"]) if (!SCM[s] || !SDM[s]) pf(`no status popup for ${s}`);
    if (SCM.wash !== "Magical" || SCM.float !== "Buff, Magical") pf("wash / float classification (StatusData.cs:5681, :5885, :6944)");
    console.log(`Verified Special Pet Info data: ${P.length} roster entries, ${count()} pets.`);
    // Renderers: every pet at levels 1 / 5 / 9 and LCK 0 / 156 / 999 renders with no raw markup, NaN or banned wording.
    const st = run("petInfoState"), det = run("petInfoDetailHtml"), ros = run("petInfoRosterHtml");
    // A rendered status is <span class="sk-status">[name]<popup …></span>: the brackets stay on screen, and the popup holds other
    // statuses' texts (e.g. drunken's own "lckAdjust(5×เลเวล)%"), so judge this tool's own text with whole status spans removed.
    const stripStatus = (html) => {
      let out = "", i = 0;
      for (;;) {
        const s = html.indexOf('<span class="sk-status"', i); if (s < 0) return out + html.slice(i);
        out += html.slice(i, s) + "[status]"; let d = 0, j = s;
        for (;;) { const o = html.indexOf("<span", j), c = html.indexOf("</span>", j); if (c < 0) return out; if (o >= 0 && o < c) { d++; j = o + 5; } else { d--; j = c + 7; if (!d) break; } }
        i = j;
      }
    };
    let renders = 0;
    for (const p of P) for (const N of [1, 5, 9]) for (const L of [0, 156, 999]) {
      const vi = {}; if (p.vars) vi[p.id] = p.vars.length - 1;
      const raw = det({ sel: p.id, vi, N, L }); renders++;
      if ((raw.match(/class="sk-status"/g) || []).length < (p.desc(N, L).match(/\[[a-zA-Z]+\d*\]/g) || []).length) pf(`${p.id} a [status] in its text did not render as a status`);
      const h = stripStatus(raw).replace(/\[status\]/g, "").replace(/data:[^"']*/g, "");   // pictures' base64 can spell "NaN" or "__" by chance (the 128 px Pumpkin icon, 2026-10-26)
      if (/NaN|undefined|\*\*|\^\^|__|\[[a-zA-Z]+\d*\]/.test(h)) pf(`${p.id} N${N} L${L} has raw markup or NaN: ${(h.match(/NaN|undefined|\*\*|\^\^|__|\[[a-zA-Z]+\d*\]/) || [])[0]}`);
      if (/ดาเมจตรง|\d\s*วิ(?!นาที)|lckAdjust|chaAdjust|talAdjust/.test(h)) pf(`${p.id} wording: ${(h.match(/ดาเมจตรง|\d\s*วิ(?!นาที)|lckAdjust|chaAdjust|talAdjust/) || [])[0]}`);
      if ((p.flags.noLv || p.flags.lvUnused) && /data-pet-lv=/.test(h)) pf(`${p.id} shows level pills although its level does nothing`);
      if (!(p.flags.noLv || p.flags.lvUnused) && !/data-pet-lv="9"/.test(h)) pf(`${p.id} has no level pills`);
      if (p.flags.lck && !/data-pet-lck/.test(h)) pf(`${p.id} uses LCK but has no LCK box`);
      if (p.code && !/pi-gvc is-diff/.test(h)) pf(`${p.id} tooltip difference not shown`);
      if (p.every && (!/<small>เฟรม<\/small>/.test(h) || !/เฟรมแรก/.test(h) || /<small>วินาที<\/small>|วินาทีแรก/.test(h))) pf(`${p.id} N${N}: the interval tile / timeline is not in frames`);
      if (p.vars && (h.match(/data-pet-var=/g) || []).length !== p.vars.length) pf(`${p.id} variant buttons`);
    }
    const s1 = st({ sel: "p_sky", N: "x", L: -5 }); if (s1.sel !== "p_skr" || s1.vi.p_skr !== 2 || s1.N !== 9 || s1.L !== 0) pf(`petInfoState variant / clamp: ${JSON.stringify(s1)}`);
    const s2 = st({ sel: "nope", N: 12, L: 4000 }); if (s2.sel !== P[0].id || s2.N !== 9 || s2.L !== 999) pf(`petInfoState fallback: ${JSON.stringify(s2)}`);
    const s3 = st(null); if (s3.sel !== P[0].id || s3.N !== 9 || s3.L !== 156) pf(`petInfoState defaults: ${JSON.stringify(s3)}`);
    const s4 = st({ sel: "p_skr", vi: { p_skr: 7, p_lcs: "a" }, N: 4.6, L: "200" }); if (s4.vi.p_skr !== undefined || s4.vi.p_lcs !== undefined || s4.N !== 5 || s4.L !== 200) pf(`petInfoState cleaning: ${JSON.stringify(s4)}`);
    const rh = ros(st({})); if ((rh.match(/data-pet-sel=/g) || []).length !== P.length) pf("roster rows");
    if (!/pi-it is-on[^>]*data-pet-sel="p_lmc"/.test(rh)) pf("roster marks the selected pet");
    // Token spacing (bible-desc-writing): a **…** / __…__ / ^^…^^ token never touches a letter or digit.
    const touch = /[\p{L}\p{N}\p{M}]/u;
    for (const p of P) for (const N of [1, 9]) for (const t of [p.desc(N, 156), typeof p.code === "function" ? p.code(N) : p.code || ""]) {
      for (const m of t.matchAll(/(\*\*|__|\^\^)(.+?)\1/g)) {
        const before = t[m.index - 1] || "", after = t[m.index + m[0].length] || "";
        if (touch.test(before) || touch.test(after)) pf(`${p.id} token spacing: …${t.slice(Math.max(0, m.index - 6), m.index + m[0].length + 6)}…`);
      }
    }
    console.log(`Verified Special Pet Info renderers: ${renders} detail renders.`);
    // Tool wiring: TOOLS entry, launcher art, mount with storage blocked or stale, deep links, a click and an LCK change.
    const tool = run("TOOLS").find(t => t.id === "pet-info");
    if (!tool) pf("no TOOLS entry pet-info");
    else {
      if (tool.title !== "Special Pet Info" || tool.category !== "Reference") pf("pet-info title / category");
      const f = tool.fact && tool.fact(); if (!f || f[0] !== 40 || f[1] !== "ตัว") pf(`pet-info fact ${JSON.stringify(f)}`);
      const art = tool.art || []; if (art.length !== 5 || !art.every(k => /^gear:/.test(k) && GI[k.slice(5)])) pf(`pet-info art ${JSON.stringify(art)}`);
    }
    const mkRoot = () => { const reg = new Map(), r = makeEl(); r.l = {}; r.addEventListener = (t, fn) => { r.l[t] = fn; };
      r.querySelector = sel => { if (!reg.has(sel)) reg.set(sel, makeEl()); return reg.get(sel); }; return r; };
    const mount = run("mountPetInfo");
    sandbox.location.hash = "#pet-info/p_sky";
    const r1 = mkRoot(); mount(r1);   // the sandbox has no localStorage: reading it throws, the mount must not
    if (!r1._petInfo || !/S\. Ninja Kite \(y\)/.test(r1.querySelector(".pi-detail").innerHTML)) pf("deep link #pet-info/p_sky did not open the yellow kite");
    if (!r1._petInfo.openById("p_mgb") || !/MiniGolden/.test(r1.querySelector(".pi-detail").innerHTML)) pf("openById p_mgb");
    if (r1._petInfo.openById("nope") !== false) pf("openById of an unknown id must return false");
    const click = (r, attrs) => r.l.click({ target: { closest: () => ({ dataset: attrs }) } });
    click(r1, { petSel: "p_lcr" }); click(r1, { petLv: "1" });
    if (!/class="pi-n is-on" data-pet-lv="1"/.test(r1.querySelector(".pi-detail").innerHTML)) pf("level click");
    r1.l.change({ target: { matches: s => s === "[data-pet-lck]", value: "" } });
    if (!/value="156"/.test(r1.querySelector(".pi-detail").innerHTML)) pf("a blank LCK box does not fall back to 156");
    sandbox.localStorage = { getItem: () => '{"sel":"zzz","N":"q","L":"x","vi":{"p_skr":9}}', setItem: () => {} };
    sandbox.location.hash = "#pet-info";
    const r2 = mkRoot(); mount(r2);
    if (!/L\. Mad Carron/.test(r2.querySelector(".pi-detail").innerHTML)) pf("stale stored state does not fall back to the first pet");
    delete sandbox.localStorage; sandbox.location.hash = "skill-details";
    // Final review (2026-10-18): the server looks' "raised" recipe must not repaint a selected control (it outranks .is-on).
    const raised = (html.match(/raised: \[([^\]]*)\]/) || ["", ""])[1].match(/"\.pi-[^"]*"/g) || [];
    for (const s of raised) if (!/:not\(\.is-on\)/.test(s)) pf(`THEME_SURFACES raised ${s} must exclude :not(.is-on)`);
    // Keyboard focus survives a re-render: the control that was focused is focused again.
    const r3 = mkRoot(); mount(r3); const d3 = r3.querySelector(".pi-detail"); let focused = null;
    d3.querySelector = sel => ({ focus: () => { focused = sel; } });
    r3.contains = () => true;
    sandbox.document.activeElement = { dataset: { petLv: "3" }, closest: s => (s === ".pi-detail" ? d3 : null) };
    click(r3, { petLv: "3" });
    if (focused !== '[data-pet-lv="3"]') pf(`focus not restored after a level click (${focused})`);
    delete sandbox.document.activeElement;
    // Copy (final review): one clear footer sentence; anti-status tiles say "ติด <status>".
    const lcr = det({ sel: "p_lcr", vi: {}, N: 9, L: 156 });
    if (!/เอฟเฟกต์ที่ทำงานตามเวลา มีผลเฉพาะในภารกิจและ PvP/.test(lcr) || /ติด sleep/.test(lcr) === false) pf("footer / anti-status tile copy");
  } catch (e) { pf(`section threw: ${e.message}`); }
}

// Monster stats page (MONSTER_STATS, decoded from 12TailsOnline_Data): renders one table row per entry, every row is
// within the decoder's sane ranges, and First Whale still equals the hand-verified enemy preset.
{
  const fail = (m) => { console.error(`[MONSTER STATS ERROR] ${m}`); errorCount++; };
  const M = sandbox._monsterStats;
  if (!Array.isArray(M) || M.length < 300) fail(`expected 300+ rows, got ${M && M.length}`);
  else {
    M.forEach((r, i) => { if (r.length !== 22 || (r[20] !== null && !(r[20] >= 0)) || (r[21] !== null && !(r[21] > 0)) || r[3] < 0 || r[3] > 999 || r[2] < 0 || r[2] > 6 || r.slice(4, 17).some(v => !Number.isInteger(v) || v < 0 || v > 500000)) fail(`row ${i} (${r[0]}) out of range`); });
    // Collider size (RippedAssets prefabs, 2026-10-07): spot values.
    for (const [t, h, rad] of [["LionBug_y", 2, 1], ["GoldenKingBug", 4, 2], ["Fay", 4, 0.9], ["NinjaBug_b", 1, 0.3]]) { const r = M.find(x => x[1] === t); if (!r || r[20] !== h || r[21] !== rad) fail(`${t} collider should be h${h} r${rad}, got ${r && r[20]} / ${r && r[21]}`); }
    const fw = M.find(r => r[1] === "FirstWhale"), p = sandbox._enemyPresets.find(e => e.id === "firstwhale");
    if (!fw || !p || [fw[8], fw[9], fw[10], fw[11], fw[12], fw[13], fw[14], fw[15]].join() !== [p.atk, p.def, p.agi, p.vit, p.int, p.cha, p.tal, p.lck].join()) fail("First Whale row does not match the verified preset");
    const reg = {}; const root = makeSmartRoot(); root.querySelector = (sel) => reg[sel] || (reg[sel] = Object.assign(makeEl(), { value: "" }));
    try { sandbox._mountMonsterStats(root); const n = (reg['[data-role="body"]'].innerHTML.match(/<tr>/g) || []).length; if (n !== M.length) fail(`page rendered ${n} of ${M.length} rows`); }
    catch (e) { fail("page threw: " + e.message); }
  }
  console.log(`Verified monster stats page (${M ? M.length : 0} rows).`);
}

// tooltipNote (GEMINI.md §2): every Thai-tooltip mismatch lives in the card's tooltipNote and renders as the styled
// "ⓘ คำอธิบายในเกมไม่ตรงกับโค้ด: ..." line (at least one rank); a red __…คำอธิบายในเกม…__ line inside a desc is not allowed.
{
  let checkedTip = 0;
  const INLINE = /__[^_]*(คำอธิบายในเกม|คำอธิบายภาษา|tooltip|Tooltip|ในเกมระบุ|ในเกมบอก)[^_]*__/;
  for (const sk of SKILLS) {
    const variants = [sk, ...Object.values(sk.servers || {})];
    for (let r = 1; r <= (sk.maxRank || 1); r++) for (const v of variants) {
      let d = ""; try { d = typeof v.desc === "function" ? String(v.desc(r, null) || "") : String(v.desc || ""); } catch (e) {}
      if (INLINE.test(d)) { console.error(`[TOOLTIP NOTE ERROR] ${sk.id} rank ${r}: tooltip mismatch written inline in desc; move it to tooltipNote`); errorCount++; r = 99; break; }
    }
    if (!sk.tooltipNote) continue;
    let shown = false;
    for (let r = 1; r <= (sk.maxRank || 1) && !shown; r++) {
      sandbox._skillRanks[sk.id] = r; sandbox._selectSkill(sk);
      shown = sandbox._getRenderedHeroHtml().includes('<span class="sk-tooltip-note"><b>ⓘ คำอธิบายในเกมไม่ตรงกับโค้ด:</b> ');
    }
    if (!shown) { console.error(`[TOOLTIP NOTE ERROR] ${sk.id}: tooltipNote set but no styled line rendered at any rank`); errorCount++; }
    else checkedTip++;
  }
  console.log(`Verified ${checkedTip} tooltipNote lines (and no inline tooltip lines in any desc).`);
}
// 3s. Stat chip target value (2026-10-08, bible-skill-page-ui "Target value on a stat chip"): the sandbox has no real DOM, so the
// editor itself is not run here. This guards what it stands on: (1) the file's line endings (a stray \r\r\n or a lone LF in a CRLF
// file makes git store the whole 15 MB file as changed), (2) the pieces of the source the feature needs, (3) the chip markup it
// reads (every Cooldown / Cast Time / Duration / chance chip keeps a .sk-stat-value), (4) the formula directions its binary
// search relies on (Bat Doom's inverted contested duration is the one that runs the other way).
let checkedChipTarget = 0;
{
  const check = (label, ok, got) => { checkedChipTarget++; if (!ok) { console.error(`[CHIP TARGET ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); errorCount++; } };
  // (1) line endings
  const crlf = (html.match(/\r\n/g) || []).length, loneLf = (html.match(/(?<!\r)\n/g) || []).length, loneCr = (html.match(/\r(?!\n)/g) || []).length;
  check("index.html has no lone CR (a '\\r\\r\\n' left by a scripted edit)", loneCr === 0, loneCr);
  check("index.html is not mixed CRLF / LF", crlf === 0 || loneLf === 0, `${crlf} CRLF, ${loneLf} lone LF`);
  // (2) source pieces
  check("renderHeroNow calls setupStatTarget()", /setupStatTooltipInteractions\(\);\s*setupStatTarget\(\);/.test(html));
  check("TARGET_STAT maps AGI / INT / CHA / TAL / LCK", /const TARGET_STAT = \{ agi: agiEl, int: intEl, cha: chaEl, tal: talEl, lck: lckEl \}/.test(html));
  check("AGI has no cap in the target search", /const TARGET_HI = \{ agi: 1000000,/.test(html));
  check("the chip direction is measured (Doom is inverted)", html.includes("info.dec = a > b"));
  const ap = html.slice(html.indexOf("function applyTarget("), html.indexOf("function openTargetEdit("));
  check("applyTarget pushes an undo step before it writes the stat", ap.includes("presetPushUndo()") && ap.indexOf("presetPushUndo()") < ap.indexOf("el.value = r.stat"));
  check("applyTarget clamps to the reachable range and says so", ap.includes("Math.min(Math.max(wanted, lo), hi)") && ap.includes("เกินที่ทำได้"));
  check("the probability tooltip is hover only (no click-to-pin)", !html.includes('wrap.classList.toggle("pinned"'));
  const hov = (html.match(/\.sk-target-chip:hover[^{]*\{[^}]*\}/g) || []).join(" ");
  check("chip hover only glows the number (no transform: the stat tooltips are position:fixed)", hov.includes("text-shadow") && !/transform|background|box-shadow/.test(hov), hov.slice(0, 80));
  // (3) chip markup the editor reads
  const CHIP = /<div class="sk-stat sk-stat-(?:cd|cd-secondary|cast|dur|dur2|lck\d?)\b/g;
  let chips = 0;
  for (const sk of SKILLS) {
    sandbox._skillRanks[sk.id] = sk.maxRank || 1; sandbox._selectSkill(sk);
    const h = sandbox._getRenderedHeroHtml();
    const starts = [...h.matchAll(CHIP)].map(m => m.index);
    starts.forEach((at, i) => {
      const next = h.indexOf('<div class="sk-stat ', at + 10);
      const chunk = h.slice(at, next < 0 ? h.length : next);
      chips++;
      if (!chunk.includes('class="sk-stat-value')) check(`${sk.id}: a ${chunk.slice(10, 40)} chip has no .sk-stat-value for the editor to swap`, false);
    });
  }
  check("the cards render at least 300 editable chips", chips >= 300, chips);
  // (4) formula directions
  const mono = (fn, from, to, step, dir) => { let prev = fn(from); for (let x = from + step; x <= to; x += step) { const v = fn(x); if (dir === "down" ? v > prev + 1e-9 : v < prev - 1e-9) return false; prev = v; } return true; };
  check("agiAdjust falls as AGI rises", mono(a => sandbox.agiAdjustAtRoll(120, a, 0), 0, 1000, 8, "down"));
  check("chaAdjust rises with CHA", mono(c => sandbox.chaAdjustAtRoll(6, c, 0), 0, 512, 4, "up"));
  check("magAdjust (cast time) falls as INT rises", mono(m => sandbox.magAdjustAtRoll(8, m, 0), 0, 512, 4, "down"));
  check("lckAdjust rises with LCK", mono(l => sandbox.lckAdjustChance(20, l), 0, 512, 4, "up"));
  check("contested duration rises with CHA", mono(c => sandbox.debuffAdjust(60, c, 2), 0, 512, 4, "up"));
  check("inverted contested duration (Bat Doom) FALLS as CHA rises", mono(c => sandbox.debuffAdjust(60, 2, c), 0, 512, 4, "down"));
}
console.log(`Verified ${checkedChipTarget} stat chip target checks.`);
// 3t. BB issues page: the "Unintended behavior" type (2026-10-08). A card's `unintended` text must reach the page as kind
// "unintended" and show as the gold note on the card; the filter and tag exist. A temporary note is put on one card and removed
// again, so this passes with no real entries yet.
let checkedUnintended = 0;
{
  const check = (label, ok) => { checkedUnintended++; if (!ok) { console.error(`[UNINTENDED ERROR] ${label}`); errorCount++; } };
  const sk = SKILLS.find(s => s.id === "whale_bubbleBurst");
  const had = sk.unintended;
  sk.unintended = "ทดสอบ **1**";
  try {
    const mine = sandbox.bbIssueItems().filter(i => i.s === sk && i.kind === "unintended");
    check("a card's `unintended` shows on the BB issues page as kind unintended", mine.length === 1 && mine[0].text.includes("ทดสอบ"));
    sandbox._skillRanks[sk.id] = sk.maxRank || 1; sandbox._selectSkill(sk);
    check("the card shows the gold ⚡ note", sandbox._getRenderedHeroHtml().includes('class="sk-unintended"><b>⚡ พฤติกรรมที่ไม่ตั้งใจ (BB):</b>'));
  } finally { if (had === undefined) delete sk.unintended; else sk.unintended = had; }
  sandbox._selectSkill(sk);
  check("the note is gone again once the field is removed (or stays only if a real card sets it)", had !== undefined || !sandbox._getRenderedHeroHtml().includes("sk-unintended\">"));
  check("the BB issues page has its type chip and gold ⚡ tag", html.includes('{ k: "unintended", label: "พฤติกรรมที่ไม่ตั้งใจ", short: "ไม่ตั้งใจ", color: "var(--gold)", ico: NOTE_ICO.unintended }'));
  check("an empty category says so instead of showing a blank page", html.includes("ยังไม่มีรายการในหมวดนี้"));
}
console.log(`Verified ${checkedUnintended} Unintended-behavior page checks.`);
// Note colours (user 2026-10-09): bug red (--seal), tooltip mismatch blue (--tip), unintended gold, so the three chips never look alike.
{
  const src = fs.readFileSync(targetPath, "utf8");
  const tokens = (src.match(/--tip:#[0-9a-fA-F]{6};/g) || []).length;
  const ok = tokens === 3 && /\.sk-note-tip\{ color:var\(--tip\); \}/.test(src) && /\.sk-note-bug\{ color:var\(--seal\); \}/.test(src) && /\.sk-note-unintended\{ color:var\(--gold\); \}/.test(src)
    && /\.sk-tooltip-note, \.sk-tooltip-note \.sk-val\{ color:var\(--tip\); \}/.test(src)
    && src.includes('{ k: "bug", label: "บั๊กของตัวเกม", short: "บั๊ก", color: "var(--seal)"') && src.includes('{ k: "tip", label: "คำอธิบายไม่ตรง", short: "คำอธิบาย", color: "var(--tip)"') && src.includes('short: "ไม่ตั้งใจ", color: "var(--gold)"');
  if (!ok) { errorCount++; console.error(`[NOTE COLOUR ERROR] --tip must exist in all 3 theme blocks (${tokens}) and the tooltip chip, note and BB issues tag must use it while bug stays red and unintended gold`); }
  console.log("Verified the three note colours stay distinct.");
}

// Skill views (user 2026-11-18): an opened skill sends one GoatCounter hit for /bible/#skill-details/<id> per session, never more (storage blocked
// included: the header redraws on every stat change); the header carries the badge, hidden until a count arrives; no fetch = no count, no throw.
{
  const src = fs.readFileSync(targetPath, "utf8"), calls = [], keepGc = sandbox.goatcounter, keepSs = sandbox.sessionStorage;
  let ok = false, why = "";
  try {
    sandbox.goatcounter = { count: (v) => calls.push(v) };
    sandbox.sessionStorage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    const count = vm.runInContext("countSkillView", sandbox), badge = vm.runInContext("skillViewsBadge", sandbox);
    count("zz_viewTestA", "A"); count("zz_viewTestA", "A"); count("zz_viewTestB", "B");
    const html = badge({ id: "zz_viewTestC", name: "C" }); badge({ id: "zz_viewTestC", name: "C" });
    vm.runInContext("skillViewKnown.zz_viewTestD = 100", sandbox); const est = vm.runInContext("estimatedReaders", sandbox)("zz_viewTestD", 100), shown = badge({ id: "zz_viewTestD", name: "D" });   // a known count shows as estimated readers, like the guides (user 2026-11-19)
    ok = calls.length === 4 && calls[0].path === "/bible/#skill-details/zz_viewTestA" && calls[0].event === false && calls[1].path === "/bible/#skill-details/zz_viewTestB"
      && calls[2].path === "/bible/#skill-details/zz_viewTestC" && /^<span class="sk-views" data-views-id="zz_viewTestC"[^>]* hidden>/.test(html)
      && est >= 500 && est <= 700 && shown.includes("<b>" + est.toLocaleString("th-TH") + "</b>") && !/ hidden>/.test(shown) && (src.match(/function estimatedReaders\(/g) || []).length === 1 && !src.includes("const estimatedReaders");
    if (!ok) why = JSON.stringify(calls.map((c) => c.path)) + " " + html.slice(0, 80);
  } catch (e) { why = e.message; } finally { sandbox.goatcounter = keepGc; sandbox.sessionStorage = keepSs; }
  const wired = src.includes("${skillViewsBadge(selected)}") && src.includes("goatCounterCount(guideViewPath(id))") && src.includes("const countGuideView = (id, title) => goatCount(guideViewPath(id), title);")
    && !src.includes("GUIDE_VIEW_SITE") && (src.match(/\/counter\/" \+ encodeURIComponent/g) || []).length === 1;
  if (!ok || !wired) { errorCount++; console.error(`[SKILL VIEWS ERROR] an opened skill must send exactly one GoatCounter hit per session at /bible/#skill-details/<id> and show a hidden badge until its count arrives (${ok} ${why}); the header must call skillViewsBadge and the guides the shared goatCounterCount / goatCount (${wired})`); }
  else console.log("Verified skill views: one hit per skill per session (storage blocked too), badge in the header, guides and skills share one counter fetch.");
}

// Halo roster (user 2026-11-18): roster and search cards are tile-less halo cards (skillHaloCard) with the numeral-free art from SKILL_ICONS_R0
// (every key a real SKILL_ICONS key, WebP), centred by centreRingImg, and the theme's raised fill skips them.
{
  const src = fs.readFileSync(targetPath, "utf8"), r0 = vm.runInContext("SKILL_ICONS_R0", sandbox), icons = vm.runInContext("SKILL_ICONS", sandbox), keys = Object.keys(r0 || {});
  const data = keys.length >= 200 && keys.every((k) => icons[k] && /^data:image\/webp;base64,/.test(r0[k]) && r0[k] !== icons[k]);
  const wired = (src.match(/\$\{skillHaloCard\(s, /g) || []).length === 2 && !src.includes('<img class="sk-roster-icon" src="${SKILL_ICONS[s.icon]')
    && src.includes('".sk-roster-card:not(.is-halo)"') && src.includes(", .sk-halo-disc > img\")) centreRingImg(t);") && /\.sk-roster-card\.is-halo::before\{display:none\}/.test(src)
    && src.includes("function haloDots(n){") && src.includes("if (typeof SKILL_ICONS_R0 !== \"undefined\" && SKILL_ICONS_R0[icon]) return SKILL_ICONS_R0[icon];") && src.includes("const art = haloArt(s.icon), kind = haloKind(s);");
  if (!data || !wired) { errorCount++; console.error(`[HALO ROSTER ERROR] SKILL_ICONS_R0 needs 200+ WebP entries keyed by real SKILL_ICONS keys (${data}, ${keys.length}); both roster builders must use skillHaloCard, its art must prefer SKILL_ICONS_R0, centreRingImg must cover .sk-halo-disc > img and the theme fill must skip .is-halo (${wired})`); }
  else console.log(`Verified the Halo roster: ${keys.length} numeral-free icons, both builders on skillHaloCard.`);
}

// Halo looks (user 2026-11-19): haloKind gives a summon's own move that no skill tree holds the jade look and a mount ability the double rim; tree skills
// (the summoning skills included) and the summon cards keep the normal look. HALO_LIST=1 prints both lists.
{
  const src = fs.readFileSync(targetPath, "utf8"), why = [];
  const want = { monkey_phoenix: "", monkey_phoenix_fireBall: "move", mole_barrelBot: "", mole_barrelBot_punch: "move", mole_barrelCannon: "", mole_kingKaiser_missile: "", mole_kingKaiser_nAttack: "move",
    common_cultBat: "", common_cultBat_drainLife: "move", common_cultBison_retaliation: "move", mole_warFactory_sawMachine: "move", monkey_runeGolem_fist: "move", monkey_fireAvatar_fireBall: "", monkey_earthForm_nAttack: "",
    common_championMount: "mount", mole_moleTank_ram: "mount", wolf_mountDash: "mount" };
  let kinds = {};
  try { kinds = Object.fromEntries(vm.runInContext("SKILLS.map(s => [s.id, haloKind(s)])", sandbox)); } catch (e) { why.push(e.message); }
  for (const [id, k] of Object.entries(want)) if (kinds[id] !== k) why.push(`${id} ${JSON.stringify(kinds[id])} (want ${JSON.stringify(k)})`);
  const list = (k) => Object.keys(kinds).filter((id) => kinds[id] === k);
  // Cult moves (user 2026-11-19): the hero's own skill icon recoloured red (cult_* keys); the 5 summons keep their coin
  try { vm.runInContext("SKILLS.filter(s => /^common_cult/.test(s.id)).map(s => [s.id, s.icon, !!SKILL_ICONS[s.icon]])", sandbox).forEach(([id, icon, ok]) => { const coin = !id.includes("_", 7); if (!ok || !(coin ? /^coin_cult/ : /^cult_/).test(icon)) why.push(`${id} icon ${icon}`); }); } catch (e) { why.push(e.message); }
  const wired = src.includes('const art = haloArt(s.icon), kind = haloKind(s);') && src.includes('(kind === "move" ? " is-summon-move" : kind === "mount" ? " is-mount" : "")')
    && src.includes(`(kind === "mount" ? '<circle cx="50" cy="50" r="49.6"/>' : "")`) && src.includes(".sk-roster-card.is-halo.is-summon-move{--halo:") && src.includes('<radialGradient id="skPipJade"')
    && src.includes(".is-mount .sk-halo-orbit circle{stroke-width:.8; stroke-dasharray:none}")
    && src.includes("'<span class=\"sk-roster-name\">' + haloName(s.name)") && src.includes(".sk-roster-sub{display:block; font-size:.82em");   // "X - Y" names: Y on its own smaller line (user 2026-11-19)
  if (process.env.HALO_LIST) console.log("[HALO LIST] move: " + list("move").join(", ") + "\n[HALO LIST] mount: " + list("mount").join(", "));
  if (why.length || !wired) { errorCount++; console.error(`[HALO KIND ERROR] summon moves outside every tree = jade, mounts = double rim, tree skills and summon cards = normal: ${why.join("; ") || "ok"}; markup / CSS wired: ${wired}`); }
  else console.log(`Verified the Halo looks: ${list("move").length} summon moves (jade), ${list("mount").length} mount abilities (double rim).`);
}

// Summon levels (user 2026-11-19): a summon's own move (an ownStats* flag, an "X - Y" name) with ranks has no rank of its own: its level is the summon's,
// a side-panel toggle (card field rankDep, one of SUMMON_LV_DEPS) that stays in step with the summon card. Exempt: Barrel Bot's Mega Punch / Mega Hammer /
// Chopper / Missile, whose rank is the hero's own skill level.
{
  const src = fs.readFileSync(targetPath, "utf8"), why = [];
  const HERO_RANK = new Set(["mole_barrelBot_punch", "mole_barrelBot_hammer", "mole_barrelBot_chopper", "mole_barrelBot_missile"]);
  let rows = [];
  try { rows = vm.runInContext("SKILLS.map(s => ({ id: s.id, name: s.name, max: s.maxRank || 1, own: Object.keys(s).some(k => /^ownStats/.test(k) && s[k]), dep: s.rankDep ? { id: s.rankDep.id, max: s.rankDep.maxRank, of: s.rankDep.rankOf, listed: SUMMON_LV_DEPS.includes(s.rankDep) } : null }))", sandbox); } catch (e) { why.push(e.message); }
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  rows.forEach((r) => {
    if (r.own && / - /.test(r.name) && r.max > 1 && !HERO_RANK.has(r.id) && !r.dep) why.push(r.id + " has its own ranks: give it a rankDep (the summon's level)");
    if (r.dep && (!r.dep.listed || !byId[r.dep.of] || byId[r.dep.of].max !== r.dep.max || r.max !== r.dep.max)) why.push(r.id + " rankDep " + r.dep.id + " must be in SUMMON_LV_DEPS and match its summon card's ranks (" + r.dep.of + ")");
  });
  const withDep = rows.filter((r) => r.dep).length;
  if (withDep !== 4) why.push(withDep + " cards have a rankDep (want 4: Auto Gyro Gun shot, Phoenix Fireball, Ja Detonate, Gadina Normal Attack)");
  const wired = src.includes("if (act.rankDep) return Math.min(Math.max(getDepRank(act.rankDep), 1), max);") && src.includes("const heroIconInner = heroMax > 1 && !activeSelected.rankDep")
    && src.includes("const heroPips = heroMax > 1 && !activeSelected.rankDep ? pipsHtml(") && src.includes('activeSelected.rankDep ? renderDmgRankToggle(activeSelected.rankDep, "STATS") : ""')
    && src.includes("SUMMON_LV_DEPS.forEach(d => { if (d.rankOf === selected.id) depRanks[d.id] = nextRank; });") && src.includes("const lvDep = SUMMON_LV_DEPS.find(d => d.id === btn.dataset.depId); if (lvDep) skillRanks[lvDep.rankOf] = next;")
    && src.includes("haloDots(s.rankDep ? 1 : Math.max(1, s.maxRank || 1))")
    && src.includes('(lv => btn("rank", lv ? lv.label + " Lv " + rank : "Rank " + rank, lv ? lv.icon : skill.icon, true, maxRank, rank))(base.rankDep || skill.rankDep)');   // the range pop-up previews the summon's level
  if (why.length || !wired) { errorCount++; console.error(`[SUMMON LEVEL ERROR] ${why.slice(0, 6).join("; ") || "ok"}; level toggle wired (rank, head, side panel, sync both ways, list pips): ${wired}`); }
  else console.log(`Verified summon levels: ${withDep} summon moves take their level from the summon (side-panel toggle, no own rank).`);
}

// Sub-move symbol icons (user 2026-11-19, scripts/build_move_icons.py): no card borrows another card's picture any more, except the 8 that use a real
// hero skill's icon (Barrel Bot's Mega Punch ... Barrel Cannon (Auto), Kaiser Arsenal, Fire Avatar - Fireball); every mv_ card that shows its parent's
// in-game tooltip keeps the old picture in tipIcon (the paper draws it), and every mv_ card that sat in its parent's tree tab keeps it with rosterParent.
{
  const src = fs.readFileSync(targetPath, "utf8"), why = [];
  const BORROW = new Set(["mole_barrelBot_punch", "mole_barrelBot_hammer", "mole_barrelBot_chopper", "mole_barrelBot_missile", "mole_barrelBot_drill", "mole_barrelBot_cannon", "mole_kingKaiser_arsenal", "monkey_fireAvatar_fireBall"]);
  let rows = [];
  try { rows = vm.runInContext("SKILLS.map(s => ({ id: s.id, icon: s.icon, cls: s.class, tip: s.tipIcon || '', parent: s.rosterParent || '', alone: !!(s.mount || s.onlyServer || s.soon), gt: !!(GAME_TOOLTIP_TH[s.id] || GAME_TOOLTIP_TH_RB[s.id]), has: !!SKILL_ICONS[s.icon], tipOk: !s.tipIcon || !!SKILL_ICONS[s.tipIcon] }))", sandbox); } catch (e) { why.push(e.message); }
  const ids = new Set(rows.map((r) => r.id)), byIcon = {};
  rows.forEach((r) => (byIcon[r.icon] = byIcon[r.icon] || []).push(r));
  for (const [icon, list] of Object.entries(byIcon)) if (list.filter((r) => !BORROW.has(r.id)).length > 1) why.push(`${icon} is shared by ${list.map((r) => r.id).join(", ")}`);
  const mv = rows.filter((r) => /^mv_/.test(r.icon));
  if (mv.length !== 67) why.push(`${mv.length} cards use an mv_ icon (want 67)`);
  mv.forEach((r) => {
    if (!r.has) why.push(r.id + " icon " + r.icon + " is missing");
    if (r.gt && !r.tip) why.push(r.id + " shows a game tooltip but has no tipIcon");
    if (!r.tipOk) why.push(r.id + " tipIcon is not in SKILL_ICONS");
    if (!r.alone && r.cls !== "Common" && (!r.parent || !ids.has(r.parent))) why.push(r.id + " needs a rosterParent naming a card (it would leave its parent's tab)");
  });
  const wired = (src.match(/i: SKILL_ICONS\[activeSelected\.tipIcon \|\| heroIconKey\] \|\| ""/g) || []).length === 2 && !src.includes('i: SKILL_ICONS[heroIconKey] || ""')
    && src.includes("filter(k => k && SKILL_ICONS[k] && !/^(mv_|bat_zombie)/.test(k))")
    && src.includes('class="sk-hero-icon${/^mv_/.test(heroIconKey) ? " is-sym" : ""}"') && src.includes(".sk-hero-icon.is-sym{border-radius:50%;");   // the card header frames a symbol in a bronze ring   // the main menu's skill icon collage leaves the symbols and the zombies out
  if (why.length || !wired) { errorCount++; console.error(`[MOVE ICON ERROR] sub-move symbol icons: ${why.slice(0, 8).join("; ") || "ok"}; tooltip paper draws tipIcon: ${wired}`); }
  else console.log(`Verified the sub-move symbol icons: ${mv.length} mv_ cards, ${mv.filter((r) => r.tip).length} keep the parent's picture on the game tooltip, no other shared icons.`);
}

// TTO Cult coin summons (user 2026-11-18): 21 Common TTO-only cards; stats = CONTRACT_MERC_STATS, New Order x1.5, then TTO's chapter scaling
// FloorToInt(x * ((clamp(code / 100, 1, 25) - 1) * 0.2f + 1f)) on the 8 stats only (TTO1118:CharacterControl::onSummonEvent@0x2535e60); Bat Cult's drain
// clamp(CeilToInt(0.3f * ATK), 9, 36) gives 28 at ATK 90 (atkClampRound "ceilf"); a Cult move reads the Cult's own CHA.
{
  const fails = [];
  const cults = SKILLS.filter(s => s.class === "Common" && s.onlyServer === "tto" && /^common_cult/.test(s.id));
  if (cults.length !== 21 || cults.some(c => !c.ownStatsMerc || c.dataWarn !== false)) fails.push("21 Common TTO Cult cards with ownStatsMerc and dataWarn false (" + cults.length + ")");
  const stats = (missionId, no) => { vm.runInContext("cultMissionId = " + missionId, sandbox); sandbox._depRanks.newOrder = no ? 1 : 0; return vm.runInContext("mercOwnStats", sandbox)({ ownStatsMerc: "batCult" }); };
  const want = [[101, 0, 90, 135, 750], [601, 0, 180, 270, 750], [2508, 0, 522, 783, 750], [5001, 0, 522, 783, 750], [2508, 1, 783, 1171, 1125]];
  want.forEach(([id, no, atk, cha, mhp]) => { const s = stats(id, no); if (s.atk !== atk || s.cha !== cha || s.mhp !== mhp) fails.push(`Bat Cult at mission ${id}${no ? " with New Order" : ""}: ATK ${s.atk} CHA ${s.cha} HP ${s.mhp}, want ${atk} / ${cha} / ${mhp}`); });
  vm.runInContext("cultMissionId = 101", sandbox); sandbox._depRanks.newOrder = 0;
  const drain = SKILLS.find(s => s.id === "common_cultBat_drainLife");
  if (!drain || drain.atkClampRound !== "ceilf" || vm.runInContext("Math.ceil(Math.fround(Math.fround(0.3) * 90))", sandbox) !== 28) fails.push("Bat Cult drain rounds the float32 product up (28 at ATK 90)");
  const src = fs.readFileSync(targetPath, "utf8");
  if (!src.includes('if (isCultCard(selected)) CHA = merc.cha;') || !src.includes('data-role="cult-mission"') || !src.includes('full: "TTO Cult"')) fails.push("the Cult CHA override, the mission box and the Common TTO tab are wired");
  if (!src.includes('again.value = cleaned; again.dataset.keepCaret = ""; again.focus(')) fails.push("the mission box refocuses with keepCaret after a chapter redraw (else the focusin select-all makes the next digit replace the number, user 2026-11-19)");
  if (fails.length) { errorCount++; console.error("[CULT ERROR] " + fails.join("; ")); }
  else console.log("Verified the TTO Cult coin summons: 21 cards, chapter scaling and New Order, the drain's float32 ceil, the Cult's own CHA.");
}

// Patch history pop-up (user 2026-11-06): PATCH_HISTORY, newest first, entries { key, server, title, items: ranked [tag, text, kind?] }
// (no sub line: the user dropped that row as wasted space; since 2026-11-09 no kicker either: the title is one big line, server name + patch, "TAILSTOPIA 1.6.2.4");
// the newest shows once per browser per key and is closable only after 3 s, unless its server is muted (the patchMute box, 2026-11-18); the changelog header has a review button per server (no lock).
// tiers: [t1, t2] = tier 1 (most prominent) and tier 2 (featured) line counts from the top, the rest tier 3.
// kind (a string or a list): "bug" (a real bug fix), "sneak-nerf" (worse than BB, not in the notes), "sneak" (not in the server's notes) or "fix" / "change" (the notes claim it, the code does not show it:
// never "server-side", user 2026-11-06).
{
  const src = fs.readFileSync(targetPath, "utf8"), H = vm.runInContext("PATCH_HISTORY", sandbox), servers = vm.runInContext("SERVER_INFO", sandbox);
  const shape = Array.isArray(H) && H.length > 0 && new Set(H.map((e) => e.key)).size === H.length
    && H.every((e) => typeof e.key === "string" && e.key && !!servers[e.server] && typeof e.title === "string" && e.title && e.kicker === undefined && e.sub === undefined && Array.isArray(e.items) && e.items.length > 0
      && e.featured === undefined && (e.tiers === undefined || (Array.isArray(e.tiers) && e.tiers.length === 2 && e.tiers.every((n) => Number.isInteger(n) && n >= 0) && e.tiers[0] + e.tiers[1] <= e.items.length))
      && e.items.every((it) => Array.isArray(it) && typeof it[0] === "string" && typeof it[1] === "string" && it[1].length > 0 && (it.length < 3 || [].concat(it[2]).every((k) => ["bug", "sneak", "sneak-nerf", "fix", "change"].includes(k)))
        && !/เซิร์ฟเวอร์|server.?side|โค้ด/i.test(it[1])))
    && src.includes('fix: [\'is-claim\', "บอกว่าแก้แต่"') && src.includes('change: [\'is-claim\', "บอกว่าเปลี่ยนแต่"') && src.includes('bug: [\'is-bug\', "แก้บัค"');
  const wired = src.includes('<div class="changelog-backdrop patch-backdrop" id="patchModal" hidden') && src.includes("mountAutoPopups(mountPatchPopup(), mountNewsPopup());") && !src.includes('id="patchSub"') && !src.includes('id="patchKicker"') && src.includes('<select class="patch-pick" aria-label="เลือกแพตช์">') && src.includes("list.innerHTML = lines(entries[at]);")
    && src.includes('<div class="changelog-patch-btns" id="patchHistoryBtns"></div>')
    && src.includes("let left = 3;") && src.includes("if (ok.disabled) return;") && src.includes("localStorage.setItem(PATCH_SEEN_KEY, forced)")
    && src.includes("return { auto: () => { forced = PATCH_HISTORY[0].key; show(top(), true); }, preview: () => show(top(), false) };")   // mountAutoPopups opens it (one pop-up per visit, user 2026-11-19)
    // the mute box (user 2026-11-18: "not all players play TTO"): saves the shown server on change, ticked when that server is muted
    && src.includes('<label class="patch-mute"><input type="checkbox" id="patchMute"><span id="patchMuteText"></span></label>') && src.includes('const PATCH_MUTED_KEY = "12t-bible-patch-muted";')
    && src.includes("mute.checked = patchMuted().includes(srv);") && src.includes("localStorage.setItem(PATCH_MUTED_KEY, JSON.stringify(m))")
    && (() => { const keep = sandbox.localStorage, read = (get) => { sandbox.localStorage = { getItem: get, setItem: () => {} }; try { return JSON.stringify(vm.runInContext("patchMuted()", sandbox)); } finally { sandbox.localStorage = keep; } };
      return read(() => '["tto"]') === '["tto"]' && read(() => null) === "[]" && read(() => "5") === "[]" && read(() => "{oops") === "[]" && read(() => { throw new Error("blocked"); }) === "[]"; })()
    && src.includes("show(PATCH_HISTORY.filter((e) => e.server === b.dataset.patchServer), false)") && /\.patch-ok:disabled\{/.test(src)
    && src.includes("const icon = CLASS_HERO_ICONS[tag] || SKILL_ICONS[\"server_\" + e.server];") && /\.patch-list li\.patch-feature\{/.test(src)
    && /\.patch-list li\.patch-feature\.patch-top\{/.test(src) && src.includes('sec("สำคัญที่สุด", 0, t1) + sec("เรื่องสำคัญ", t1, f) + sec("การเปลี่ยนแปลงอื่น", f, e.items.length)');
  if (!shape || !wired) { errorCount++; console.error(`[PATCH POPUP ERROR] PATCH_HISTORY needs unique keys, a known server and ranked [tag, text, kind?] items, a known kind, no server-side guesses and no "โค้ด" wording (${shape}); the dialog, the header buttons, the 3 s lock and the once-per-key memory must stay wired (${wired})`); }
  else console.log(`Verified the patch history: ${H.length} entr${H.length === 1 ? "y" : "ies"}, newest ${H[0].key} (${H[0].items.length} ranked lines) shown once with a 3 s lock, review buttons in the changelog.`);
}
// Co-author page: each finding bolds only its parent skill (** **), which renders as a gold skill link; the pop-up renders the items as rich text.
let checkedCredits = 0;
{
  const check = (label, ok, got) => { checkedCredits++; if (!ok) { errorCount++; console.error(`[CREDITS ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); } };
  const C = vm.runInContext("CONTRIBUTORS", sandbox), rich = vm.runInContext("renderRichText", sandbox);
  C.forEach(c => (c.what || []).forEach((w, i) => {
    const bolds = (w.match(/\*\*[^*]+\*\*/g) || []);
    if (c.special) return;
    check(`${c.id} #${i + 1}: exactly one bold parent skill`, bolds.length === 1, bolds.length);
    const html = rich(w, null);
    check(`${c.id} #${i + 1}: the bold name is a skill link`, /class="sk-desc-skill-link"/.test(html), bolds[0]);
  }));
  const src = fs.readFileSync(targetPath, "utf8");
  check("the pop-up height is measured by layout (offsetHeight), not getBoundingClientRect, which includes the opening scale and clipped the page when opened from a card", /function creditsSetHeight\(\) \{[^}]*act\.offsetHeight/.test(src) && !/function creditsSetHeight\(\) \{[^}]*getBoundingClientRect/.test(src));
  check("the pop-up renders items with renderRichText and handles clicks on a skill link", /li\.innerHTML = renderRichText\(t, null\)/.test(src) && /creditsBodyEl\.addEventListener\("click"/.test(src) && /closeCreditsModal\(\);\s*location\.hash = "skill-details\/"/.test(src));
}
console.log(`Verified ${checkedCredits} co-author page checks.`);

// 3u. Raw / Final damage number colours (user 2026-10-08): white = all hits normal, purple = Effect Damage, aqua = TTO magic, gold = a mix
// (a purple proc that is on), green = heal, indigo = hate, grey = shield. Decided from the computed hits, so a toggle recolours live.
let checkedHue = 0;
{
  const check = (label, ok, got) => { checkedHue++; if (!ok) { console.error(`[HUE ERROR] ${label}${got !== undefined ? `: got ${got}` : ""}`); errorCount++; } };
  const byId = id => SKILLS.find(s => s.id === id);
  const deps = sandbox._depRanks, savedDeps = Object.assign({}, deps);
  const hues = (id, rank) => {
    const sk = byId(id);
    sandbox._skillRanks[id] = rank || sk.maxRank || 1; sandbox._selectSkill(sk);
    const h = sandbox._getRenderedHeroHtml();
    const grab = (cls) => { const i = h.indexOf(`sk-stat ${cls}`); if (i < 0) return []; const j = h.indexOf("sk-stat sk-dmg-", i + 10); const part = h.slice(i, j < 0 ? h.length : j); return [...part.matchAll(/class="sk-stat-value[^"]*?sk-hue-([a-z]+)/g)].map(m => m[1]); };
    return { raw: grab("sk-dmg-calc"), fin: grab("sk-dmg-final") };
  };
  try {
    sandbox._setServer("og");
    let r = hues("penguin_tornado");
    check("a plain damage card is white in both chips", r.raw[0] === "w" && r.fin[0] === "w", JSON.stringify(r));
    r = hues("chameleon_thunderDragon");
    check("an Effect Damage card is purple in both chips", r.raw[0] === "p" && r.fin[0] === "p", JSON.stringify(r));
    r = hues("penguin_manaMissile");
    check("a TTO magic card is white on OG", r.raw[0] === "w" && r.fin[0] === "w", JSON.stringify(r));
    sandbox._setServer("tto");
    r = hues("penguin_manaMissile");
    check("a TTO magic card is aqua on TTO", r.raw[0] === "a" && r.fin[0] === "a", JSON.stringify(r));
    r = hues("panda_yinYangFist");   // a physical hit on a magic card (ttoPhysical, TTO1102:Panda::SealYang@0x1d5caf0): its own line white, the total gold
    check("Yin Yang Fist on TTO: the magic Yin line aqua, the physical Yang line white, the total gold", r.raw.includes("a") && r.raw.includes("w") && r.fin.includes("mix") && !r.fin.includes("a"), JSON.stringify(r));
    sandbox._setServer("og");
    deps.wallPuncture = 0;
    r = hues("whale_javelin");
    check("a purple proc that is off stays white", r.raw[0] === "w" && r.fin[0] === "w", JSON.stringify(r));
    deps.wallPuncture = 4;
    r = hues("whale_javelin");
    check("a purple proc that is on makes the mix gold", r.raw[0] === "mix" && r.fin[0] === "mix", JSON.stringify(r));
    r = hues("whale_megalodon");
    check("groups that differ (purple pull, white bite): each line its own colour, the total gold", r.raw.includes("p") && r.raw.includes("w") && !r.fin.includes("w") , JSON.stringify(r));
    r = hues("sheep_heal");
    check("a heal is green", r.raw[0] === "heal" && r.fin[0] === "heal", JSON.stringify(r));
    r = hues("wolf_provoke");
    check("a hate card is indigo", r.raw[0] === "hate" && r.fin[0] === "hate", JSON.stringify(r));
    sandbox._skillRanks.penguin_iceShield = byId("penguin_iceShield").maxRank; sandbox._selectSkill(byId("penguin_iceShield"));
    check("the shield pool is grey", /sk-stat-value sk-hue-shield/.test(sandbox._getRenderedHeroHtml()));
    // Shield cards (2026-10-08): Formula + โล่ดิบ + โล่จริง (= the raw range, no DEF step) + a Test that rolls the pool in grey digits.
    for (const id of ["penguin_iceShield", "penguin_snowMan", "whale_bubbleShield"]) {
      const sk = byId(id); sandbox._skillRanks[id] = sk.maxRank; sandbox._selectSkill(sk);
      const h = sandbox._getRenderedHeroHtml();
      const m = h.match(/โล่ดิบ<\/p>[\s\S]*?sk-hue-shield">([^<]+)<\//), f = h.match(/โล่จริง<\/p>[\s\S]*?sk-hue-shield">([^<]+)<\//);
      check(id + " shows โล่ดิบ and โล่จริง with the same range", !!(m && f && m[1] === f[1]), m && f ? m[1] + " / " + f[1] : "missing");
      check(id + " has the ทดสอบโล่ button and no old LCK label", h.includes("ทดสอบโล่") && !h.includes("รวมการแกว่งค่า LCK"));
      if (m) {
        const [lo, hi] = m[1].replace(/,/g, "").split(/[~–]/).map(Number); const top = hi === undefined ? lo : hi;
        let ok = true; for (let i = 0; i < 300; i++) { const v = sandbox._rollOneHit(sk, sk.maxRank, 0, false); if (!(Number.isInteger(v) && v >= lo && v <= top)) { ok = false; break; } }
        check(id + " Test rolls stay inside the shield range", ok, m[1]);
      }
    }
    for (const k of ["h", "s"]) for (let i = 0; i < 10; i++) check("digit dmgdigit_" + k + i + " present", /^data:image\/(png;base64,iVBORw0KGgo|webp;base64,UklGR)/.test(SKILL_ICONS["dmgdigit_" + k + i] || ""));
    // Formula captions (2026-10-08): a term that is not a talAdjust constant carries a caption; Hate-driven terms wear the hate accent.
    for (const [id, cap] of [["bison_onslaught", "0.1Hate"], ["bison_prideCrusher", "0.2Hate"]]) {
      const sk = byId(id); sandbox._skillRanks[id] = sk.maxRank; sandbox._selectSkill(sk);
      const h = sandbox._getRenderedHeroHtml();
      check(id + " formula shows its Hate term in the hate accent with the caption " + cap, h.includes("dmg-hate") && h.includes("(" + cap + ")"));
    }
    { // Bubble Burst (2026-10-08): damage = the shield HP left; the box defaults to the average full rank 4 Bubble Shield from the Whale's TAL.
      const sk = byId("whale_bubbleBurst"); sandbox._skillRanks[sk.id] = 1; sandbox._selectSkill(sk);
      const h = sandbox._getRenderedHeroHtml();
      const full = h.match(/data-key="burstShieldHp"[^>]*value="(\d+)"/), term = h.match(/<span class="dmg-shield"[^>]*>(\d+)<\/span>/);
      check("Bubble Burst has a shield HP box that is not shield coloured and a shield coloured formula term", !!(full && term && full[1] === term[1]) && !/sk-current-sp-input[^>]*dmg-shield|dmg-shield[^>]*sk-current-sp-input/.test(h), full && term ? full[1] + " / " + term[1] : "missing");
      const lo = sandbox._rollOneHit(sk, 1, 0, false);
      check("Bubble Burst Test rolls the shield HP left (effect damage)", lo === Number(full && full[1]), lo);
    }
    // An ATK-driven formula term keeps the ATK colour on Effect Damage cards (Drain Life, Wolf Combo with Dark Edge), user 2026-10-08.
    for (const [id, dep] of [["bat_cAttack", null], ["wolf_nAttack", "wolfDarkEdgeOn"]]) {
      const sk = byId(id); sandbox._skillRanks[sk.id] = sk.maxRank; if (dep) sandbox._depRanks[dep] = 1; sandbox._selectSkill(sk);
      const h = sandbox._getRenderedHeroHtml(); const fi = h.indexOf("sk-dmg-formula"), part = h.slice(fi, h.indexOf("sk-dmg-calc", fi));
      check(id + " ATK term is red, not purple, while the card is Effect Damage", part.includes('class="dmg-atk"') && !part.includes('class="dmg-effect"'));
      if (dep) sandbox._depRanks[dep] = 0;
    }
    { // Drain Life + Shadow Illusion (2026-10-08): per tick the Bat ceil(1 x clamp) and each clone trunc(cloneMod x clamp) on the same ATK.
      const sk = byId("bat_cAttack"), inp = sandbox._statInputs, savedAtk = inp.atk.value;
      inp.atk.value = "200"; sandbox._depRanks.shadowIllusion = 3; sandbox._depRanks.darkIntention = 0; sandbox._skillRanks[sk.id] = 3; sandbox._selectSkill(sk);
      let tot = 0; for (let i = 0; i < 3; i++) tot += sandbox._rollOneHit(sk, 3, i, false);
      check("Drain Life rank 3, ATK 200, Shadow Illusion 3: Bat 24 + two clones 18 each = 60 per tick", tot === 60, tot);
      const h = sandbox._getRenderedHeroHtml();
      check("Drain Life shows the clone group and its damageMod caption", h.includes("Shadow Illusion") && h.includes("dmgMod ร่างแยก"));
      sandbox._depRanks.shadowIllusion = 0; sandbox._selectSkill(sk);
      let one = 0; for (let i = 0; i < 1; i++) one += sandbox._rollOneHit(sk, 3, i, false);
      check("Drain Life without clones is the Bat alone (24)", one === 24, one);
      // Dream Burst: the Bat and each clone also burst the drained target every 9 - lv s (normal hit, talAdjust(16 + 4 x lv), KO 1 + lv).
      sandbox._depRanks.shadowIllusion = 3; sandbox._depRanks.dreamBurst = 2; sandbox._selectSkill(sk);
      const hits = sk.dmgGroups.reduce((n, g) => n + sandbox._resolveGroupHitCount(sk, g), 0);
      check("Drain Life with Dream Burst 2 and two clones: 1 + 2 drain hits and 1 + 2 burst hits", hits === 6 && sk.hitCount(3) === 6, hits);
      const hb = sandbox._getRenderedHeroHtml();
      check("Drain Life shows the Dream Burst groups with the 7 s interval and KO 3", hb.includes("Dream Burst (ทุก 7 วินาที)") && hb.includes('ko-value">3'));
      sandbox._depRanks.dreamBurst = 0; delete sandbox._depRanks.dreamBurst;
      inp.atk.value = savedAtk; delete sandbox._depRanks.shadowIllusion;
    }
    { const sk = byId("cat_finishingBlow"); sandbox._skillRanks[sk.id] = sk.maxRank; sandbox._selectSkill(sk); check("a flat formula number carries a caption", sandbox._getRenderedHeroHtml().includes("(ค่าคงที่)")); }
    check("hate Test digits use the indigo set and shield Test digits the grey set", html.includes('selected.isHate ? "h" : isShieldOnly(selected) ? "s"'));
  } finally {
    sandbox._setServer("og");
    Object.keys(deps).forEach(k => delete deps[k]); Object.assign(deps, savedDeps);
  }
  check("the hate and shield colours exist in both themes", [/--stat-hate:#4338ca/, /--stat-hate:#818cf8/, /--stat-shield:#6b7280/, /--stat-shield:#a1a1aa/].every(re => re.test(html)));
}
console.log(`Verified ${checkedHue} damage number colour checks.`);

// ---- reach (spec 2026-10-13): the range badge's structured hit-box data ----
{
  const REACH_SHAPES = ["sphere", "cylinder", "box", "cone", "sector", "ring", "tube", "line", "self"];
  const REACH_ANCHORS = ["self", "target", "fist", "projectile"];
  const REACH_DIM = { sphere: ["r"], cylinder: ["r", "h"], box: ["w", "l", "h"], cone: ["r", "angle"], sector: ["r", "angle", "h"], ring: ["r"], tube: ["r", "l"], line: ["l"], self: [] };
  const REACH_DESC_RE = /รัศมี \*\*|ทรงกลมรัศมี|กว้าง \*\*/;
  // Backlog (2026-10-15): the three phrases above missed most formats, so an active card (not a passive modifier, not a Zombie AI list) with no `reach` is also flagged when its desc states a size or range in any common form.
  const REACH_BACKLOG_RE = /\*\*[\d.×+\-–\/ ]*\s*m\*\*|\d\s*m|รัศมี|กว้าง|ยาว/;
  // No card is exempt (2026-10-15): an active card that states a size in its desc must carry a `reach`.
  const REACH_BACKLOG_EXEMPT = new Set([]);
  const bad = (m) => { console.error(`[REACH ERROR] ${m}`); errorCount++; };
  let checkedReach = 0, reachBacklog = 0; const reachBacklogIds = [];
  for (const sk of SKILLS) {
    const maxRank = sk.maxRank || 1;
    const descAt = (r) => typeof sk.desc === "function" ? sk.desc(r) : String(sk.desc || "");
    if (!sk.reach) { if (sk.soon) continue; const dd = descAt(maxRank); if (REACH_DESC_RE.test(dd) || (!sk.passive && !/_zombie/.test(sk.id) && !REACH_BACKLOG_EXEMPT.has(sk.id) && REACH_BACKLOG_RE.test(dd.replace(/<br>/g, " ")))){ reachBacklog++; reachBacklogIds.push(sk.id); } continue; }
    for (let r = 1; r <= maxRank; r++) {
      let parts;
      try { parts = sandbox._reachNormalize(sk.reach, r); } catch (e) { bad(`${sk.id} rank ${r}: ${e.message}`); continue; }
      for (const p of parts) {
        checkedReach++;
        if (!REACH_SHAPES.includes(p.shape)) { bad(`${sk.id} rank ${r}: unknown shape ${p.shape}`); continue; }
        if (p.anchor && !REACH_ANCHORS.includes(p.anchor)) bad(`${sk.id} rank ${r}: unknown anchor ${p.anchor}`);
        if (!p.unknown && p.shape !== "self" && !p.src) bad(`${sk.id} rank ${r}: missing src`);
        if (p.w2 !== undefined && !(typeof p.w2 === "number" && p.w2 > 0)) bad(`${sk.id} rank ${r}: w2 must be > 0, got ${p.w2}`);
        if (p.rangeMod !== undefined && p.rangeMod !== true && p.rangeMod !== false && !(Array.isArray(p.rangeMod) && p.rangeMod.length && p.rangeMod.every(k => ["r", "w", "w2", "l", "h", "z0"].includes(k)))) bad(`${sk.id} rank ${r}: rangeMod must be true or a list of r w w2 l h z0, got ${JSON.stringify(p.rangeMod)}`);
        if (p.z0 !== undefined && typeof p.z0 !== "number") bad(`${sk.id} rank ${r}: z0 must be a number`);
        if (p.x0 !== undefined && typeof p.x0 !== "number") bad(`${sk.id} rank ${r}: x0 must be a number`);
        if (p.y0 !== undefined && typeof p.y0 !== "number") bad(`${sk.id} rank ${r}: y0 must be a number`);
        if (!p.unknown) for (const k of REACH_DIM[p.shape]) {
          const v = p[k];
          if (!(v === "inf" && k === "h") && !(typeof v === "number" && v > 0)) bad(`${sk.id} rank ${r}: ${k} must be > 0, got ${v}`);
        }
      }
      if (REACH_DESC_RE.test(descAt(r))) { console.error(`[REACH DESC ERROR] ${sk.id} rank ${r}: desc still states a size`); errorCount++; }
    }
  }
  const ext = (vs, i) => +(Math.max(...vs.map(v => v[i])) - Math.min(...vs.map(v => v[i]))).toFixed(6);
  const box = sandbox._reachMesh({ shape: "box", w: 2, l: 4, h: 1, anchor: "self" });
  if (ext(box.verts, 0) !== 2 || ext(box.verts, 2) !== 4 || ext(box.verts, 1) !== 1.5) bad(`golden box extents ${ext(box.verts, 0)}x${ext(box.verts, 2)}x${ext(box.verts, 1)}`);
  const trap = sandbox._reachMesh({ shape: "box", w: 6, w2: 3.2, l: 4, h: 3, anchor: "fist", z0: -1 });
  const nearX = Math.max(...trap.verts.filter(v => Math.abs(v[2] + 1) < 1e-9).map(v => v[0])), farX = Math.max(...trap.verts.filter(v => Math.abs(v[2] - 3) < 1e-9).map(v => v[0]));
  if (nearX !== 3 || farX !== 1.6 || ext(trap.verts, 2) !== 4 || Math.min(...trap.verts.map(v => v[2])) !== -1 || ext(trap.verts, 1) !== 4.5) bad(`golden trapezoid near ${nearX} far ${farX}`);
  // a trapezoid's length label measures TargetRange (the distance between the two parallel bases, Damage.cs:1437-1446), so it sits on the centre line, not on the slanted side
  {
    const lenPill = (p) => sandbox._reachDims(p).find(d => /^[\d.]+m$/.test(d.text) && d.pick === "right" && d.opts.length >= 1 && Math.abs(Math.abs(d.opts[0][1][2] - d.opts[0][0][2]) - p.l) < 1e-9);
    const trap = lenPill({ shape: "box", w: 2, w2: 18, l: 8, h: 6, anchor: "self" }), rect = lenPill({ shape: "box", w: 2, w2: 2, l: 8, h: 6, anchor: "self" });
    if (!trap || trap.opts.length !== 1 || trap.opts[0][0][0] !== 0 || trap.opts[0][1][0] !== 0) bad("golden trapezoid length pill must run along the centre line (x = 0), not the slanted edge");
    if (!rect || rect.opts.length !== 2) bad("golden rectangle length pill keeps its two side edges");
  }
  const ringM = sandbox._reachMesh({ shape: "ring", r: 5, anchor: "self" });
  if (ext(ringM.verts, 0) !== 10 || ext(ringM.verts, 2) !== 10 || ext(ringM.verts, 1) !== 0 || ringM.faces.length !== 0) bad("golden ring r5: 10 x 10 on the ground, outline only");
  const tubeM = sandbox._reachMesh({ shape: "tube", r: 0.5, l: 6, anchor: "self" });
  if (ext(tubeM.verts, 0) !== 1 || ext(tubeM.verts, 2) !== 6 || Math.min(...tubeM.verts.map(v => v[1])) !== 0.5 || Math.max(...tubeM.verts.map(v => v[1])) !== 1.5) bad("golden tube r0.5 l6: 1 wide, 6 long, axis at 1 m");
  if (sandbox._reachBadgeText([{ shape: "ring", r: 40 }]) !== "40m" || sandbox._reachBadgeText([{ shape: "tube", r: 1, l: 25 }]) !== "25m") bad("golden badge text ring / tube");
  const off0 = sandbox._reachMesh({ shape: "box", w: 2, l: 4, h: 6, y0: -2, anchor: "self" });
  if (Math.min(...off0.verts.map(v => v[1])) !== -5 || Math.max(...off0.verts.map(v => v[1])) !== 4) bad("golden y0: a 6 m band lowered 2 m must span -5..4");
  const sec = sandbox._reachMesh({ shape: "sector", r: 10, angle: 180, h: 2, anchor: "self" });
  if (ext(sec.verts, 0) !== 20 || Math.max(...sec.verts.map(v => v[2])) !== 10 || Math.min(...sec.verts.map(v => v[2])) < -1e-9 || ext(sec.verts, 1) !== 3) bad("golden sector 180 deg r10 h2: wide 20, 10 ahead, none behind, band 3");
  if (sandbox._reachBadgeText([{ shape: "sector", r: 32.2, angle: 190, h: 2 }]) !== "32.2m 190°") bad("golden badge text sector");
  const sph = sandbox._reachMesh({ shape: "sphere", r: 3, anchor: "self" });
  if (ext(sph.verts, 0) !== 6 || ext(sph.verts, 1) !== 6 || ext(sph.verts, 2) !== 6) bad(`golden sphere extents ${ext(sph.verts, 0)}x${ext(sph.verts, 1)}x${ext(sph.verts, 2)}`);
  const cyl = sandbox._reachMesh({ shape: "cylinder", r: 2, h: 5, anchor: "self" });
  if (ext(cyl.verts, 1) !== 7.5 || Math.abs(Math.max(...cyl.verts.map(v => Math.hypot(v[0], v[2]))) - 2) > 1e-6) bad("golden cylinder");
  if (sandbox._reachBadgeText([{ shape: "sphere", r: 5 }]) !== "r 5m") bad("golden badge text sphere");
  if (sandbox._reachBadgeText([{ shape: "box", w: 6, l: 2, h: 3 }]) !== "6×2×3") bad("golden badge text box");
  if (sandbox._reachBadgeText([{ shape: "line", l: 40 }]) !== "40m") bad("golden badge text line");
  if (sandbox._reachBadgeText([{ shape: "self" }]) !== "ตัวเอง") bad("golden badge text self");
  if (sandbox._reachBadgeText([{ shape: "sphere", unknown: true }]) !== "?") bad("golden badge text unknown");
  const pr = sandbox._reachProject([0, 0, 0], 0, 0, 10, 400, 300);
  if (pr[0] !== 200) bad(`golden projection centre x ${pr[0]}`);
  for (const needle of ['class="sk-reach-badge"', ".sk-reach-badge{", "function openReachPopup", ".sk-reach-pop{"]) {
    if (!html.includes(needle)) bad(`page is missing ${needle}`);
  }
  // Reach playback vs the damage sim (user 2026-10-16): a card whose damage sim counts N hits must play N timed hits in its reach preview (distinct `at` times),
  // unless it is listed here with the reason its hits cannot be replayed honestly. A listed card that no longer mismatches fails too, so the list never goes stale.
  {
    const REACH_STATIC_OK = {
      monkey_jaAscension: "TTO flares and Sunbursts land on whatever enemy a fire hit struck (at most one flare per 0.4 s); only the closing blast has a fixed time",
      tot_ex_judgmentfiled: "a spear on every enemy each second and an axe every 5 s for as long as the field lasts; the chip is 5 s of it",
      tot_ex_shadowexecution: "marked targets, burst timing depends on animation lengths not in the data", tot_ex_slayerburst: "homing arrows, flight time depends on the target", tot_ex_aerialdevastation: "chip = one laser hit + one bomb, the real hit count is not in the data",
      bat_nAttack: "projectile, hit time = flight time", bat_echoes: "bouncing projectile", bat_guardianOfTheNight: "AI-driven attacks",
      bat_dreamDazzle: "single locked target, no hit box", bat_phantasmBlast: "single locked target, no hit box", bat_shatteringDream: "single locked target, no hit box",
      cat_doubleDown: "random targets", cat_broadside: "16 shells land at random spots, at most 5 on one target", cat_ghostGalleon: "targeted shells on up to 8 foes a second, then a salute at random spots",
      chameleon_quickFire: "arrows, hit time = flight time",
      chameleon_leftStride: "arrows, hit time = flight time", chameleon_rightStride: "arrows, hit time = flight time",
      mole_nAttack: "projectile", mole_mortarShot: "shells land one by one at different spots", mole_barrelBot_missile: "random targets", mole_missile: "random targets",
      mole_kingKaiser_missile: "projectile", mole_kingKaiser_arsenal: "homing warheads, hit time = flight time", mole_napalm: "several shells landing at different spots",
      mole_warFactory_bazooka: "projectile", mole_warCapital: "AI-driven base",
      panda_climbingCliff: "single held target, no hit box", panda_crumblingMountain: "single held target, no hit box",
      penguin_nAttack: "projectile", penguin_manaMissile: "homing projectile", penguin_fallingComets: "random spots", penguin_emperorsMarch: "TTO ball = projectile, hit time = flight time; its first-hit Frost Burst lands on the ball hit",
      sheep_nAttack: "projectile", sheep_soulOfArms: "single locked target, no hit box", whale_12thKingdomKnight: "AI-driven knights"
    };
    const unexplained = [], stale = [];
    const shortIds = new Set();
    for (const srv of ["og", "tot", "tto"]) { sandbox._setServer(srv); for (const sk0 of SKILLS) {   // every server: a server change that adds hits must add them to the preview too (Blizzard ToT 8)
      const ov = (sk0.servers && sk0.servers[srv]) || (srv === "tot" ? sk0.ps : null), sk = ov ? Object.assign({}, sk0, ov) : sk0;
      if (!sk.reach || sk.hitCountDuration) continue;
      const rank = sk.maxRank || 1;
      let hits = 1, parts = [];
      try { hits = typeof sk.hitCount === "function" ? sk.hitCount(rank, false, false) : (sk.hitCount || 1); parts = sandbox._reachNormalize(sk.reach, rank); } catch (e) { bad(sk.id + " (" + srv + ") playback check threw: " + e.message); continue; }
      const timed = new Set(parts.filter(p => typeof p.at === "number").map(p => p.at)).size;
      const drawn = timed || (parts.some(p => !p.faint && p.shape !== "ring" && p.shape !== "self" && !p.unknown) ? 1 : 0);
      const short = hits > 1 && drawn < hits;
      if (short) shortIds.add(sk.id);
      if (short && !REACH_STATIC_OK[sk.id]) unexplained.push(sk.id + " " + srv + " (sim " + hits + ", preview " + drawn + ")");
    } } sandbox._setServer("og");
    for (const id of Object.keys(REACH_STATIC_OK)) if (!shortIds.has(id)) stale.push(id);
    if (unexplained.length) bad("reach preview plays fewer hits than the damage sim: " + unexplained.join(", "));
    if (stale.length) bad("REACH_STATIC_OK lists cards that no longer mismatch: " + stale.join(", "));
    // Server balance changes that resize or retime a hit box (user 2026-10-16): the reach follows the server it is drawn for (reachSrv), and the popup offers those servers.
    { const at = (id, srv, rank, o) => { sandbox._setServer(srv); const sk0 = SKILLS.find(x => x.id === id), ov = (sk0.servers && sk0.servers[srv]) || null, sk = ov ? Object.assign({}, sk0, ov) : sk0; const dr = sandbox._depRanks, saved = { ...dr }; Object.assign(dr, o || {}); try { return sandbox._reachNormalize(sk.reach, rank); } finally { for (const k of Object.keys(dr)) delete dr[k]; Object.assign(dr, saved); sandbox._setServer("og"); } };
      const timedN = (ps) => new Set(ps.filter(p => typeof p.at === "number").map(p => p.at)).size, cyl = (ps) => ps.filter(p => p.shape === "cylinder");
      const chk = [
        ["Blizzard ToT rank 2 plays 8 waves, BB 6", timedN(at("penguin_blizzard", "tot", 2)) === 8 && timedN(at("penguin_blizzard", "og", 2)) === 6],
        ["Flash Fire ToT 6.5 m, BB 5 m", cyl(at("monkey_flashFire", "tot", 4))[0].r === 6.5 && cyl(at("monkey_flashFire", "og", 4))[0].r === 5],
        ["Fire Barrage ToT radius x1.2", cyl(at("mole_fireBarrage", "tot", 2))[0].r === 6 && cyl(at("mole_fireBarrage", "og", 2))[0].r === 5],
        ["Planet Breaker ToT 6.25 / 15 m", cyl(at("monkey_planetBreaker", "tot", 1))[0].r === 6.25 && cyl(at("monkey_planetBreaker", "tot", 1)).some(p => p.r === 15)],
        ["Titanic Earth Pulse TTO waves 3..7 m, BB 1..5 m", cyl(at("monkey_titanicEarthPulse", "tto", 1)).map(p => p.r).join() === "3,4,5,6,7" && cyl(at("monkey_titanicEarthPulse", "og", 1)).map(p => p.r).join() === "1,2,3,4,5"],
        ["Honor TTO + Honor Stand: Hate radius stays at the cast rank (TTO1102:Whale.<RPC_honor>d__170, r 18 + 6 x sLv)", cyl(at("whale_honor", "tto", 2, { honorStand: 1 }))[1].r === 30 && cyl(at("whale_honor", "og", 2, { honorStand: 1 }))[1].r === 30],
        ["Bison Charge Attack + Spin Hack: ToT 7.5 m, BB 7 m", cyl(at("bison_cAttack", "tot", 2, { spinHack: 1 }))[0].r === 7.5 && cyl(at("bison_cAttack", "og", 2, { spinHack: 1 }))[0].r === 7]
        , ["Moon Blade Reborn + Lunar Tempest r 3.75 / 5 (bible3, Reborn1027:Cat.cs:6287, :6329), off or BB 3 / 4", cyl(at("cat_moonBlade", "reborn", 2, { lunarTempest: 1 })).map(p => p.r).join() === "3.75,5" && cyl(at("cat_moonBlade", "reborn", 2, { lunarTempest: 0 })).map(p => p.r).join() === "3,4" && cyl(at("cat_moonBlade", "og", 2, { lunarTempest: 1 })).map(p => p.r).join() === "3,4"]
        , ["Moon Storm Reborn + Lunar Tempest rings 2.5, blast 3.75 (Reborn1027:Cat.cs:6554, :6596)", (() => { const r = cyl(at("cat_moonStorm", "reborn", 2, { lunarTempest: 1 })).map(p => p.r); return r.length === 8 && r.slice(0, 6).every(x => x === 2.5) && r.slice(6).every(x => x === 3.75); })()]
      ];
      for (const [label, ok] of chk) if (!ok) bad("server reach: " + label);
    }
    console.log("Reach playback vs damage sim: " + unexplained.length + " unexplained, " + Object.keys(REACH_STATIC_OK).length + " static on purpose");
  }
  // Panda reach: every dependency state gives positive sizes, and hand-checked goldens from the Panda.cs Find* calls
  {
    const dr = sandbox._depRanks, saved = { ...dr };
    const set = (o) => { for (const k of ["pndW59", "whlW59", "auraBlast", "ogreImpact", "tigerPounce", "qiBurst", "shadowFist", "rollTheDice", "wolfKatana", "bloodFang", "lastBlade", "giantStar", "frozenBreak", "deadlyFrost", "frostSpike", "entendedWave", "reachShieldBash", "reachKnightDeep", "tideCutter", "peninsulaAsunder", "spiralBlast", "divingPress"]) dr[k] = o[k] || 0; };
    const P = (id, rank, o, rM) => { set(o || {}); return sandbox._reachNormalize(SKILLS.find(x => x.id === id).reach, rank, rM); };
    const g = (label, ok, got) => { if (!ok) bad(`Panda golden ${label}${got !== undefined ? ": got " + JSON.stringify(got) : ""}`); };
    try {
      for (const sk of SKILLS) if (sk.class === "Panda" && sk.reach) for (let r = 1; r <= (sk.maxRank || 1); r++) for (const st of [{}, { pndW59: 1 }, { auraBlast: 1 }, { pndW59: 1, auraBlast: 1, ogreImpact: 1, tigerPounce: 1, qiBurst: 1, shadowFist: 5 }]) {
        for (const p of P(sk.id, r, st)) for (const k of ["r", "w", "l", "h"]) if (p[k] !== undefined && !(p[k] === "inf" || p[k] > 0)) bad(`${sk.id} rank ${r} ${JSON.stringify(st)}: ${k} = ${p[k]}`);
      }
      const nr = (a, b) => Math.abs(a - b) < 0.011;   // the combo chain rounds every stage to 0.01 m
      let c = P("panda_nAttack", 4); g("Combo 4: stage 1 x2, 2 x2, 3 x3, 4, 5 = 9 boxes; stage 5 is 6 to 3.2 wide, 4 long, 3 high, starting 9.3 m of chained dash on (-1 behind)", c.length === 9 && c[8].w === 6 && c[8].w2 === 3.2 && c[8].l === 4 && c[8].h === 3 && nr(c[8].z0, 8.3), c);
      c = P("panda_nAttack", 1); g("Combo 1 has stages 1-2 only: 0 / 1.0 m, then 2.8 / 3.6 m (stage 2 starts after stage 1's 2.0 m)", c.length === 4 && c[0].w === 2 && c[0].l === 2 && c[0].h === 1 && nr(c[0].z0, 0) && nr(c[1].z0, 1) && nr(c[2].z0, 2.8) && nr(c[3].z0, 3.6), c);
      c = P("panda_nAttack", 4, { auraBlast: 1 }); g("Aura Blast stage 5 (0.8 m back-step after the 9.3 m chain)", c[8].shape === "cylinder" && c[8].r === 2 && c[8].h === 3 && nr(c[8].z0, 8.5), c[8]);
      c = P("panda_nAttack", 4, { pndW59: 1 }); g("Force Gauntlet circles", c.length === 9 && c[0].r === 3 && c[4].r === 4 && c[7].r === 3 && c[8].r === 4 && c[8].h === 3, c);
      c = P("panda_nAttack", 4, { pndW59: 1, auraBlast: 1 }); g("Aura Blast ignores Force Gauntlet", c[8].r === 2 && c[8].anchor === "self", c[8]);
      c = P("panda_qiStrike", 1, { qiBurst: 1 }); g("Qi Burst 1+5", c[0].l === 6 && c[0].w === 2, c);
      c = P("panda_qiStrike", 1); g("Qi Strike starts 3.2 m ahead (16 x 0.2 s)", c.length === 1 && c[0].z0 === 3.2, c);
      c = P("panda_drunkenFist", 1); g("Drunken Fist: 4 hits at 0.6 / 1.5 / 2.41 / 3.85 m", c.length === 4 && [0.6, 1.5, 2.41, 3.85].every((d, i) => Math.abs(c[i].z0 - d) < 1e-9), c);
      c = P("panda_deathBlow", 1); g("Death Blow = Stasis Blow: 0.9 m", c.length === 1 && c[0].z0 === 0.9, c);
      c = P("panda_pummel", 1, { ogreImpact: 1 }); g("Pummel Ogre Impact: after a 1.6 m dash (16 x 0.1 s)", c[0].w === 4 && c[0].l === 3 && c[0].h === 3 && !c[0].rangeMod && c[0].z0 === 1.6, c);
      c = P("panda_threeSteps", 1); g("Three Steps: one 2x1x2 box at 1.2 / 2.4 / 4.9 m of dash, hits at 0.4 / 0.7 / 1.3 s", c.length === 3 && c[0].w === 2 && c[0].l === 1 && c[0].h === 2 && [1.2, 2.4, 4.9].every((d, i) => Math.abs(c[i].z0 - d) < 1e-9) && [0.4, 0.7, 1.3].every((t, i) => Math.abs(c[i].at - t) < 1e-9), c);
      c = P("panda_wind&cloud", 1); g("Wind & Cloud: 9 hits, the Panda drifting 0.9 / 1.8 / 2.1 / 2.1 / 2.1 / 2.1 / 2.3 / 2.5 / 2.9 m", c.length === 9 && [0.9, 1.8, 2.1, 2.1, 2.1, 2.1, 2.3, 2.5, 2.9].every((d, i) => Math.abs(c[i].z0 - d) < 1e-9) && Math.abs(c[8].at - 2.9) < 1e-9, c.map(b => b.z0));
      c = P("panda_rain&storm", 1); g("Rain & Storm: 4 hits at 1.5 / 3.3 / 5.1 / 6.3 m of drift (0.5 / 1.1 / 1.7 / 2.0 s)", c.length === 4 && [1.5, 3.3, 5.1, 6.3].every((d, i) => Math.abs(c[i].z0 - d) < 1e-9) && [0.5, 1.1, 1.7, 2.0].every((t, i) => Math.abs(c[i].at - t) < 1e-9), c.map(b => b.z0));
      c = P("panda_towerRush", 1, { ogreImpact: 1 }); g("Tower Rush Ogre Impact: r4 h6 after a 1.6 m dash", c[0].shape === "cylinder" && c[0].r === 4 && c[0].h === 6 && c[0].z0 === 1.6, c);
      c = P("panda_tigerToss", 1, { tigerPounce: 1 }); g("Tiger Pounce landing", c.length === 2 && c[1].r === 3 && c[1].h === 6 && c[1].anchor === "target", c);
      c = P("panda_waterMonkey", 2, { shadowFist: 5 }); g("Water Monkey Spirit Fist", c.length === 2 && c[0].w === 6 && c[0].l === 3 && c[0].z0 === -0.1 && c[1].z0 === 1.9, c);   // -1 / +1 plus a 0.9 m drift (3 x 0.3 s)
      c = P("panda_waterMonkey", 2); g("Water Monkey base", c[0].w === 4 && c[0].l === 2 && c[0].h === 3, c);
      c = P("panda_stasisBlow", 2, { shadowFist: 5 }); g("Stasis Blow Spirit Fist", c[0].w === 4 && c[0].l === 5 && c[0].h === 2 && c[0].z0 === 0.9, c);   // -2 plus a 2.9 m dash (3 x 0.3 s + 10 x 0.2 s)
      c = P("panda_waterCrane", 2, { shadowFist: 5 }); g("Water Crane Spirit Fist r5", c[0].r === 5 && c[0].h === 5, c);
      c = P("panda_wind&cloud", 2); g("Wind & Cloud r3 h2", c[0].r === 3 && c[0].h === 2, c);
      c = P("panda_rain&storm", 2, { shadowFist: 5 }); g("Rain & Storm Spirit Fist r6", c[0].r === 6, c);
      c = P("panda_heavenPalm", 2, { shadowFist: 5 }); g("Heaven Palm rank 2 + Spirit Fist r7", c[0].r === 7 && c[0].h === 2, c);
      c = P("panda_heavenPalm", 1); g("Heaven Palm rank 1 r4", c[0].r === 4, c);
      c = P("panda_risingDragons", 2); g("Rising Dragons: 8 uppercuts r3 h6 every 0.15 s from 0.6 s, then the r4 h3 finisher at 2.1 s", c.length === 9 && c.slice(0, 8).every((p, k) => p.r === 3 && p.h === 6 && Math.abs(p.at - (0.6 + 0.15 * k)) < 1e-6) && c[8].r === 4 && c[8].h === 3 && c[8].at === 2.1, c);
      c = P("panda_rushingFalcon", 2); g("Rushing Falcon: the 3.2-to-2 trapezoid (starts 0.5 m behind) after a 1.6 m dash (0.3 s), then 2x1x2 boxes at 2.8 m (0.5 s) and 4.4 m (0.7 s)", c.length === 3 && c[0].w === 3.2 && c[0].w2 === 2 && c[0].l === 2 && Math.abs(c[0].z0 - 1.1) < 1e-9 && c[1].l === 1 && Math.abs(c[1].z0 - 2.8) < 1e-9 && Math.abs(c[2].z0 - 4.4) < 1e-9 && [0.3, 0.5, 0.7].every((t, i) => Math.abs(c[i].at - t) < 1e-9), c);
      c = P("panda_ashura", 2); g("Ashura circle after the 3.6 m lunge", c[0].r === 3 && c[0].h === 3 && c[0].z0 === 3.6, c);
      c = P("panda_fuujinKen", 1); g("Fuujin Ken r12 h9", c[0].r === 12 && c[0].h === 9, c);
      c = P("panda_raijinKen", 1); g("Raijin Ken flat lock ring r35 (vFlat) + r8 h8", c[0].shape === "ring" && c[0].r === 35 && c[1].r === 8 && c[1].h === 8, c);
      c = P("panda_lotusPalm", 2); g("Lotus Palm 40 m lock = a flat ring", c[0].shape === "ring" && c[0].r === 40, c);
      // rangeMod (Enlarge 4 = x1.4, Reduce 4 = x0.6): only the sizes the Find* call multiplies by rangeMod scale
      c = P("panda_nAttack", 4, {}, 1.4); g("Combo stage 5 at x1.4 (start offset scales, the chained dash does not)", c[8].w === 8.4 && c[8].w2 === 4.48 && c[8].l === 5.6 && c[8].h === 4.2 && nr(c[8].z0, 7.9), c[8]);
      c = P("panda_nAttack", 4, { pndW59: 1 }, 1.4); g("Force Gauntlet circles ignore rangeMod", c[0].r === 3 && c[8].r === 4, c);
      c = P("panda_waterMonkey", 2, {}, 1.4); g("Water Monkey: height only", c[0].w === 4 && c[0].l === 2 && c[0].h === 4.2 && c[0].z0 === -0.1, c[0]);
      c = P("panda_qiStrike", 1, { qiBurst: 1 }, 1.4); g("Qi Strike: 1×rangeMod + 5, width and height scale", c[0].l === 6.4 && c[0].w === 2.8 && c[0].h === 2.8, c[0]);
      c = P("panda_stasisBlow", 2, {}, 0.6); g("Stasis Blow at x0.6: length and height", c[0].w === 2 && c[0].l === 2.4 && c[0].h === 1.2 && c[0].z0 === 0.9, c[0]);
      c = P("panda_rushingFalcon", 2, {}, 1.4); g("Rushing Falcon: the 0.5 m start is not scaled (the dash is not either)", c[0].w === 4.48 && Math.abs(c[0].z0 - 1.1) < 1e-9, c[0]);
      c = P("panda_ashura", 2, {}, 1.4); g("Ashura ignores rangeMod", c[0].r === 3, c[0]);
      c = P("panda_heavenPalm", 2, {}, 1.4); g("Heaven Palm r6 x1.4", c[0].r === 8.4 && c[0].h === 2.8 && c[0].rm === 1.4, c[0]);
      // Cat (Cat.cs Find* calls; KOIRnET4pM is the Cat's own transform)
      c = P("cat_nAttack", 1); g("Cat Combo 1: stage 1 after 2.4 m (3 x 0.2 + 9 x 0.2 s), stage 2 after 2.4 + 2.1 m", c.length === 2 && c[0].w === 2 && c[0].l === 3 && c[0].h === 2 && nr(c[0].z0, 1.4) && nr(c[1].z0, 3.5), c);
      c = P("cat_nAttack", 3); g("Cat Combo 3: stage 4 is 4 wide, hits 1.2 and 2.4 m after the 6.1 m chain", c.length === 6 && c[4].w === 4 && c[4].w2 === 4 && c[4].l === 3 && nr(c[4].z0, 6.3) && nr(c[5].z0, 7.5), c);
      c = P("cat_nAttack", 3, {}, 1.4); g("Cat Combo x1.4 scales size and start offset", c[4].w === 5.6 && c[4].l === 4.2 && c[4].h === 2.8 && nr(c[4].z0, 5.9), c[4]);
      c = P("cat_awareness", 2, {}, 1.4); g("Awareness r24 (not scaled), h3 x1.4", c[0].r === 24 && c[0].h === 4.2, c[0]);
      c = P("cat_fateDraw", 4, {}, 1.4); g("Fate Draw r15 h3 both scale", c[0].r === 21 && c[0].h === 4.2, c[0]);
      c = P("cat_doubleDown", 2); g("Double Down scan r24 + blast r1", c[0].r === 24 && c[0].h === 10 && c[1].r === 1 && c[1].h === 2 && c[1].anchor === "target", c);
      c = P("cat_doubleDown", 2, { rollTheDice: 1 }); g("Roll the Dice doubles the blast", c[1].r === 2, c[1]);
      c = P("cat_forwardLunge", 2); g("Forward Lunge: 4 flat 3 m hits at 0 / 0.9 / 1.8 / 2.7 m of dash (speed 9, 0.1 s apart) + a 4 m finisher at 3.6 m", c.length === 5 && c.slice(0, 4).every((b, i) => b.l === 3 && b.w === 2 && Math.abs(b.z0 - 0.9 * i) < 1e-9) && c[4].l === 4 && c[4].z0 === 3.6, c);
      c = P("cat_reverseThrust", 2, {}, 1.4); g("Reverse Thrust drawn behind and scaled, after a 2 m back-step (-10 x 0.2 s)", c[0].z0 === -6.2 && c[0].l === 4.2, c[0]);
      c = P("cat_heartRipper", 2, {}, 1.4); g("Heart Ripper r scales, h5 does not, 0.4 m ahead (2 x 0.2 s)", c[0].r === 1.4 && c[0].h === 5 && c[0].z0 === 0.4, c[0]);
      c = P("cat_moonBlade", 2, {}, 1.4); g("Moon Blade r4.2 / r5.6, h3, at 0.3 and 0.5 m of drift", c[0].r === 4.2 && c[1].r === 5.6 && c[0].h === 3 && c[0].z0 === 0.3 && c[1].z0 === 0.5, c);
      c = P("cat_backflip", 2); g("Backflip pass-through strip 2x4x2 starts 1 m ahead (4 x 0.25 s)", c.length === 1 && c[0].l === 4 && c[0].z0 === 1, c);
      c = P("cat_moonStorm", 2); g("Moon Storm 6 rings every 1.5 m + the 12 m blast twice (0.6 / 0.7 s)", c.length === 8 && c[5].z0 === 7.5 && c[6].z0 === 12 && c[6].r === 3 && c[7].z0 === 12 && c[6].at === 0.6 && c[7].at === 0.7, c);
      c = P("cat_deltaStrike", 1); g("Delta Strike rank 1: 2 to 12 wide, 6 long", c[0].w === 2 && c[0].w2 === 12 && c[0].l === 6 && c[0].h === 6, c);
      c = P("cat_deltaStrike", 2); g("Delta Strike rank 2: 2 to 18 wide, 8 long", c[0].w2 === 18 && c[0].l === 8, c);
      c = P("cat_pillagePlunge", 1); g("Pillage Plunge hit box 4x4x2 from 2 m behind, after a 2.4 m dash (24 x 0.1 s) + 6 m pass-through at the start", c[0].w === 4 && c[0].l === 4 && c[0].z0 === 0.4 && c[1].l === 6 && !c[1].z0, c);
      c = P("cat_supportFire", 1); const sfArea = c[0]; c = c.slice(1); g("Support Fire: a faint landing-area box (15 m wide, 20.14-28.09 m) and an endless run of r8 h3 shells from the six cannon lanes, landing 20-28.1 m ahead (the game's lowered arc), first shot after the 1 s set-up", sfArea.shape === "box" && sfArea.faint && sfArea.w === 15 && sfArea.z0 === 20.14 && sfArea.at === undefined && c.length === 48 && c.every(p => p.endless && p.r === 8 && p.h === 3 && [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5].includes(p.x0) && p.z0 >= 20 && p.z0 <= 28.1) && Math.min(...c.map(p => p.at)) >= 1.6 && c.filter(p => p.final).length === 12, c.slice(0, 2));
      c = P("cat_luckyCard", 4); g("Lucky Card 20 m", c[0].shape === "line" && c[0].l === 20, c);
      c = P("cat_damageRoulette", 2); g("Damage Roulette r24 h12", c[0].r === 24 && c[0].h === 12, c);
      // Wolf (Wolf.cs Find* calls, HwwoC6K6XP = the Wolf's own transform; every size x rangeMod unless the line says otherwise)
      c = P("wolf_nAttack", 1); g("Wolf Combo 1: stage 1 4x3x2 after a 3 m dash (6 x 0.5 s), stage 2 after 3.075 + 1.28 m", c.length === 2 && c[0].w === 4 && c[0].l === 3 && c[0].h === 2 && nr(c[0].z0, 2) && nr(c[1].z0, 3.355), c);
      c = P("wolf_nAttack", 3); g("Wolf Combo 3: stage 3 starts 1.5 m behind and is 3.5 long, stage 4 has a 4 high hit and a 2 high hit 2 m later (chain 5.675 m)", c.length === 5 && c[2].l === 3.5 && nr(c[2].z0, 4.175) && c[3].h === 4 && c[3].l === 3 && nr(c[3].z0, 5.235) && c[4].h === 2 && nr(c[4].z0, 7.235), c);
      c = P("wolf_nAttack", 3, { wolfKatana: 1 }); g("Wolf Combo Katana: fixed 4x8, stage 3 3 to 4 wide 8.5 long, no rangeMod", c.length === 5 && c[0].l === 8 && c[0].w === 4 && c[2].w === 3 && c[2].w2 === 4 && c[2].l === 8.5 && nr(c[2].z0, 4.175) && c[3].h === 4 && !c[0].rangeMod, c);
      c = P("wolf_nAttack", 3, { wolfKatana: 1 }, 1.8); g("Katana ignores rangeMod (Lunar Eclipse 2)", c[0].l === 8 && c[0].z0 === 2, c[0]);
      c = P("wolf_nAttack", 2, {}, 1.4); g("Wolf Combo x1.4 scales size and start offset (the chained dash does not)", c[2].l === 4.9 && nr(c[2].z0, 3.575) && c[2].w === 5.6 && c[2].h === 2.8, c[2]);
      c = P("wolf_cAttack", 1); g("Charge Attack: 4 to 12 wide, 30 long, 6 high, band lowered 2 m", c[0].w === 4 && c[0].w2 === 12 && c[0].l === 30 && c[0].h === 6 && c[0].z0 === -1 && c[0].y0 === -2, c);
      c = P("wolf_cAttack", 1, {}, 1.4); g("Charge Attack x1.4: sizes scale, the 2 m drop does not", c[0].l === 42 && c[0].w2 === 16.8 && c[0].h === 8.4 && c[0].z0 === -1.4 && c[0].y0 === -2, c[0]);
      c = P("wolf_braveSpirit", 1, {}, 1.4); g("Brave Spirit r15 h3 both scale", c[0].r === 21 && c[0].h === 4.2, c[0]);
      c = P("wolf_crusader", 1); g("Crusader 4x4x2, hit after a 2.8 m dash (speed 7 x 0.4 s): starts 1.8 m ahead of the cast point", c.length === 1 && c[0].w === 4 && c[0].l === 4 && c[0].h === 2 && c[0].z0 === 1.8, c);
      c = P("wolf_powerBreak", 1); g("Power Break rank 1: 2 wide, 4 long, after a 1.2 m dash (6 x 0.2 s)", c[0].w === 2 && c[0].l === 4 && c[0].h === 3 && c[0].z0 === 0.2, c);
      c = P("wolf_powerBreak", 2); g("Power Break rank 2: 6 long", c[0].l === 6, c);
      c = P("wolf_armorBreak", 1); g("Armor Break rank 1: 2 wide, 3 long, after a 1.5 m dash (5 x 0.3 s)", c[0].w === 2 && c[0].l === 3 && c[0].h === 3 && c[0].z0 === 0.5, c);
      c = P("wolf_armorBreak", 2); g("Armor Break rank 2: 4 wide, 5 long", c[0].w === 4 && c[0].l === 5, c);
      c = P("wolf_crossBreak", 3); g("Cross Break r5 h8 after a 3.2 m dash (5 x 0.4 s + 3 x 0.4 s)", c[0].r === 5 && c[0].h === 8 && Math.abs(c[0].z0 - 3.2) < 1e-9, c);
      c = P("wolf_grandCross", 1); g("Grand Cross r6 h8 at the mark + a 3D 30 m command range (faint sphere)", c.length === 2 && c[0].r === 6 && c[0].h === 8 && c[0].anchor === "target" && c[1].shape === "sphere" && c[1].r === 30 && c[1].faint === true, c);
      c = P("wolf_massResurrection", 2); g("Mass Resurrection r40 h12, band lowered 4 m", c[0].r === 40 && c[0].h === 12 && c[0].y0 === -4, c);
      c = P("wolf_bladeFang", 3); g("Blade Fang rank 3: 2x4x2 boxes, 1 + rank = 4 hits at 2.4 / 3.6 / 5.4 / 7.2 m of dash", c.length === 4 && c.every((b, i) => b.w === 2 && b.l === 4 && b.h === 2 && Math.abs(b.z0 - (-1 + [2.4, 3.6, 5.4, 7.2][i])) < 1e-9), c);
      c = P("wolf_bladeFang", 1, { bloodFang: 1 }); g("Blood Fang: 4 wide 5 long, rank 1 = 2 hits", c.length === 2 && c[0].w === 4 && c[0].l === 5, c);
      c = P("wolf_bladeFang", 3, { bloodFang: 1 }, 1.4); g("Blade Fang: only height and start scale (the dash does not)", c[0].w === 4 && c[0].l === 5 && c[0].h === 2.8 && c[0].z0 === 1, c[0]);
      c = P("wolf_artCancel", 2); g("Art Cancel 6x3x2, after a 6 m dash (10 x 0.6 s)", c[0].w === 6 && c[0].l === 3 && c[0].h === 2 && c[0].z0 === 5, c);
      c = P("wolf_counter", 2); g("Counter 4x5x3, 0.1 m back then 1.8 m forward = 1.7 m", c[0].w === 4 && c[0].l === 5 && c[0].h === 3 && c[0].z0 === -0.3, c);
      c = P("wolf_impulse", 2); g("Impulse trigger sphere r3", c[0].shape === "sphere" && c[0].r === 3, c);
      c = P("wolf_feralStrike", 4); g("Feral Strike: one 4x8x3 box, hit after a 4.8 m dash (speed 16 x 0.3 s), so it starts 1.2 m behind the cast point", c.length === 1 && c[0].w === 4 && c[0].l === 8 && c[0].h === 3 && c[0].z0 === -1.2, c);
      c = P("wolf_feralAssault", 1); g("Feral Assault: four 12-to-6 wide 8 long boxes 4.2 m apart (first at the cast point) + r6 finisher at 16.8 m, no rangeMod", c.length === 5 && c.slice(0, 4).every((b, i) => b.w === 12 && b.w2 === 6 && b.l === 8 && Math.abs(b.z0 - (-6 + 4.2 * i)) < 1e-9 && !b.rangeMod) && c[4].r === 6 && c[4].z0 === 16.8, c);
      c = P("wolf_dualBrand", 1); g("Dual Brand: r5 h3 circle (0.5 m ahead) at 1.2 and 2.4 m of dash, 4x5x4 box at 3.8 and 5 m", c.length === 4 && c[0].r === 5 && c[0].h === 3 && c[0].z0 === 1.7 && c[1].z0 === 2.9 && c[2].w === 4 && c[2].l === 5 && c[2].h === 4 && c[2].z0 === 3.8 && c[3].z0 === 5, c);
      c = P("wolf_thirdRend", 1); g("Third Rend 4x4x3 after a 1.1 m dash", c.length === 1 && c[0].w === 4 && c[0].l === 4 && c[0].h === 3 && c[0].z0 === 1.1, c);
      c = P("wolf_bladeSong", 1); g("Blade Song 2 to 4 wide 6 long, 0.4 m behind the cast point, 7 slashes every 0.2 s at rank 1", c.length === 7 && c.every((p, k) => p.w === 2 && p.w2 === 4 && p.l === 6 && p.z0 === -0.4 && Math.abs(p.at - 0.2 * (k + 1)) < 1e-6), c);
      c = sandbox._reachPartsWith(SKILLS.find(x => x.id === "wolf_crusader"), 1, { reachEnlarge: 0, reachReduce: 0, reachLunar: 1 }); g("Lunar Eclipse 1: x1.4 size and start, and the 2.8 m dash scales with moveMod (+40%) = 3.92", c[0].z0 === 2.52, c);
      { const E = [0, 0, 21.54], mp = P("penguin_meteora", 2), on = sandbox._reachOnEnemy(mp, E), gc = P("wolf_grandCross", 1);
        g("Meteora with Boldas in the 40 m lock ring: the impact circle is centred on him (21.54 m), not 6 m ahead", on.find(p => p.shape === "cylinder").anchor === "self" && on.find(p => p.shape === "cylinder").z0 === 21.54 && on.find(p => p.shape === "cylinder").onEnemy === true && on.find(p => p.shape === "ring") === mp.find(p => p.shape === "ring"), on.map(p => [p.shape, p.anchor, p.z0]));
        g("Meteora with Boldas out of the lock range (60 m): the usual 6 m ahead", sandbox._reachOnEnemy(mp, [0, 0, 60]) === mp && sandbox._reachOnEnemy(mp, null) === mp, 1);
        g("Grand Cross uses the 3D 30 m sphere: Boldas at 21.54 m is in range, at 35 m he is not", sandbox._reachOnEnemy(gc, E)[0].onEnemy === true && sandbox._reachOnEnemy(gc, [0, 0, 35]) === gc, 1);
        g("A skill with no lock marker (Tiger Toss) is left alone", (() => { const t = P("panda_tigerToss", 1, { tigerPounce: 1 }); return sandbox._reachOnEnemy(t, E) === t; })(), 1); }
      c = P("wolf_twinResonance", 1); g("Twin Resonance: 40 crescents (190 degrees, h2, 2 m thick: inner 1 + 0.8 x i, outer 3 + 0.8 x i), 0.4 s apart, five in the final picture", c.length === 40 && c.every((b, i) => b.shape === "sector" && b.angle === 190 && b.h === 2 && Math.abs(b.r0 - (1 + 0.8 * i)) < 0.051 && Math.abs(b.r - b.r0 - 2) < 0.0001 && Math.abs(b.at - 0.4 * i) < 0.0051) && c[0].r0 === 1 && c[0].r === 3 && c[39].r0 === 32.2 && c[39].r === 34.2 && c[39].at === 15.6 && c.filter(b => b.final !== false).length === 5, c.length);
      { const plan = sandbox._reachSeqPlan(c), vis = (i, t) => sandbox._reachSeqVis(c[i], t, plan);
        g("Twin Resonance playback: 40 phases 0.4 s apart, then 0.7 s of hold before the final picture", plan && plan.T.length === 40 && Math.abs(plan.tEnd - 16.3) < 1e-6, plan);
        g("Playback is instant: round 1 alone at 0 s, round 2 replaces it at 0.4 s, nothing before the start, only the last round just before the end", vis(0, -0.1) === 0 && vis(0, 0) === 1 && vis(1, 0) === 0 && vis(0, 0.39) === 1 && vis(0, 0.4) === 0 && vis(1, 0.4) === 1 && vis(1, 0.79) === 1 && vis(39, 15.9) === 1 && vis(38, 15.9) === 0, [vis(0, 0), vis(1, 0.4), vis(39, 15.9)]);
        g("Playback end: at tEnd the other final rounds start to fade in (0.45 s, subtle), the last round stays, the rounds not marked final stay hidden", vis(0, 16.29) === 0 && vis(0, 16.3) === 0 && vis(0, 16.5) > 0 && vis(0, 16.5) < 1 && vis(0, 16.8) === 1 && vis(11, 16.8) === 1 && vis(39, 16.3) === 1 && vis(5, 16.8) === 0 && c[5].final === false && c[11].final === true, [vis(0, 16.5), vis(39, 16.3), vis(5, 16.8)]); }
      c = P("wolf_bladeFang", 3); g("Blade Fang hit times 0.2 / 0.4 / 0.7 / 1.0 s", [0.2, 0.4, 0.7, 1].every((t, i) => Math.abs(c[i].at - t) < 1e-9), c.map(b => b.at));
      { const cm = (id, rank, o) => sandbox._reachColorMap(P(id, rank, o)), uniq = (arr) => new Set(arr).size === arr.length, fin = (id) => { const ps = P(id, 1); return sandbox._reachColorMap(ps).filter((_, k) => ps[k].final !== false); };
        g("No two hits of a skill share a colour, even when the shape changes between them (Dual Brand circle then box, the Wolf combo stages, Blade Fang, Arctic Wind, Sweep, the Panda combo)", uniq(cm("wolf_dualBrand", 1)) && uniq(cm("wolf_nAttack", 3)) && uniq(cm("wolf_bladeFang", 3)) && uniq(cm("penguin_arcticWind", 3, { deadlyFrost: 1 })) && uniq(cm("whale_sweep", 2)) && uniq(cm("panda_nAttack", 4)), [cm("wolf_dualBrand", 1), cm("wolf_nAttack", 3)]);
        g("Twin Resonance: the five rounds of the final picture have five different colours, and neighbouring rounds differ during the playback", uniq(fin("wolf_twinResonance")) && (() => { const m = cm("wolf_twinResonance", 1); return m.every((x, i) => i === 0 || x !== m[i - 1]); })(), fin("wolf_twinResonance"));
        g("A skill with no timed hit keeps its group colours (Meteora: 4-colour scheme)", cm("penguin_meteora", 2).every(x => ["#f4f1e8", "#e5483f", "#d4af37", "#aeb4bd"].includes(x)), cm("penguin_meteora", 2)); }
      c = P("wolf_nAttack", 3); g("Wolf Combo hit times follow the game schedule (stage 2 anchored at 0.8 s, 3 at 1.44 s, 4 at 1.97 s): 0.65, 1.28, 1.77, 2.27, 2.77 s", [0.65, 1.28, 1.77, 2.27, 2.77].every((t, i) => Math.abs(c[i].at - t) < 0.0051), c.map(b => b.at));
      c = P("cat_nAttack", 3); g("Cat Combo hit times: 0.4, 1.0 (stage 2 anchored at 0.6), 1.5 / 1.7 (1.2), 2.0 / 2.2 (1.7) s", [0.4, 1.0, 1.5, 1.7, 2.0, 2.2].every((t, i) => Math.abs(c[i].at - t) < 0.0051), c.map(b => b.at));
      c = P("panda_nAttack", 4); g("Panda Combo hit times: 0.1 / 0.3, 0.8 / 1.0 (0.6), 1.7 / 1.9 / 2.1 (1.5), 2.9 (2.4), 3.3 (3.0) s", [0.1, 0.3, 0.8, 1.0, 1.7, 1.9, 2.1, 2.9, 3.3].every((t, i) => Math.abs(c[i].at - t) < 0.0051), c.map(b => b.at));
      c = P("whale_nAttack", 2); g("Whale Combo hit times: 0.5, 1.2 / 1.5 (stage 2 anchored at 0.8), 2.3 (1.8) s", [0.5, 1.2, 1.5, 2.3].every((t, i) => Math.abs(c[i].at - t) < 0.0051), c.map(b => b.at));
      c = P("penguin_arcticWind", 3, { deadlyFrost: 1 }); g("Arctic Wind: 8 hits, 0.2 s apart", c.length === 8 && Math.abs(c[7].at - 1.4) < 1e-9, c.map(b => b.at));
      c = P("wolf_feralAssault", 1); g("Feral Assault: boxes at 0 / 0.3 / 0.6 / 0.9 s, the ring at 1.2 s", [0, 0.3, 0.6, 0.9, 1.2].every((t, i) => Math.abs(c[i].at - t) < 1e-9), c.map(b => b.at));
      c = P("wolf_twinResonance", 1);
      // Penguin (Penguin.cs, ManaVortex.cs, Penguin_iceBlock.cs, Penguin_tornado.cs; sizes x rangeMod only where the card says rangeMod)
      c = P("penguin_nAttack", 1); g("Penguin Combo: a 19.6 m projectile line (14 m/s x 1.4 s)", c.length === 1 && c[0].shape === "line" && c[0].l === 19.6, c);
      c = P("penguin_nAttack", 1, {}, 1.4); g("Penguin Combo x1.4 = 27.44 m", c[0].l === 27.44, c[0]);
      c = P("penguin_cAttack", 1); g("Mana Field: a 3D sphere r8 (sqrMagnitude < 64), ticking every 1 s while charging (endless)", c.length > 1 && c.every(p => p.shape === "sphere" && p.r === 8 && p.endless) && c[1].at - c[0].at === 1, c.slice(0, 2));
      c = P("panda_cAttack", 1); g("Aura Field: a 3D sphere r8 (sqrMagnitude < 64), ticking every 1 s while charging (endless)", c.length > 1 && c.every(p => p.shape === "sphere" && p.r === 8 && p.endless) && c[1].at - c[0].at === 1, c.slice(0, 2));
      c = P("penguin_manaMissile", 4); g("Mana Missile: 40 m lock ring + a 36 m flight line", c.length === 2 && c[0].shape === "ring" && c[0].r === 40 && c[1].shape === "line" && c[1].l === 36, c);
      c = P("penguin_manaArc", 4); g("Mana Arc r3 h3", c[0].r === 3 && c[0].h === 3, c);
      c = P("penguin_dispell", 2, {}, 1.4); g("Dispell r5 h3, both scale", c[0].r === 7 && c[0].h === 4.2, c[0]);
      c = P("penguin_fallingStars", 2); g("Falling Stars rank 2: search r16 h6, burst r2 h4 at the target", c.length === 2 && c[0].r === 16 && c[0].h === 6 && c[1].r === 2 && c[1].h === 4 && c[1].anchor === "target", c);
      c = P("penguin_fallingStars", 2, { giantStar: 1 }); g("Giant Star: burst r3, the search radius stays 16 (FloorToInt(1.5) = 1)", c[0].r === 16 && c[1].r === 3, c);
      c = P("penguin_fallingComets", 1); g("Falling Comets: lock ring, scatter -8..+7 (15 square, z0 -8), blast r6 h4", c.length === 3 && c[1].w === 15 && c[1].z0 === -8 && c[1].x0 === -0.5 && c[2].r === 6 && c[2].h === 4, c);
      c = P("penguin_fallingComets", 1, { giantStar: 1 }); g("Giant Star: scatter -10..+9 (19 square), blast r9", c[1].w === 19 && c[1].z0 === -10 && c[2].r === 9, c);
      // Reborn bible3: FloorToInt now wraps (Giant Star ? 1.5 : 1) x (8 + 4 x lv) (Reborn1027:Penguin.cs:2738), and the comets land on -8..+8 / -10..+10 (:3120, :3134)
      { const RB = (id, rank, o) => { set(o || {}); return sandbox._reachNormalize(SKILLS.find(x => x.id === id).servers.reborn.reach, rank); };
        c = RB("penguin_fallingStars", 1); const c2 = RB("penguin_fallingStars", 2), g1 = RB("penguin_fallingStars", 1, { giantStar: 1 }), g2 = RB("penguin_fallingStars", 2, { giantStar: 1 });
        g("Reborn Falling Stars search r12 / r16, Giant Star r18 / r24 (burst r2 / r3)", c[0].r === 12 && c2[0].r === 16 && g1[0].r === 18 && g2[0].r === 24 && c[1].r === 2 && g2[1].r === 3 && g2.every(p => p.src), [c[0].r, c2[0].r, g1[0].r, g2[0].r]);
        c = RB("penguin_fallingComets", 1); const gc = RB("penguin_fallingComets", 1, { giantStar: 1 });
        g("Reborn Falling Comets scatter -8..+8 (16 square, z0 -8, centred), Giant Star -10..+10 (20 square), blast r6 / r9", c[1].w === 16 && c[1].z0 === -8 && !c[1].x0 && c[2].r === 6 && gc[1].w === 20 && gc[1].z0 === -10 && gc[2].r === 9, [c[1], gc[1]]); }
      c = P("penguin_manaVortex", 3); g("Mana Vortex rank 3: r24 h6, 5 m ahead", c[0].r === 24 && c[0].h === 6 && c[0].z0 === 5, c);
      c = P("penguin_novaFlare", 1); g("Nova Flare: the vortex radii 16 / 20 / 24", c.length === 3 && c[0].r === 16 && c[1].r === 20 && c[2].r === 24 && c.every(p => p.h === 6), c);
      c = P("penguin_meteora", 2); g("Meteora rank 2: lock ring + r12 h6 at the target", c[1].r === 12 && c[1].h === 6 && c[1].anchor === "target", c);
      c = P("penguin_frozenBlast", 4); g("Frozen Blast rank 4: r6 h3 around the locked target", c[1].r === 6 && c[1].h === 3 && c[1].anchor === "target", c);
      c = P("penguin_frozenBlast", 4, { frozenBreak: 1 }); g("Frozen Break: +2 m", c[1].r === 8, c);
      c = P("penguin_arcticWind", 3); g("Arctic Wind: 4 boxes 4 to 5 wide, 4 long, 3 high, the wind moving 1 m per hit from the cast point", c.length === 4 && c.every((b, i) => b.w === 4 && b.w2 === 5 && b.l === 4 && b.h === 3 && b.z0 === i), c);
      c = P("penguin_arcticWind", 3, { deadlyFrost: 1 }); g("Deadly Frost: 8 boxes, the last at 7 m", c.length === 8 && c[7].z0 === 7, c);
      c = P("penguin_iceShield", 1); g("Ice Shield: lock ring only", c.length === 1 && c[0].shape === "ring", c);
      c = P("penguin_iceShield", 1, { frostSpike: 1 }); g("Frost Spike: r5 h3 around the holder", c.length === 2 && c[1].r === 5 && c[1].h === 3, c);
      c = P("penguin_iceBlock", 2); g("Ice Block rank 2: 5 blocks 1.5 m apart, r12 h6, 1.5 m ahead", c.length === 5 && c[0].x0 === -3 && c[4].x0 === 3 && c.every(p => p.r === 12 && p.h === 6 && p.z0 === 1.5), c);
      c = P("penguin_tornado", 3); g("Tornado rank 3: r3 h4 + a 30 m flat leash", c[0].r === 3 && c[0].h === 4 && c[1].shape === "ring" && c[1].r === 30, c);
      c = P("penguin_blizzard", 2); g("Blizzard rank 2: r12 h6 round the target", c[1].r === 12 && c[1].h === 6, c);
      c = P("penguin_arcticEmperor", 2); g("Arctic Emperor r8 h6", c[0].r === 8 && c[0].h === 6, c);
      c = P("penguin_parallelShift", 1); g("Parallel Shift r6 h3", c[0].r === 6 && c[0].h === 3, c);
      c = P("penguin_cosmicFriday", 1); g("Cosmic Friday r3 h3", c[0].r === 3 && c[0].h === 3, c);
      for (const id of ["penguin_mpTransfer", "penguin_manaBurn", "penguin_snowMan", "penguin_absoluteZero", "penguin_snowBall"]) { c = P(id, 1); g(id + ": 40 m lock ring only", c.length === 1 && c[0].shape === "ring" && c[0].r === 40, c); }
      // Whale (Whale.cs, Whale_overPresence.cs; sizes x rangeMod only where the card says rangeMod)
      c = P("whale_nAttack", 1); g("Whale Combo rank 1: stage 1 at 0.8 m, stage 2 at 1.6 and 2.4 m, 3x4x2 boxes, no Star Spear sphere until its toggle is on", c.length === 3 && c[0].w === 3 && c[0].l === 4 && c[0].h === 2 && Math.abs(c[0].z0 - 0.8) < 0.011 && Math.abs(c[1].z0 - 1.6) < 0.011 && Math.abs(c[2].z0 - 2.4) < 0.011, c);
      c = P("whale_nAttack", 1, { whlW59: 1 }); g("Star Spear on: the faint r9 sphere", c.length === 4 && c[3].shape === "sphere" && c[3].r === 9 && c[3].faint === true, c);
      c = P("whale_nAttack", 2, { entendedWave: 1, whlW59: 1 }); g("Whale Combo rank 2 + Entended Wave: stages 1-2 3x7, stage 3 4x7, Star Spear r12", c.length === 5 && c[0].l === 7 && c[3].w === 4 && c[3].l === 7 && c[4].r === 12, c);
      c = P("whale_nAttack", 2, {}, 1.4); g("Whale Combo x1.4: width and height scale, length does not", c[0].w === 4.2 && c[0].h === 2.8 && c[0].l === 4 && c[3].w === 5.6, c);
      c = P("whale_cAttack", 1, { reachShieldBash: 1, reachKnightDeep: 1 }); g("Charge Attack: Shield Bash r3 h3 (x rangeMod) + Knight of the Deep r4 h3", c.length > 2 && c[0].r === 3 && c[0].h === 3 && c[0].rangeMod === true && c.slice(1).every(p => p.r === 4 && p.h === 3 && p.endless) && c[2].at - c[1].at === 0.5, c.slice(0, 3));
      c = P("whale_cAttack", 1, { reachShieldBash: 1, reachKnightDeep: 1 }, 1.4); g("Charge Attack x1.4: Shield Bash scales, Knight of the Deep does not", c[0].r === 4.2 && c[0].h === 4.2 && c[1].r === 4, c);
      c = P("whale_cAttack", 1, { reachShieldBash: 0, reachKnightDeep: 1 }); g("Charge Attack with Shield Bash off keeps only the Knight cylinder (endless, every 0.5 s)", c.length > 1 && c.every(p => p.r === 4 && p.endless), c.slice(0, 2));
      c = P("whale_sweep", 2); g("Sweep: first r4 h3 at 0.71 m (back-step then 9 x 0.1 s), second r5 h3 at 2.51 m", c.length === 2 && c[0].r === 4 && c[0].h === 3 && c[0].z0 === 0.71 && c[1].r === 5 && c[1].h === 3 && c[1].z0 === 2.51, c);
      c = P("whale_sweep", 2, { tideCutter: 1 }, 1.4); g("Tide Cutter: first r6 (radius does not scale), height and the second hit scale", c[0].r === 6 && c[0].h === 4.2 && c[1].r === 7 && c[1].h === 4.2, c);
      c = P("whale_honor", 2); g("Honor rank 2: friends r15 h3, Hate r30 h6", c.length === 2 && c[0].r === 15 && c[0].h === 3 && c[1].r === 30 && c[1].h === 6, c);
      c = P("whale_shieldRush", 1, {}, 1.4); g("Shield Rush 2x2x3 all x rangeMod, dash 0.6 m per rank (6 x rank x 0.1 s) does not scale", c[0].w === 2.8 && c[0].l === 2.8 && c[0].h === 4.2 && c[0].z0 === 0.6, c);
      c = P("whale_shieldRush", 2); g("Shield Rush rank 2 dashes 1.2 m", c[0].z0 === 1.2, c);
      c = P("whale_swallow", 1); g("Swallow: 40 m lock ring + the 2x2x3 swallow box", c.length === 2 && c[0].shape === "ring" && c[0].r === 40 && c[1].w === 2 && c[1].l === 2 && c[1].h === 3, c);
      c = P("whale_gobbleUp", 1); g("Gobble Up r3 h3 at the swallowed target", c[0].r === 3 && c[0].h === 3 && c[0].anchor === "target", c);
      c = P("whale_peninsulaImpale", 2); g("Peninsula Impale 2x6x3, rank 2 = 10 hits at 0.6, 1.0, ... 4.2 m", c.length === 10 && c[0].w === 2 && c[0].l === 6 && c[0].h === 3 && c[0].z0 === 0.6 && c[1].z0 === 1 && c[9].z0 === 4.2, c);
      c = P("whale_peninsulaImpale", 1); g("Peninsula Impale rank 1 = 6 hits", c.length === 6, c);
      c = P("whale_peninsulaImpale", 2, { peninsulaAsunder: 1 }); g("Peninsula Asunder: 3x12", c[0].w === 3 && c[0].l === 12, c);
      c = P("whale_peninsulaRound", 2); g("Peninsula Round 3x4x3 after a 0.6 m dash, 7 hits every 0.4 s at rank 2, + a faint r20 redirect sphere", c.length === 8 && c[0].w === 3 && c[0].l === 4 && c[0].z0 === 0.6 && c[6].z0 === 0.6 && c[0].at === 0.2 && c[6].at === 2.6 && c[7].shape === "sphere" && c[7].r === 20 && c[7].faint === true, c);
      c = P("whale_peninsulaRound", 2, { peninsulaAsunder: 1 }); g("Peninsula Asunder: 6x5 from 1 m behind, after the 0.6 m dash", c[0].w === 6 && c[0].l === 5 && c[0].z0 === -0.4, c);
      c = P("whale_12thKingdomKnight", 2); g("12th Kingdom Knight: faint sphere r8", c[0].shape === "sphere" && c[0].r === 8 && c[0].faint === true, c);
      c = P("whale_hydroBlast", 4); g("Hydro Blast: lock ring + r1 h6 at the target", c.length === 2 && c[0].shape === "ring" && c[1].r === 1 && c[1].h === 6 && c[1].anchor === "target", c);
      c = P("whale_hydroBlast", 4, { spiralBlast: 1 }); g("Spiral Blast: r2", c[1].r === 2, c);
      c = P("whale_whaleWave", 2); g("Whale Wave r6 h3", c[0].r === 6 && c[0].h === 3, c);
      c = P("whale_whaleWave", 2, { divingPress: 1 }, 1.4); g("Diving Press: r9, only the height scales", c[0].r === 9 && c[0].h === 4.2, c);
      c = P("whale_malStorm", 2); g("Mal Storm r8 h5", c[0].r === 8 && c[0].h === 5, c);
      c = P("whale_malStorm", 2, { divingPress: 1 }, 1.4); g("Diving Press: r12, height x1.4", c[0].r === 12 && c[0].h === 7, c);
      c = P("whale_callToArm", 1); g("Call To Arm r12 h3", c[0].r === 12 && c[0].h === 3, c);
      c = P("whale_megalodon", 2); g("Megalodon rank 2: lock ring, suction r5 h5 at 0 / 1 / 2 / 3 s, bite r7 h10 at 4 / 5.5 s", c.length === 7 && [1, 2, 3, 4].every((i, k) => c[i].r === 5 && c[i].h === 5 && c[i].at === k) && c[5].r === 7 && c[5].h === 10 && c[5].at === 4 && c[6].at === 5.5, c);
      c = P("whale_bubbleBurst", 1); g("Bubble Burst: r12 h3 blast + the 200 m search (faint, not used for the zoom)", c.length === 2 && c[0].r === 12 && c[1].r === 200 && c[1].h === 50 && c[1].faint === true && c[1].noZoom === true && sandbox._reachBadgeText(c) === "r 12m", c);
      c = P("whale_bowlingWhale", 1); g("Bowling Whale r3 h3", c[0].r === 3 && c[0].h === 3, c);
      c = P("whale_grandTide", 1); g("Grand Tide 16x7x4 from 4 m behind", c[0].w === 16 && c[0].l === 7 && c[0].h === 4 && c[0].z0 === -4, c);
      c = P("whale_overPresence", 2); g("Over Presence: the prefab's SphereCollider r6", c[0].shape === "sphere" && c[0].r === 6, c);
      c = P("whale_flyingShield", 1); g("whale_flyingShield: range lives in the prefab / animation, badge ?", c.length === 1 && c[0].unknown === true, c);
      c = P("whale_javelin", 1); g("whale_javelin: the traced flight, 10 timed 0.25 m boxes from the hand (2.2 m up) down to the ground ~20 m ahead", c.length === 10 && c.every(p => p.shape === "box" && p.w === 0.25) && c[0].yBand[1] > 2.2 && c[9].yBand[0] < 0.2 && c[9].z0 + c[9].l > 19 && c[9].z0 + c[9].l < 24 && c[0].at >= 0.5, c.slice(0, 2));
      for (const id of ["whale_bubbleShield", "whale_heavyWeight", "whale_rejuvenate", "whale_homingShield"]) { c = P(id, 1); g(id + ": 40 m lock ring only", c.length === 1 && c[0].shape === "ring" && c[0].r === 40, c); }
      // preview toggles: Lunar Eclipse adds 0.4 per level to the Enlarge / Reduce factor, so Enlarge 4 + Lunar 1 = x1.8 and Lunar 2 alone = x1.8
      {
        const ct = SKILLS.find(x => x.id === "wolf_counter");
        c = sandbox._reachPartsWith(ct, 1, { reachEnlarge: 0, reachReduce: 0, reachLunar: 2 }); g("preview Lunar Eclipse 2 = x1.8 on Counter", c[0].l === 9 && c[0].w === 7.2 && c[0].z0 === -0.54, c[0]);   // -3.6 (x1.8 start) + the 1.7 m dash x1.8 moveMod
        c = sandbox._reachPartsWith(ct, 1, { reachEnlarge: 4, reachReduce: 0, reachLunar: 1 }); g("preview Enlarge 4 + Lunar 1 = x1.8", c[0].l === 9, c[0]);
      }
      // Overlord's aura follows the body, not rangeMod (user 2026-10-29): the popup offers the body-size toggles when a part's size changes with Enlarge 1
      {
        const ol = SKILLS.find(x => x.id === "bison_overlord");
        c = sandbox._reachPartsWith(ol, 1, { reachTitan: 2 }); g("preview Overlord Titan Form 2 = 18 m aura", c[0].r === 18, c[0]);
        c = sandbox._reachPartsWith(ol, 1, { reachEnrage: 4 }); g("preview Overlord Enrage 4 = 12 m aura", c[0].r === 12, c[0]);
        g("popup offers the body-size toggles (scalesWithRm compares part sizes with Enlarge 1)", /const scalesWithRm = [^\n]*reachEnlarge: 1/.test(html));
      }
      // the popup preview reads its own toggle state and leaves the card's alone
      set({});
      const qs = SKILLS.find(x => x.id === "panda_qiStrike");
      c = sandbox._reachPartsWith(qs, 1, { qiBurst: 1, reachEnlarge: 4, reachReduce: 0 }); g("preview override: Qi Burst on at x1.4", c[0].l === 6.4, c[0]);
      c = sandbox._reachNormalize(qs.reach, 1); g("card state untouched after a preview", c[0].l === 1 && dr.qiBurst === 0, c[0]);
      c = sandbox._reachPartsWith(qs, 1, { qiBurst: 0, reachEnlarge: 0, reachReduce: 4 }); g("preview Reduce 4 = x0.6", c[0].l === 0.6 && c[0].w === 1.2, c[0]);
    } finally { for (const k of Object.keys(dr)) if (!(k in saved)) delete dr[k]; Object.assign(dr, saved); }
  }
  // reachControls: a plain dep (id, minRank, maxRank) or {dep, onRank, offRank}
  for (const sk of SKILLS) for (const c of sk.reachControls || []) {
    const ok = c.dep ? (c.dep.id && Number.isInteger(c.onRank) && Number.isInteger(c.offRank) && c.onRank !== c.offRank && c.onRank <= c.dep.maxRank && c.offRank >= c.dep.minRank) : (c.id && Number.isInteger(c.minRank) && Number.isInteger(c.maxRank));
    if (!ok) bad(`${sk.id}: bad reachControls entry ${JSON.stringify(c.dep ? { dep: c.dep.id, on: c.onRank, off: c.offRank } : c.id)}`);
  }
  // hero models: every embedded class model decodes to matching vertex / uv counts, in-range indices and a PNG skin
  {
    // a model line is one object literal: { v, uv, t, tex, extra: [{ v, uv, t, tex }, ...] } (extra = static accessories such as hair)
    const REACH_MODELS = vm.runInContext("REACH_MODELS", sandbox);
    let models = 0;
    // textures: a PNG or WebP data URL, "#name" (REACH_TEX, shared by several models) or "@Model" (that model's own skin); "base" variants reuse another model (user 2026-10-16)
    const REACH_TEX = vm.runInContext("REACH_TEX", sandbox);
    const imgOk = (t) => { const tex = String(t); if (tex[0] === "#") return !!REACH_TEX[tex.slice(1)] && imgOk(REACH_TEX[tex.slice(1)]); if (tex[0] === "@") return tex.slice(1) in REACH_MODELS; const b = Buffer.from(tex.replace(/^data:image\/(png|webp);base64,/, ""), "base64"); return b.readUInt32BE(0) === 0x89504e47 || (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP"); };
    const partInfo = (name, p, label) => {
      const vb = Buffer.from(p.v, "base64"), ub = Buffer.from(p.uv, "base64"), tb = Buffer.from(p.t, "base64");
      const nv = vb.length / 6, nu = ub.length / 4, nt = tb.length / 6;
      let maxI = 0; for (let i = 0; i < tb.length; i += 2) maxI = Math.max(maxI, tb.readUInt16LE(i));
      let minY = Infinity, maxY = -Infinity; for (let i = 0; i < vb.length; i += 6) { const y = vb.readInt16LE(i + 2) / 1000; minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
      if (!Number.isInteger(nv) || nv !== nu || !Number.isInteger(nt) || maxI >= nv || !imgOk(p.tex)) bad("model " + name + " " + label + ": " + nv + " verts, " + nu + " uvs, " + nt + " tris, max index " + maxI);
      return { nv, nt, minY, maxY };
    };
    for (const [name, def] of Object.entries(REACH_MODELS)) {
      models++;
      if (def.base){   // a variant: the base model's parts plus its own extras (Monkey forms, Gadina 4 with its weapons)
        if (!(def.base in REACH_MODELS)) bad("model " + name + ": base " + def.base + " has no REACH_MODELS entry");
        const vx = (def.extra || []).map((q, i) => partInfo(name, q, "extra " + i));
        const PIN = { MonkeyEarthForm: [[2235, 1948]], Gadina4: [[443, 356], [541, 394]] };   // gadinaArmor_tri, phoenixArmor_tri; Gadina_Sword4 / Gadina_Shield4
        if (PIN[name] && JSON.stringify(vx.map(x => [x.nv, x.nt])) !== JSON.stringify(PIN[name])) bad("model " + name + ": extras " + JSON.stringify(vx.map(x => [x.nv, x.nt])) + ", expected " + JSON.stringify(PIN[name]));
        if (name === "MonkeyEarthForm" && vx[0] && (vx[0].minY < 0 || vx[0].maxY > 2)) bad("model MonkeyEarthForm: the arms should float round the Monkey (0-2 m), got " + vx[0].minY + "-" + vx[0].maxY);
        continue;
      }
      const body = partInfo(name, def, "body");
      if (body.minY < -0.05 || body.maxY < 0.3) bad("model " + name + ": stands from " + body.minY + " to " + body.maxY + " m (feet should be on the ground)");
      if (name === "Cat" && (body.nv !== 1687 || body.nt !== 1812)) bad("model Cat: " + body.nv + " verts / " + body.nt + " tris, the game armor mesh has 1687 / 1812");
      if (name === "Panda" && (body.nv !== 1573 || body.nt !== 1212)) bad("model Panda: " + body.nv + " verts / " + body.nt + " tris, the game mesh has 1573 / 1212");
      if (name === "Wolf" && (body.nv !== 2054 || body.nt !== 1929)) bad("model Wolf: " + body.nv + " verts / " + body.nt + " tris, the game armor mesh (Wolf_standard_tri) has 2054 / 1929");
      if (name === "Wolf") { const wx = (def.extra || []).map((p, i) => partInfo(name, p, "extra " + i)); if (wx.length !== 1 || wx[0].nv !== 382 || wx[0].nt !== 246) bad("model Wolf: extras should be the standard sword in both hands (2 x 191 verts / 2 x 123 tris), got " + JSON.stringify(wx)); }
      const extras = (def.extra || []).map((p, i) => partInfo(name, p, "extra " + i));
      if (name === "Penguin") {
        // armors/Penguin_standard_tri.asset 1074 / 1212; extras = the standard hat c_pgn10 (Penguin_standardHat_tri 218 / 222, on the Hat1 bone with Euler(-20, -80, -115)) and the standard wand w_pgn10 (WP_Penguin_01 106 / 130, mount_Hand_L)
        if (body.nv !== 1074 || body.nt !== 1212) bad("model Penguin: " + body.nv + " verts / " + body.nt + " tris, the game armor mesh (Penguin_standard_tri) has 1074 / 1212");
        if (extras.length !== 2 || extras[0].nv !== 218 || extras[0].nt !== 222 || extras[1].nv !== 106 || extras[1].nt !== 130) bad("model Penguin: extras should be the standard hat (218 / 222) and the standard wand (106 / 130), got " + JSON.stringify(extras));
      }
      if (name === "Whale") {
        // armors/Whale_standard_tri.asset 1471 / 1692 (the standard armor, no hat); extras = standardLance in mount_Hand_R (WhaleEquipment.EquipWeapon nHand == 1, 141 / 76) and standardShield in mount_Hand_L (172 / 148), identity local transform
        if (body.nv !== 1471 || body.nt !== 1692) bad("model Whale: " + body.nv + " verts / " + body.nt + " tris, the game armor mesh (Whale_standard_tri) has 1471 / 1692");
        if (extras.length !== 2 || extras[0].nv !== 141 || extras[0].nt !== 76 || extras[1].nv !== 172 || extras[1].nt !== 148) bad("model Whale: extras should be the standard lance (141 / 76) and the standard shield (172 / 148), got " + JSON.stringify(extras));
      }
      if (name === "Bison") {
        // armors/Bison_standard_tri 2964 / 2165 (no hat); extra = standardAxe (Bison_standardAxe_tri 292 / 172) in HandMount_R
        if (body.nv !== 2964 || body.nt !== 2165) bad("model Bison: " + body.nv + " verts / " + body.nt + " tris, the game armor mesh (Bison_standard_tri) has 2964 / 2165");
        if (extras.length !== 1 || extras[0].nv !== 292 || extras[0].nt !== 172) bad("model Bison: the extra should be the standard axe (292 / 172), got " + JSON.stringify(extras));
      }
      if (name === "Sheep") {
        // armors/Sheep_standard_tri 2484 / 1888 (no hat); extra = standardBook (75 / 56) in mount_Hand_L
        if (body.nv !== 2484 || body.nt !== 1888) bad("model Sheep: " + body.nv + " verts / " + body.nt + " tris, the game armor mesh (Sheep_standard_tri) has 2484 / 1888");
        if (extras.length !== 1 || extras[0].nv !== 75 || extras[0].nt !== 56) bad("model Sheep: the extra should be the standard book (75 / 56), got " + JSON.stringify(extras));
      }
      if (name === "Rabbit") {
        // armors/Rabbit_standard_tri 1687 / 1838; extras = starting hat standardHat (147 / 296, Head bone Euler(0,-90,90)) and standardGun (494 / 290, mountHand_R)
        if (body.nv !== 1687 || body.nt !== 1838) bad("model Rabbit: " + body.nv + " verts / " + body.nt + " tris, the game armor mesh (Rabbit_standard_tri) has 1687 / 1838");
        if (extras.length !== 2 || extras[0].nv !== 147 || extras[0].nt !== 296 || extras[1].nv !== 494 || extras[1].nt !== 290) bad("model Rabbit: extras should be the standard hat (147 / 296) and the standard gun (494 / 290), got " + JSON.stringify(extras));
      }
      if (name === "Bat") {
        // armors/Bat_standard_tri 2351 / 2398 (no hat); extra = standardWand (175 / 98) in mount_Hand_L
        if (body.nv !== 2351 || body.nt !== 2398) bad("model Bat: " + body.nv + " verts / " + body.nt + " tris, the game armor mesh (Bat_standard_tri) has 2351 / 2398");
        if (extras.length !== 1 || extras[0].nv !== 175 || extras[0].nt !== 98) bad("model Bat: the extra should be the standard wand (175 / 98), got " + JSON.stringify(extras));
      }
      if (name === "MonkeyFireAvatar" && (body.nv !== 2347 || body.nt !== 3993 || extras.length)) bad("model MonkeyFireAvatar: the phoenixArmor body alone (it replaces the Monkey, user 2026-10-16) should be 2347 / 3993 with no extras, got " + body.nv + " / " + body.nt + " / " + extras.length);
      const GADINA = { Gadina1: [494, 406, 115, 120, 72, 48], Gadina2: [942, 694, 204, 184, 140, 128], Gadina3: [1889, 1310, 298, 252, 365, 260] };   // each form's own Gadina prefab, sword (mount_Hand_R) and shield (mount_Hand_L)
      if (GADINA[name]){ const g = GADINA[name]; if (body.nv !== g[0] || body.nt !== g[1] || extras.length !== 2 || extras[0].nv !== g[2] || extras[0].nt !== g[3] || extras[1].nv !== g[4] || extras[1].nt !== g[5]) bad("model " + name + ": " + JSON.stringify([body.nv, body.nt].concat(...extras.map(x => [x.nv, x.nt]))) + ", expected " + g.join(" / ")); }
      const SUMMON = { LightPanther: [1499, 1648], LightLeopard: [1526, 1652], LightGolem: [1403, 2440], AutoGyroGun: [763, 652], BarrelBot: [1324, 1238], KingKaiser: [3830, 2828], MoleTank: [1724, 1420], GigaCannon: [1639, 1684], Phoenix: [1478, 1598], Ja: [526, 560], Gadina: [2453, 1694], Buiten: [860, 584], Gaos: [7130, 4446] };   // single-prefab summon meshes (Rabbit Mercenaries): Panther_tri / Leopard / LightGolem skinned meshes, no extras
      if (SUMMON[name] && (body.nv !== SUMMON[name][0] || body.nt !== SUMMON[name][1] || extras.length)) bad("model " + name + ": " + body.nv + " verts / " + body.nt + " tris / " + extras.length + " extras, expected " + SUMMON[name].join(" / ") + " and none");
      if (name === "Chameleon") {
        // armors/Chameleon_standard_tri 1783 / 1923; extras = starting goggle (58 / 66, Goggle bone Euler(-90,0,0)), standardBow (196 / 123, mount_Hand_L), standardArrow (38 / 32, mount_Hand_R)
        if (body.nv !== 1783 || body.nt !== 1923) bad("model Chameleon: " + body.nv + " verts / " + body.nt + " tris, the game armor mesh (Chameleon_standard_tri) has 1783 / 1923");
        if (extras.length !== 3 || extras[0].nv !== 58 || extras[0].nt !== 66 || extras[1].nv !== 196 || extras[1].nt !== 123 || extras[2].nv !== 38 || extras[2].nt !== 32) bad("model Chameleon: extras should be goggle 58 / 66, bow 196 / 123, arrow 38 / 32, got " + JSON.stringify(extras));
      }
      if (name === "Mole") {
        // armors/Mole_standard_tri 1744 / 2014; extras = goggle (112 / 112, Head bone Euler(0,-90,90)) and the skinned standard cannon WP_Mole01 (465 / 418, mount_Cannon)
        if (body.nv !== 1744 || body.nt !== 2014) bad("model Mole: " + body.nv + " verts / " + body.nt + " tris, the game armor mesh (Mole_standard_tri) has 1744 / 2014");
        if (extras.length !== 2 || extras[0].nv !== 112 || extras[0].nt !== 112 || extras[1].nv !== 465 || extras[1].nt !== 418) bad("model Mole: extras should be goggle 112 / 112 and cannon 465 / 418, got " + JSON.stringify(extras));
      }
      if (name === "Monkey") {
        // armors/Monkey_standard_tri 1506 / 1692; extras = starting bandana (110 / 152, Head bone Euler(0,-90,90)) and standardMike (258 / 220, mount_Summon)
        if (body.nv !== 1506 || body.nt !== 1692) bad("model Monkey: " + body.nv + " verts / " + body.nt + " tris, the game armor mesh (Monkey_standard_tri) has 1506 / 1692");
        if (extras.length !== 2 || extras[0].nv !== 110 || extras[0].nt !== 152 || extras[1].nv !== 258 || extras[1].nt !== 220) bad("model Monkey: extras should be bandana 110 / 152 and mike 258 / 220, got " + JSON.stringify(extras));
      }
      if (name === "Boldas") {
        // the opponent on start point 2: Boldas_tri 2306 / 1802 (skinned on the Liger_npc rig, idle pose) + his sword WEP_Boldas 308 vertices / 269 triangles, planted tip down (it reaches below the feet)
        if (body.nv !== 2306 || body.nt !== 1802) bad("model Boldas: " + body.nv + " verts / " + body.nt + " tris, the game mesh (Boldas_tri) has 2306 / 1802");
        if (extras.length !== 1 || extras[0].nv !== 308 || extras[0].nt !== 269) bad("model Boldas: the extra should be his sword (308 verts / 269 tris), got " + JSON.stringify(extras));
        else if (extras[0].minY > -0.3) bad("model Boldas: the sword is planted tip down, it should reach below the feet, got " + extras[0].minY);
      }
      // NPC coin summons (2026-10-19): each Resources prefab's own mesh on the first key of its default clip; Italus keeps his four WEP_Italus pistols (4 x 317 / 168) as one extra
      const COIN_NPC = { Dwukphu: [1077, 1236, null], Razan: [1712, 1770, null], Italus: [2332, 1930, [1268, 672]] };   // Catfish_tri, Crocodile_tri, Italus_tri
      if (COIN_NPC[name]){ const [nv, nt, ex] = COIN_NPC[name];
        if (body.nv !== nv || body.nt !== nt) bad("model " + name + ": " + body.nv + " verts / " + body.nt + " tris, the game mesh has " + nv + " / " + nt);
        if (ex ? (extras.length !== 1 || extras[0].nv !== ex[0] || extras[0].nt !== ex[1]) : extras.length) bad("model " + name + ": extras " + JSON.stringify(extras.map(x => [x.nv, x.nt])) + ", expected " + JSON.stringify(ex ? [ex] : [])); }
      if (name === "Cat") {
        // hair = accessories/default: 248 verts / 242 tris, sitting on the head (above the shoulders, within a head's height of the body top)
        if (extras.length !== 2 || extras[0].nv !== 248 || extras[0].nt !== 242 || extras[1].nv !== 244 || extras[1].nt !== 140) bad("model Cat: extras should be the default hair (248 verts / 242 tris) and the standard knife (244 / 140), got " + JSON.stringify(extras));
        else if (extras[0].minY < body.maxY - 0.6 || extras[0].maxY > body.maxY + 0.15) bad("model Cat: hair spans " + extras[0].minY + " to " + extras[0].maxY + " m, it should cover the head (body top " + body.maxY + " m)");
      }
    }
    for (const sk of SKILLS) if (sk.reachModel){   // a key, or (rank) => key (Gadina 1-4)
      const keys = typeof sk.reachModel === "function" ? Array.from({ length: sk.maxRank || 1 }, (_, i) => sk.reachModel(i + 1)) : [sk.reachModel];
      for (const k of keys) if (!(k in REACH_MODELS)) bad(sk.id + ": reachModel " + k + " has no REACH_MODELS entry");
    }
    { const mk = (id) => { const sk = SKILLS.find(x => x.id === id); return sk && (typeof sk.reachModel === "function" ? [1, 2, 3, 4].map(r => sk.reachModel(r)).join() : sk.reachModel); };
      if (mk("monkey_gadina") !== "Gadina1,Gadina2,Gadina3,Gadina4" || mk("monkey_fireAvatar") !== "MonkeyFireAvatar" || mk("monkey_earthForm_nAttack") !== "MonkeyEarthForm" || mk("monkey_planetBreaker") !== "Gadina4") bad("Monkey previews: Gadina follows its form, Fire Avatar and Earth Form show their form (user 2026-10-16)"); }
    if (!models) bad("no REACH_MODELS entries found");
  }
  // reach scenes (2026-10-14): the mission map behind the caster. Everything decodes, indices are in range, props stand on the terrain, both start points sit on it
  {
    let scenes = 0;
    const isPng = (u) => { const b = Buffer.from(String(u).split("base64,")[1] || "", "base64"); return b.readUInt32BE(0) === 0x89504e47 || (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP"); };   // PNG or lossless WebP (user 2026-10-25)
    for (const [name, d] of Object.entries(vm.runInContext("REACH_SCENES", sandbox))) {
      scenes++;
      const T = d.terrain, th = Buffer.from(T.h, "base64");
      if (th.length !== T.nx * T.nz * 2) bad(`scene ${name}: terrain has ${th.length / 2} heights, expected ${T.nx * T.nz}`);
      if (!isPng(T.alpha.uri) || T.tiles.length !== 4 || !T.tiles.every(isPng)) bad(`scene ${name}: terrain needs a splat map and 4 PNG tiles`);
      if (!d.tex.every(t => isPng(t.uri))) bad(`scene ${name}: a prop texture is not a PNG`);
      const ground = (x, z) => { const i = Math.round((x - T.x0) / T.step), j = Math.round((z - T.z0) / T.step); return i < 0 || j < 0 || i >= T.nx || j >= T.nz ? null : th.readInt16LE((j * T.nx + i) * 2) / 100; };
      if (d.spawns.length !== 2) bad(`scene ${name}: ${d.spawns.length} start points, expected 2`);
      for (const [k, s] of d.spawns.entries()) { const g = ground(s.x, s.z); if (g === null || Math.abs(g - s.gy) > 0.3) bad(`scene ${name}: start point ${k + 1} is at y ${s.gy} but the terrain under it is ${g}`); }
      d.meshes.forEach((mesh, i) => {
        const nv = Buffer.from(mesh.v, "base64").length / 6, nu = Buffer.from(mesh.uv, "base64").length / 4, tb = Buffer.from(mesh.t, "base64");
        let maxI = 0; for (let q = 0; q < tb.length; q += 2) maxI = Math.max(maxI, tb.readUInt16LE(q));
        if (!Number.isInteger(nv) || nv !== nu || tb.length % 6 || maxI >= nv || !d.tex[mesh.tex]) bad(`scene ${name}: mesh ${i} has ${nv} verts, ${nu} uvs, max index ${maxI}, skin ${mesh.tex}`);
      });
      for (const [q, ins] of d.inst.entries()) {
        const g = ground(ins[4], ins[12]);
        if (ins.length !== 13 || !d.meshes[ins[0]] || ins.some(v => !Number.isFinite(v))) { bad(`scene ${name}: instance ${q} is malformed`); continue; }
        // an origin may sit in a foundation below the ground (the ruins), but the prop's top must reach the terrain and its base must not float above it
        const vb = Buffer.from(d.meshes[ins[0]].v, "base64");
        let top = -Infinity, low = Infinity;
        for (let i = 0; i < vb.length; i += 6) { const px = vb.readInt16LE(i) / 1000, py = vb.readInt16LE(i + 2) / 1000, pz = vb.readInt16LE(i + 4) / 1000, wy = ins[5] * px + ins[6] * py + ins[7] * pz + ins[8]; top = Math.max(top, wy); low = Math.min(low, wy); }
        // M108 reuses M106's TerrainData (the game's own reference), so props on the rim (ruins, gates, tents far from the arena) are a few metres off it; the flat duel arena (22 m round a start point) is exact
        const inArena = d.spawns.some(s => Math.hypot(ins[4] - s.x, ins[12] - s.z) < 22);
        if (g === null || (inArena && (top < g - 0.5 || low > g + 1.5))) bad(`scene ${name}: instance ${q} spans y ${low.toFixed(2)}..${top.toFixed(2)} over terrain ${g}`);
      }
      // trimmed to a disc of 2 x the arena radius (arena = half the distance between the two border lines) round the arena centre; every prop origin is inside it
      if (!d.crop || Math.abs(d.crop.r - 2 * d.crop.arena) > 0.01) bad(`scene ${name}: crop radius ${d.crop && d.crop.r} is not 2 x the arena radius ${d.crop && d.crop.arena}`);
      else for (const [q, ins] of d.inst.entries()) if (Math.hypot(ins[4] - d.crop.x, ins[12] - d.crop.z) > d.crop.r + 0.01) bad(`scene ${name}: instance ${q} is outside the crop disc`);
      if (name === "M108" && (d.inst.length !== 17 || d.meshes.length !== 7 || Math.abs(d.crop.arena - 14.43) > 0.05)) bad(`scene M108: ${d.inst.length} props / ${d.meshes.length} meshes, arena radius ${d.crop.arena}; expected 17 / 7 / 14.43 (the visible static props inside 2 x the arena radius; the two border-line props are left out on purpose)`);
    }
    if (!scenes) bad("no REACH_SCENES entries found");
  }
  if (reachBacklog) console.log(`[REACH BACKLOG] ${reachBacklog} cards still state their reach in the desc.` + (process.argv.includes("--list-reach-backlog") ? " " + reachBacklogIds.join(", ") : ""));
  console.log(`Verified ${checkedReach} reach parts.`);
}
// Popup lag guard (user 2026-10-14): a full-viewport backdrop-filter re-blurs the whole page behind it every frame while the popup animates in,
// which made the server-balance popup and the Buff / Debuff panel lag very hard. Overlays dim with a plain rgba background instead.
// The only allowed backdrop-filter is the theme variable (default none).
{
  let blurHits = 0;
  for (const m of html.matchAll(/(?:^|[;{\s"'])(?:-webkit-)?backdrop-filter\s*:\s*([^;}"']+)/g)) {
    const v = m[1].trim();
    if (v === "none" || v.startsWith("var(--th-blur")) continue;
    console.error(`[PERF ERROR] backdrop-filter '${v}' near char ${m.index}: overlays must not blur the page behind them (see bible-skill-page-ui "Popup performance").`);
    errorCount++; blurHits++;
  }
  if (!blurHits) console.log("Verified no popup backdrop-filter blur.");
}
// Description frame and short desc look (user 2026-11-20, variant C): hairlines instead of the pull quote, and the short desc marker,
// its call before the fit, the resize hook and the centred CSS stay together (bible-skill-page-ui "Description = gold hairlines" / "Short desc").
{
  const need = [
    ["the desc frame without bar or wash", /\.sk-hero > \.sk-hero-head > \.sk-hero-desc\{position:relative; border-left:0; background:none;/],
    ["the two hairlines", /\.sk-hero > \.sk-hero-head > \.sk-hero-desc::before,\s*\.sk-hero > \.sk-hero-head > \.sk-hero-desc::after\{content:""; position:absolute;[^}]*height:1px/],
    ["markHeroShortDesc()", /function markHeroShortDesc\(\)\{(?=[\s\S]{0,1800}?lines <= 2)(?=[\s\S]{0,1800}?\.sk-desc-topics)(?=[\s\S]{0,1800}?"is-short-lead")/],
    ["the centred short lead CSS (.is-short-lead)", /\.sk-hero > \.sk-hero-head > \.sk-hero-desc\.is-short-lead > \.sk-desc-lead\{display:block; text-align:center;[^}]*font-size:16px/],
    ["the ตัวเอง word glue (NOBR_THAI)", /const NOBR_THAI = \/\([^)\n]*ตัวเอง/],
    ["the call before renderHeroNow's fit", /markHeroShortDesc\(\);[^\n]*\r?\n\s*const skillSwitched = idSeen/],
    ["the resize hook", /window\.addEventListener\("resize", markHeroShortDesc\)/],
    ["the centred .is-short CSS", /\.sk-hero > \.sk-hero-head > \.sk-hero-desc\.is-short\{text-align:center;[^}]*font-size:16px/],
  ];
  let bad = 0;
  for (const [what, re] of need) if (!re.test(html)) { console.error(`[SHORT DESC ERROR] missing ${what} (see bible-skill-page-ui "Short desc").`); errorCount++; bad++; }
  if (!bad) console.log("Verified the desc frame and the short desc look.");
}
// Brave Spirit toggle (user 2026-11-20): on every Wolf card whose damage takes valor's damageMod (and every server tab with its own list),
// never on the Hate or Effect Damage cards, and mirrored with the Buff / Debuff popup's Valor row (bible-skill-page-ui, "Shared Debuff State").
{
  const want = ["wolf_nAttack", "wolf_cAttack", "wolf_skySlasher", "wolf_crusader", "wolf_lawBringer", "wolf_powerBreak", "wolf_armorBreak", "wolf_crossBreak", "wolf_grandCross", "wolf_bladeFang", "wolf_feralStrike", "wolf_bladeSong", "wolf_thirdRend", "wolf_feralAssault", "wolf_dualBrand", "wolf_twinResonance", "wolf_alphaHowl", "wolf_bladeSurge", "wolf_resonanceClaw"];
  const never = ["wolf_provoke", "wolf_counter", "wolf_impulse", "wolf_mirrorBlade", "wolf_braveSpirit"];
  const has = (o) => Array.isArray(o && o.dmgControls) && o.dmgControls.some(d => d && d.id === "wolfBraveSpirit");
  let bad = 0;
  const fail = (m) => { console.error(`[VALOR TOGGLE ERROR] ${m}`); errorCount++; bad++; };
  for (const id of want) {
    const sk = skillById.get(id);
    if (!sk) { fail(`no card ${id}`); continue; }
    if (!has(sk)) fail(`${id} has no Brave Spirit toggle`);
    for (const [srv, o] of Object.entries(sk.servers || {})) if (o && Array.isArray(o.dmgControls) && !has(o)) fail(`${id} on ${srv}: its own dmgControls lack the Brave Spirit toggle`);
  }
  for (const id of never) { const sk = skillById.get(id); if (sk && (has(sk) || Object.values(sk.servers || {}).some(has))) fail(`${id} must not have the Brave Spirit toggle`); }
  const sync = [
    ["getDepRank reading the popup's Valor", /if \(dep\.id === WOLF_BRAVESPIRIT_DEP\.id\) \{[^\n]*\r?\n\s*const r = wolfValorRank\(activePlayerMods/],
    ["the card click writing the popup's Valor", /activePlayerMods\.set\("valor", WOLF_VALOR_OF_RANK\[next\]\)/],
    ["rank 5 = Valor 6", /const WOLF_VALOR_OF_RANK = \[0, 1, 2, 3, 4, 6\];/],
  ];
  for (const [what, re] of sync) if (!re.test(html)) fail(`missing ${what}`);
  if (!bad) console.log(`Verified the Brave Spirit toggle on ${want.length} Wolf damage cards, mirrored with the popup's Valor.`);
}
// Stat Roll containerless look (user 2026-11-20, mocks A + B; bible-hub-tools "Stat Roll"): no server surface on the hero, its result, the stat
// toggles or EN / TH; the three levels side by side (no tabs); each stat's range for the class under its name.
{
  const ts = (html.match(/var THEME_SURFACES = \{[\s\S]*?\n  \};/) || [""])[0];
  const need = [
    ["the hero card out of the theme surfaces", () => ts.includes('".sr-card:not(.sr-hero)"') && !/"\.sr-card",/.test(ts)],
    ["no theme surface on the stat toggles, EN / TH, the tab bar or the result card", () => !/"\.sr-(rec-toggle|lang-toggle|rec-tab-bar|rec-card)"/.test(ts) && !/"\.sr-result-box"/.test(ts)],
    ["renderRecTiers() drawing the three level columns", () => /function renderRecTiers\(\) \{[\s\S]{0,1600}?data-rec-tier=[\s\S]{0,600}?sr-rec-meter/.test(html)],
    ["no level tabs left", () => !/data-rec-tab=|function renderTabbedRecommender/.test(html)],
    ["the stat ranges refreshed on class change", () => /updateRecRanges\(\);\r?\n\s*updateRecommender\(\);/.test(html) && /data-rec-range=/.test(html)],
    ["the side-by-side CSS", () => /\.sr-rec-tiers \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/.test(html)],
    ["the advanced pop-up's steppers, live (renderAdv, no Calculate button)", () => /function renderAdv\(\) \{[\s\S]{0,2400}?data-adv-step=[\s\S]{0,2400}?impossibleWhy/.test(html) && !/data-role="calcBtn"/.test(html) && !/"\.sr-stat-cell"/.test(ts)],
  ];
  let bad = 0;
  for (const [what, ok] of need) if (!ok()) { console.error(`[STAT ROLL ERROR] missing ${what} (see bible-hub-tools "Stat Roll").`); errorCount++; bad++; }
  if (!bad) console.log("Verified the Stat Roll containerless look (three levels side by side, ranges under the stats).");
}
// Stat Gain containerless bars (user 2026-11-20, mock B; bible-hub-tools "Stat Gain"): no surface on the controls or fields, one bar per stat, the
// shared stat colours and the ToT line.
{
  const ts = (html.match(/var THEME_SURFACES = \{[\s\S]*?\n  \};/) || [""])[0];
  const need = [
    ["no theme surface on the controls, the level fields or a table head", () => !/"\.sg-(controls|controls select|controls input|results thead th)"/.test(ts)],
    ["the bars render (sg-row with sg-track)", () => /class="sg-row"[\s\S]{0,400}?class="sg-track"/.test(html) && !/<table>\s*<thead>\s*<tr>\s*<th data-role="thStat">/.test(html)],
    ["the shared stat colours", () => /const COLOR = \{ATK:"var\(--stat-atk\)"/.test(html)],
    ["the ToT growth line", () => /totNote\.hidden = sgServer !== "tot"/.test(html) && /data-role="totNote"/.test(html)],
  ];
  let bad = 0;
  for (const [what, ok] of need) if (!ok()) { console.error(`[STAT GAIN ERROR] missing ${what} (see bible-hub-tools "Stat Gain").`); errorCount++; bad++; }
  if (!bad) console.log("Verified the Stat Gain containerless bars.");
}
// Font ban (user 2026-10-18: "Prompt looks better in all places"): the angular Chakra Petch was replaced by Prompt everywhere and must not come back.
// Old changelog entries ("[<ISO date>", ...) may still name it; they are history.
{
  const fontHits = html.split(/\r?\n/).filter(ln => !/^\s*\["\d{4}-\d\d-\d\dT/.test(ln) && /Chakra[ +]Petch/i.test(ln));
  for (const ln of fontHits) { console.error(`[FONT BAN ERROR] Chakra Petch is banned, use Prompt (12t_projects/bible/CLAUDE.md §2): ${ln.trim().slice(0, 140)}`); errorCount++; }
  if (!fontHits.length) console.log("Verified no Chakra Petch (font ban).");
}
// Two fonts only (user 2026-10-18): every font list in the hub (CSS, inline styles, SVG font-family, canvas fonts) starts with Prompt
// (text) or JetBrains Mono with Prompt behind it (numbers, so Thai inside stays Prompt instead of Tahoma), with only generic fallbacks
// after it, and Google Fonts loads only those two families. fontProblems(text) lists what breaks that in one page.
function fontProblems(html) {
  const ALLOWED = new Set(["prompt", "jetbrains mono", "sans-serif", "monospace"]);
  const ITEM = String.raw`(?:'[^'\n]*'|"[^"\n]*"|(?!(?:px|em|rem|vw|vh)\b)-?[A-Za-z][\w-]*(?:[ \t]+-?[A-Za-z][\w-]*)*)`;
  const LIST = new RegExp(`(?<![\\w.%-])${ITEM}(?:[ \\t]*,[ \\t]*${ITEM})*`, "g");
  const TRIGGER = /font-family\s*:\s*|font-family="|(?<![\w-])font\s*:\s*|\.font\s*=\s*["'`]|const FONT = "/g;
  const bad = [];
  html.split(/\r?\n/).forEach((ln, i) => {
    if (ln.length > 6000 || !/font/i.test(ln) || /^\s*\["\d{4}-\d\d-\d\dT/.test(ln)) return;
    for (const t of ln.matchAll(TRIGGER)) {
      const from = t.index + t[0].length, seg = ln.slice(from, from + ln.slice(from).search(/[;}]|$/));
      let hit = null;
      for (const m of seg.matchAll(LIST)) { if (m[0].includes(",") || (/font-family/.test(t[0]) && m.index === 0 && /^(monospace|sans-serif|serif|system-ui)$/i.test(m[0]))) { hit = m[0]; break; } }
      if (!hit) continue;
      const fams = hit.split(/[ \t]*,[ \t]*/).map(x => x.replace(/^['"]|['"]$/g, "").trim().toLowerCase());
      const ok = (fams[0] === "prompt" || (fams[0] === "jetbrains mono" && fams.includes("prompt"))) && fams.every(f => ALLOWED.has(f));
      if (!ok) bad.push(`line ${i + 1}: ${hit}`);
    }
  });
  const link = (html.match(/fonts\.googleapis\.com\/css2\?[^"']*/) || [""])[0];
  const loaded = [...link.matchAll(/family=([^:&]+)/g)].map(m => m[1].replace(/\+/g, " "));
  if (loaded.join(",") !== "Prompt,JetBrains Mono") bad.push(`Google Fonts loads ${loaded.join(", ") || "nothing"}`);
  return bad;
}
{
  const bad = fontProblems(html);
  for (const b of bad) { console.error(`[FONT ERROR] two fonts only: Prompt for text, 'JetBrains Mono','Prompt',monospace for numbers (12t_projects/bible/CLAUDE.md §2): ${b.slice(0, 160)}`); errorCount++; }
  if (!bad.length) console.log("Verified two fonts only (Prompt; JetBrains Mono with Prompt behind it).");
}
// The hub bar (user 2026-10-23): no line under it on any page (no bottom border, no gold ::after), and the Discord note as big as the menu's
// thanks line that replaces it there (12.5 px, 15 / 17 px at the big-screen steps)
{
  const fail = (m) => { console.error("[HUB BAR ERROR] " + m); errorCount++; };
  const bar = (html.match(/\n  \.hub-bar\{[^}]*\}/) || [""])[0], note = (html.match(/\n  \.hub-note\{[^}]*\}/) || [""])[0];
  if (!bar || /border-bottom/.test(bar) || /\.hub-bar::after/.test(html) || /hub-bar\{[^}]*border-bottom/.test(html)) fail("the hub bar must have no bottom border and no ::after line on any page (user 2026-10-23)");
  else if (!/font-size:12\.5px;/.test(note) || /opacity/.test(note) || !/\{ \.hub-note\{font-size:15px\} \}/.test(html) || !/\{ \.hub-note\{font-size:17px\} \}/.test(html)) fail("the Discord note must be 12.5 px (15 / 17 px on big screens), the size of the menu's thanks line, and not dimmed (no opacity)");
  else console.log("Verified the hub bar: no divider, Discord note at the thanks line's size.");
}
// The Final box's Test bar (user 2026-10-23): it covers the box's own borders (2 px gold accent left, 1 px right and bottom), so its corners are
// the box's corners; inside the borders the accent ran down beside it and left a step at the corner
{
  const desk = /\.sk-dmg-final\.has-test-bar \.sk-dmg-final-controls\{align-self:stretch; margin:auto -15px -1px -16px;/.test(html), compact = /\.sk-dmg-final\.has-test-bar \.sk-dmg-final-controls\{margin:auto -11px -1px -12px;/.test(html);
  const radius = /\.sk-dmg-final\.has-test-bar \.sk-dmg-final-controls > \.sk-simulate-btn\{position:relative; border-radius:0 0 3px 3px;/.test(html);
  if (!desk || !compact || !radius) { console.error("[FINAL BAR ERROR] the Test bar must cover the Final box's borders (margins auto -15px -1px -16px, compact auto -11px -1px -12px) with the box's 3 px corners"); errorCount++; }
  else console.log("Verified the Final box's Test bar covers the box's borders.");
}
// The light balls' direction (user 2026-10-23: Auto Gyro Gun's Heavy Built 2 -> 0, then 0 -> 1 before it settled, flew the wrong way):
// deltaValue reads a field's number for better / worse, and a held or rolling field carries its old value (.sk-roll-old) and a tint copy
// (.sk-roll-tint) beside the new one, so every branch (stat chip, summon stat row, KO badge, cost badge) must read the new value alone.
// Run on a small fake DOM: the page's own deltaValue, lifted out of mountSkillCooldownLookup.
{
  const fail = (m) => { console.error("[DELTA ERROR] " + m); errorCount++; };
  const srcFn = (html.match(/\n    function deltaValue\(el\)\{[\s\S]*?\n    \}\r?\n/) || [""])[0];
  if (!srcFn) fail("function deltaValue(el) not found");
  else {
    const classesOf = (n) => n.cls || [];
    const matchOne = (n, s) => { s = s.trim(); if (s === "img[alt]") return n.tag === "IMG" && n.alt !== undefined; return s.startsWith(".") && classesOf(n).includes(s.slice(1)); };
    const matches = (n, sel) => sel.split(",").some((s) => matchOne(n, s));
    const mk = (tag, cls, kids = [], text = "") => {
      const n = { tag, cls, kids, text, parent: null,
        matches(sel) { return matches(this, sel); },
        closest(sel) { for (let e = this; e; e = e.parent) if (e.matches && e.matches(sel)) return e; return null; },
        querySelectorAll(sel) { const out = []; const walk = (e) => e.kids.forEach((k) => { if (k.matches(sel)) out.push(k); walk(k); }); walk(this); return out; },
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
        cloneNode() { const c = mk(this.tag, this.cls.slice(), this.kids.map((k) => k.cloneNode()), this.text); if (this.alt !== undefined) c.alt = this.alt; return c; },
        remove() { if (this.parent) this.parent.kids = this.parent.kids.filter((k) => k !== this); },
        replaceWith(t) { if (this.parent) this.parent.kids = this.parent.kids.map((k) => k === this ? mk("#text", [], [], String(t)) : k); },
        get textContent() { return this.text + this.kids.map((k) => k.textContent).join(""); } };
      kids.forEach((k) => { k.parent = n; });
      return n;
    };
    // a value mid-change: the held old value and a tint copy beside the new one (rollHold / rollPlay)
    const rolling = (cls, oldV, newV) => mk("SPAN", [cls, "sk-roll-host"], [mk("SPAN", ["sk-roll-old"], [mk("SPAN", ["sk-roll-in"], [], oldV)]), mk("SPAN", ["sk-roll-new"], [], newV), mk("SPAN", ["sk-roll-tint"], [mk("SPAN", ["sk-roll-in"], [], newV)])]);
    let deltaValue = null;
    try { deltaValue = new Function(srcFn + "\nreturn deltaValue;")(); } catch (e) { fail("deltaValue does not compile on its own: " + e.message); }
    if (deltaValue) {
      const nums = (t) => (String(t).replace(/,/g, "").match(/\d+(?:\.\d+)?/g) || []).map(Number);
      const cases = [
        ["summon stat row (Auto Gyro Gun HP 400 -> 200)", mk("DIV", ["sk-summon-stat", "sk-summon-stat-mhp"], [mk("SPAN", ["sk-summon-stat-label"], [], "HP"), rolling("sk-summon-stat-value", "400", "200")]), [200]],
        ["stat chip (cooldown 30s -> 20s)", mk("DIV", ["sk-stat", "sk-stat-cd"], [mk("P", ["sk-stat-label"], [], "คูลดาวน์"), rolling("sk-stat-value", "30s", "20s")]), [20]],
        ["KO badge", mk("SPAN", ["sk-ko-badge"], [mk("SPAN", ["sk-ko-label"], [], "KO"), rolling("sk-ko-value", "10", "5")]), [5]],
        ["cost badge", mk("SPAN", ["sk-cost-badge"], [rolling("sk-cost-num", "45", "30")]), [30]],
      ];
      const bad = cases.filter(([, el, want]) => { try { return JSON.stringify(nums(deltaValue(el))) !== JSON.stringify(want); } catch (e) { return true; } });
      if (bad.length) fail("deltaValue must read only the new value of a field mid-change (no .sk-roll-old / .sk-roll-tint): " + bad.map(([name, el, want]) => `${name} read ${JSON.stringify((() => { try { return deltaValue(el); } catch (e) { return e.message; } })())}, want ${want}`).join("; "));
      else console.log("Verified the light balls read each field's new value only (stat chip, summon stat row, KO badge, cost badge mid-change).");
    }
  }
}
// The exported guide PNG's tree names (user 2026-10-24): a long name ("Alchemist Doctor") ran into its learned/total count because the export drew
// every name at a fixed 22 px. classGuideImageFitName shrinks it to fit (the page's fitTreeNames, 8 px floor), and the export must use it.
{
  const fail = (m) => { console.error("[PNG TREE NAME ERROR] " + m); errorCount++; };
  let fit = null;
  try { fit = vm.runInContext("classGuideImageFitName", sandbox); } catch (e) { fail("classGuideImageFitName is missing"); }
  if (fit) {
    const w = (n) => (px) => n * px * 0.55;   // a fake font: width grows with the size
    const cases = [
      ["fits at full size", fit(w(10), 200, 22), 22],
      ["a long name shrinks until it fits", fit(w(20), 200, 22), 18],
      ["never below the 8 px floor", fit(w(200), 50, 22), 8],
    ];
    const bad = cases.filter(([, got, want]) => got !== want);
    const stillWide = w(20)(fit(w(20), 200, 22)) > 200;
    if (bad.length || stillWide) fail("classGuideImageFitName: " + bad.map(([n, got, want]) => `${n}: got ${got}, want ${want}`).join("; ") + (stillWide ? "; the fitted name is still wider than the room" : ""));
    else if (!/classGuideImageFitName\(px => \{ ctx\.font = font\(600, px\); return ctx\.measureText\(t\.name\)\.width; \}, t\.x \+ t\.w - 4 - cw - 10 - nameX - 10 - 24, 22\)/.test(html)
      || /ctx\.font = font\(600, 22\); ctx\.fillStyle = text; ctx\.fillText\(t\.name/.test(html)) fail("the export must draw each tree name through classGuideImageFitName (room = column width less the count, gaps and a short rule), not at a fixed 22 px");
    else console.log("Verified the exported guide image shrinks a long tree name to fit beside its count.");
  }
}
// Damage modes (user 2026-10-23): a dmgModes card (Planet Breaker's inner / outer ring, never both in one pulse) shows one complete damage row
// per mode, labelled with the mode, whose Test bar rolls that group (simulate-group); every Test of a mode lands inside its own row's Final.
// (The range-vs-simulator sweep skips dmgModes cards, so this is their check.)
{
  const fail = (m) => { console.error("[MODE ROWS ERROR] " + m); errorCount++; };
  const modeCards = SKILLS.filter((s) => s.dmgModes && s.dmgGroups);
  const nums = (t) => (String(t).replace(/<span class="sk-range-sep">~<\/span>/g, "~").replace(/<[^>]+>/g, "").replace(/,/g, "").match(/\d+(?:\.\d+)?/g) || []).map(Number);
  let rowsChecked = 0;
  // a mode card that models crit (TTO Chain Lightning) is checked again with the crit view on: every row then shows and rolls the crit case
  modeCards.forEach((card) => ["og", "tot", "tto"].forEach((srv0) => [false, true].forEach((view) => {
    if (view && !(card.critProc || (card.rawModel && card.rawModel.critBase))) return;
    sandbox._critView.set(view);
    const srv = srv0, over = srv === "og" ? null : card.servers && card.servers[srv];
    if (srv !== "og" && !over) return;
    const sk = over ? Object.assign({}, card, over) : card, other = SKILLS.find((s) => s.class === card.class && s.id !== card.id);
    sandbox._setServer(srv);
    sandbox._selectSkill(other); sandbox._selectSkill(card);
    const rows = sandbox._getRenderedHeroHtml().split('<div class="sk-dmg-row">').slice(1);
    const rank = card.maxRank;
    const shown = sk.dmgGroups.map((g, gi) => gi).filter(gi => !sk.dmgGroups[gi].rowIf || sk.dmgGroups[gi].rowIf());   // a row hidden by rowIf is not drawn (Venom Phantom's second target row with one target)
    if (rows.length !== shown.length) { fail(`${card.id}@${srv}: ${rows.length} damage rows for ${shown.length} shown modes`); return; }
    rows.forEach((row, k) => {
      const gi = shown[k], g = sk.dmgGroups[gi], label = typeof g.label === "function" ? g.label(rank) : g.label;
      const fin = (row.match(/sk-dmg-final[\s\S]*?<div class="sk-stat-value[^"]*">([\s\S]*?)<\/div>/) || [])[1];
      const [lo, hi] = (() => { const v = nums(fin); return [v[0], v.length > 1 ? v[1] : v[0]]; })();
      if (!row.includes(`<span class="sk-dmg-mode-label">${label}</span>`)) fail(`${card.id}@${srv} row ${gi + 1}: no mode label "${label}"`);
      if (!row.includes(`data-role="simulate-group" data-group-index="${gi}"`) || row.includes('data-role="simulate-hit"')) fail(`${card.id}@${srv} row ${gi + 1}: its Test bar must roll group ${gi} (simulate-group)`);
      if (!(lo >= 0) || !(hi >= lo)) { fail(`${card.id}@${srv} row ${gi + 1}: no Final range read (${JSON.stringify(fin)})`); return; }
      const hc0 = typeof g.hitCount === "function" ? g.hitCount(rank) : g.hitCount, hcOf = () => sk.hitCountDuration ? sandbox._rollHitCount(sandbox._dmgModeSkill(sk, g), rank) : hc0;   // a duration-driven mode card (TTO Medic Turret) rolls its count, as its row's Test does
      let mn = Infinity, mx = -Infinity;
      for (let n = 0; n < 600; n++) {
        let sum = 0;
        const hc = hcOf(); for (let h = 0; h < hc; h++) sum += sandbox._rollOneHit(sk, rank, h, false, gi);
        mn = Math.min(mn, sum); mx = Math.max(mx, sum);
      }
      if (mn < lo || mx > hi) fail(`${card.id}@${srv}${view ? " (crit view)" : ""} row ${gi + 1} (${label}): Test totals ${mn}~${mx} fall outside the row's Final ${lo}~${hi}`);
      rowsChecked++;
    });
  })));
  sandbox._critView.set(false);
  sandbox._setServer("og");
  if (!modeCards.length) console.log("No dmgModes cards to check.");
  else console.log(`Verified ${rowsChecked} damage-mode rows (one per mode, labelled, own Test, every Test total inside its row's Final).`);
}
// Desc icon lines (user 2026-10-26: icons on every run, aligned with the text). Every desc of every card, at every rank, desc dep rank and
// server with its own desc, goes through the page's renderDescWithMods: an icon line must show an icon (a skill with an icon, or a
// DESC_LINE_ICONS gear entry whose key exists), and the renderer / CSS pieces that keep icons and rows aligned must stay.
{
  const R = (code) => vm.runInContext(code, sandbox);
  const render = R("renderDescWithMods"), DLI = R("DESC_LINE_ICONS");
  const fail = (m) => { console.error(`[DESC LIST ERROR] ${m}`); errorCount++; };
  for (const [label, key] of Object.entries(DLI)) if (!SKILL_ICONS[key]) fail(`DESC_LINE_ICONS["${label}"] -> "${key}" is not an icon in assets.js`);
  if (R("DESC_MOD_MIN") !== 1) fail("DESC_MOD_MIN must be 1 (every run of icon lines gets its icons)");
  if (!/\.sk-desc-mod-ico\{[^}]*width:27px; height:27px[^}]*border-radius:50%/.test(html) || !html.includes(".sk-desc-mod-ico > img, .chm-ring > img") || !/\.sk-desc-mod > div\{[^}]*min-height:27px[^}]*justify-content:center/.test(html) || !html.includes('<span class="sk-desc-mod-t">')) fail("the 27 px icon rule is gone: .sk-desc-mod-ico 27 x 27, the text box min-height 27px centring its .sk-desc-mod-t text (a 1-2 line item centred on the icon, a longer one level with its top)");
  if (!/\.sk-desc-mods\.is-two\{[^}]*grid-template-columns:repeat\(2,/.test(html) || !/\.sk-desc-col\{[^}]*flex-direction:column/.test(html) || !html.includes('balanceDescCols(displayEl.querySelector(".sk-hero-desc"))')) fail(".sk-desc-mods.is-two lost its two stacked columns (.sk-desc-col, each its own stack so a tall line leaves no hole beside it; balanceDescCols evens them after every render)");
  // the column split (user 2026-10-28): Rabbit Charge Attack with every toggle on (line heights in px) keeps 3 + 2, two tall lines
  // first go 1 + 3, equal lines keep the left column one ahead
  { const split = R("descColSplit"); for (const [h, want] of [[[40, 40, 60, 40, 80], 3], [[80, 80, 20, 20], 1], [[40, 40, 40, 40, 40], 3], [[40, 40], 1]]) { const got = split(h, 6); if (got !== want) fail(`descColSplit([${h}], 6) = ${got}, want ${want}`); } }
  const heroDepOf = (c) => c.descDep || c.dep || c.dmgRankDep || c.dmgDep || c.cdDep || null;
  const ranksOf = (d) => { if (!d) return [null]; const a = []; for (let x = d.minRank || 0; x <= Math.min(d.maxRank || 1, 8); x++) a.push(x); return a; };
  let lines = 0, texts = 0;
  for (const s of SKILLS) {
    const variants = [["base", s.desc, heroDepOf(s)]];
    if (s.servers) for (const [srv, o] of Object.entries(s.servers)) if (o && o.desc !== undefined) variants.push([srv, o.desc, heroDepOf(Object.assign({}, s, o))]);
    for (const [v, d, dep] of variants) for (let r = 1; r <= (s.maxRank || 1); r++) for (const dr of ranksOf(dep)) {
      let t; try { t = typeof d === "function" ? d(r, dr) : d; } catch (e) { continue; }
      if (!t) continue;
      texts++;
      const out = String(render(String(t), s, 128));
      lines += (out.match(/class="sk-desc-mod"/g) || []).length;
      if (/<span class="sk-desc-mod-ico"><\/span>/.test(out)) fail(`${s.id} (${v}, rank ${r}${dr === null ? "" : ", dep " + dr}): an icon line has no icon`);
      if ((out.match(/class="sk-desc-col"/g) || []).length !== 2 * (out.match(/class="sk-desc-mods is-two"/g) || []).length) fail(`${s.id} (${v}, rank ${r}${dr === null ? "" : ", dep " + dr}): a two-column icon run is not split into two .sk-desc-col stacks`);
    }
  }
  console.log(`Verified ${lines} desc icon lines in ${texts} rendered descs (each with its icon; alignment rules in place).`);
}
// Start-of-mission cooldown (user 2026-10-26): a skill that enters every battle map on cooldown says so on its cooldown chip
// ("ติด CD เริ่มฉาก", cdMapStart), or with a second "คูลดาวน์เริ่มฉาก" chip when that cooldown differs from the normal one, never in
// its desc. The card notes (tooltipNote, bbBug, unintended) are icons at the end of the head line, after the costs (same day).
{
  const fail = (m) => { console.error(`[CD START ERROR] ${m}`); errorCount++; };
  const START_RE = /เริ่มด้วยคูลดาวน์|เข้าแผนที่ต่อสู้|ติดคูลดาวน์ตั้งแต่เริ่ม/;
  let flagged = 0, seconds = 0, texts = 0;
  for (const s of SKILLS) {
    if (!s.class) continue;
    const variants = [["base", s]].concat(Object.entries(s.servers || {}).filter(([, o]) => o).map(([k, o]) => [k, Object.assign({}, s, o)]));
    for (const [v, o] of variants) {
      const startChip = !!(o.secondaryCooldown && o.secondaryCooldown.label === "คูลดาวน์เริ่มฉาก");
      if (o.cdMapStart) {
        flagged++;
        if (o.cd === undefined) fail(`${s.id} (${v}): cdMapStart on a card with no cooldown chip`);
        if (startChip) fail(`${s.id} (${v}): cdMapStart and a "คูลดาวน์เริ่มฉาก" chip at once (the note when both cooldowns match, the chip when they differ)`);
      }
      if (startChip) seconds++;
      for (let r = 1; r <= (o.maxRank || 1); r++) {
        let t; try { t = typeof o.desc === "function" ? o.desc(r, null) : o.desc; } catch (e) { continue; }
        if (!t) continue;
        texts++;
        if (START_RE.test(String(t))) fail(`${s.id} (${v}, rank ${r}): the desc states the start-of-mission cooldown (it belongs on the cooldown chip)`);
      }
    }
  }
  if (!html.includes('activeSelected.cdMapStart && "ติด CD เริ่มฉาก"')) fail('the cooldown chip lost its "ติด CD เริ่มฉาก" note (statBaseRow, cdMapStart)');
  if (!/<div class="sk-hero-sub sk-hero-costs">\$\{c\}<\/div>` : ""; \}\)\(\)\}\r?\n\s*\$\{noteChipsHtml\}/.test(html)) fail("the note icons left the head line (noteChipsHtml right after the costs group)");
  console.log(`Verified the start-of-mission cooldown: ${flagged} chip notes, ${seconds} second chips, none stated in ${texts} descs; note icons in the head line.`);
}
// No reduced-motion gates (user 2026-10-13: "bypass all reduced motion"; 12t_projects/bible/CLAUDE.md §2): every animation plays whatever
// prefers-reduced-motion says, so no @media rule and no matchMedia check for it (prose comments may still name it).
{
  const hits = html.split(/\r?\n/).filter((ln) => /@media[^{]*prefers-reduced-motion|matchMedia\(\s*["'`][^"'`]*prefers-reduced-motion/.test(ln));
  for (const ln of hits) { console.error(`[MOTION ERROR] no reduced-motion gates (12t_projects/bible/CLAUDE.md §2): ${ln.trim().slice(0, 140)}`); errorCount++; }
  if (!hits.length) console.log("Verified no reduced-motion gates.");
}
// แท็บกีตาร์เพลงธีม (theme-tab, user 2026-10-23): jumpfingerstyle's PDF of the main theme, note for note. The pin catches any change to the
// tempo, capo, chord shapes or a bar; change it only for a deliberate correction against the PDF.
{
  const THEME_TAB_PIN = "178b886e13dad1991561f8dd32f8e023b663083c0a766cbb4c14a93981ea207e";
  let n = 0;
  const ok = (pass, msg) => { if (pass) n++; else { console.error("[THEME TAB ERROR] " + msg); errorCount++; } };
  const page = (name) => vm.runInContext(name, sandbox), kind = (name) => { try { return vm.runInContext("typeof " + name, sandbox); } catch (e) { return "undefined"; } };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const names = ["THEME_TAB", "themeTabParse", "themeTabRhythm", "themeTabRinging", "themeTabMidi", "themeTabPluck", "themeTabDiagram", "mountThemeTab"];
  const missing = names.filter((x) => kind(x) === "undefined");
  ok(!missing.length, "missing from the main script: " + missing.join(", "));
  if (!missing.length) {
    const T = page("THEME_TAB"), hash = require("crypto").createHash("sha256").update(JSON.stringify({ tempo: T.tempo, capo: T.capo, shapes: T.shapes, bars: T.bars })).digest("hex");
    ok(hash === THEME_TAB_PIN, `THEME_TAB changed (sha256 ${hash}): the tab must stay jumpfingerstyle's PDF note for note; update THEME_TAB_PIN only for a deliberate fix against the PDF`);
    ok(T.tempo === 75 && T.capo === 2 && T.title === "12 Tails Online Main Theme" && T.arranger === "jumpfingerstyle", "THEME_TAB's tempo 75, capo 2, title and arranger");
    let song = null;
    try { song = page("themeTabParse")(T); } catch (e) { ok(false, "themeTabParse threw: " + e.message); }
    if (song) {
      const lens = song.bars.map((b) => b.len);
      ok(song.bars.length === 45 && lens.slice(0, 44).every((l) => l === 12) && lens[44] === 6 && song.total === 534, `45 bars of 6/8 (12 sixteenths), the last a held dotted quarter (got ${song.bars.length} bars, lengths ${[...new Set(lens)].join("/")})`);
      const bad = song.beats.filter((b) => !b.notes.length || b.notes.some((x) => x.s < 1 || x.s > 6 || x.f < 0 || x.f > 12) || new Set(b.notes.map((x) => x.s)).size !== b.notes.length || ![1, 2, 3, 4, 6].includes(b.dur));
      ok(!bad.length, "every beat has notes on strings 1-6, frets 0-12, one note a string, and a length of 1, 2, 3, 4 or 6 sixteenths (bad: " + bad.slice(0, 3).map((b) => "bar " + (b.bar + 1)).join(", ") + ")");
      const slurs = song.beats.filter((b) => b.slur);
      ok(slurs.length === 11 && slurs.every((b) => b.notes.length === 1 && b.at > 0 && song.beats[b.i - 1].notes.some((x) => x.s === b.notes[0].s)) && slurs.filter((b) => b.slur === "p").length === 1,
        `11 slurs (10 H, 1 P), each one note on the string of the beat before it in the same bar (got ${slurs.length})`);
      ok(Object.values(T.shapes).every((s) => /^[x\d]{6}$/.test(s)) && song.beats.every((b) => T.shapes[b.chord]), "every chord in the bars has a 6-string shape");
      const midi = page("themeTabMidi");
      ok(midi(6, 0) === 42 && midi(1, 0) === 66 && midi(5, 3) === 50 && midi(2, 1) === 62, "themeTabMidi: standard tuning plus the capo on fret 2 (6th string open = F#2, MIDI 42)");
      const rh = page("themeTabRhythm"), marks = (bar) => rh(song.bars[bar - 1].beats);
      const pick = (bar, key) => marks(bar).map((m) => m[key]);
      ok(same(pick(12, "beams"), [1, 1, 1, 1, 2, 2, 2]) && same(pick(12, "dot"), [false, false, false, true, false, false, false]) && same(pick(19, "beams"), [2, 2, 1, 1, 1, 1, 1])
        && same(pick(13, "flags"), [0, 1, 0, 0, 0]) && same(pick(29, "flags"), [0, 1, 0, 1]) && same(pick(8, "dot"), [false, false, false, true]) && same(pick(8, "beams"), [1, 1, 1, 0]),
        "themeTabRhythm draws the PDF's beams, flags and dots (bars 8, 12, 13, 19, 29)");
      const g6 = song.bars[5].beats[0].i, ring = page("themeTabRinging")(song.beats, g6);
      ok(same(Object.keys(ring).map(Number).sort(), [1, 2, 3, 6]) && Object.values(ring).every((r) => r.now), "themeTabRinging: the G chord of bar 6 damps the C before it (strings 1, 2, 3, 6 only)");
      const dF = page("themeTabDiagram")(T.shapes.F), dC = page("themeTabDiagram")(T.shapes.C), dGs = page("themeTabDiagram")(T.shapes["G#"]);
      ok(/<rect class="tt-dg-dot"/.test(dF) && !/<rect class="tt-dg-dot"/.test(dC) && (dGs.match(/tt-dg-x/g) || []).length === 4 && (dC.match(/tt-dg-o/g) || []).length === 2, "themeTabDiagram: a bar for F, none for C; 4 × on G♯, 2 ○ on C");
      // the synth is in tune: the pitch of a rendered A3 (220 Hz), by autocorrelation with a parabolic peak, within 3 cents
      const fake = { createBuffer: (c, len, sr) => { const d = new Float32Array(len); return { sampleRate: sr, getChannelData: () => d, d }; } };
      const buf = page("themeTabPluck")(fake, 57), d = buf.d, sr = buf.sampleRate, lag0 = sr / 220, a0 = Math.round(sr * 0.3), win = 4000;
      const ac = (L) => { let s = 0; for (let i = 0; i < win; i++) s += d[a0 + i] * d[a0 + i + L]; return s; };
      let best = Math.round(lag0); for (let L = Math.round(lag0) - 3; L <= Math.round(lag0) + 3; L++) if (ac(L) > ac(best)) best = L;
      const y1 = ac(best - 1), y2 = ac(best), y3 = ac(best + 1), lag = best + 0.5 * (y1 - y3) / (y1 - 2 * y2 + y3), cents = 1200 * Math.log2(lag0 / lag);
      let peak = 0; for (const v of d) peak = Math.max(peak, Math.abs(v));
      ok(Math.abs(cents) < 3 && Math.abs(peak - 0.5) < 0.01, `themeTabPluck: A3 sounds ${cents.toFixed(2)} cents off 220 Hz (max 3), peak ${peak.toFixed(3)} (0.5)`);
    }
    // the sound (user 2026-10-23): chords roll from the thick string to the thin one, THEME_TAB_ROLL apart, and the roll ends on the beat
    // (with the bass on the beat the melody came up to 75 ms late: "off tempo"); one shared voice (themeTabVoice) for the tab and the music
    const roll = kind("THEME_TAB_ROLL") === "number" ? page("THEME_TAB_ROLL") : -1, ahead = kind("THEME_TAB_AHEAD") === "number" ? page("THEME_TAB_AHEAD") : -1;
    ok(roll > 0 && roll <= 0.012 && /lead = \(n - 1\) \* THEME_TAB_ROLL \/ 2;/.test(html) && /notes\.forEach\(\(x, k\) => strike\(x, at - lead \+ k \* THEME_TAB_ROLL, !!b\.slur, themeTabWeight\(n, k\)\)\)/.test(html),
      `notes struck together roll from the 6th string to the 1st, THEME_TAB_ROLL apart, centred on the beat and too short to hear as timing (user 2026-10-23, option 2: at most 12 ms; got ${roll}), each weighted by themeTabWeight`);
    ok(ahead >= 0.3 && ahead <= 1.5 && (html.match(/if \((S|M)\.time < now\) \1\.time = now \+ 0\.1;/g) || []).length === 2 && /voice\.play\(b, S\.time\);/.test(html) && /M\.voice\.play\(b, M\.time\);/.test(html),
      `both players schedule THEME_TAB_AHEAD ahead (0.3-1.5 s; got ${ahead}) through the shared voice and pick up from now after a stall`);
    // chord loudness (user 2026-10-23): first 1/√n a note (chords sounded forceful), then 1/n^¼ with the harp voice (too quiet), the lowest a
    // touch above; a gentle compressor; each player's volume (0-100, squared to a gain) feeds its guitar, room and metronome through out
    if (kind("themeTabWeight") === "function" && kind("themeTabVolume") === "function") {
      const w = page("themeTabWeight"), v = page("themeTabVolume"), near = (a, b) => Math.abs(a - b) < 1e-9;
      ok(w(1, 0) === 1 && near(w(4, 1), Math.pow(4, -0.25)) && near(w(2, 1), Math.pow(2, -0.25)) && w(4, 0) > w(4, 1) && w(4, 0) < 1 && near(v(0), 0) && v(100) > v(80) && near(v(50) / v(100), 0.25),
        "themeTabWeight (1/n^¼ a note, the lowest a little louder) and themeTabVolume (0 = silent, squared)");
    } else ok(false, "themeTabWeight / themeTabVolume are missing");
    ok(/data-role="vol" aria-label="ระดับเสียง"/.test(html) && /ctx\.createDynamicsCompressor\(\)/.test(html) && /V\.volume = \(v\) => out\.gain\.setTargetAtTime\(themeTabVolume\(v\)/.test(html)
      && /if \(voice\) voice\.volume\(opt\.vol\);/.test(html) && /g\.connect\(out\); o\.start\(at\)/.test(html),
      "the tab's volume slider (ระดับเสียง) sets its voice's out, which its guitar, room and metronome all go through; the chain has a compressor");
    // the hub bar's music button (user 2026-10-23): by the logo, muted on every visit (nothing starts it but a click or the slider), 30 % the
    // first time, the volume remembered; a hover / focus slider; the music and the tab never play together; hidden page = paused
    const hubMusic = (html.match(/<a href="#" class="brand"[^\n]*\r?\n\s*<div class="hub-music" id="hubMusic">[^\n]*<\/div><\/div>/) || [""])[0];
    ok(/<button type="button" class="hub-music-btn" aria-pressed="false" aria-label="เปิดเพลงธีม"/.test(hubMusic) && /class="hub-music-range" min="0" max="100" step="5" value="0" aria-label="ระดับเสียงเพลงธีม"/.test(hubMusic),
      "the music button and its slider sit right after the logo in the hub bar, muted in the markup");
    if (kind("mountThemeMusic") === "function") {
      const src = String(page("mountThemeMusic"));
      ok(/vol: 30,/.test(src) && page("THEME_MUSIC_KEY") === "12t-bible-music-vol" && !/start\(\);\s*\r?\n\s*paint\(\);\s*\r?\n\s*return M;/.test(src) && /paint\(\);\s*\r?\n\s*return M;/.test(src)
        && /detail: "music"/.test(src) && /if \(e\.detail !== "music"\)\{ M\.resume = false; stop\(\); \}/.test(src)
        && /\.hub-music:hover \.hub-music-pop, \.hub-music:focus-within \.hub-music-pop, \.hub-music\.is-open \.hub-music-pop\{/.test(html) && /^mountThemeMusic\(\$\("#hubMusic"\)\);/m.test(html)
        && /document\.addEventListener\("theme-audio", \(e\) => \{ if \(e\.detail !== "tab"\) pause\(\); \}\);/.test(html) && /detail: "tab" \}\)\);/.test(html),
        "mountThemeMusic: 30 % by default (12t-bible-music-vol), muted until clicked, a hover / focus / tap slider, never playing with the tab player");
      // both keep playing when the window is not focused (user 2026-10-23): no pause on a hidden page, and a 2.5 s look-ahead while hidden
      // (timers fire about once a second there); 90 % of the PDF's 75 is the 100 % (67.5), the sheet data keeps 75
      ok(!/visibilitychange/.test(src) && !/addEventListener\("visibilitychange", \(\) => \{ if \(document\.hidden\) pause\(\); \}\)/.test(html)
        && (html.match(/horizon = now \+ themeTabAhead\(\);/g) || []).length === 2 && /const themeTabAhead = \(\) => typeof document !== "undefined" && document\.hidden \? 2\.5 : THEME_TAB_AHEAD;/.test(html),
        "the tab and the music keep playing on a hidden page (no visibilitychange pause) and schedule 2.5 s ahead while hidden");
      ok(page("THEME_TAB_BPM") === 67.5 && page("themeTabBpmText")(67.5) === "67.5" && /const sixteenth = \(\) => 60 \/ \(THEME_TAB_BPM \* opt\.speed \/ 100\) \/ 4;/.test(html) && /const six = 60 \/ THEME_TAB_BPM \/ 4,/.test(html)
        && /saved\.v === 2 \? 1 : 0\.9/.test(html),
        "the playback tempo at 100 % is 67.5 (90 % of the PDF's 75) for the tab and the music, and a speed saved before is rescaled once");
      const M = page("mountThemeMusic")(makeEl());   // on stubs: mounts muted, nothing scheduled
      ok(M && M.on === false && M.vol === 30 && M.voice === null, "mountThemeMusic mounts muted at 30 % with no sound made");
    } else ok(false, "mountThemeMusic is missing");
    ok(/Math\.sin\(h \* Math\.PI \* 0\.3\)/.test(String(page("themeTabPluck"))) && /shelf\.type = "highshelf"/.test(html) && /wet\.gain\.value = 0\.3;/.test(html) && /Math\.round\(sr \* 2\.5\), pre = /.test(html),
      "the harp / music box voice (sine partials of a string plucked 30 % along; user 2026-10-23, preset 5) and its room (2.5 s, wet 0.3) are kept");
    const tool = page("TOOLS").find((t) => t.id === "theme-tab"), gi = page("GEAR_INDEX");
    ok(tool && tool.category === "Music" && page("LAUNCH_CATEGORY").Music === "ดนตรี" && tool.title === "แท็บกีตาร์เพลงธีม" && same(tool.fact(), [45, "ห้อง"]) && tool.collage === "tabRun" && !tool.art,
      "TOOLS has theme-tab (แท็บกีตาร์เพลงธีม, category Music = ดนตรี, fact 45 ห้อง, menu art LN_ART.tabRun)");
    // the menu art (user 2026-10-23: running guitar tablature): the stage runs two copies (white digits, gold digits clipped to the playhead)
    // at the playback tempo, 8 bars of 520 units in 21.33 s (67.5 bpm); the thumb is a still; ids carry the mode
    try {
      const art = page("LN_ART"), st = art.tabRun("stage"), th = art.tabRun("thumb");
      ok((st.match(/class="ln-tabrun-move" style="--run:-4160px;animation-duration:21\.33s"/g) || []).length === 2 && !/ln-tabrun-move/.test(th) && /id="stmask"/.test(st) && /id="ttmask"/.test(th)
        && /clip-path="url\(#stlens\)"/.test(st) && /@keyframes lnTabRun\{to\{transform:translateX\(var\(--run\)\)\}\}/.test(html),
        "LN_ART.tabRun: the stage runs two synced copies (white, and gold under the playhead) 4160 units in 21.33 s; the thumb is still; mask / clip ids carry the mode");
    } catch (e) { ok(false, "LN_ART.tabRun threw: " + e.message); }
    ok(/classList\.toggle\("tool-tab", tool\.id === "theme-tab"\)/.test(html) && /html\.tool-tab \.stage\{/.test(html), "showTool sets html.tool-tab for the tab's wide stage");
    const panel = (html.match(/\n\s*panel: \[([^\]]*)\]/) || [])[1] || "", raised = (html.match(/\n\s*raised: \[([^\]]*)\]/) || [])[1] || "";
    ok([".tt-bar", ".tt-sheet", ".tt-fret"].every((x) => panel.includes(JSON.stringify(x))) && raised.includes('".tt-btn:not(.is-on):not(.tt-play)"'), "the tab's panels and buttons are in THEME_SURFACES");
    // it mounts on stubs (no width yet, no storage) and builds its nine chord diagrams
    try {
      const root = makeEl(); page("mountThemeTab")(root);
      ok((root.innerHTML.match(/class="tt-chord"/g) || []).length === 9 && root._themeTab && typeof root._themeTab.play === "function", "mountThemeTab builds the page with 9 chord diagrams and exposes _themeTab");
    } catch (e) { ok(false, "mountThemeTab threw on stubs: " + e.message); }
  }
  console.log(`Verified ${n} guitar tab checks (the PDF pin, bars, rhythm marks, slurs, shapes, capo pitches, synth tuning, tool wiring).`);
}
// Launcher links to outside tools (2026-11-07, the online 12 Tails Wardrobe): a TOOLS entry with href is an external link. Everywhere the launcher builds a
// tool link it must use that URL with target="_blank" rel="noopener" (never #<id>), and route() must never mount it, so the menu still renders offline
// and a #wardrobe address just shows the menu. Since 2026-11-08 (user) ห้องแต่งตัว is the third main tool (wax seal, banner thumb, fixed slot) with the
// code-drawn mirror art LN_ART.mirror (layers in TOOL_ART.WardrobeMirror*: Rabbit's two sets slide into each other behind the glass's tracery, and a tilt toward the
// cursor like the skill wall), and every way the menu opens it also sends the Bible's own GoatCounter hit for /bible/#wardrobe.
{
  let linkChecked = 0;
  const ok = (pass, msg) => { if (pass) linkChecked++; else { console.error("[LAUNCH LINK ERROR] " + msg); errorCount++; } };
  const tools = vm.runInContext("TOOLS", sandbox), ext = tools.filter((t) => t.href), wd = tools.find((t) => t.id === "wardrobe") || {};
  const toolArt = vm.runInContext("TOOL_ART", sandbox), launcher = String(vm.runInContext("mountLauncher", sandbox)), routeSrc = String(vm.runInContext("route", sandbox));
  ok(wd.title === "ห้องแต่งตัว" && wd.shortTitle === "ห้องแต่งตัว" && wd.category === "" && /^https:\/\//.test(wd.href || "") && wd.collage === "mirror" && !wd.cls && !wd.art,
    'TOOLS needs the wardrobe entry: title and shortTitle ห้องแต่งตัว (the wardrobe page\'s own name), category empty, an https:// href, collage "mirror" (menu art LN_ART.mirror) and no placeholder art');
  // the three main tools (user 2026-11-08: ห้องแต่งตัว is the third): first in TOOLS, in this order; no other tool uses a main collage
  ok(tools.slice(0, 3).map((t) => t.id).join() === "skill-details,class-guide,wardrobe" && tools.slice(3).every((t) => !["skills", "classStory", "mirror"].includes(t.collage)),
    "TOOLS must start with the three main tools in order: skill-details, class-guide, wardrobe (got " + tools.slice(0, 3).map((t) => t.id).join(", ") + ")");
  ok(/const isMain = t => t\.collage === "skills" \|\| t\.collage === "classStory" \|\| t\.collage === "mirror";/.test(launcher), "mountLauncher's isMain covers the three main tools (collage skills, classStory, mirror)");
  for (const t of ext) ok(/^https:\/\/[^\s"'<>]+$/.test(t.href) && typeof t.mount !== "function" && !t.mounted, "TOOLS entry " + t.id + ": href must be a plain https:// URL and the entry must have no mount function");
  // the mirror art: two WebP pictures in TOOL_ART (assets.js); the stage = ground shadow, then the tilting box with the standard picture under the summer
  // one (its glass only) and a sheen masked to the glass by the summer layer; the thumb = a still of the standard picture
  const A = (k) => toolArt["WardrobeMirror" + k] || "", mirKeys = ["Base", "Mask", "Std", "Summer", "Tracery", "Sheen", "Thumb"];
  ok(mirKeys.every((k) => /^data:image\/webp;base64,/.test(A(k))) && new Set(mirKeys.map(A)).size === mirKeys.length, "TOOL_ART needs WardrobeMirror{Base, Mask, Std, Summer, Tracery, Sheen, Thumb}: seven different WebP data URIs in assets.js (art round 4: Std / Summer are Rabbit alone)");
  try {
    const art = vm.runInContext("LN_ART", sandbox), st = art.mirror("stage"), th = art.mirror("thumb"), pos = (s) => st.indexOf(s);
    const maskStyle = 'style="--mir-mask:url(' + A("Mask") + ')"';
    ok(st.startsWith('<div class="ln-mirror" aria-hidden="true"><span class="ln-mir-floor"></span><div class="ln-mir3d"><img class="ln-mir-base" src="' + A("Base") + '" alt="">')
        && st.includes('<div class="ln-mir-glass" ' + maskStyle + '><img class="ln-mir-rab ln-mir-a is-on" src="' + A("Std") + '" alt=""><img class="ln-mir-rab ln-mir-b" src="' + A("Summer") + '" alt=""></div>')
        && pos('<img class="ln-mir-tracery" src="' + A("Tracery") + '"') > pos("ln-mir-rab ln-mir-b\"") && pos('<img class="ln-mir-sheenimg" src="' + A("Sheen") + '"') > pos("ln-mir-tracery") && st.includes('<span class="ln-mir-sheen" ' + maskStyle + '></span>') && pos("ln-mir-sheen\"") > pos("ln-mir-sheenimg"),
      'LN_ART.mirror("stage"): .ln-mirror (aria-hidden) = .ln-mir-floor, then .ln-mir3d with the base (.ln-mir-base), the glass box (.ln-mir-glass, glass mask) holding Rabbit\'s standard (.is-on) and summer sets, the TRACERY above them, then the gloss picture and the moving sheen (masked by the glass mask)');
    ok(th === '<img class="ln-mirth" src="' + A("Thumb") + '" alt="" decoding="async">', 'LN_ART.mirror("thumb"): the composed still (WardrobeMirrorThumb, .ln-mirth)');
  } catch (e) { ok(false, "LN_ART.mirror threw: " + e.message); }
  // CSS: the crossfade (opacity, 1.2 s), the tilt (the skill wall's recipe: --tx / --ty, eased by transition: transform .8s), a perspective; only
  // transform / translate / scale / opacity change over time there, and no filter, box-shadow or glow
  const rule = (sel) => (html.match(new RegExp("\\n\\s*" + sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\{([^}]*)\\}")) || [])[1] || "";
  const slideVar = +((rule(".ln-mirror").match(/--mir-slide:(\d+)%/) || [])[1] || 0);
  ok(slideVar >= 20 && slideVar <= 50 && /translate:var\(--mir-slide\) 0/.test(rule(".ln-mir-rab")) && /opacity:0/.test(rule(".ln-mir-rab")) && /transition:translate 1\.2s cubic-bezier\(\.65,0,\.35,1\), opacity 1\.2s cubic-bezier\(\.65,0,\.35,1\)/.test(rule(".ln-mir-rab"))
      && /translate:0 0/.test(rule(".ln-mir-rab.is-on")) && /opacity:1/.test(rule(".ln-mir-rab.is-on")) && /translate:calc\(var\(--mir-slide\) \* -1\) 0/.test(rule(".ln-mir-rab.is-out")),
    "Rabbit's sets slide (art round 4): .ln-mirror carries --mir-slide (" + slideVar + " % of the box = 55 % of the glass width, 20-50 %), .ln-mir-rab waits at +--mir-slide with opacity 0, .is-on sits at 0 with opacity 1, .is-out leaves to -(--mir-slide); translate + opacity over 1.2 s, cubic-bezier(.65,0,.35,1)");
  ok(/-webkit-mask:var\(--mir-mask\) center \/ contain no-repeat/.test(rule(".ln-mir-glass")) && /(^|;)\s*mask:var\(--mir-mask\) center \/ contain no-repeat/.test(rule(".ln-mir-glass")) && /overflow:hidden/.test(rule(".ln-mir-glass")) && /mask:var\(--mir-mask\)/.test(rule(".ln-mir-sheen")),
    "the glass box .ln-mir-glass clips Rabbit with the glass mask (an alpha WebP, mask: var(--mir-mask) center / contain no-repeat, overflow:hidden), and the moving sheen uses the same mask");
  // the lean (user 2026-11-08: "tilt a bit", then "add tilt sensitivity"): the mirror's own variables, further than the skill wall (which keeps its numbers): 8deg sideways, 4deg up and down
  const tiltX = (rule(".ln-mirror").match(/--mir-tilt-x:\s*([\d.]+)deg/) || [])[1], tiltY = (rule(".ln-mirror").match(/--mir-tilt-y:\s*([\d.]+)deg/) || [])[1];
  ok(tiltX === "8" && tiltY === "4" && /transform:rotateY\(calc\(-6deg \+ var\(--tx, 0\) \* var\(--mir-tilt-x\)\)\) rotateX\(calc\(2deg - var\(--ty, 0\) \* var\(--mir-tilt-y\)\)\)/.test(rule(".ln-mir3d")) && /transition:transform \.8s cubic-bezier\(\.2,\.7,\.2,1\)/.test(rule(".ln-mir3d")) && /perspective:\d+px/.test(rule(".ln-mirror")),
    ".ln-mir3d leans toward the cursor by the variables --mir-tilt-x (8deg) and --mir-tilt-y (4deg) on .ln-mirror: rotateY(-6deg + var(--tx) * x) rotateX(2deg - var(--ty) * y), transition: transform .8s cubic-bezier(.2,.7,.2,1), under a perspective (found " + (tiltX || "?") + " / " + (tiltY || "?") + ")");
  ok(/translateX\(calc\(var\(--tx, 0\) \* -16%\)\)/.test(rule(".ln-mir-sheen::before")) && /translateX\(calc\(var\(--tx, 0\) \* -23px\)\)/.test(rule(".ln-mir-floor")), "the moving sheen (-16 %) and the floor shadow (-23 px) shift with the lean at the same ratio as the tilt (x2.3 of the former -7 % / -10 px)");
  // desktop size (user 2026-11-08: "way bigger mirror, almost filling the page", then "the mirror got clipped at the top and bottom"): above 900 px the mirror takes most of the stage art area
  // (the stage's free height above the tool strip) but never more than 95 %, so nothing is clipped: no stage overflow:hidden, no overscale, no nudge; the phone rule (height:100%) stays below 900 px
  const deskM = (html.match(/@media \(min-width:901px\)\{ \.ln-stage\.is-mirror \.ln-mirror\{height:(\d+)%; max-width:none\} \}/) || [])[1];
  ok(deskM && +deskM >= 80 && +deskM <= 95 && !/\.ln-stage\.is-mirror\{overflow:hidden\}/.test(html) && /@media \(max-width:900px\)\{ \.ln-mirror\{height:100%\} \}/.test(html),
    "desktop (> 900 px): .ln-mirror is " + (deskM || "?") + " % of the stage art area (80-95 %), never overscaled and the stage does not clip it (no .ln-stage.is-mirror{overflow:hidden}); phones keep height:100%");
  const mirRules = [...html.matchAll(/\n\s*(\.[^{}\n]*ln-mir[^{}\n]*)\{([^}]*)\}/g)];   // CSS rules only (they start with a class); commas inside cubic-bezier() do not split
  const badMotion = mirRules.filter((r) => (r[2].match(/transition:([^;]*)/g) || []).some((tr) => tr.slice(11).split(/,(?![^(]*\))/).some((p) => !/^\s*(transform|translate|scale|opacity)\s/.test(p + " "))) || /(^|;)\s*(filter|box-shadow|animation)\s*:/.test(r[2]));
  ok(mirRules.length >= 6 && !badMotion.length, "the mirror's rules animate only transform / translate / scale / opacity and carry no filter, box-shadow or animation" + (badMotion.length ? " (check: " + badMotion.map((r) => r[1].trim()).join(" | ") + ")" : ""));
  // JS: the tilt vars go on the art element itself (the wall or the mirror), never on the launcher root; the crossfade timer (6-9 s) restarts per slide
  ok((launcher.match(/art\.querySelector\("\.ln-wall, \.ln-mirror"\)/g) || []).length === 2 && !/root\.style\.setProperty\("--t[xy]"/.test(launcher)
      && /w\.style\.setProperty\("--tx", cl\(/.test(launcher) && /if \(e\.pointerType !== "mouse" \|\|/.test(launcher),
    "mountLauncher's pointermove (mouse only) sets --tx / --ty on the skill wall or the mirror itself and the pointerleave resets them; never on the launcher root");
  ok(/const mirSwap = m => \{[^\n]*\r?\n\s*nxt\.style\.transition = "none"; nxt\.classList\.remove\("is-out"\); void nxt\.offsetWidth; nxt\.style\.transition = "";\r?\n\s*cur\.classList\.remove\("is-on"\); cur\.classList\.add\("is-out"\); nxt\.classList\.add\("is-on"\);/.test(launcher)
      && /const mirStart = m => \{[^\n]*\r?\n[^\n]*mirSwap\(m\);[^\n]*3400 : 6000 \+ Math\.random\(\) \* 3000/.test(launcher) && /mirTimer = setTimeout\(step, 2600\)/.test(launcher) && /clearTimeout\(wallTimer\); clearTimeout\(mirTimer\);/.test(launcher)
      && /if \(t\.collage === "mirror"\) mirStart\(art\.querySelector\("\.ln-mirror"\)\);/.test(launcher),
    "mountLauncher slides the mirror (mirSwap: the waiting layer is parked on the right with transitions off, a reflow is forced (void nxt.offsetWidth), transitions come back, then the layers swap; mirStart waits 2.6 s, then 3.4 s on summer and 6-9 s on standard) and stops the timer when the slide changes");
  const markup = (saved) => {
    const root = makeEl(), keep = tools.slice(), had = Object.prototype.hasOwnProperty.call(sandbox, "localStorage"), prev = sandbox.localStorage;
    if (saved) sandbox.localStorage = { getItem: () => JSON.stringify(saved), setItem: () => {} };
    try { vm.runInContext("mountLauncher", sandbox)(root); } finally { if (saved) { if (had) sandbox.localStorage = prev; else delete sandbox.localStorage; tools.splice(0, tools.length, ...keep); } }
    return root.innerHTML;
  };
  const esc = (x) => x.replace(/\W/g, (c) => "\\" + c);
  const lsHad = Object.prototype.hasOwnProperty.call(sandbox, "localStorage"), lsBefore = sandbox.localStorage;
  for (const [label, saved] of [["default order", null], ["a saved order that puts it first", ["wardrobe", "theme-tab"]]]) {
    const m = markup(saved);
    for (const t of ext) {
      ok(new RegExp('<a class="ln-th' + (t.collage === "mirror" ? " is-main" : "") + '" href="' + esc(t.href) + '" target="_blank" rel="noopener" aria-label="' + esc("เปิด " + t.title + " (แท็บใหม่)") + '" data-i="\\d+"').test(m),
        "launcher thumb / phone tile of " + t.id + " (" + label + "): href " + t.href + ' with target="_blank" rel="noopener" and aria-label="เปิด ' + t.title + ' (แท็บใหม่)"');
      ok(!m.includes('href="#' + t.id + '"'), "launcher markup (" + label + ") must not link to #" + t.id);
    }
    ok((m.match(/<a class="ln-th/g) || []).length === tools.length, "the launcher builds one thumb per TOOLS entry (" + label + ")");
    const mains = [...m.matchAll(/<a class="ln-th is-main" href="([^"]*)"[^>]*? data-i="(\d+)"/g)].map((x) => x[1] + "@" + x[2]);
    ok(mains.join() === "#skill-details@0,#class-guide@1," + wd.href + "@2", "the launcher (" + label + ") builds three main banners in fixed slots: skill details, ไกด์อาชีพ, ห้องแต่งตัว at 0, 1, 2 (got " + mains.join(", ") + ")");
    ok(m.includes('<img class="ln-mirth" src="' + A("Thumb") + '"'), "the ห้องแต่งตัว banner (" + label + ") shows the still mirror");
    if (saved) ok(/<a class="ln-th" href="#theme-tab"[^>]*? data-i="3"/.test(m), "a saved order cannot move a main tool: it orders the rest from slot 3 on (theme-tab first after the three banners)");
  }
  ok(Object.prototype.hasOwnProperty.call(sandbox, "localStorage") === lsHad && sandbox.localStorage === lsBefore, "the launcher link checks must leave the sandbox's localStorage as they found it");
  ok(/const toolLabel = t => "เปิด " \+ t\.title \+ \(t\.href \? " \(แท็บใหม่\)" : ""\);/.test(launcher) && (launcher.match(/aria-label="' \+ toolLabel\(t\) \+ '"/g) || []).length === 3
    && !launcher.includes("aria-label=\"เปิด ' + t.title"), "mountLauncher names both art links and an outside tool's thumb with toolLabel(t): เปิด <title>, plus (แท็บใหม่) when it opens a new tab");
  // the links built after the markup guard (stage kicker button, art link, empty-stage click, Enter) go through the same two helpers
  ok(/const toolLink = t => t\.href \? ' href="' \+ t\.href \+ '" target="_blank" rel="noopener"' : ' href="#' \+ t\.id \+ '"';/.test(launcher)
    && /const openTool = t => \{ if \(t\.href\) \{ countOut\(t\); window\.open\(t\.href, "_blank", "noopener"\); \} else location\.hash = "#" \+ t\.id; \};/.test(launcher),
    "mountLauncher defines toolLink (href + target=_blank + rel=noopener for a tool with href, else #id) and openTool (an outside tool: count it, then open it in a new tab)");
  ok((launcher.match(/\$\{toolLink\(t\)\}|\+ toolLink\(t\) \+/g) || []).length === 4 && !/href="#' \+ t\.id|href="#\$\{t\.id\}|location\.hash = "#" \+ TOOLS\[cur\]\.id|location\.hash = TOOLS\[cur\]\.id/.test(launcher.replace(/const toolLink = [^\n]*/, ""))
    && (launcher.match(/openTool\(TOOLS\[cur\]\)/g) || []).length === 2,
    "mountLauncher builds the thumb, the เปิด seal and both art links with toolLink(t), and opens the empty stage / Enter with openTool(TOOLS[cur]); no #<id> link is built any other way");
  ok(/const tool = TOOLS\.find\(t => t\.id === id && !t\.href\);/.test(routeSrc), "route() must skip a tool with href (an external tool never mounts; its address shows the menu)");
  // the launcher's own helpers, run on stubs: the seal and the art link of the wardrobe, and the GoatCounter count (blocked GoatCounter = no error)
  const def = (name) => (launcher.match(new RegExp("^\\s*const " + name + " = ([te] => .*?);(?:\\s*\\/\\/.*)?\\r?$", "m")) || [])[1] || "undefined";
  const helpers = (win, loc) => new Function("window", "location", "TOOLS", ["toolLink", "toolLabel", "isMain", "countOut", "openTool", "countLink"].map((n) => "const " + n + " = " + def(n) + ";").join("\n")
    + "\nreturn { toolLink, toolLabel, isMain, countOut, openTool, countLink };")(win, loc, tools);
  try {
    const calls = [], opened = [], loc = { hash: "" }, H = helpers({ goatcounter: { count: (v) => calls.push(v) }, open: (...a) => opened.push(a) }, loc);
    ok(H.isMain(wd) && /isMain\(t\) \? '<a class="ln-play"' \+ toolLink\(t\) \+ '><span class="ln-seal"><span>เปิด<\/span><\/span><\/a>'/.test(launcher)
        && '<a class="ln-play"' + H.toolLink(wd) + ">" === '<a class="ln-play" href="' + wd.href + '" target="_blank" rel="noopener">',
      'the ห้องแต่งตัว slide gets the เปิด wax seal, linking to ' + wd.href + ' with target="_blank" rel="noopener"');
    ok(launcher.includes("art.innerHTML = '<a class=\"ln-artlink\"' + toolLink(t) + ' aria-label=\"' + toolLabel(t) + '\"><span class=\"ln-lift\">' + LN_ART[t.collage](\"stage\") + \"</span></a>\";")
        && '<a class="ln-artlink"' + H.toolLink(wd) + ' aria-label="' + H.toolLabel(wd) + '">' === '<a class="ln-artlink" href="' + wd.href + '" target="_blank" rel="noopener" aria-label="เปิด ห้องแต่งตัว (แท็บใหม่)">',
      'the mirror art is one link to ' + wd.href + ' (target="_blank" rel="noopener", aria-label เปิด ห้องแต่งตัว (แท็บใหม่))');
    H.countOut(wd);
    ok(calls.length === 1 && JSON.stringify(calls[0]) === JSON.stringify({ path: "/bible/#wardrobe", title: "ห้องแต่งตัว", event: false }),
      "countOut(wardrobe) sends one GoatCounter hit { path: /bible/#wardrobe, title: ห้องแต่งตัว, event: false } (got " + JSON.stringify(calls) + ")");
    calls.length = 0; H.openTool(wd);
    ok(calls.length === 1 && opened.length === 1 && opened[0].join("|") === wd.href + "|_blank|noopener", "openTool(wardrobe) (empty stage click, Enter) counts it once and opens it in a new tab");
    calls.length = 0; opened.length = 0; H.openTool(tools[0]);
    ok(!calls.length && !opened.length && loc.hash === "#skill-details", "openTool of a Bible tool goes to #<id> and sends no extra hit (route() counts tool views)");
    const link = (href) => ({ target: "_blank", getAttribute: (k) => k === "href" ? href : null });
    const ev = (a, prevented) => ({ defaultPrevented: !!prevented, button: 0, target: { closest: (sel) => sel === 'a[target="_blank"]' ? a : null } });
    calls.length = 0; H.countLink(ev(link(wd.href)));
    const one = calls.length; H.countLink(ev(link(wd.href), true)); H.countLink(ev(null)); H.countLink(ev(link("https://example.com/")));
    ok(one === 1 && calls.length === 1, "countLink counts a click on a link to the wardrobe (thumb, phone tile, seal, art) once, and not a prevented click, a click off links or a link elsewhere");
    let threw = ""; for (const w of [{}, { goatcounter: {} }, { goatcounter: { count: () => { throw new Error("blocked"); } } }]) try { helpers(w, { hash: "" }).countOut(wd); } catch (e) { threw = e.message; }
    ok(!threw, "countOut does nothing, without an error, when GoatCounter is blocked, not loaded yet or throws" + (threw ? " (threw " + threw + ")" : ""));
    const at = (s) => launcher.indexOf(s);
    ok(at('root.addEventListener("click", countLink); root.addEventListener("auxclick", e => { if (e.button === 1) countLink(e); });') > at('const th = e.target.closest(".ln-th"); if (th && !phone()') && at('const th = e.target.closest(".ln-th"); if (th && !phone()') > 0,
      "countLink listens for clicks and middle clicks on the launcher after the filmstrip's show-first click (a first click that only shows the slide is not counted)");
  } catch (e) { ok(false, "the launcher helpers could not be run on stubs: " + e.message); }
  console.log("Verified " + linkChecked + " launcher link checks (" + ext.length + " external tool" + (ext.length === 1 ? "" : "s") + ", " + tools.filter((t) => ["skills", "classStory", "mirror"].includes(t.collage)).length + " main tools).");
}
// Runs last: some deps sync the Buff / Debuff state (Amplify Damage writes the enemy debuff), which restoring their rank does not undo.
// The full glow follows the deps (user 2026-10-21: Cat Combo with Hidden Blade on reads TAL, talAdjust(10 x rank), and TAL did not glow).
// Measured: every card on BB with its default deps and with each dep its strip shows at its max rank, one at a time. A main stat (ATK, TAL,
// AGI, INT, CHA) that moves the numbers from 0 to 300 must glow, and a glowing one must move them (re-measured with the other stats strong
// and weak first, for a hit pinned at 1). The summon stat block's rows marked unused don't count: the card says they don't drive it.
let checkedDepGlow = 0;
if (RUN_DAMAGE_CHECKS) {
  const inputs = sandbox._statInputs, deps = sandbox._depRanks, bad = [], savedIn = Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value]));
  const sameClass = (sk) => SKILLS.find(x => x.class === sk.class && x.id !== sk.id) || SKILLS.find(x => x.id !== sk.id);
  const STATS = ["atk", "tal", "agi", "int", "cha"];
  // the side panel's rows and headings never change with a toggle (spec 2026-10-29): each warm-up render's skeleton against the default state's
  const skelBad = [];
  const skel = (h) => [...h.matchAll(/<p class="sk-dep-group-h" data-dep-group="([a-z]+)">|data-dep-group="([a-z]+)"><span class="sk-dep-btncol"><button[^>]*? data-dep-id="([^"]+)"/g)].map(m => m[1] ? "h:" + m[1] : m[3] + ":" + m[2]).join(" ");
  const strip = (h) => h.replace(/(sk-summon-stat-unused[^>]*>[\s\S]*?sk-summon-stat-value[^>]*>)[^<]*/g, "$1");   // unused summon rows' values
  sandbox._setServer("og");
  for (const sk of SKILLS) {
    try {
      for (const k of Object.keys(inputs)) inputs[k].value = DATA_ROLE_DEFAULTS[k] !== undefined ? DATA_ROLE_DEFAULTS[k] : "128";
      const render = () => { sandbox._selectSkill(sameClass(sk)); sandbox._selectSkill(sk); return strip(sandbox._getRenderedHeroHtml()); };
      const depList = [...new Map([...render().matchAll(/data-dep-id="([^"]+)"[^>]*?data-dep-(?:max-rank|toggle-on)="(\d+)"/g)].map(m => [m[1], +m[2]]))];
      let skel0 = null;
      for (const [id, max] of [[null, 0], ...depList]) {
        const was = id ? deps[id] : undefined;
        if (id) deps[id] = max;
        try {
          const h1 = render();   // warm-up: the first render after a dep change carries its pips' pop-in classes
          if (id === null) skel0 = skel(h1); else if (skel(h1) !== skel0) skelBad.push(`${sk.id} with ${id} ${max}: the panel's rows or headings changed with a toggle`);
          if (id === null && h1.includes('<div class="sk-dep-strip">') && !skel0) skelBad.push(`${sk.id}: the skeleton check matched no row in a drawn strip (markup changed?)`);
          const used = sandbox.getUsedPlayerStatKeys(sk);
          const moves = (st) => { const keep = inputs[st].value; inputs[st].value = "0"; const a = render(); inputs[st].value = "300"; const b = render(); inputs[st].value = keep; return a !== b; };
          const movesAnywhere = (st) => moves(st) || ["400", "0"].some(v => { const keep = STATS.filter(k => k !== st).map(k => [k, inputs[k].value]); keep.forEach(([k]) => { inputs[k].value = v; }); try { return moves(st); } finally { keep.forEach(([k, x]) => { inputs[k].value = x; }); } });
          for (const st of STATS) {
            checkedDepGlow++;
            const m = moves(st), g = used.has(st), where = sk.id + (id ? " with " + id + " " + max : "");
            if (m && !g) bad.push(`${where}: ${st.toUpperCase()} moves the numbers but does not glow`);
            if (!m && g && !movesAnywhere(st)) bad.push(`${where}: ${st.toUpperCase()} glows but moves nothing`);
          }
          // LCK in every dep state too (user 2026-10-23: Cat Combo with No Chance reads +0.3 x LCK, and it did not light): fully or softly
          checkedDepGlow++;
          if (moves("lck") && !used.has("lck") && !sandbox.getSoftPlayerStatKeys(sk).has("lck")) bad.push(`${sk.id + (id ? " with " + id + " " + max : "")}: LCK moves the numbers but does not glow`);
        } finally { if (id) { if (was === undefined) delete deps[id]; else deps[id] = was; } }
      }
    } catch (e) { bad.push(`${sk.id}: ${e.message}`); }
  }
  // TTO has no talAdjust / dmgAdjust / defAdjust luck roll, so a dep that reads LCK directly is the only way it can glow there: the same
  // dep-by-dep LCK measurement on TTO (the No Chance case was BB-soft, TTO-dark)
  sandbox._setServer("tto");
  for (const sk of SKILLS) {
    try {
      for (const k of Object.keys(inputs)) inputs[k].value = DATA_ROLE_DEFAULTS[k] !== undefined ? DATA_ROLE_DEFAULTS[k] : "128";
      const render = () => { sandbox._selectSkill(sameClass(sk)); sandbox._selectSkill(sk); return strip(sandbox._getRenderedHeroHtml()); };
      const depList = [...new Map([...render().matchAll(/data-dep-id="([^"]+)"[^>]*?data-dep-(?:max-rank|toggle-on)="(\d+)"/g)].map(m => [m[1], +m[2]]))];
      for (const [id, max] of [[null, 0], ...depList]) {
        const was = id ? deps[id] : undefined;
        if (id) deps[id] = max;
        try {
          render();
          if ((LCK_GLOW_HIDDEN.tto || {})[sk.id]) continue;   // a real roll the shown numbers can't reveal (see the LCK glow check)
          const keep = inputs.lck.value; inputs.lck.value = "0"; const a = render(); inputs.lck.value = "300"; const b = render(); inputs.lck.value = keep;
          checkedDepGlow++;
          if (a !== b && !sandbox.getUsedPlayerStatKeys(sk).has("lck") && !sandbox.getSoftPlayerStatKeys(sk).has("lck")) bad.push(`tto ${sk.id + (id ? " with " + id + " " + max : "")}: LCK moves the numbers but does not glow`);
        } finally { if (id) { if (was === undefined) delete deps[id]; else deps[id] = was; } }
      }
    } catch (e) { bad.push(`tto ${sk.id}: ${e.message}`); }
  }
  sandbox._setServer("og");
  for (const k of Object.keys(inputs)) inputs[k].value = savedIn[k];
  bad.slice(0, 40).forEach(m => console.error("[STAT GLOW ERROR] " + m));
  if (bad.length > 40) console.error(`[STAT GLOW ERROR] ... and ${bad.length - 40} more`);
  errorCount += bad.length;
  skelBad.slice(0, 20).forEach(m => console.error("[SIDE PANEL ERROR] " + m));
  if (skelBad.length > 20) console.error(`[SIDE PANEL ERROR] ... and ${skelBad.length - 20} more`);
  errorCount += skelBad.length;
  console.log(`Verified ${checkedDepGlow} stat glow checks across dep states (every card on BB, each dep at max; LCK on TTO too).`);
}
// <SG:checks>
// Status glossary (spec docs/superpowers/specs/2026-11-16-status-glossary-design.md, plan docs/superpowers/plans/2026-11-16-status-glossary.md).
{
  const sg = (m) => { console.error(`[STATUS GLOSSARY ERROR] ${m}`); errorCount++; };
  const run = (code) => vm.runInContext(code, sandbox);
  const has = (n) => run(`typeof ${n}`) !== "undefined";
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // desc-decided skill sources ("<card>:<status>@<server>") a person has read and confirmed (final review 2026-11-16, finding 2)
  const STATUS_REVIEWED_APPLY = [
    // read 2026-11-18 (TTO Cult coin summons): Panda Cult's drunk (PandaCult.cs:2178, TTO1118:PandaCult.<RPC_drunkenFist>d__15 id 308), Rabbit Cult's maim 4
    // (RabbitCult.cs:2055, TTO 701), Sheep Cult's lightBind 4 (SheepCult.cs:2610), Sheep Cult Support's atkUp / defUp (TTO1118:SheepCult.<RPC_supportCast>d__20@0x26d5c90)
    "common_cultPanda_drunkenFist:drunk@tto", "common_cultRabbit_maimShot:maim@tto", "common_cultSheep_randomCast:lightbind@tto", "common_cultSheep_support:atkup@tto", "common_cultSheep_support:defup@tto",
    // read 2026-11-18 (TTO 1.7.0): Gleaming Breath gives the revived Illuminate / Bless at the Sheep's own levels (TTO1118:Sheep.<GleamingBlessings>d__N::MoveNext@0x1E8DC30)
    "sheep_gleamingBreath:illuminate@tto", "sheep_gleamingBreath:bless@tto",
    // read 2026-11-16 when the scan began turning every linked skill to its top rank (lines a learned skill reveals)
    "cat_insight:insight@reborn", "cat_twoPair:pillage@reborn", "mole_barrelBot:nodamage@reborn", "sheep_feather:wing@og", "sheep_feather:wing@tto",
    "sheep_allFeather:wing@og", "sheep_allFeather:wing@tto", "sheep_allFeather:wing@reborn",
    "bat_chiroptophobia:chiroptophobia@og", "bat_chiroptophobia:chiroptophobia@reborn", "bat_chiroptophobia:chiroptophobia@tto", "bat_darkIntention:spdrain@og",
    "bat_darkIntention:spdrain@tto", "bat_eternalNight:amplifydamage@reborn", "bat_eternalNight:blind@reborn", "bat_mercilessDrain:spdrain@og",
    "bat_mercilessDrain:spdrain@tto", "bison_addedSwing:holdcharge@tot", "bison_aftershock:aftershock@og", "bison_aftershock:aftershock@tto",
    "bison_holdCharge:holdcharge@reborn", "bison_overPower:overpower@og", "bison_overPower:overpower@reborn", "bison_overPower:overpower@tot",
    "bison_overPower:overpower@tto", "bison_powerReel:cut@og", "bison_powerReel:cut@reborn", "bison_powerReel:cut@tto", "bison_restingGlory:furytrance@reborn",
    "bison_stampede:paralysis@reborn", "bison_stampede:sticky@reborn", "bison_unchainedFury:berserkerrush@tto", "bison_unchainedFury:unchained@tto",
    "cat_crescentEclipse:cut@tto", "cat_damageRoulette:damageroulette@og", "cat_damageRoulette:damageroulette@tto", "cat_dropAnchor:bleed@tto",
    "cat_grandCasinoArcade:doom@og", "cat_grandCasinoArcade:doom@tto", "cat_grandCasinoArcade:nodamage@og", "cat_grandCasinoArcade:nodamage@tto",
    "cat_grandCasinoArcade:noforce@og", "cat_grandCasinoArcade:noforce@tto", "cat_joker:doom@og", "cat_joker:doom@reborn", "cat_joker:doom@tto",
    "cat_nineLives:nodamage@og", "cat_nineLives:nodamage@reborn", "cat_nineLives:nodamage@tto", "cat_powerShuffle:agidown@og", "cat_powerShuffle:agidown@tto",
    "cat_powerShuffle:agiup@og", "cat_powerShuffle:agiup@tto", "cat_powerShuffle:atkdown@og", "cat_powerShuffle:atkdown@tto", "cat_powerShuffle:atkup@og",
    "cat_powerShuffle:atkup@tto", "cat_powerShuffle:chadown@og", "cat_powerShuffle:chadown@tto", "cat_powerShuffle:chaup@og", "cat_powerShuffle:chaup@tto",
    "cat_powerShuffle:defdown@og", "cat_powerShuffle:defdown@tto", "cat_powerShuffle:defup@og", "cat_powerShuffle:defup@tto", "cat_powerShuffle:lckdown@og",
    "cat_powerShuffle:lckdown@tto", "cat_powerShuffle:lckup@og", "cat_powerShuffle:lckup@tto", "cat_powerShuffle:magdown@og", "cat_powerShuffle:magdown@tto",
    "cat_powerShuffle:magup@og", "cat_powerShuffle:magup@tto", "cat_powerShuffle:taldown@og", "cat_powerShuffle:taldown@tto", "cat_powerShuffle:talup@og",
    "cat_powerShuffle:talup@tto", "cat_powerShuffle:vitdown@og", "cat_powerShuffle:vitdown@tto", "cat_powerShuffle:vitup@og", "cat_powerShuffle:vitup@tto",
    "cat_royalFlush:paralysis@tto", "chameleon_adaptiveScale:immunity@reborn", "chameleon_cAttack:poison@tto", "chameleon_phantomBloom:fatalstrike@reborn",
    "chameleon_phantomBloom:invisible@reborn", "chameleon_phantomBloom:sticky@reborn", "chameleon_poisonArrow:poison@tot", "chameleon_poisonArrow:rust@og",
    "chameleon_poisonArrow:rust@reborn", "chameleon_poisonArrow:rust@tto", "chameleon_tormentRain:poison@tto", "mole_barrelRailgun:paralysis@tto",
    "mole_ironOverdrive:nodamage@reborn", "mole_overclockCore:nodamage@reborn", "mole_overclockCore:sticky@reborn", "monkey_fireAvatar:burn@og",
    "monkey_fireAvatar:burn@reborn", "monkey_fireAvatar:burn@tot", "monkey_fireAvatar:burn@tto", "monkey_fireBall:burn@og", "monkey_fireBall:burn@reborn",
    "monkey_fireBall:burn@tot", "monkey_fireBall:burn@tto", "monkey_gaiaBulwark:buitensoul@reborn", "monkey_gaiaBulwark:gadinasoul@reborn",
    "monkey_intenseFire:burn@reborn", "monkey_jaAscension:sunburn@tto", "monkey_jaOverdrive:ja@reborn", "monkey_jaOverdrive:jasoul@reborn",
    "monkey_jaOverdrive:phoenixsoul@reborn", "monkey_runeGolem:runefracture@tto", "monkey_runicSand:groundlock@og", "monkey_runicSand:groundlock@reborn",
    "monkey_runicSand:groundlock@tto", "panda_comboLink:comboplus@tot", "panda_comboPlus:comboplus@og", "panda_comboPlus:comboplus@reborn",
    "panda_comboPlus:comboplus@tot", "panda_comboPlus:comboplus@tto", "panda_delayQi:delayqi@og", "panda_delayQi:delayqi@tto", "panda_drunkenPlus:drunken@og",
    "panda_drunkenPlus:drunken@reborn", "panda_drunkenPlus:drunken@tto", "panda_drunkenSpin:drunk@og", "panda_drunkenSpin:drunk@reborn", "panda_drunkenSpin:drunk@tto",
    "panda_nineDragons:lock@tto", "panda_raijinKen:hide@og", "panda_raijinKen:hide@reborn", "panda_raijinKen:hide@tto", "panda_rain&storm:cut@tto",
    "panda_risingDragons:lock@og", "panda_risingDragons:lock@reborn", "panda_risingDragons:lock@tot", "panda_risingDragons:lock@tto", "panda_risingDragons:noforce@og",
    "panda_risingDragons:noforce@reborn", "panda_risingDragons:noforce@tot", "panda_risingDragons:noforce@tto", "panda_tempestDance:cut@tto", "panda_tigerToss:grab@og",
    "panda_tigerToss:grab@reborn", "panda_tigerToss:grab@tot", "panda_tigerToss:grab@tto", "panda_yinYangFist:yinyang@tto", "penguin_absoluteWinter:frost@reborn",
    "penguin_arcticFrost:frost@og", "penguin_arcticFrost:frost@reborn", "penguin_arcticFrost:frost@tot", "penguin_arcticFrost:frost@tto", "penguin_arcticWind:ice@og",
    "penguin_arcticWind:ice@reborn", "penguin_arcticWind:ice@tot", "penguin_arcticWind:ice@tto", "penguin_constellation:manafracture@tto",
    "penguin_crownOfStars:noforce@reborn", "penguin_crownOfStars:noko@reborn", "penguin_dispell:dispell@og", "penguin_dispell:dispell@tto",
    "penguin_doubleCast:multicast@og", "penguin_doubleCast:multicast@tto", "penguin_doubleSpell:multicast@og", "penguin_doubleSpell:multicast@tto",
    "penguin_emperorsMarch:frost@tto", "penguin_emperorsMarch:frostbite@tto", "penguin_frostBite:frost@og", "penguin_frostBite:frost@reborn",
    "penguin_frostBite:frost@tto", "penguin_frostBite:ice@og", "penguin_frostBite:ice@reborn", "penguin_frostBite:ice@tto", "penguin_frostField:frost@tto",
    "penguin_frostField:frostbite@tto", "penguin_frostField:frostfield@tto", "penguin_frostField:frostmark@tto", "penguin_frostField:frozenground@tto",
    "penguin_frostSpike:frost@og", "penguin_frostSpike:frost@reborn", "penguin_frostSpike:frost@tot", "penguin_frostSpike:frost@tto", "penguin_iceShield:iceshield@og",
    "penguin_iceShield:iceshield@reborn", "penguin_iceShield:iceshield@tot", "penguin_iceShield:iceshield@tto", "penguin_iceTwister:frost@og",
    "penguin_iceTwister:frost@reborn", "penguin_iceTwister:frost@tot", "penguin_iceTwister:frost@tto", "penguin_manaSurge:manaburn@og",
    "penguin_manaSurge:manaburn@reborn", "penguin_manaSurge:manaburn@tto", "penguin_manaVortex:mpsap@og", "penguin_manaVortex:mpsap@reborn",
    "penguin_manaVortex:mpsap@tto", "penguin_snowBall:snowball@og", "penguin_snowBall:snowball@reborn", "penguin_snowBall:snowball@tto", "penguin_snowMan:snowman@og",
    "penguin_snowMan:snowman@reborn", "penguin_snowMan:snowman@tto", "penguin_spreadShot:frost@og", "penguin_spreadShot:frost@reborn", "penguin_spreadShot:frost@tto",
    "penguin_spreadShot:ice@og", "penguin_spreadShot:ice@reborn", "penguin_spreadShot:ice@tto", "penguin_tripleCast:multicast@og", "penguin_tripleCast:multicast@tto",
    "rabbit_bounce:hide@og", "rabbit_bounce:hide@reborn", "rabbit_bounce:hide@tto", "rabbit_bulletRain:hide@reborn", "rabbit_coinItalus_bulletRain:hide@og",
    "rabbit_fieldPharmacy:boost@reborn", "rabbit_fieldPharmacy:heat@reborn", "rabbit_immuneShot:remedy@og", "rabbit_immuneShot:remedy@reborn",
    "rabbit_immuneShot:remedy@tot", "rabbit_immuneShot:remedy@tto", "rabbit_medicTurret:autolife@tto", "rabbit_medicTurret:boost@tto", "rabbit_medicTurret:heat@tto",
    "rabbit_miracleBlend:enlarge@og", "rabbit_miracleBlend:enlarge@reborn", "rabbit_miracleBlend:enlarge@tto", "rabbit_miracleBlend:invisible@og",
    "rabbit_miracleBlend:invisible@reborn", "rabbit_miracleBlend:invisible@tto", "rabbit_miracleBlend:poison@og", "rabbit_miracleBlend:poison@reborn",
    "rabbit_miracleBlend:poison@tto", "rabbit_miracleBlend:reduce@og", "rabbit_miracleBlend:reduce@reborn", "rabbit_miracleBlend:reduce@tto",
    "rabbit_miracleDrop:miracledrop@og", "rabbit_miracleDrop:miracledrop@reborn", "rabbit_miracleDrop:miracledrop@tto", "rabbit_rapidTrance:rapidtrance@og",
    "rabbit_rapidTrance:rapidtrance@reborn", "rabbit_rapidTrance:rapidtrance@tto", "rabbit_stickyGum:sticky@og", "rabbit_stickyGum:sticky@reborn",
    "rabbit_stickyGum:sticky@tto", "rabbit_tradingWithWind:cleanse@reborn", "rabbit_tradingWithWind:spiritofwind@reborn", "rabbit_tradingWithWind:zephyrlore@reborn",
    "sheep_aegisOfFlock:repel@reborn", "sheep_allFeather:feather@og", "sheep_allFeather:feather@reborn", "sheep_allFeather:feather@tto", "sheep_feather:feather@og",
    "sheep_feather:feather@tto", "sheep_floatingWing:wing@og", "sheep_floatingWing:wing@reborn", "sheep_floatingWing:wing@tto", "sheep_heavensVerdict:bless@reborn",
    "sheep_sealOfEarth:sealofearth@og", "sheep_sealOfEarth:sealofearth@reborn", "sheep_sealOfEarth:sealofearth@tto", "sheep_sealOfHeaven:sealofheaven@og",
    "sheep_sealOfHeaven:sealofheaven@reborn", "sheep_sealOfHeaven:sealofheaven@tto", "tot_ex_blackhole:mpdrain@tot", "tot_ex_earthquake:heavy@tot",
    "tot_ex_eternalsalvation:nodamage@tot", "tot_ex_fullmoon:maim@tot", "tot_ex_leviathan:paralysis@tot", "tot_ex_miracleshot:nodamage@tot",
    "tot_ex_miracleshot:noforce@tot", "tot_ex_paydayshot:nodamage@tot", "tot_ex_rumbling:groundlock@tot", "tot_ex_shadowexecution:bleed@tot",
    "tot_ex_shadowexecution:disarm@tot", "tot_ex_shadowexecution:hide@tot", "tot_ex_soulcapture:hpdrain@tot", "tot_ex_soulcapture:mpdrain@tot",
    "tot_ex_spiralshield:sticky@tot", "tot_ex_venomsplash:defdown@tot", "tot_ex_voidbreaker:chadown@tot", "tot_ex_voidbreaker:taldown@tot",
    "whale_12thKingdomKnight:kingdomknight@og", "whale_12thKingdomKnight:kingdomknight@tot", "whale_12thKingdomKnight:kingdomknight@tto",
    "whale_bubbleShield:bubbleshield@og", "whale_bubbleShield:bubbleshield@tto", "whale_hardenSkin:hardenskin@og", "whale_hardenSkin:hardenskin@reborn",
    "whale_hardenSkin:hardenskin@tot", "whale_hardenSkin:hardenskin@tto", "whale_hardenSkin:sticky@tot", "whale_heavyWeight:heavy@og", "whale_heavyWeight:heavy@tto",
    "whale_leviathanTide:bubbleshield@reborn", "whale_oceansResilience:oceanresilience@tto", "whale_overPresence:overpresence@og",
    "whale_overPresence:overpresence@reborn", "whale_overPresence:overpresence@tto", "whale_overWeight:heavy@og", "whale_overWeight:heavy@tto",
    "whale_podCall:salvation@reborn", "whale_salvation:salvation@og", "whale_salvation:salvation@reborn", "whale_salvation:salvation@tto",
    "whale_sovereignImpaler:impaler@tto", "whale_swallow:gobble@og", "whale_swallow:gobble@reborn", "whale_swallow:gobble@tto", "wolf_alphaHowl:damageplus@reborn",
    "wolf_artBreaker:artcancel@og", "wolf_artBreaker:artcancel@tto", "wolf_artCancel:artcancel@og", "wolf_artCancel:artcancel@reborn", "wolf_artCancel:artcancel@tto",
    "wolf_bladeSurge:bladesurge@tto", "wolf_guardianOath:defup@reborn", "wolf_holyArmor:holyarmor@og", "wolf_holyArmor:holyarmor@reborn", "wolf_holyArmor:holyarmor@tot",
    "wolf_holyArmor:holyarmor@tto", "wolf_holySword:holysword@og", "wolf_holySword:holysword@reborn", "wolf_holySword:holysword@tot", "wolf_holySword:holysword@tto",
    "wolf_unyieldingOath:damageplus@reborn", "wolf_windBoundDomain:cleanse@tto"
  ];
  try {
    // ---- Task 1: the status list per server, names, tags
    const need1 = ["STATUS_GAME_KEYS", "STATUS_NAME_FIX", "statusKeysFor", "statusAllKeys", "statusServersOf", "statusDisplayName", "statusTags"];
    const miss1 = need1.filter(n => !has(n));
    miss1.forEach(n => sg(`missing ${n}`));
    if (!miss1.length) {
      const K = run("statusKeysFor"), G = run("STATUS_GAME_KEYS"), name = run("statusDisplayName"), tags = run("statusTags"), srvOf = run("statusServersOf");
      for (const [srv, n] of Object.entries({ og: 207, tot: 207, tto: 250, reborn: 215 })) {
        const ks = K(srv);
        if (ks.length !== n) sg(`${srv}: ${ks.length} statuses, expected ${n}`);
        if (new Set(ks.map(k => k.toLowerCase())).size !== ks.length) sg(`${srv}: a key appears twice (case-insensitive)`);
        const names = ks.map(name);
        if (names.some((x, i) => i && names[i - 1].localeCompare(x, "en") > 0)) sg(`${srv}: not sorted A-Z by display name`);
      }
      if (run("statusAllKeys()").length !== 258) sg(`statusAllKeys() has ${run("statusAllKeys()").length}, expected 258`);
      for (const h of ["crimsonBrand", "dealersMark", "spireLink", "gmDropBoost", "gmExpBoost"]) if (K("tto").includes(h) || run("statusGameKey")(h)) sg(`${h} is not encounterable on TTO yet and must be hidden (STATUS_HIDDEN)`);
      if (!run("statusKeysFor(\"tto\")").includes("overLord") || !run("statusKeysFor(\"og\")").includes("astralShift")) sg("astralShift and overLord (applied but missing from getStatusCode) must be on every server");
      for (const [k, want] of [["snowMan", "Snowman"], ["artCancel", "Art Cancel"], ["hpRegen", "HP Regen"], ["guardianOfTheNight", "Guardian of the Night"], ["magDown", "INT Down"], ["noKo", "No KO"], ["atkUp", "ATK Up"], ["dealersMark", "Dealer's Mark"]])
        if (name(k) !== want) sg(`statusDisplayName(${k}) = ${JSON.stringify(name(k))}, expected ${want}`);
      for (const [k, want] of [["frost", ["Debuff", "Magical", "Lock"]], ["blackServant", ["Debuff", "Magical", "State"]], ["atkup", ["Buff", "Physical"]], ["gilded", ["Debuff", "Physical", "Crowd Control"]], ["nosuchstatus", []]])
        if (!same(tags(k), want)) sg(`statusTags(${k}) = ${JSON.stringify(tags(k))}, expected ${JSON.stringify(want)}`);
      for (const [k, want] of [["gilded", ["tto"]], ["ice", ["og", "tot", "tto", "reborn"]], ["seraph", ["reborn"]], ["ICE", ["og", "tot", "tto", "reborn"]]])
        if (!same(srvOf(k), want)) sg(`statusServersOf(${k}) = ${JSON.stringify(srvOf(k))}, expected ${JSON.stringify(want)}`);
      // the lists still match the games' tables (only where those git-ignored folders exist)
      const root = path.resolve(__dirname, "..");
      const bbFile = path.join(root, "DecompiledSource/StatusData.cs");
      if (fs.existsSync(bbFile)) {
        const lines = fs.readFileSync(bbFile, "utf8").split(/\r?\n/).slice(49, 2333).join("\n");
        const bb = [...new Set([...lines.matchAll(/nStatus == "([A-Za-z0-9]+)"/g)].map(m => m[1]))];
        if (!same([...bb].sort(), [...G.og].sort())) sg(`STATUS_GAME_KEYS.og differs from DecompiledSource/StatusData.cs getStatusCode`);
      }
      const ttoDump = path.join(root, "DecompiledSource_TTO_2026-11-02/dump.cs");
      if (fs.existsSync(ttoDump)) {
        const d = fs.readFileSync(ttoDump, "utf8"), a = d.indexOf("public enum eStatus : int"), body = d.slice(a, d.indexOf("\n}", a));
        const all = [...body.matchAll(/public const eStatus ([A-Za-z0-9_]+) =/g)].map(m => m[1]).filter(n => n !== "none");
        const bbL = new Set(G.og.map(k => k.toLowerCase()));
        if (!same(all.filter(n => !bbL.has(n.toLowerCase())).sort(), [...G.tto].sort())) sg(`STATUS_GAME_KEYS.tto differs from TTO1102 eStatus`);
      }
      // ---- Task 2: every status of every server has a class (or the verified "Unclassified") and a text
      { const CLSM = run("STATUS_CLASS_MAP"), desc = run("getStatusDesc"), noCls = new Set(), noTxt = new Set();
        for (const srv of ["og", "tot", "tto", "reborn"]) for (const k of K(srv)) {
          if (!(CLSM[k.toLowerCase()] || CLSM[k])) noCls.add(k);
          let d = ""; try { d = desc(k, null, null, srv); } catch (e) { d = ""; sg(`getStatusDesc(${k}) throws on ${srv}: ${e.message}`); }
          if (!d) noTxt.add(k);
        }
        if (noCls.size) sg(`${noCls.size} statuses have no class: ${[...noCls].join(" ")}`);
        if (noTxt.size) sg(`${noTxt.size} statuses have no text: ${[...noTxt].join(" ")}`);
        for (const [k, v] of Object.entries(CLSM)) if (!String(v).split(/,\s*/).every(x => ["Buff", "Debuff", "Physical", "Magical", "State", "System", "Lock", "Shield", "Crowd Control", "Unclassified"].includes(x))) sg(`STATUS_CLASS_MAP.${k} = "${v}" has an unknown tag`);
      }
      console.log(`Verified the status glossary list: ${run("statusAllKeys()").length} statuses (BB ${K("og").length}, TTO ${K("tto").length}, Reborn ${K("reborn").length}).`);
    }
    // ---- Task 4: icons (assets.js STATUS_ICONS, 128 px WebP; a key with no icon in any client is in STATUS_ICON_NONE and shows the game's fallback)
    const need4 = ["STATUS_ICONS", "STATUS_ICON_NONE", "statusIconSrc"];
    const miss4 = need4.filter(n => !has(n));
    miss4.forEach(n => sg(`missing ${n}`));
    if (!miss4.length && !miss1.length) {
      const I = run("STATUS_ICONS"), NONE = run("STATUS_ICON_NONE"), src = run("statusIconSrc");
      const webpSize = (uri) => {
        const b = Buffer.from(String(uri).replace(/^data:image\/webp;base64,/, ""), "base64");
        if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WEBP") return null;
        const t = b.toString("ascii", 12, 16);
        if (t === "VP8X") return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
        if (t === "VP8 ") return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
        if (t === "VP8L") { const v = b.readUInt32LE(21); return [1 + (v & 0x3fff), 1 + ((v >> 14) & 0x3fff)]; }
        return null;
      };
      let bad = 0;
      for (const [k, uri] of Object.entries(I)) {
        if (!/^data:image\/webp;base64,/.test(uri)) { sg(`STATUS_ICONS.${k} is not a WebP data URI`); bad++; continue; }
        const s = webpSize(uri); if (!s || s[0] !== 128 || s[1] !== 128) { sg(`STATUS_ICONS.${k} is ${s ? s.join("x") : "unreadable"}, expected 128x128`); bad++; }
        if (k !== k.toLowerCase()) sg(`STATUS_ICONS key ${k} is not lower-case`);
      }
      if (!I._unknown) sg("STATUS_ICONS has no _unknown (the game's fallback icon)");
      for (const k of run("statusAllKeys()")) {
        const own = !!I[k.toLowerCase()], none = NONE.includes(k);
        if (!own && !none) sg(`${k}: no icon and not in STATUS_ICON_NONE`);
        if (own && none) sg(`${k}: has an icon but is listed in STATUS_ICON_NONE`);
        if (!src(k)) sg(`statusIconSrc(${k}) is empty`);
      }
      if (src("cookFeast") !== I.happy) sg("cookFeast must show the happy icon (Reborn1027:StatusData.cs:10-17)");
      if (src("weak") !== I.amplifydamage || src("abyssDoom") !== I.doom) sg("weak / abyssDoom must show the icons TTO's getIcon remaps them to (amplifyDamage / doom)");
      for (const h of ["crimsonbrand", "dealersmark"]) if (I[h]) sg(`STATUS_ICONS.${h}: a hidden status keeps no icon`);
      if (src("nosuchstatus") !== I._unknown) sg("an unknown key must show the unknown icon");
      console.log(`Verified ${Object.keys(I).length} status icons (${NONE.length} statuses use the game's fallback).`);
    }
    // ---- Task 3: sources (skills derived from the cards + STATUS_SOURCE_FIX; gear, consumables and pets from STATUS_SOURCES_ITEM / _PET)
    const need3 = ["statusMentionKind", "STATUS_SOURCE_FIX", "statusSkillRows", "STATUS_SOURCES_ITEM", "STATUS_SOURCES_PET", "statusSources", "statusMaxLevel", "statusItemName"];
    const miss3 = need3.filter(n => !has(n));
    miss3.forEach(n => sg(`missing ${n}`));
    if (!miss3.length && !miss1.length) {
      const rows = run("statusSkillRows()"), FIX = run("STATUS_SOURCE_FIX"), S = run("statusSources"), maxLv = run("statusMaxLevel");
      const cardIds = new Set(SKILLS.map(s => s.id)), CLS = run("STATUS_CLASS_MAP");
      const unsure = rows.filter(r => r.kind === "unsure");
      unsure.slice(0, 30).forEach(r => sg(`unclassified mention: ${r.card}:${r.key}${r.srv !== "og" ? "@" + r.srv : ""} — "${r.ctx}" (add it to STATUS_SOURCE_FIX)`));
      if (unsure.length > 30) sg(`... and ${unsure.length - 30} more unclassified mentions`);
      for (const [k, v] of Object.entries(FIX)) {
        const m = /^([A-Za-z0-9_]+):([A-Za-z]+)(?:@(og|tot|tto|reborn))?$/.exec(k);
        if (!m) { sg(`STATUS_SOURCE_FIX key "${k}" is not <cardId>:<status>[@server]`); continue; }
        if (!cardIds.has(m[1])) sg(`STATUS_SOURCE_FIX ${k}: no card ${m[1]}`);
        if (!CLS[m[2].toLowerCase()] && !CLS[m[2]]) sg(`STATUS_SOURCE_FIX ${k}: ${m[2]} is not a status`);
        if (!["apply", "mention", "apply-checked"].includes(v)) sg(`STATUS_SOURCE_FIX ${k}: value ${v}`);
        const hit = rows.filter(r => r.card === m[1] && r.key === m[2].toLowerCase() && (!m[3] || r.srv === m[3]));
        if (!hit.length) sg(`STATUS_SOURCE_FIX ${k}: the card does not mention that status`);
        else if (v !== "apply-checked" && hit.every(r => r.raw === v)) sg(`STATUS_SOURCE_FIX ${k}: redundant (the classifier already says ${v})`);
      }
      // BB code cross-check: a BB skill source's class code applies that status
      const dsDir = path.resolve(__dirname, "../DecompiledSource");
      if (fs.existsSync(dsDir)) {
        const files = fs.readdirSync(dsDir).filter(f => f.endsWith(".cs"));
        const SUMMON = { Mole: ["BarrelBot", "AutoGyro", "RangerRobot", "KingKaiser", "MineWalker"], Monkey: ["Phoenix", "Ja", "Gadina", "Buiten", "Gaos", "Lavu"], Rabbit: ["MedicTurret"] };
        const applied = new Map();
        const appliedBy = (cls) => {
          if (applied.has(cls)) return applied.get(cls);
          const pre = cls === "Common" ? ["Bat", "Bison", "Cat", "Chameleon", "Mole", "Monkey", "Panda", "Penguin", "Rabbit", "Sheep", "Whale", "Wolf"] : [cls, ...(SUMMON[cls] || [])];
          const set = new Set();
          for (const f of files) if (pre.some(p => f === p + ".cs" || f.startsWith(p + "_") || (SUMMON[cls] || []).some(s => f.startsWith(s)))) {
            for (const m of fs.readFileSync(path.join(dsDir, f), "utf8").matchAll(/(?:RPC_AddStatus|addStatus)"?,?\s*\(?\s*(?:new object\[\]\s*\{\s*)?"([A-Za-z0-9]+)"/g)) set.add(m[1].toLowerCase());
          }
          applied.set(cls, set); return set;
        };
        let checked = 0;
        // statuses every hero file applies come from the shared item / flag / food / pet code, so they prove nothing about a class's skills
        const HEROES = ["Bat", "Bison", "Cat", "Chameleon", "Mole", "Monkey", "Panda", "Penguin", "Rabbit", "Sheep", "Whale", "Wolf"];
        // so a class "owns" a status when its files apply it more often than the shared baseline (the fewest times any hero file applies it)
        const countIn = (f) => { const c = {}; for (const m of fs.readFileSync(path.join(dsDir, f), "utf8").matchAll(/(?:RPC_AddStatus|addStatus)"?,?\s*\(?\s*(?:new object\[\]\s*\{\s*)?"([A-Za-z0-9]+)"/g)) { const k = m[1].toLowerCase(); c[k] = (c[k] || 0) + 1; } return c; };
        const perHero = HEROES.map(h => countIn(h + ".cs"));
        const baseline = {}; for (const k of new Set(perHero.flatMap(Object.keys))) baseline[k] = Math.min(...perHero.map(c => c[k] || 0));
        const ownCache = new Map();
        const own = (cls) => {
          if (ownCache.has(cls)) return ownCache.get(cls);
          const extra = [...(SUMMON[cls] || []), ...(cls === "Penguin" ? ["ManaVortex"] : [])], c = {};
          for (const f of files) if (f === cls + ".cs" || f.startsWith(cls + "_") || extra.some(s => f.startsWith(s))) for (const [k, n] of Object.entries(countIn(f))) c[k] = (c[k] || 0) + n;
          const set = new Set(Object.keys(c).filter(k => c[k] > (baseline[k] || 0)));
          ownCache.set(cls, set); return set;
        };
        for (const r of rows) if (r.srv === "og" && r.kind === "apply" && r.fix !== "apply-checked") {
          const card = SKILLS.find(s => s.id === r.card);
          if (!card || card.onlyServer) continue;
          checked++;
          if (!(card.class === "Common" ? appliedBy(card.class) : own(card.class)).has(r.key)) sg(`${r.card} is listed as a source of ${r.key}, but no ${card.class} skill code applies "${r.key}" (the shared item code every hero file carries does not count; mark it apply-checked in STATUS_SOURCE_FIX with the reason, or mention)`);
        }
        // the other way round: a status a class's own code applies needs a source of that class (a skill, its class weapon, a pet) or a ruling
        const CODE = { Wolf: "wlf", Bison: "bsn", Panda: "pnd", Whale: "whl", Cat: "cat", Chameleon: "chm", Rabbit: "rab", Mole: "mol", Monkey: "mnk", Sheep: "shp", Penguin: "pgn", Bat: "bat" };
        const NONE = has("STATUS_SOURCE_NONE") ? run("STATUS_SOURCE_NONE") : (sg("missing STATUS_SOURCE_NONE"), {});
        let reverse = 0;
        for (const cls of HEROES) for (const k of own(cls)) {
          const gk = run("statusGameKey")(k);
          if (!gk) continue;
          reverse++;
          const src = S(gk, "og");
          const ok = src.skills.some(x => (SKILLS.find(s => s.id === x.card) || {}).class === cls) || src.items.some(r => (r.items || []).some(id => id.startsWith("w_" + CODE[cls]))) || src.pets.length;
          if (!ok && !NONE[`${cls}:${gk}`]) sg(`${cls} code applies ${gk} but the glossary lists no ${cls} source (add the card to STATUS_SOURCE_ADD, or rule it in STATUS_SOURCE_NONE with the reason)`);
        }
        for (const k of Object.keys(NONE)) { const [cls, key] = k.split(":"); if (!HEROES.includes(cls) || !own(cls).has(String(key).toLowerCase())) sg(`STATUS_SOURCE_NONE ${k}: ${cls} code does not apply ${key} (stale ruling)`); }
        console.log(`Cross-checked ${checked} BB skill sources against the class code, and ${reverse} class-applied statuses back to a source.`);
      }
      // final review fixes (2026-11-16): sources the class code gives but the card text never names, mentions read as sources, server ranges
      const skillIds = (k, srv) => S(k, srv).skills.map(x => x.card);
      for (const [k, card] of [["allMimic", "bat_allMimic"], ["overLord", "bison_overlord"], ["lastHope", "whale_lastHope"], ["rejuvenate", "whale_rejuvenate"], ["rejuvenate", "whale_revitalize"],
        ["overPresence", "whale_overPresence"], ["phoenixSoul", "monkey_summonSoul"], ["jaSoul", "monkey_summonSoul"], ["gadinaSoul", "monkey_summonSoul"], ["buitenSoul", "monkey_summonSoul"],
        ["gaosSoul", "monkey_summonSoul"], ["runicSand", "monkey_runicSand"], ["transform", "mole_kingKaiser"], ["rust", "chameleon_poisonArrow"]])
        if (!skillIds(k, "og").includes(card)) sg(`${card} applies ${k} in its class code but is not listed as its source`);
      const hw = S("heavy", "og").skills.find(x => x.card === "whale_heavyWeight");
      if (!hw || hw.lvMax > 2) sg(`Heavy Weight gives heavy Lv 1-2 (Hydro Blast's damage table is not a source): got ${hw ? hw.lvMin + "-" + hw.lvMax : "none"}`);
      if (skillIds("blind", "og").includes("bat_shame") || skillIds("confuse", "og").includes("bat_shame")) sg("Shame (an active curse) is a condition on Blind / Confusion, not their source");
      const bl = S("blind", "og").skills.find(x => x.card === "bat_blind");
      if (!bl || bl.lvMax < 2) sg("Blind's boosted level (blind2 with Shame) belongs to the Blind card");
      const cpR = S("comboPlus", "reborn").skills.find(x => x.card === "panda_comboPlus"), cpO = S("comboPlus", "og").skills.find(x => x.card === "panda_comboPlus");
      if (!cpR || !cpO || cpR.lvMin > cpO.lvMin || cpR.lvMax < cpO.lvMax) sg(`a credited row on Reborn must not hide panda_comboPlus's own BB levels (og ${cpO && cpO.lvMin + "-" + cpO.lvMax}, reborn ${cpR && cpR.lvMin + "-" + cpR.lvMax})`);
      // every desc-decided source was read by a person: a new one fails until it is reviewed (STATUS_REVIEWED_APPLY below) or ruled in STATUS_SOURCE_FIX
      const reviewed = new Set(STATUS_REVIEWED_APPLY);
      const fresh = rows.filter(r => r.kind === "apply" && !r.field && !r.fix && !reviewed.has(`${r.card}:${r.key}@${r.srv}`));
      fresh.slice(0, 25).forEach(r => sg(`new source read from a card's text, not reviewed yet: ${r.card}:${r.key}@${r.srv} — "${r.ctx}" (read it; add it to STATUS_REVIEWED_APPLY in this check, or rule it in STATUS_SOURCE_FIX)`));
      if (fresh.length > 25) sg(`... and ${fresh.length - 25} more unreviewed sources`);
      const liveKeys = new Set(rows.filter(r => r.kind === "apply" && !r.field && !r.fix).map(r => `${r.card}:${r.key}@${r.srv}`));
      const stale = STATUS_REVIEWED_APPLY.filter(k => !liveKeys.has(k));
      if (stale.length) sg(`STATUS_REVIEWED_APPLY has ${stale.length} entries no longer read from the cards (remove them): ${stale.slice(0, 8).join(" ")}`);
      // Reborn rolls built-in item effects through lckItemAdjust = ceil(1.3 x n) with no LCK (Reborn-Mechanics-Reference.md §2.2)
      if (has("statusItemChanceText")) {
        const ch = run("statusItemChanceText");
        if (!/16%/.test(ch({ chance: { lck: 12 } }, "reborn")) || /LCK/.test(ch({ chance: { lck: 12 } }, "reborn").replace("ไม่ขึ้นกับ LCK", ""))) sg(`Reborn item chance for lckAdjust(12) must read 16% with no LCK: "${ch({ chance: { lck: 12 } }, "reborn")}"`);
        if (!/26%/.test(ch({ chance: { pool: [12, 8] } }, "reborn"))) sg(`Reborn pool chance (12 + 8) must give the full set 26%: "${ch({ chance: { pool: [12, 8] } }, "reborn")}"`);
        if (!/เพิ่มตาม LCK/.test(ch({ chance: { lck: 12 } }, "og"))) sg("BB item chance keeps its LCK note");
      } else sg("missing statusItemChanceText");
      for (const r of run("STATUS_SOURCES_ITEM")) if (r.chance && r.chance.pool && !Array.isArray(r.chance.pool)) sg(`item source ${r.key}: pool chances are [weapon, hat] numbers`);
      if (!skillIds("ice", "og").includes("penguin_frostBite")) sg("penguin_frostBite (the normal attack freeze) should be a source of ice");
      if (skillIds("ice", "og").includes("penguin_nAttack")) sg("a **Frost Bite:** line on penguin_nAttack is credited to penguin_frostBite, not the host card");
      if (skillIds("poison", "og").includes("chameleon_immunity")) sg("chameleon_immunity removes poison; it is not a source");
      if (!S("hpDrain", "og").items.length) sg("hpDrain should have item sources (Poseidon weapons / helmet)");
      if (!S("ice", "og").pets.some(p => p.pet === "p_sim")) sg("S. Ice Mixer (p_sim) should be a pet source of ice");
      if (S("gilded", "og").skills.length) sg("gilded is TTO-only; it has no BB source");
      if (!S("gilded", "tto").skills.length) sg("gilded should have a TTO skill source (Coin Ricochet)");
      if (maxLv("ice", "og") < 2) sg(`statusMaxLevel(ice, og) = ${maxLv("ice", "og")}`);
      if (maxLv("charm", "og") !== Math.max(...S("charm", "og").skills.map(x => x.lvMax || 0), ...S("charm", "og").items.map(x => x.lvMax || 0), ...S("charm", "og").pets.map(x => x.lvMax || 0), 0)) sg("statusMaxLevel(charm) is not the highest source level");
      // items and pets name real things
      const petFind = run("petInfoFind");
      for (const r of run("STATUS_SOURCES_ITEM")) {
        for (const id of r.items || []) if (!run("statusItemName")(id)) sg(`item source ${r.key}: ${id} has no name`);
        if (!r.cite) sg(`item source ${r.key} ${(r.items || []).join(",")}: no citation`);
        if (!statusOk(r.key)) sg(`item source: ${r.key} is not a status`);
      }
      for (const r of run("STATUS_SOURCES_PET")) {
        if (!petFind(r.pet)) sg(`pet source ${r.key}: ${r.pet} is not in PET_INFO`);
        if (!r.cite) sg(`pet source ${r.key} ${r.pet}: no citation`);
        if (!statusOk(r.key)) sg(`pet source: ${r.key} is not a status`);
      }
      function statusOk(k){ return !!run("statusGameKey")(k); }
      // ---- Task 5: the page
      const K = run("statusKeysFor"), name = run("statusDisplayName"), tags = run("statusTags");
      const need5 = ["statusGlossaryState", "statusRingColors", "statusTileHtml", "statusPanelHtml", "statusRailCounts", "mountStatusGlossary"];
      const miss5 = need5.filter(n => !has(n));
      miss5.forEach(n => sg(`missing ${n}`));
      const tool = run("TOOLS").find(t => t.id === "status-glossary");
      if (!tool) sg("no TOOLS entry status-glossary");
      else {
        if (tool.title !== "สารานุกรมสถานะ" || tool.shortTitle !== "สถานะ" || tool.category !== "Reference") sg(`TOOLS entry: title ${tool.title} / ${tool.shortTitle} / ${tool.category}`);
        if (!tool.fact || tool.fact()[0] !== 258) sg("TOOLS fact must count all 258 statuses");
        // menu art = raining status icons, never the "?" icon (user 2026-11-16); each icon's data is written once (CSS var / SVG defs)
        if (tool.collage !== "statusRain" || tool.art) sg('TOOLS status-glossary: menu art must be collage "statusRain" with no art list');
        const LA = run("LN_ART"), unk = run("STATUS_ICONS")._unknown, rainIcons = has("statusRainIcons") ? run("statusRainIcons")() : [];
        if (rainIcons.length < 100 || new Set(rainIcons).size !== rainIcons.length || rainIcons.includes(unk)) sg(`statusRainIcons(): ${rainIcons.length} icons, duplicates or the "?" icon`);
        if (!LA || typeof LA.statusRain !== "function") sg("LN_ART.statusRain missing");
        else for (const m of ["stage", "thumb"]) { const h = LA.statusRain(m), srcs = h.match(/data:image\/[^"')\s]+/g) || [];
          if (srcs.length < 20) sg(`LN_ART.statusRain(${m}) shows only ${srcs.length} icons`);
          if (unk && h.includes(unk)) sg(`LN_ART.statusRain(${m}) shows the "?" icon`);
          if (new Set(srcs).size !== srcs.length) sg(`LN_ART.statusRain(${m}) writes an icon's data more than once`); }
      }
      // top levels (user 2026-11-16: "Bless ... up to level 6 with the help of skill C dep Gospel and another sheep casting on the same target"):
      // every linked skill at its top rank, then +1 from a second caster at the same level (12Tails-Mechanics-Reference.md §4.2.1) when a skill
      // puts the status on another unit; never for hp / mp / sp drain, never on Reborn (Reborn-Mechanics-Reference.md §2.7)
      if (has("statusTopLevel")) {
        const top = run("statusTopLevel"), pm = run("statusPillMax");
        // the skill page's Buff popup (STAT_BUFFS / ENEMY_STAT_DEBUFFS, researched levels with a second caster)
        for (const [k, srv, want] of [["bless", "og", 6], ["heat", "og", 5], ["honor", "og", 5], ["honor", "tto", 6], ["fortune", "og", 6], ["jaSoul", "og", 5], ["shame", "og", 7], ["petrify", "og", 3]])
          if (top(k, srv) !== want || pm(k, srv) !== want) sg(`top level ${k}@${srv}: ${top(k, srv)} (pills ${pm(k, srv)}), the Buff popup says ${want}`);
        if (maxLv("bless", "og") !== 5) sg(`bless@og: one Sheep with Gospel gives level ${maxLv("bless", "og")}, expected 5`);
        if (top("bless", "reborn") !== maxLv("bless", "reborn")) sg("Reborn has no second-caster level (§2.7)");
        for (const k of ["hpDrain", "mpDrain", "spDrain"]) if (maxLv(k, "og") && top(k, "og") !== maxLv(k, "og")) sg(`${k}: drains never stack a level`);
        const panel = run("statusPanelHtml");
        if (!/class="stg-pill[^"]*is-stack[^"]*"/.test(panel("bless", "og", 6, 156))) sg("the stacked level's pill must be marked is-stack");
        if (!/<div class="stg-hint">เลเวล 6 ต้องมีผู้ร่ายอีกคน/.test(panel("bless", "og", 6, 156))) sg("the stacked level must say it needs a second caster");
        if (/<div class="stg-hint">เลเวล \d+ ต้องมีผู้ร่ายอีกคน/.test(panel("bless", "og", 5, 156))) sg("a level one caster reaches must not carry the second-caster hint");
      } else sg("missing statusTopLevel");
      // the rain is diagonal and fast, a blur of icons on purpose (user 2026-11-16: "diagonal and much faster", not meant to be readable)
      { const outs = [has("LN_ART") ? run("LN_ART").statusRain("stage") : "", has("newsPopupHtml") ? run("newsPopupHtml")() : ""];
        for (const h of outs) { const durs = [...h.matchAll(/animation-duration:([\d.]+)s/g)].map(m => +m[1]);
          if (!/class="ln-srain-tilt"/.test(h) || !durs.length || durs.some(d => d > 5)) sg(`status rain: a tilted layer (ln-srain-tilt) and every loop ≤ 5 s (got ${durs.length ? Math.max(...durs) : "none"})`); }
        // dealt like cards (user 2026-11-16: "some statuses appeared too much"): no icon twice in a column, every picked icon used, counts within 1
        for (const h of outs) {
          const halves = [...h.matchAll(/<div class="ln-srain-col"[^>]*>([\s\S]*?)<\/div>/g)].map(m => { const c = [...m[1].matchAll(/var\(--si(\d+)\)/g)].map(x => +x[1]); return c.slice(0, c.length / 2); });
          if (halves.some(c => new Set(c).size !== c.length)) sg("status rain: an icon repeats inside one column");
          const cnt = {}; halves.flat().forEach(i => { cnt[i] = (cnt[i] || 0) + 1; }); const v = Object.values(cnt), nv = (h.match(/--si\d+:url/g) || []).length;
          if (!v.length || Math.max(...v) - Math.min(...v) > 1 || v.length !== nv) sg(`status rain: icons not dealt evenly (${v.length} of ${nv} used, ${v.length ? Math.min(...v) + "-" + Math.max(...v) : 0} times each)`);
          if (nv < (h.includes("is-stage") ? 60 : 40)) sg(`status rain: only ${nv} distinct icons`);
        }
        if (!/\.ln-srain-tilt\{[^}]*rotate:/.test(html)) sg(".ln-srain-tilt must rotate the columns");
        // the menu rain fills the whole art column and a little past it (user 2026-11-16: "can it occupy larger area?")
        if (!/\.ln-srain\.is-stage\{position:absolute; inset:-4% -12% -4% -10%;[^}]*ellipse closest-side/.test(html)) sg(".ln-srain.is-stage: absolute past the art column (inset -4% -12% -4% -10%) with an elliptical fade");
        if (has("LN_ART") && !/<g transform="rotate\(/.test(run("LN_ART").statusRain("thumb"))) sg("the still rain thumb slants like the stage"); }
      // the two type rings read apart (user 2026-11-16: "thicker and with really thin black border"): bands of --ro / --ri, 1 px black edges
      { const ringCss = (sel) => (html.match(new RegExp("\\n  " + sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\{[^}]*\\}")) || [""])[0];
        const r = ringCss(".stg-ring"), ri = ringCss(".stg-ring-in"), ra = ringCss(".stg-ring-in::after"), big = ringCss(".stg-ring.is-big");
        const px = (s, v) => parseFloat((s.match(new RegExp("--" + v + ":(\\d+(?:\\.\\d+)?)px")) || [0, 0])[1]);
        if (px(r, "ro") < 5 || px(r, "ri") < 4 || !/border:var\(--ro\) solid var\(--c\)/.test(r) || !/box-shadow:0 0 0 1px #000/.test(r)) sg(".stg-ring: outer band var(--ro) ≥ 5px, inner ≥ 4px, a 1 px black outer edge");
        if (!/border:var\(--ri\) solid transparent/.test(ri) || !/box-shadow:0 0 0 1px #000/.test(ri)) sg(".stg-ring-in: inner band var(--ri) with a 1 px black line between the bands");
        if (!/box-shadow:inset 0 0 0 1px #000/.test(ra) || !/z-index:1/.test(ra)) sg(".stg-ring-in::after: a 1 px black line round the icon, above it");
        if (px(big, "ro") < 7 || px(big, "ri") < 5) sg(".stg-ring.is-big: bands ≥ 7px / 5px");
        if (!/\.news-ring \.stg-ring\{box-shadow:0 0 0 1px #000,/.test(html)) sg("the news rings keep the black outer edge under their drop shadow"); }
      // automatic pop-ups (user 2026-11-19): one per visit (3 h apart): the newest patch notes when unseen, then NEWS_ITEMS newest first; the 3 newest
      // general news are active (a 4th drops the oldest, even unseen); a server news is skipped where that server's patch notes are muted. The glossary
      // news (user 2026-11-16) keeps its content; What's new (wardrobe pets, skill details overhaul, presets) and the TTO Cult Coins news joined it,
      // then the TTO new faces (user 2026-11-30: the Monkey wearing face 35, all 12 classes' faces 33-42 as on the live site, the wardrobe button); every
      // server news carries the patch pop-up's "not playing <server>" tick-box (same text and storage).
      { const NP = has("NEWS_POPUP") ? run("NEWS_POPUP") : null, NI = has("NEWS_ITEMS") ? run("NEWS_ITEMS") : null;
        if (!NP || !NI) sg("missing NEWS_POPUP / NEWS_ITEMS");
        else {
          if (NP.tool !== "status-glossary" || NP.kicker !== "ของเล่นใหม่" || NP.title !== "สารานุกรมสถานะในเกม" || !NP.key || NP.replaces !== undefined) sg("NEWS_POPUP: tool / kicker / title / key, and no replaces any more");
          if (new Set(NI.map(n => n.key)).size !== NI.length || NI.some(n => !n.key || !["general", "server"].includes(n.kind) || typeof n.html !== "function" || (n.kind === "server" && !["og", "tot", "tto", "reborn"].includes(n.server)))) sg("NEWS_ITEMS: unique keys, kind general / server (with its server), an html builder");
          if (!NI.some(n => n.key === NP.key && n.kind === "general" && n.seenOn === "status-glossary")) sg("the glossary news stays a general NEWS_ITEMS entry that counts as seen on its own page");
          const icons = run("SKILL_ICONS"), unknown = run("STATUS_ICONS")._unknown;
          for (const n of NI) { const t = n.html();
            if (!/<h2 id="newsTitle"[^>]*>[\s\S]*news-kicker[\s\S]*news-name[\s\S]*<\/h2>/.test(t)) sg(n.key + ": a header with its kicker and title");
            if (!/class="news-go"/.test(t) || !/data-news-close/.test(t)) sg(n.key + ": an action that closes it");
            if (/src=""/.test(t) || (unknown && t.includes(unknown))) sg(n.key + ": a missing picture or the ? icon"); }
          const h = run("newsPopupHtml")(), plain = h.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
          if (!/<h2 id="newsTitle"[^>]*>[\s\S]*ของเล่นใหม่[\s\S]*สารานุกรมสถานะในเกม[\s\S]*<\/h2>/.test(h)) sg("the glossary pop-up header must read ของเล่นใหม่ สารานุกรมสถานะในเกม");
          if (!plain.includes(String(run("statusAllKeys")().length))) sg("the glossary pop-up must show the live status count");
          if (!/href="#status-glossary"/.test(h)) sg("the glossary pop-up needs a link that opens #status-glossary");
          if (["og", "tot", "tto", "reborn"].some(s => !h.includes(icons["server_" + s]))) sg("the glossary pop-up shows the four server logos");
          const wn = NI.find(n => n.key === "whats-new-2026-11-19"), cu = NI.find(n => n.key === "tto-cult-coins-2026-11-19");
          if (!wn || wn.kind !== "general") sg("the What's new news (general) is missing");
          else { const t = wn.html(), wardrobe = (run("TOOLS").find(x => x.id === "wardrobe") || {}).href;
            if (!wardrobe || !t.includes('href="' + wardrobe + '"') || !/target="_blank" rel="noopener"/.test(t)) sg("What's new opens the wardrobe in a new tab");
            if (!t.includes('href="#skill-details"')) sg("What's new links the skill details");
            const faces = (run("CLASS_HERO_COLORS").Rabbit || []).slice(0, 5); if (faces.length < 5 || faces.some(x => !t.includes(x))) sg("What's new shows the five preset faces");
            if ((t.match(/class="nw-pet"/g) || []).length < 6 || !t.includes(run("TOOL_ART").WardrobeMirrorThumb)) sg("What's new: the wardrobe mirror with pets round it"); }
          if (!cu || cu.kind !== "server" || cu.server !== "tto") sg("the Cult Coins news (server tto) is missing");
          else { const t = cu.html();
            if (!t.includes('href="#skill-details/common_cultBat"')) sg("the Cult news opens Bat Cult");
            if (["coin_cultBat", "coin_cultBison", "coin_cultPanda", "coin_cultRabbit", "coin_cultSheep"].some(k => !icons[k] || !t.includes(icons[k]))) sg("the Cult news shows the five coins");
            if (!icons.rabbit_newOrder5 || !t.includes(icons.rabbit_newOrder5) || /news-chip">New Order/.test(t)) sg("the Cult news shows New Order as its skill icon, not a text chip");
            if (!icons.server_tto || !t.includes(icons.server_tto) || !/class="ln-srain nc-rain"/.test(t)) sg("the Cult news shows the TTO logo and the rain of move icons"); }
          const tf = NI.find(n => n.key === "tto-faces-2026-11-30");
          if (!tf || tf.kind !== "server" || tf.server !== "tto" || NI[0] !== tf) sg("the TTO new-faces news (server tto) must be the newest NEWS_ITEMS entry");
          else { const t = tf.html(), wardrobe = (run("TOOLS").find(x => x.id === "wardrobe") || {}).href, art = run("TOOL_ART").NewsTtoFaceMonkey35, heroes = run("CLASS_HERO_ICONS");
            if (!wardrobe || !t.includes('href="' + wardrobe + '"') || !/target="_blank" rel="noopener"/.test(t) || /[?&](cls|face)=/.test(t)) sg("the TTO new-faces news opens the wardrobe in a new tab, no deep link (user: keep it plain)");
            if (!art || !t.includes(art) || !icons.server_tto || !t.includes(icons.server_tto)) sg("the TTO new-faces news shows the Monkey wearing face 35 and the TTO logo");
            if (run("CLASS_ORDER").length !== 12 || run("CLASS_ORDER").some(c => !heroes[c] || !t.includes(heroes[c]))) sg("the TTO new-faces news shows all 12 classes (the live site got faces 33-42 for every class)");
            if (/Penguin|Whale|Bison, Chameleon/.test(t.replace(/data:[^"]+/g, ""))) sg("the TTO new-faces news describes the live site (+10 faces for every class), not the local copy"); }
          const pick = run("autoPopupPick"), gap = run("POPUP_GAP_MS"), seenList = run("newsSeenList");
          const P = [{ key: "p2", server: "tto" }], G = (k) => ({ key: k, kind: "general" }), S = { key: "s1", kind: "server", server: "tto" };
          const base = { readable: true, now: 10 * gap, last: 0, patchSeen: "p2", muted: [], newsSeen: [] }, at = (o, items) => pick(Object.assign({}, base, o), items, P);
          const r1 = at({ patchSeen: null }, [G("a")]), r2 = at({ patchSeen: null, muted: ["tto"] }, [G("a")]), r3 = at({ last: 9 * gap + 1 }, [G("a")]), r4 = at({}, [G("a"), G("b"), G("c"), G("d")]);
          const r5 = at({ newsSeen: ["a", "b", "c"] }, [G("a"), G("b"), G("c"), G("d")]), r6 = at({ muted: ["tto"] }, [S, G("a")]), r7 = at({}, [S, G("a")]), r8 = pick(Object.assign({}, base, { readable: false }), [G("a")], P), r9 = at({ last: 9 * gap }, [G("a")]);
          if (!r1 || r1.type !== "patch") sg("autoPopupPick: unseen patch notes come first");
          if (!r2 || r2.type !== "news" || r2.item.key !== "a") sg("autoPopupPick: a muted server's patch notes are skipped");
          if (r3 !== null || !r9) sg("autoPopupPick: nothing within POPUP_GAP_MS of the last pop-up, the next one once it has passed");
          if (!r4 || r4.item.key !== "a") sg("autoPopupPick: the newest unseen news first");
          if (r5 !== null) sg("autoPopupPick: only the 3 newest general news are active (the 4th is dropped even unseen)");
          if (!r6 || r6.item.key !== "a" || !r7 || r7.item.key !== "s1") sg("autoPopupPick: a server news is skipped where that server is muted");
          { const tf = NI.find(n => n.key === "tto-faces-2026-11-30"), real = (muted) => pick(Object.assign({}, base, { patchSeen: run("PATCH_HISTORY")[0].key, muted }), NI);   // the real list: the patch pop-up's "ไม่ได้เล่น TAILSTOPIA" tick stores "tto"
            const on = real([]), off = real(["tto"]); if (!on || on.item !== tf || (off && off.item.server === "tto")) sg("the TTO new-faces news shows to TTO players, and no TTO news reaches a visitor who ticked no TTO updates"); }
          if (r8 !== null) sg("autoPopupPick: nothing without storage");
          if (gap !== 3 * 3600000 || run("NEWS_GENERAL_ACTIVE") !== 3) sg("3 hours between automatic pop-ups, 3 general news active");
          if (JSON.stringify(seenList(null)) !== "[]" || JSON.stringify(seenList("status-glossary-2026-11-16")) !== '["status-glossary-2026-11-16"]' || JSON.stringify(seenList('["a","b"]')) !== '["a","b"]') sg("newsSeenList reads the old single key and the new list");
          if (!/<div class="changelog-backdrop news-backdrop" id="newsModal" hidden aria-modal="true" role="dialog" aria-labelledby="newsTitle">/.test(html)) sg("#newsModal: aria-modal dialog toggled by hidden (the donate nudge waits for it)");
          if (!/class="changelog-popup news-pop"/.test(html)) sg("the news card must carry changelog-popup (theme surfaces)");
          if (!/mountAutoPopups\(mountPatchPopup\(\), mountNewsPopup\(\)\);/.test(html)) sg("mountAutoPopups(mountPatchPopup(), mountNewsPopup()) must choose the visit's one pop-up");
          if (/newsTakesPatchSlot|newsPopupDue|attributeFilter: \["hidden"\]/.test(html)) sg("the old replace-a-patch rule and the news-after-patch chain must stay gone");
          if (!html.includes("if (popupVisitBusy()) return true;")) sg("the ☕ note stays away in a visit that showed a pop-up");
          if (!html.includes('new URLSearchParams(location.search).get("popup")')) sg("?popup=<key> previews a pop-up without recording it");
          { const tx = run("patchMuteText"); if (tx("tto") !== "ไม่ได้เล่น Tailstopia Online ไม่ต้องแสดงอัปเดตแบบนี้อีก") sg("patchMuteText: the tick-box text");
            if (!html.includes('const acts = item.kind === "server" && card.querySelector(".news-acts"); if (acts) acts.prepend(muteBox(item.server));') || !html.includes("patchMuteSet(open.item.server, e.target.checked)") || !html.includes("muteText.textContent = patchMuteText(srv)") || !html.includes('mute.addEventListener("change", () => patchMuteSet(shown[0].server, mute.checked))'))
              sg("every server news pop-up and the patch pop-up share one 'not playing <server>' tick-box (patchMuteText / patchMuteSet)"); }
          if (!html.includes("const pick = o.srcs || statusRainPick(o.seed, o.icons)")) sg("statusRainHtml takes a picture list (o.srcs)");
        } }
      for (const sel of [".stg-panel", ".stg-desc", ".stg-tile:not(.is-on)", ".stg-close", ".stg-search"]) if (!html.includes(`"${sel}"`)) sg(`THEME_SURFACES lacks ${sel}`);
      // phone sheet: a deep link opens it and updates the address; it stays solid on the glass looks (ToT / Reborn --th-solid 0%)
      { const pg = (html.match(/function openByKey\(key, srv\)\{[\s\S]*?\n  \}/) || [""])[0];
        if (!/openSheet\(\)/.test(pg) || !/linkHash\(\)/.test(pg)) sg("openByKey must open the phone sheet and update the address (linkHash)");
        if (!/\.stg-panel\.is-sheet\{[^}]*--th-solid:\s*100%/.test(html)) sg("the phone sheet must set --th-solid to 100% (ToT / Reborn looks make panels see-through)"); }
      if (!/html\.tool-status/.test(html) || !/tool-status", tool\.id === "status-glossary"/.test(html)) sg("showTool must toggle html.tool-status");
      if (!/tool\.id === "status-glossary"[^\n]*_statusGlossary/.test(html)) sg("route() must open #status-glossary/<key>");
      if (!miss5.length) {
        const ring = run("statusRingColors"), state = run("statusGlossaryState"), panel = run("statusPanelHtml"), tile = run("statusTileHtml"), counts = run("statusRailCounts");
        for (const [tags, want] of [[["Debuff", "Magical", "Lock"], "lock/debuff"], [["Buff", "Magical", "Shield"], "shield/buff"], [["Buff", "Debuff", "Magical"], "mag/both"], [["Debuff", "Physical", "Crowd Control"], "cc/debuff"], [["System"], "sys/none"], [[], "none/none"]])
          { const r = ring(tags); if (r.outer + "/" + r.inner !== want) sg(`statusRingColors(${tags}) = ${r.outer}/${r.inner}, expected ${want}`); }
        const st1 = state({ server: "xx", type: "nope", key: "nope", lv: -3 });
        if (st1.server !== "og" || !Array.isArray(st1.filters) || st1.filters.length || !K("og").includes(st1.key) || !(st1.lv >= 1)) sg(`statusGlossaryState garbage -> ${JSON.stringify(st1)}`);
        const st2 = state({ server: "og", key: "gilded" });
        if (st2.server !== "tto" || st2.key !== "gilded") sg(`a TTO-only status linked on BB should open on TTO, got ${JSON.stringify(st2)}`);
        const st3 = state({ server: "og", key: "ice", lv: 99 });
        if (st3.lv > Math.max(1, maxLv("ice", "og"), 5)) sg(`statusGlossaryState clamps the level, got ${st3.lv}`);
        if (JSON.stringify(state({ type: "Buff" }).filters) !== '["Buff"]') sg("a stored single type (first version) must become filters [type]");
        if (JSON.stringify(state({ filters: ["Buff", "nope", "Buff", "Exclusive"] }).filters) !== '["Buff","Exclusive"]') sg("statusGlossaryState must keep known, unique filters");
        const fm = run("statusFilterMatch"), excl = run("statusIsExclusive");
        // every picked filter must hold, inside a group too (user 2026-11-16: "the all filters combination are AND not OR")
        const both = K("og").filter(k => fm(k, "og", ["Debuff", "Magical"])), pm = K("og").filter(k => fm(k, "og", ["Physical", "Magical"]));
        if (!both.length || both.some(k => !(tags(k).includes("Debuff") && tags(k).includes("Magical")))) sg("Debuff + Magical must show statuses that are both (AND)");
        if (pm.length !== K("og").filter(k => tags(k).includes("Physical") && tags(k).includes("Magical")).length) sg("Physical + Magical must show only statuses that are both (AND inside a group too)");
        if (K("tto").filter(k => fm(k, "tto", ["Buff", "Debuff"])).some(k => !(tags(k).includes("Buff") && tags(k).includes("Debuff")))) sg("Buff + Debuff must show only statuses that are both");
        if (!excl("gilded", "tto") || !excl("hardenSkin", "tto") || excl("ice", "tto") || excl("hardenSkin", "og")) sg("statusIsExclusive: TTO-only keys and TTO-changed texts on TTO only");
        if (counts("og", "", []).Exclusive !== 0) sg("BB has no server-exclusive status");
        // a row's count = the results if that row were added to the picks (a picked row = the current results)
        const ct = counts("tto", "", ["Debuff"]), dTto = K("tto").filter(k => tags(k).includes("Debuff"));
        if (ct.Debuff !== dTto.length) sg("a picked row counts the current results");
        if (ct.Magical !== dTto.filter(k => tags(k).includes("Magical")).length) sg("Magical counts inside the picked Debuff");
        if (ct.Buff !== dTto.filter(k => tags(k).includes("Buff")).length) sg("Buff counts inside the picked Debuff (AND, same group)");
        if (counts("og", "", ["Physical"]).Magical !== K("og").filter(k => tags(k).includes("Physical") && tags(k).includes("Magical")).length) sg("Magical counts inside the picked Physical (AND, same group)");
        // the server picker = the four logos only (user 2026-11-16): no box, no name text; the name is the button's aria-label
        { const rh = run("statusRailHtml")(state({ server: "tto" }), counts("tto", "", []));
          const btns = rh.match(/<button[^>]*data-stg-srv="[^"]+"[^>]*>[\s\S]*?<\/button>/g) || [];
          if (btns.length !== 4 || btns.some(b => b.replace(/<[^>]*>/g, "").trim() || !/aria-label="(BB|ToT|TTO|Reborn)"/.test(b) || !/<img /.test(b))) sg("server buttons must be the logo only, named by aria-label");
          if (/"\.stg-srvbtn/.test(html)) sg("THEME_SURFACES must not paint the server logos (they have no box)");
          if (!/\.stg-srvbtn\{[^}]*background:\s*none/.test(html) || /\.stg-srvbtn\.is-on\{[^}]*background/.test(html)) sg("the server logos have no background, picked or not"); }
        const c = counts("og", "", []);
        if (c.all !== 207) sg(`statusRailCounts(og).all = ${c.all}`);
        if (c.Buff !== K("og").filter(k => tags(k).includes("Buff")).length) sg("statusRailCounts Buff count");
        if (c.Unclassified !== K("og").filter(k => !tags(k).length).length) sg("statusRailCounts Unclassified count");
        if (counts("og", "zzzz-nothing", []).all !== 0) sg("a search with no match must count 0");
        if (!(counts("og", "ice", []).all >= 1)) sg("search 'ice' must find Ice");
        const t1 = tile("ice", true);
        if (!t1.includes(run("statusIconSrc")("ice")) || !t1.includes("Ice") || !/is-on/.test(t1)) sg("statusTileHtml(ice) misses its icon, name or on state");
        let checked = 0;
        const mapped = (n) => !!(run("STATUS_CLASS_MAP")[n.toLowerCase()] || run("STATUS_CLASS_MAP")[n]);
        // nested pop-ups inside the panel use the glossary's server, not the skill page's
        { const plain = (s) => String(s).replace(/<[^>]*>/g, " ").replace(/\*\*|__|\^\^|\s+/g, " ");
          const dsc = run("getStatusDesc"), tt = plain(dsc("iceShield", null, 156, "tto")), bb = plain(dsc("iceShield", null, 156, "og"));
          if (tt !== bb) { const words = tt.split(" ").filter(w => w.length > 3 && !bb.includes(w)); const h = plain(panel("armorShatter", "tto", 1, 156));
            if (words.length && !words.some(w => h.includes(w))) sg("nested [iceShield] inside armorShatter on TTO shows BB's text (pass the server down)"); } }
        const pillMax = run("statusPillMax");
        for (const srv of ["og", "tot", "tto", "reborn"]) for (const k of K(srv)) for (const lv of [null, ...Array.from({ length: Math.max(1, pillMax(k, srv)) }, (_, i) => i + 1)]) {
          let h; try { h = panel(k, srv, lv, 156); } catch (e) { sg(`statusPanelHtml(${k}, ${srv}, ${lv}) throws: ${e.message}`); continue; }
          checked++;
          const bad = [];
          if (/\*\*|\^\^|NaN|undefined/.test(h.replace(/<[^>]*>/g, ""))) bad.push("raw markup / NaN / undefined");
          if (/(^|[^_])__[^_]/.test(h.replace(/<[^>]*>/g, ""))) bad.push("raw __");
          for (const m of h.matchAll(/\[([a-zA-Z]+)\d*\]/g)) if (mapped(m[1]) && !/<span class="sk-status"[^>]*>$/.test(h.slice(Math.max(0, m.index - 300), m.index))) { bad.push(`raw [${m[1]}]`); break; }
          if (bad.length) { sg(`statusPanelHtml(${k}, ${srv}, ${lv}): ${bad.join(", ")}`); }
        }
        // mount on stubs: the grid lists the server's statuses, the panel shows the picked one; blocked storage still mounts
        const root = run("(() => { const r = makeSmartRoot(); mountStatusGlossary(r); return r; })()");
        const api = root._statusGlossary;
        if (!api) sg("mountStatusGlossary must expose root._statusGlossary");
        else {
          const grid = root.querySelector('[data-stg="grid"]').innerHTML, pan = root.querySelector('[data-stg="panel"]').innerHTML;
          const n = (grid.match(/class="stg-tile(?: is-on)?"/g) || []).length;
          if (n !== K(api.state.server).length) sg(`mounted grid has ${n} tiles, expected ${K(api.state.server).length}`);
          if (!pan.includes(name(api.state.key))) sg("mounted panel does not show the picked status");
          api.openByKey("gilded", "og");
          if (api.state.server !== "tto" || api.state.key !== "gilded") sg("openByKey(gilded, og) should switch to TTO");
          if (!root.querySelector('[data-stg="panel"]').innerHTML.includes("Gilded")) sg("panel did not follow openByKey");
        }
        const keepLS = sandbox.localStorage;
        sandbox.localStorage = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
        try { run("(() => { const r = makeSmartRoot(); mountStatusGlossary(r); return r; })()"); } catch (e) { sg("mount with blocked storage throws: " + e.message); }
        sandbox.localStorage = keepLS;
        console.log(`Verified the status glossary page: ${checked} panels (every status, server and level), the mount and its state cleaning.`);
      }
      console.log(`Verified status sources: ${rows.filter(r => r.kind === "apply").length} skill source rows, ${Object.keys(FIX).length} hand rulings, ${run("STATUS_SOURCES_ITEM").length} item rows, ${run("STATUS_SOURCES_PET").length} pet rows.`);
    }
  } catch (e) { sg("threw: " + (e && e.stack || e)); }
}
// </SG:checks>
console.log("=== AUDIT SUMMARY ===");
if (errorCount === 0) {
  console.log(`SUCCESS: All ${SKILLS.length} skills, ${checkedFormulas} formula permutations, ${checkedLckFloors} LCK-floor checks, ${checkedGaosHeroRouting} Gaos render checks, and ${Object.keys(SKILL_ICONS).length} icons passed 100% of automated integrity checks!`);
} else {
  console.error(`FAILED: Found ${errorCount} error(s). Please fix before committing.`);
  process.exit(1);
}
