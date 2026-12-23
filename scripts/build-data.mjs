// 从 Atlas Academy（日服）和 Chaldea 拉数据，生成 public/data/data.json 和 version.json。
// 用法：node scripts/build-data.mjs        （下载最新数据）
//       node scripts/build-data.mjs --cache （优先用 .cache/ 里已下载的原始文件，开发时省流量）
//       KITSUNA_DATA 指向已有 Chaldea dist 时，Chaldea 的文件全部从这里读（和桌面版的引擎数据是同一份），
//       --offline 只读本地缓存。
import { phaseBonds, mergeNice, checkedPhases } from './phase-bonds.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { workerData } from 'node:worker_threads';
import { summarizeRestrictions } from '../src/core/quest.js';
import { DATA_FORMAT, PUBLISHED_FORMATS } from '../src/dataFormat.js';
import { legacyView, writeData } from './data-compat.mjs';
import { buildBondCampaigns, buildEventBondFromParts } from './event-bond.mjs';
import { ATLAS_EXPORTS, modifiedAt, EXPORT_BASE } from './atlas-exports.mjs';
import { buildFarming } from './planner-data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const localRefresh = workerData?.refresh;
const CACHE_DIR = localRefresh?.cache ?? path.join(ROOT, '.cache');
const ENGINE_CACHE = localRefresh ? null : process.env.KITSUNA_CACHE || (process.platform==='win32' ? 'D:/dev/engine-cache' : null);
const QUEST_CACHE = (!localRefresh && process.env.KITSUNA_QUEST_CACHE) || path.join(CACHE_DIR,'quest');
const OUT_DIR = localRefresh?.out ?? (process.env.KITSUNA_DATA_OUT || path.join(ROOT, 'public', 'data'));
const OFFLINE = process.argv.includes('--offline');
const USE_CACHE = OFFLINE || process.argv.includes('--cache');
const ATLAS = 'https://api.atlasacademy.io';
const CHALDEA = 'https://data.chaldea.center';

const recordExports = !localRefresh && !USE_CACHE && process.argv.includes('--compat');
const exportStamps = {};
const warnings = [];
const warn = (msg) => { warnings.push(msg); console.warn('⚠ ' + msg); };

async function fetchJson(url, cacheName, tries = 4) {
  const cacheFile = cacheName && path.join(CACHE_DIR, cacheName);
  if (USE_CACHE && cacheFile && fs.existsSync(cacheFile)) return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  if (OFFLINE) throw Error('离线缓存缺失 '+cacheName);
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(120000), headers: { 'User-Agent': 'fgo-kitsuna-data-builder' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (recordExports && ATLAS_EXPORTS.includes(cacheName) && url === EXPORT_BASE + cacheName) {
        exportStamps[cacheName] = modifiedAt(res.headers);
      }
      const text = await res.text();
      if (cacheFile && !localRefresh) { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, text); }
      return JSON.parse(text);
    } catch (e) {
      if (i >= tries) throw new Error(`下载失败 ${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: limit }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

// ---------- 羁绊礼装（规则见 SPEC 3.3） ----------
const TEA_TIME_NO = 910; // 迦勒底午茶时光：作为助战时 ×3，数据里没有体现，按图鉴号写死（SPEC 3.3）
const EXPECTED_BOND_CES = [ // SPEC 第 5 节的清单，用来校验自动识别结果
  330, 910, 1080, 1121, 1149, 1410, 1565, 1605, 1726,
  ...range(99, 108), ...range(2512, 2532),
  1949, 2020, 2052, 2124, 2142, 2209, 2233, 2437, 2509, 2583, 2607, 2701, 2722, ...range(1973, 1979),
];
function range(a, b) { return Array.from({ length: b - a + 1 }, (_, i) => a + i); }

function parseBondEffect(fn) {
  const sv = fn.svals?.[0] ?? {};
  if (sv.EventId) return null; // 活动限定，排除
  const eff = {};
  if (sv.RateCount) { eff.kind = 'pct'; eff.v = sv.RateCount; } // 千分之一
  else if (sv.AddCount) { eff.kind = 'flat'; eff.v = sv.AddCount; }
  else return null;
  if (fn.funcTargetType === 'ptFull') eff.to = 'pt';
  else if (fn.funcTargetType === 'self') eff.to = 'self';
  else { warn(`未知的礼装作用对象 ${fn.funcTargetType}`); return null; }
  // 条件：functvals 任一满足（OR）；overWriteTvalsList 为若干 AND 组，组间 OR
  const ow = (fn.overWriteTvalsList ?? []).filter((g) => g.length);
  if (ow.length) eff.cond = ow.map((g) => g.map((t) => t.id));
  else if (fn.functvals?.length) eff.cond = fn.functvals.map((t) => [t.id]);
  if (sv.ApplySupportSvt === 0) eff.noSupport = 1;
  return eff;
}

function buildCEs(equips, ceNames) {
  const out = [];
  for (const e of equips) {
    if (!(e.collectionNo > 0)) continue;
    const ce = { id: e.id, no: e.collectionNo, jp: e.name, cost: e.cost, r: e.rarity };
    // 卡面：界面按固定规律拼地址，只有不符合规律的才记下来
    const img = e.extraAssets?.charaGraph?.equip?.[e.id];
    if (img && img !== `https://static.atlasacademy.io/JP/CharaGraph/${e.id}/${e.id}a.png`) ce.img = img;
    const cn = ceNames[e.name]?.CN; if (cn && cn !== e.name) ce.cn = cn;
    let base = null, mlb = null;
    for (const sk of e.skills ?? []) {
      for (const fn of sk.functions ?? []) {
        if (fn.funcType !== 'servantFriendshipUp') continue;
        const eff = parseBondEffect(fn);
        if (!eff) continue;
        if (sk.condLimitCount >= 4) mlb = eff; else base = eff;
      }
    }
    // 活动加成礼装：技能里写了活动编号（掉落、点数、特攻等只在那个活动里生效的效果）
    const events = new Set();
    for (const sk of e.skills ?? []) for (const fn of sk.functions ?? []) for (const v of fn.svals ?? []) if (v.EventId > 0) events.add(v.EventId);
    if (events.size) ce.ev = [...events].sort((a, b) => a - b);
    if (base || mlb) {
      ce.bond = { base: base ?? mlb, mlb: mlb ?? base };
      if (e.collectionNo === TEA_TIME_NO) ce.bond.supportMul = 3;
    }
    out.push(ce);
  }
  const found = out.filter((c) => c.bond).map((c) => c.no).sort((a, b) => a - b);
  const exp = [...EXPECTED_BOND_CES].sort((a, b) => a - b);
  const missing = exp.filter((n) => !found.includes(n));
  const extra = found.filter((n) => !exp.includes(n));
  if (missing.length) warn(`SPEC 清单里的羁绊礼装没被识别：${missing.join(', ')}`);
  if (extra.length) console.log(`ℹ 新识别到的羁绊礼装（不在 SPEC 清单里）：${extra.join(', ')}`);
  return out;
}

