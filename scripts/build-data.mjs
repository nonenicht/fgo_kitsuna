// 从 Atlas Academy（日服）和 Chaldea 拉数据，生成 public/data/data.json 和 version.json。
// 用法：node scripts/build-data.mjs        （下载最新数据）
//       node scripts/build-data.mjs --cache （优先用 .cache/ 里已下载的原始文件，开发时省流量）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, '.cache');
const OUT_DIR = path.join(ROOT, 'public', 'data');
const USE_CACHE = process.argv.includes('--cache');
const ATLAS = 'https://api.atlasacademy.io';
const CHALDEA = 'https://data.chaldea.center';

const warnings = [];
const warn = (msg) => { warnings.push(msg); console.warn('⚠ ' + msg); };

async function fetchJson(url, cacheName, tries = 4) {
  const cacheFile = cacheName && path.join(CACHE_DIR, cacheName);
  if (USE_CACHE && cacheFile && fs.existsSync(cacheFile)) return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'fgo-kitsuna-data-builder' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (cacheFile) { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, text); }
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
function buildServants(nice, basic, wikiSvts, svtNames, costumeNames, classNames, relevant) {
  const basicById = new Map(basic.map((s) => [s.id, s]));
  const wikiByNo = new Map(wikiSvts.map((w) => [w.collectionNo, w]));
  const list = nice.filter((s) => (s.type === 'normal' || s.type === 'heroine') && s.collectionNo > 0);
  const out = [];
  for (const s of list) {
    const base = s.traits.map((t) => t.id);
    // 永久追加的特性（traitAdd：无 eventId、无条件）
    const addAll = [], addByLimit = {};
    for (const ta of s.traitAdd ?? []) {
      if (ta.eventId) continue;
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
    const forms = [];
    for (let lc = 0; lc <= 4; lc++) {
      const t = asc[lc]?.length ? asc[lc].map((x) => x.id) : base;
      forms.push({ label: `再临${lc}`, lc, traits: [...t, ...addAll, ...(addByLimit[lc] ?? [])] });
    }
    for (const [cid, c] of Object.entries(bsc?.costume ?? {})) {
      if (!c.shortName) continue; // shortName 为空的是灵基阶段的战斗形象，不是灵衣（SPEC 3.2）
      const t = cos[cid]?.length ? cos[cid].map((x) => x.id) : base;
      const cn = costumeNames[c.shortName]?.CN;
      forms.push({ label: `灵衣：${cn || c.shortName}`, costume: +cid, traits: [...t, ...addAll] });
    }
    // 按“与羁绊礼装有关的特性”合并形态
    const groups = new Map();
    for (const f of forms) {
      const rel = [...new Set(f.traits.filter((x) => relevant.has(x)))].sort((a, b) => a - b);
      const key = rel.join(',');
      if (!groups.has(key)) groups.set(key, { t: rel, labels: [] });
      groups.get(key).labels.push(f.label);
    }
    const allTraits = new Set([...base, ...addAll]);
    const w = wikiByNo.get(s.collectionNo);
    const cnShort = svtNames[s.name]?.CN;
    const sv = {
      id: s.id, no: s.collectionNo, jp: s.name,
      cls: s.classId, clsName: s.className, r: s.rarity, cost: s.cost,
      attr: s.attribute,
      align: base.filter((x) => x >= 300 && x < 320),
      gender: base.includes(1) ? 'm' : base.includes(2) ? 'f' : 'o',
      traits: [...allTraits].filter((x) => x < 1000 || relevant.has(x)).sort((a, b) => a - b),
      forms: [...groups.values()].map((g) => ({ label: compressLabels(g.labels), t: g.t })),
      face: s.extraAssets?.faces?.ascension?.['1'] ?? null,
    };
    if (w?.mcLink) sv.mc = w.mcLink;
    if (cnShort && cnShort !== s.name) sv.cn = cnShort;
    out.push(sv);
  }
  out.sort((a, b) => a.no - b.no);
  return out;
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

// ---------- 关卡（SPEC 第 9 节） ----------
async function buildQuests(wars, questNames, warNames, spotNames) {
  const picks = [];
  for (const w of wars) {
    const isOrdeal = w.id === 401;
    const isGrand = /^冠位戴冠戦/.test(w.name) && w.id >= 8396 && w.id <= 8412;
    if (!isOrdeal && !isGrand) continue;
    for (const s of w.spots) for (const q of s.quests) {
      if (q.consume !== 40 || q.afterClear !== 'repeatLast') continue;
      if (isGrand && !/冠位研鑽戦/.test(q.name)) continue;
      picks.push({ w, q, kind: isOrdeal ? 'ordeal' : 'grand' });
    }
  }
  const details = await mapLimit(picks, 4, ({ q }) => fetchJson(`${ATLAS}/nice/JP/quest/${q.id}/${q.phases.at(-1)}`, `quest/${q.id}.json`));
  const seen = new Map();
  const out = [];
  picks.forEach(({ w, q, kind }, i) => {
    const d = details[i];
    const restr = d.restrictions ?? [];
    const allow = restr.find((r) => r.restriction.type === 'individuality')?.restriction.targetVals ?? null;
    const grandCls = restr.find((r) => r.restriction.type === 'myGrandSvt')?.restriction.targetVals ?? null;
    const key = [kind, q.name, d.bond, JSON.stringify(allow), JSON.stringify(grandCls)].join('|');
    if (seen.has(key)) { seen.get(key).alt.push(q.id); return; }
    const warLabel = w.longName.split('\n').at(-1);
    const qq = {
      id: q.id, kind, jp: q.name.trim(), lv: q.recommendLv, ap: q.consume, bond: d.bond,
      group: kind === 'grand' ? warLabel : (spotNames[q.spotName]?.CN || q.spotName),
      groupJp: kind === 'grand' ? warLabel : q.spotName,
      alt: [],
    };
    const cn = questNames[q.name]?.CN ?? questNames[q.name.trim()]?.CN; if (cn) qq.cn = cn;
    if (allow) qq.allow = allow;
    if (grandCls) qq.grand = { key: grandCls.slice().sort((a, b) => a - b).join(','), label: warLabel };
    seen.set(key, qq);
    out.push(qq);
  });
  return out;
}

// ---------- 主流程 ----------
async function main() {
  console.log('下载 Atlas Academy 数据…');
  const [nice, basic, equips, wars] = await Promise.all([
    fetchJson(`${ATLAS}/export/JP/nice_servant.json`, 'nice_servant.json'),
    fetchJson(`${ATLAS}/export/JP/basic_servant.json`, 'basic_servant.json'),
    fetchJson(`${ATLAS}/export/JP/nice_equip.json`, 'nice_equip.json'),
    fetchJson(`${ATLAS}/export/JP/nice_war.json`, 'nice_war.json'),
  ]);
  console.log('下载 Chaldea 中文名数据…');
  const ver = await fetchJson(`${CHALDEA}/version.json`, 'chaldea_version.json');
  const files = Object.keys(ver.files);
  const load = async (prefix) => {
    const re = new RegExp(`^${prefix.replace(/\./g, '\\.')}(\\.\\d+)?\\.json$`);
    const parts = files.filter((f) => re.test(f));
    const arrs = await Promise.all(parts.map((f) => fetchJson(`${CHALDEA}/${f}`, `chaldea/${f}`)));
    return arrs;
  };
  const mappingParts = await load('mappingData');
  const mapping = Object.assign({}, ...mappingParts);
  const wikiSvts = (await load('wiki.servants')).flat();

  const ces = buildCEs(equips, mapping.ce_names ?? {});
  const relevant = new Set();
  for (const c of ces) for (const e of [c.bond?.base, c.bond?.mlb]) for (const g of e?.cond ?? []) g.forEach((t) => relevant.add(t));
  const servants = buildServants(nice, basic, wikiSvts, mapping.svt_names ?? {}, mapping.costume_names ?? {}, mapping.enums?.svt_class ?? {}, relevant);
  console.log('下载关卡详情…');
  const quests = await buildQuests(wars, mapping.quest_names ?? {}, mapping.war_names ?? {}, mapping.spot_names ?? {});

  const classNames = {};
  for (const [id, v] of Object.entries(mapping.enums?.svt_class ?? {})) classNames[id] = { cn: v.CN ?? v.JP, name: v.name };
  const traitNames = {};
  for (const id of [...relevant, 300, 301, 302, 303, 304, 305, 306, 307, 308]) {
    const t = mapping.trait?.[id]; if (t) traitNames[id] = t.CN ?? t.JP;
  }
  // Chaldea 的特性表里没有的（个别从者专属特性）
  const EXTRA_TRAIT_NAMES = { 2801200: '所罗门' };
  for (const id of relevant) {
    if (traitNames[id] == null && EXTRA_TRAIT_NAMES[id]) traitNames[id] = EXTRA_TRAIT_NAMES[id];
    if (traitNames[id] == null) warn(`特性 ${id} 没有中文名`);
  }

  const body = { servants, ces, quests, classNames, traitNames, relevantTraits: [...relevant].sort((a, b) => a - b) };
  const version = crypto.createHash('sha1').update(JSON.stringify(body)).digest('hex').slice(0, 12);
  const data = { version, generatedAt: new Date().toISOString(), server: 'JP', warnings, ...body };

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'data.json'), JSON.stringify(data));
  fs.writeFileSync(path.join(OUT_DIR, 'version.json'), JSON.stringify({ version, generatedAt: data.generatedAt }));
  const nSvt = servants.length, nCe = ces.filter((c) => c.bond).length;
  console.log(`完成：从者 ${nSvt}，羁绊礼装 ${nCe}，关卡 ${quests.length}，版本 ${version}`);
  if (warnings.length) console.log(`警告 ${warnings.length} 条`);
}

main().catch((e) => { console.error(e); process.exit(1); });