// ---------- 从者 ----------
// 天地人属性 → 特性 id
const ATTRIBUTE_TRAIT = { sky: 200, earth: 201, human: 202, star: 203, beast: 204 };
const ATTRIBUTE_TRAITS = new Set(Object.values(ATTRIBUTE_TRAIT));

export function buildServants(nice, basic, wikiSvts, svtNames, costumeNames, classNames, relevant, eventBond, farming, { legacyCost = false } = {}) {
  const byForm = new Map();
  for (const rates of Object.values(eventBond)) for (const [id, rate] of Object.entries(rates)) {
    for (const part of [rate, ...(rate.additional ?? [])]) {
      if (!part.limits) continue;
      if (!byForm.has(+id)) byForm.set(+id, []);
      byForm.get(+id).push(new Set(part.limits));
    }
  }
  // 活动掉落可能随再临改变。同加成的战斗外观才可合在一个选项里。
  for (const event of farming) for (const {id, limits} of event.servantEffects) {
    if (!limits) continue;
    if (!byForm.has(id)) byForm.set(id, []);
    byForm.get(id).push(new Set(limits));
  }
  const basicById = new Map(basic.map((s) => [s.id, s]));
  const wikiByNo = new Map(wikiSvts.map((w) => [w.collectionNo, w]));
  const list = nice.filter((s) => (s.type === 'normal' || s.type === 'heroine') && s.collectionNo > 0);
  const out = [];
  for (const s of list) {
    const base = s.traits.map((t) => t.id);
    // 永久追加的特性（traitAdd：无 eventId、无条件）
    const addAll = [], addByLimit = {};
    const evTraits = new Set(); // 活动期间追加的特性：不影响羁绊礼装，只用来判断活动关卡的编成限制（如“西洋限定”）
    for (const ta of s.traitAdd ?? []) {
      if (ta.eventId) { ta.trait.forEach((t) => evTraits.add(t.id)); continue; }
      const ids = ta.trait.map((t) => t.id);
      if (ta.condType !== 'none') {
        if (ids.some((id) => relevant.has(id))) warn(`No.${s.collectionNo} 有带条件(${ta.condType})的追加特性涉及羁绊礼装：${ids}`);
        continue;
      }
      if (ta.limitCount === -1) addAll.push(...ids);
      else (addByLimit[ta.limitCount] ??= []).push(...ids);
    }
    // 形态：灵基阶段 0–4 和带名字的灵衣
    const asc = s.ascensionAdd?.individuality?.ascension ?? {};
    const cos = s.ascensionAdd?.individuality?.costume ?? {};
    const bsc = basicById.get(s.id);
    // overwriteCost.costume 用灵衣编号，不是战斗形象编号。0 也是合法的覆盖值。
    const costs = legacyCost ? null : s.ascensionAdd?.overwriteCost;
    const costOf = value => {
      const result = value ?? s.cost;
      if (!Number.isSafeInteger(result) || result < 0) throw Error('从者 ' + s.id + ' 存在无效的形态 Cost。');
      return result;
    };
    // 按再临/灵衣改变的天地人属性（ascensionAdd.attribute）。Atlas 的特性列表里不会跟着改，
    // 但游戏结算时按改后的属性算（实测：Ｕ－オルガマリー 第 3 阶段起是“人”，「异星之神」的“星”不再生效）
    const ascAttr = s.ascensionAdd?.attribute?.ascension ?? {};
    const cosAttr = s.ascensionAdd?.attribute?.costume ?? {};
    const withAttr = (traits, attr) => {
      if (!attr || !(attr in ATTRIBUTE_TRAIT)) return traits;
      return [...traits.filter((x) => !ATTRIBUTE_TRAITS.has(x)), ATTRIBUTE_TRAIT[attr]];
    };
    const forms = [];
    for (let lc = 0; lc <= 4; lc++) {
      const t = withAttr(asc[lc]?.length ? asc[lc].map((x) => x.id) : base, ascAttr[lc]);
      forms.push({ label: `再临${lc}`, lc, cost: costOf(costs?.ascension?.[lc]), traits: [...t, ...addAll, ...(addByLimit[lc] ?? [])] });
    }
    for (const [cid, c] of Object.entries(bsc?.costume ?? {})) {
      if (!c.shortName) continue; // shortName 为空的是灵基阶段的战斗形象，不是灵衣（SPEC 3.2）
      const t = withAttr(cos[cid]?.length ? cos[cid].map((x) => x.id) : base, cosAttr[cid]);
      const cn = costumeNames[c.shortName]?.CN;
      forms.push({ label: `灵衣：${cn || c.shortName}`, costume: +cid, cost: costOf(costs?.costume?.[c.id]), traits: [...t, ...addAll] });
    }
    // 先保留原有分组首项的下标，再把活动限定再临拆出的新组选项追加在末尾。
    const groups = new Map(), split = new Map(), costSplit = new Map();
    const limits = byForm.get(s.id) ?? [];
    for (const f of forms) {
      const rel = [...new Set(f.traits.filter((x) => relevant.has(x)))].sort((a, b) => a - b);
      const key = rel.join(',');
      const band = limits.map(set => Number(set.has(f.lc))).join('');
      if (!groups.has(key)) groups.set(key, { t: rel, labels: [], appearances: [], band });
      let group = groups.get(key);
      if (group.band !== band) {
        const sub = key + ':' + band;
        if (!split.has(sub)) split.set(sub, { t: rel, labels: [], appearances: [] });
        group = split.get(sub);
      }
      // 旧设置按形态下标保存。先保留每个旧分组的首个外观，按费用拆出的新组统一追加。
      group.cost ??= f.cost;
      if (group.cost !== f.cost) {
        const sub = key + ':' + band + ':' + f.cost;
        if (!costSplit.has(sub)) costSplit.set(sub, { t: rel, labels: [], appearances: [], cost: f.cost });
        group = costSplit.get(sub);
      }
      group.labels.push(f.label);
      // 羁绊等价的外观在战斗中仍可能有差异。灵衣用 Atlas battleCharaId。
      group.appearances.push(f.lc != null ? { lc: f.lc } : { costume: f.costume });
    }
    const allTraits = new Set([...base, ...addAll, ...forms.flatMap((f) => f.traits)]); // 编成限制要用到任意特性
    const w = wikiByNo.get(s.collectionNo);
    const cnShort = svtNames[s.name]?.CN;
    const sv = {
      id: s.id, no: s.collectionNo, jp: s.name,
      cls: s.classId, clsName: s.className, r: s.rarity, cost: s.cost,
      ...(s.lvMax > 0 && {lvMax:s.lvMax}),
      attr: s.attribute,
      align: base.filter((x) => x >= 300 && x < 320),
      gender: base.includes(1) ? 'm' : base.includes(2) ? 'f' : 'o',
      traits: [...allTraits].sort((a, b) => a - b),
      forms: [...groups.values(), ...split.values(), ...costSplit.values()].map(g => ({
        label: compressLabels(g.labels), t: g.t, appearances: g.appearances,
        ...(g.cost !== s.cost && { cost: g.cost }),
      })),
      face: s.extraAssets?.faces?.ascension?.['1'] ?? null,
      ...iconsOf(s),
      ...(evTraits.size ? { evTraits: [...evTraits].sort((a, b) => a - b) } : {}),
    };
    if (w?.mcLink) sv.mc = w.mcLink;
    if (cnShort && cnShort !== s.name) sv.cn = cnShort;
    out.push(sv);
  }
  out.sort((a, b) => a.no - b.no);
  return out;
}

// 实战打法用图标显示（SPEC 第 10 节 2026-12-07）。都是可选字段，旧客户端读到会忽略，界面缺了就退回文字。
//   si：三个主动技能的图标编号（static.atlasacademy.io/JP/SkillIcons/skill_<5 位编号>.png），每个技能位取最新强化版本
//   np：宝具色卡 1 蓝（Arts）2 红（Buster）3 绿（Quick），取最新版本
function skillIconNo(url) {
  const m = /\/JP\/SkillIcons\/skill_(\d+)\.png$/.exec(url ?? '');
  return m ? +m[1] : null;
}
function iconsOf(s) {
  const latest = (list, num) => list.filter((x) => x.num === num).sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))[0];
  const si = [1, 2, 3].map((n) => skillIconNo(latest(s.skills ?? [], n)?.icon));
  const td = [...(s.noblePhantasms ?? [])].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))[0];
  const np = +td?.card;
  return { ...(si.some((x) => x != null) ? { si } : {}), ...([1, 2, 3].includes(np) ? { np } : {}) };
}

function compressLabels(labels) {
  const lcs = labels.filter((l) => l.startsWith('再临')).map((l) => +l.slice(2));
  const rest = labels.filter((l) => !l.startsWith('再临'));
  const parts = [];
  if (lcs.length) {
    // 连续的再临阶段合并成区间
    let a = lcs[0], b = lcs[0];
    const ranges = [];
    for (const x of lcs.slice(1)) { if (x === b + 1) b = x; else { ranges.push([a, b]); a = b = x; } }
    ranges.push([a, b]);
    parts.push('再临' + ranges.map(([x, y]) => (x === y ? `${x}` : `${x}–${y}`)).join('、'));
  }
  return [...parts, ...rest].join(' / ');
}

// ---------- 关卡 ----------
// 全部关卡（用户 2026-12-06：数据里的全部，包括一次性的和已经关闭的）。
// 每个阶段的基础羁绊：先读 Chaldea 阶段详情，缺失时取 Atlas nice，已有两份时交叉核对。
// 编成限制预先收录活动周回 90+/90++、正在开放的周回、白纸化地球和冠位战，
// 其余的由界面在用户选中时现场取（Atlas 允许跨域）。
const GRAND_WARS = (w) => /^冠位戴冠戦/.test(w.name) && w.id >= 8396 && w.id <= 8412;

function warCategory(w) {
  if (w.id < 1000 || (w.id >= 11000 && w.id < 100000)) return 'main';
  if (w.id < 2000) return 'other';
  return 'event';
}

async function buildQuests(wars, names, phaseDetails) {
  const { questNames, warNames, spotNames, eventNames } = names;
  const now = Date.now() / 1000;
  // 1. 各阶段的基础羁绊
  const bondOf = phaseBonds(phaseDetails);
  // 补检只复用关卡摘要、阶段和基础羁绊均未改变的记录。正式发布始终完整重建。
  const prior = localRefresh ? new Map(JSON.parse(fs.readFileSync(localRefresh.previous, 'utf8')).quests.map(q => [q.id, q])) : null;
  const fingerprint = q => crypto.createHash('sha256').update(JSON.stringify(q)).digest('hex').slice(0, 24);
  const reused = new Map();
  const missing = new Set();
  const cachedNice = new Set(USE_CACHE && fs.existsSync(path.join(CACHE_DIR,'quest'))
    ? fs.readdirSync(path.join(CACHE_DIR,'quest')) : []);
  const engineFiles = new Set(ENGINE_CACHE && fs.existsSync(ENGINE_CACHE) ? fs.readdirSync(ENGINE_CACHE) : []);
  const sharedFiles = new Set(fs.existsSync(QUEST_CACHE) ? fs.readdirSync(QUEST_CACHE) : []);
  const engineName = key=>crypto.createHash('sha1').update(ATLAS+'/nice/JP/quest/'+key).digest('hex');
  // 2. 需要取详细数据（编成限制）的阶段
  const need = new Map(); // "id/phase" → { q, phase }
  const special = new Map(); // quest id → 'ordeal' | 'grand'
  for (const w of wars) for (const sp of w.spots) for (const q of sp.quests) {
    const last = q.phases.at(-1);
    if (last == null) continue;
    let kind = null;
    if (w.id === 401 && q.consume === 40 && q.afterClear === 'repeatLast') kind = 'ordeal';
    if (GRAND_WARS(w) && /冠位研鑽戦/.test(q.name) && q.consume === 40 && q.afterClear === 'repeatLast') kind = 'grand';
    if (kind) special.set(q.id, kind);
    const openNow = q.openedAt <= now && Math.floor(now) <= q.closedAt;
    const repeatable = q.afterClear === 'repeatLast' || q.afterClear === 'resetInterval';
    if (kind || (openNow && repeatable)) need.set(`${q.id}/${last}`, { q, phase: last });
    const history=repeatable && (w.eventId || warCategory(w)==='event') && ['90+','90++'].includes(q.recommendLv);
    for(const p of q.phases){
      const k=q.id+'/'+p, name=q.id+'_'+p+'.json';
      if(history || !bondOf.has(k) || cachedNice.has(name) || sharedFiles.has(name) || engineFiles.has(engineName(k)))
        need.set(k,{q,phase:p});
    }
  }
  console.log(`  阶段羁绊 ${bondOf.size} 条；逐个取详细数据 ${need.size} 个阶段…`);
  const keys = [...need.keys()];
  const details = new Map();
  let done = 0;
  await mapLimit(keys, 4, async (k) => {
    const { q, phase } = need.get(k);
    const old = prior?.get(q.id);
    const oldBond = old?.ph.find(([p]) => p === phase)?.[1];
    if (old?.r?.[phase] && old.source === fingerprint(q) && oldBond > 0 &&
        (!bondOf.has(k) || bondOf.get(k) === oldBond)) {
      if (!bondOf.has(k)) bondOf.set(k, oldBond);
      reused.set(k, old.r[phase]);
      return;
    }
    if (localRefresh && bondOf.get(k) === 0) return;
    // Full engine responses already contain JP restrictions. Reuse their raw
    // payload locally, including during a regular build, without a second copy.
    const hash=engineName(k),name=q.id+'_'+phase+'.json';
    if(engineFiles.has(hash)||sharedFiles.has(name)){
      const file=engineFiles.has(hash)?path.join(ENGINE_CACHE,hash):path.join(QUEST_CACHE,name);
      const row=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
      mergeNice(bondOf,k,row);
      details.set(k,row);
      return;
    }
    if (OFFLINE && !cachedNice.has(name)) return;
    try {
      details.set(k, await fetchJson(`${ATLAS}/nice/JP/quest/${q.id}/${phase}`, `quest/${q.id}_${phase}.json`));
    } catch (e) {
      if (OFFLINE || localRefresh) throw e;
      warn(`关卡 ${q.id} 第 ${phase} 阶段取不到：${e.message}`);
    }
    if (++done % 200 === 0) console.log(`  … ${done}/${keys.length}`);
  });
  for (const [k,d] of details) mergeNice(bondOf,k,d);
  console.log('  已核对或补充 Atlas nice 阶段详情 '+details.size+' 条');

  // 3. 组装
  const cnOf = (map, jp) => { const v = map[jp] ?? map[jp?.trim()]; return v?.CN && v.CN !== jp ? v.CN : undefined; };
  const warsOut = {}, spotsOut = {};
  const out = [];
  let skipped = 0;
  for (const w of wars) {
    const warLabel = w.longName.split('\n').at(-1);
    for (const sp of w.spots) for (const q of sp.quests) {
      const ph = checkedPhases(q,bondOf,missing);
      if (ph===null) continue;
      if (!ph.length) { skipped++; continue; }
      const last = ph.at(-1);
      const qq = {
        id: q.id, w: w.id, s: sp.id, t: q.type, jp: q.name.trim(), ap: q.consume, lv: q.recommendLv,
        ac: q.afterClear, o: q.openedAt, c: q.closedAt, ph, bond: last[1],
      };
      const cn = cnOf(questNames, q.name); if (cn) qq.cn = cn;
      // 预先取到的编成限制
      for (const [p] of ph) {
        const d = details.get(`${q.id}/${p}`);
        if (d) (qq.r ??= {})[p] = summarizeRestrictions(d);
        else if (reused.has(q.id+'/'+p)) (qq.r ??= {})[p] = reused.get(q.id+'/'+p);
      }
      if (qq.r) qq.source = fingerprint(q);
      const kind = special.get(q.id);
      if (kind) {
        const rs = qq.r?.[last[0]];
        if (!rs) throw Error('特殊关卡缺少编成详情 '+q.id+'/'+last[0]);
        const allow = rs.allow?.[0] ?? null;
        // 同名关卡可能对应不同的敌人、开放时段或道具消耗。按原 ID 单独展示。
        Object.assign(qq, {
          kind, alt: [], ...(q.consumeItem?.length ? {needsItem:true} : {}),
          group: kind === 'grand' ? warLabel : (cnOf(spotNames, q.spotName) ?? q.spotName),
          groupJp: kind === 'grand' ? warLabel : q.spotName,
        });
        if (allow) qq.allow = allow;
        if (rs.grand) qq.grand = { key: rs.grand.slice().sort((x, y) => x - y).join(','), label: warLabel };
      }
      out.push(qq);
      if (!spotsOut[sp.id]) { spotsOut[sp.id] = { jp: sp.name }; const c = cnOf(spotNames, sp.name); if (c) spotsOut[sp.id].cn = c; }
    }
    const wjp = (w.longName || w.name).replace(/\n/g, ' ').trim();
    warsOut[w.id] = { jp: wjp, cat: warCategory(w) };
    if (w.groups?.length) warsOut[w.id].groups = w.groups.map(g => g.id);
    // 活动编号：选这个活动的关卡时，礼装列表把本活动的加成礼装排在最前面（SPEC 第 10 节 2026-12-07）
    if (w.eventId > 0) warsOut[w.id].ev = w.eventId;
    const wcn = cnOf(warNames, w.longName) ?? cnOf(warNames, w.name) ?? cnOf(eventNames, w.eventName);
    if (wcn) warsOut[w.id].cn = wcn.replace(/\n/g, ' ');
  }
  console.log(`  关卡 ${out.length} 个（没有羁绊的 ${skipped} 个不收）`);
  const missingBondPhases=[...missing].sort();
  if (missing.size) warn('缺少可信羁绊的阶段 '+missing.size+' 个，已跳过所属关卡，详见 missingBondPhases');
  return { quests: out, wars: warsOut, spots: spotsOut, missingBondPhases };
}

// ---------- 搜索用：日文汉字 → 简体字 ----------
// 用 OpenCC（Apache-2.0）的字表：日文新字体 → 繁体（JPShinjitaiCharacters），繁体 → 简体（TSCharacters）。
// 只收关卡、章节、地点名里出现过、而且转换后不一样的字。结果是一串“日简日简…”的字符对。
const OPENCC = 'https://raw.githubusercontent.com/BYVoid/OpenCC/master/data/dictionary';
async function fetchText(url, cacheName) {
  const file = path.join(CACHE_DIR, cacheName);
  if (USE_CACHE && fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  if (OFFLINE) throw Error('离线缓存缺失 '+cacheName);
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`下载失败 ${url}: HTTP ${res.status}`);
  const text = await res.text();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return text;
}
function parseOpenCC(text) {
  const m = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const [k, v] = line.split('\t');
    if (k && v) m.set(k, v.split(' ')[0]);
  }
  return m;
}
async function buildCharMap(texts) {
  const [jp2t, t2s] = await Promise.all([
    fetchText(`${OPENCC}/JPShinjitaiCharacters.txt`, 'opencc/JPShinjitaiCharacters.txt').then(parseOpenCC),
    fetchText(`${OPENCC}/TSCharacters.txt`, 'opencc/TSCharacters.txt').then(parseOpenCC),
  ]);
  const chars = new Set();
  for (const t of texts) for (const ch of t ?? '') chars.add(ch);
  let out = '';
  for (const ch of chars) {
    const trad = jp2t.get(ch) ?? ch;
    const simp = t2s.get(trad) ?? trad;
    if (simp !== ch && [...simp].length === 1) out += ch + simp;
  }
  console.log(`  搜索用日简对照 ${[...out].length / 2} 字`);
  return out;
}

// ---------- 主流程 ----------
async function main() {
  console.log('读取 Atlas Academy 数据…');
  // 先记下 Atlas 日服数据的版本，写进 version.json。GitHub 每小时检查时拿它和上游比（scripts/check-upstream.mjs）。
  // 在下载数据之前取：中途 Atlas 更新了，记下的是旧版本，下个小时会再生成一次，不会漏掉。
  const atlasInfo = (await fetchJson(`${ATLAS}/info`, 'atlas_info.json'))?.JP;
  const atlas = atlasInfo?.hash ? { hash: atlasInfo.hash, timestamp: atlasInfo.timestamp } : undefined;
  const [nice, basic, equips, wars] = await Promise.all([
    fetchJson(`${ATLAS}/export/JP/nice_servant.json`, 'nice_servant.json'),
    fetchJson(`${ATLAS}/export/JP/basic_servant.json`, 'basic_servant.json'),
    fetchJson(`${ATLAS}/export/JP/nice_equip.json`, 'nice_equip.json'),
    fetchJson(`${ATLAS}/export/JP/nice_war.json`, 'nice_war.json'),
  ]);
  console.log('读取 Chaldea 数据…');
  const LOCAL = localRefresh?.engine ?? process.env.KITSUNA_DATA;
  const ver = LOCAL ? JSON.parse(fs.readFileSync(path.join(LOCAL, 'version.json'), 'utf8'))
    : await fetchJson(`${CHALDEA}/version.json`, 'chaldea_version.json');
  const files = Object.keys(ver.files);
  const load = async (prefix) => {
    const re = new RegExp(`^${prefix.replace(/\./g, '\\.')}(\\.\\d+)?\\.json$`);
    const parts = files.filter((f) => re.test(f));
    const arrs = await Promise.all(parts.map((f) => {
      if (LOCAL) return JSON.parse(fs.readFileSync(path.join(LOCAL,f),'utf8'));
      return fetchJson(CHALDEA+'/'+f,'chaldea/'+f);
    }));
    // 本地 dist 可能带缩进和 CRLF。按精简 JSON 核对版本清单。
    if (prefix==='questPhaseDetails') arrs.forEach((rows,i)=>{
      const manifest = ver.files[parts[i]];
      const digest = crypto.createHash('md5').update(JSON.stringify(rows)).digest('hex');
      if (manifest.minHash && !digest.startsWith(manifest.minHash))
        throw Error('Chaldea 阶段详情与版本清单不符，请使用相同版本的分片和清单 '+parts[i]);
    });
    return arrs;
  };
  const mappingParts = await load('mappingData');
  const mapping = Object.assign({}, ...mappingParts);
  const wikiSvts = (await load('wiki.servants')).flat();

  const ces = buildCEs(equips, mapping.ce_names ?? {});
  const relevant = new Set();
  for (const c of ces) for (const e of [c.bond?.base, c.bond?.mlb]) for (const g of e?.cond ?? []) g.forEach((t) => relevant.add(t));
  const baseSkills = (await load('baseSkills')).flat();
  const events = (await load('events')).flat();
  const svtParts = (await load('servants')).flat();
  const baseFunctions = (await load('baseFunctions')).flat();
  const eventBondShopNames = {};
  const bondCampaigns = buildBondCampaigns(events);
  const eventBond = buildEventBondFromParts({
    campaigns: bondCampaigns,
    servants: svtParts, baseSkills, baseFunctions, events,
    constData: (await load('constData'))[0],
    // 按可选被动的顺序标注赠礼。卡色来自技能原文，不根据名额编号推断。
    onShopSkill(eventId, slot, skillId) {
      const skill = baseSkills.find(s => s.id === skillId);
      const name = mapping.skill_names?.[skill?.name]?.CN || skill?.name || '技能 ' + skillId;
      const card = skill?.unmodifiedDetail?.match(/([A-Za-z]+)カード/)?.[1];
      (eventBondShopNames[eventId] ??= {})[slot] = card ? name + ' · ' + card : name;
    },
  });
  // 由商店解锁的被动按兑换页区分。只用同一栏的通用标题，不把某一骑的赠礼名当成整栏名字。
  for (const { id, shop } of events) {
    if (!eventBond[id] || eventBondShopNames[id]) continue;
    const slots = new Set(Object.values(eventBond[id]).flatMap(r => r.shopSlots ?? []));
    for (const slot of slots) {
      const names = new Set((shop ?? []).filter(item => item.slot === slot && item.purchaseType === 'lotteryShop')
        .map(item => item.name).filter(Boolean));
      if (names.size === 1) (eventBondShopNames[id] ??= {})[slot] = [...names][0];
    }
  }
  console.log('读取关卡详情…');
  const { quests, wars: warInfo, spots, missingBondPhases } = await buildQuests(wars, {
    questNames: mapping.quest_names ?? {}, warNames: mapping.war_names ?? {}, spotNames: mapping.spot_names ?? {}, eventNames: mapping.event_names ?? {},
  }, (await load('questPhaseDetails')).flat());

  // GitHub 构建和桌面端补检走同一条路径。使用同一版本的掉落、商店、被动与奖励数据。
  const farming = buildFarming({
    quests, wars: warInfo, events, ces, mapping, baseSkills, baseFunctions, servants: svtParts,
    craftEssences: (await load('craftEssences')).flat(), items: (await load('items')).flat(),
    entities: (await load('entities')).flat(), commandCodes: (await load('commandCodes')).flat(),
    dropData: (await load('dropData'))[0],
  });
  if (!farming.length || !farming.some(e => e.shop.length && e.ces.length && e.quests.some(q => q.items.length)))
    throw Error('未提取到完整的活动周回数据，停止更新。');
  console.log('活动周回：' + farming.length + ' 个活动，' + farming.reduce((n, e) => n + e.quests.filter(q => q.items.length).length, 0) + ' 个有掉落统计的 90+ / 90++ 副本。');
  const servants = buildServants(nice, basic, wikiSvts, mapping.svt_names ?? {}, mapping.costume_names ?? {}, mapping.enums?.svt_class ?? {}, relevant, eventBond, farming);

  const classNames = {};
  for (const [id, v] of Object.entries(mapping.enums?.svt_class ?? {})) classNames[id] = { cn: v.CN ?? v.JP, name: v.name };
  const traitNames = {};
  // 礼装条件、阵营，加上从者身上和编成限制里出现的全部特性（显示“只能编入：西洋”之类的说明要用）
  const shownTraits = new Set([...relevant, 300, 301, 302, 303, 304, 305, 306, 307, 308]);
  for (const sv of servants) sv.traits.forEach((t) => shownTraits.add(t));
  for (const q of quests) for (const r of Object.values(q.r ?? {})) [...(r.allow ?? []).flat(), ...(r.deny ?? [])].forEach((t) => shownTraits.add(t));
  // 中文名优先用 Chaldea 的；没有的用 Atlas 的英文名
  const atlasTraits = await fetchJson(`${ATLAS}/export/JP/nice_trait.json`, 'nice_trait.json');
  for (const id of shownTraits) {
    const t = mapping.trait?.[id];
    if (t) traitNames[id] = t.CN ?? t.JP;
    else if (atlasTraits[id] && atlasTraits[id] !== 'unknown') traitNames[id] = atlasTraits[id];
  }
  // Chaldea 的特性表里没有的（个别从者专属特性）
  const EXTRA_TRAIT_NAMES = { 2801200: '所罗门' };
  for (const id of relevant) {
    if (traitNames[id] == null && EXTRA_TRAIT_NAMES[id]) traitNames[id] = EXTRA_TRAIT_NAMES[id];
    if (traitNames[id] == null) warn(`特性 ${id} 没有中文名`);
  }

  // 技能盘 → 适用的职阶（账号导入、给引擎传技能盘时用）。职阶技能盘 id < 10000，列的是职阶 id；
  // 冠位技能盘 id ≥ 10000，列的是冠位职阶 id（= 10000 + 职阶 id，例如 Pretender 28 → 10028，在 EX Ⅱ 的盘 10009 上）
  const classBoards = {};
  for (const b of (await load('classBoards')).flat()) classBoards[b.id] = (b.classes ?? []).map((c) => c.classId);

  // 魔术礼装：三个技能的图标编号（实战打法用图标显示，见 iconsOf）、中文名、男女主角的立绘
  // （结果里鼠标移到礼装名上显示，和从者礼装的卡面一样，SPEC 第 10 节 2026-12-07）
  const skillIcon = new Map(baseSkills.map((b) => [b.id, skillIconNo(b.icon)]));
  const mysticCodes = {};
  for (const m of (await load('mysticCodes')).flat()) {
    const fig = m.extraAssets?.masterFigure;
    mysticCodes[m.id] = { name: m.name, cn: mapping.mc_names?.[m.name]?.CN ?? null,
      skills: (m.skills ?? []).map((k) => skillIcon.get(k.id) ?? null),
      figure: fig?.male && fig?.female ? [fig.male, fig.female] : null };
    if (!mysticCodes[m.id].figure) warn(`魔术礼装 ${m.id} 没有立绘`);
  }

  const charMap = await buildCharMap([...quests.map((q) => q.jp), ...Object.values(warInfo).map((w) => w.jp), ...Object.values(spots).map((x) => x.jp)]);
  const body = { servants, ces, quests, missingBondPhases, wars: warInfo, farming, eventBond, bondCampaigns, eventBondShopNames, spots, classNames, traitNames, relevantTraits: [...relevant].sort((a, b) => a - b), classBoards, mysticCodes, charMap };
  if (recordExports && atlas) {
    atlas.files = exportStamps;
    for (const file of ATLAS_EXPORTS) {
      const stamp = exportStamps[file];
      if (!Number.isSafeInteger(stamp)) throw Error('无法确认 Atlas 导出的文件时间 ' + file);
      if (stamp < atlas.timestamp) warn('Atlas 文件仍早于总版本，下一轮将单独补查 ' + file);
    }
  }
  const meta = { generatedAt: new Date().toISOString(), warnings, atlas,
    chaldea: { timestamp: ver.timestamp, minimalApp: ver.minimalApp }, build: process.env.GITHUB_SHA || undefined };
  const version = writeData(OUT_DIR, body, { ...meta, format: DATA_FORMAT });
  if (!localRefresh && process.argv.includes('--compat')) {
    const oldForms = new Map();
    for (const format of PUBLISHED_FORMATS) {
      if (format === DATA_FORMAT) continue;
      const bondByForm = format >= 5;
      if (!oldForms.has(bondByForm)) oldForms.set(bondByForm, buildServants(nice, basic, wikiSvts, mapping.svt_names ?? {},
        mapping.costume_names ?? {}, mapping.enums?.svt_class ?? {}, relevant, bondByForm ? eventBond : {}, [], { legacyCost: true }));
      const view = legacyView(body, format, oldForms.get(bondByForm));
      writeData(path.join(CACHE_DIR, 'compat', String(format)), view, { ...meta, format });
    }
  }
  const nSvt = servants.length, nCe = ces.filter((c) => c.bond).length;
  console.log(`完成：从者 ${nSvt}，羁绊礼装 ${nCe}，关卡 ${quests.length}，版本 ${version}`);
  if (warnings.length) console.log(`警告 ${warnings.length} 条`);
}

// 命令行和桌面补检线程负责生成数据；测试可单独调用形态构建，不触发下载。
if (localRefresh || (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
