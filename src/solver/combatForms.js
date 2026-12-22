// 羁绊形态只区分羁绊相关特性、Cost 及活动规则。战斗分组必须另外读本轮引擎数据。
// 在筛选可用外观之前给同一骑的所有外观分组，所以己方/助战、不同再临上限、不同
// 羁绊形态能得到相同的战斗 key。key 只描述外观，实际养成与装备仍须单独核验。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const cache = new WeakMap();
const byNumber = (a, b) => a - b;
const ids = xs => xs.map(x => typeof x === 'number' ? x : x.negative ? -Math.abs(x.id) : x.id);
const attrTrait = { sky: 200, earth: 201, ground: 201, human: 202, star: 203, beast: 204 };
const numbers = {
  overwriteRarity: 'rarity', overwriteAtkBase: 'atkBase', overwriteAtkMax: 'atkMax',
  overwriteHpBase: 'hpBase', overwriteHpMax: 'hpMax', overwriteExpType: 'growthCurve',
};
// lvMax 属于养成阶段，Cost 在羁绊 form 内单独处理。新字段默认保留差异。
const known = new Set([
  ...Object.keys(numbers), 'attribute', 'individuality', 'overwriteClassPassive', 'overwriteCost', 'lvMax',
  'voicePrefix', 'overWriteTDName', 'overWriteTDRuby', 'overWriteTDFileName', 'overWriteTDRank',
  'overWriteTDTypeText', 'overWriteServantBattleName', 'overwriteSvtDetailName', 'overWriteServantName',
  'charaGraphChange', 'charaGraphChangeCommonRelease', 'faceChange', 'faceChangeCommonRelease', 'overwriteSkillName',
]);

// 与 Servant.preprocess 和 BattleServantData.getBasicSvtTraits 对齐。保留全部战斗特性，
// 即使羁绊礼装用不到。活动限定特性按每个活动分别比较，不把互斥活动加到一起。
function traitsOf(s, look, costume, attr) {
  const entry = s.ascensionAdd?.individuality;
  const changes = entry?.costume?.[look] ?? entry?.ascension?.[look];
  let base = ids(changes?.length ? changes : s.traits ?? []);
  const t = attrTrait[attr];
  if (changes && t && !base.includes(t)) base = base.filter(x => x < 200 || x >= 210).concat(t);
  const traits = new Set(base), extra = new Map();
  for (const a of s.traitAdd ?? []) {
    if ((a.limitCount ?? -1) >= 0 && a.limitCount !== look && a.limitCount !== costume) continue;
    if (a.eventId && !extra.has(a.eventId)) extra.set(a.eventId, new Set());
    const set = a.eventId ? extra.get(a.eventId) : traits;
    for (const x of ids(a.trait ?? [])) set.add(x);
  }
  if (attr && attr !== 'default') {
    const old = attrTrait[s.attribute];
    traits.delete(old);
    for (const set of extra.values()) set.delete(old);
    if (t) traits.add(t);
  }
  const events = [];
  for (const id of [...extra.keys()].sort(byNumber)) {
    const added = [...extra.get(id)].filter(x => !traits.has(x)).sort(byNumber);
    if (added.length) events.push([id, added]);
  }
  return [[...traits].sort(byNumber), events];
}

function signature(s, look, hides) {
  const add = s.ascensionAdd ?? {};
  const costume = s.profile?.costume?.[look]?.id;
  // 天地人和特性取 .all[limitCount]。数值和职阶被动走 getAscended，
  // 会再用灵衣的短编号（不是 battleCharaId）查一次，空列表不覆盖原有被动。
  const attr = add.attribute?.costume?.[look] ?? add.attribute?.ascension?.[look];
  const ascended = entry => [entry?.ascension?.[look], entry?.costume?.[look], entry?.costume?.[costume]]
    .find(x => x != null && (!Array.isArray(x) || x.length));
  const stats = Object.entries(numbers).map(([k, base]) => ascended(add[k]) ?? s[base]);
  const passive = ascended(add.overwriteClassPassive) ?? ids(s.classPassive ?? []);
  // getSvtLimitHides 比较传入的完整 limitCount，不转换成灵衣短编号。
  // 同一骑只要隐藏集合完全相同，在相同养成下筛选、强化后的技能/宝具必相同。
  // 比较完整规则而非只比较最新技能，保留低再临能选到的不同版本。
  const hidden = hides.filter(h => h.limits?.includes(look) && !h.limits.includes(-1))
    .map(({ limits, ...effects }) => effects);
  const unknown = [];
  for (const [k, entry] of Object.entries(add)) {
    if (known.has(k)) continue;
    if (!entry?.ascension && !entry?.costume) return ['unknown', look];
    unknown.push([k, entry.ascension?.[look], entry.costume?.[look], entry.costume?.[costume]]);
  }
  return [attr && attr !== 'default' ? attr : s.attribute, traitsOf(s, look, costume, attr), stats, passive, hidden, unknown];
}

function indexOf(dataDir, data) {
  if (!dataDir) return new Map();
  let paths, stamp;
  try {
    paths = ['constData.json', ...readdirSync(dataDir).filter(n => /^servants(?:\.\d+)?\.json$/.test(n)).sort()]
      .map(n => join(dataDir, n));
    stamp = paths.map(p => { const st = statSync(p); return [p, st.size, st.mtimeMs]; });
  } catch { return new Map(); }
  const version = JSON.stringify(stamp);
  const prior = cache.get(data);
  if (prior?.version === version) return prior.index;
  const load = file => JSON.parse(readFileSync(file, 'utf8'));
  const index = new Map();
  const masks = load(paths[0]).svtLimitHides ?? {};
  // 暂存涉及外观的字段以跨分片查变身目标。只缓存最终的短 key，不保留引擎数据。
  const sources = new Map();
  for (const path of paths.slice(1)) {
    for (const s of load(path)) sources.set(s.id, s);
  }
  for (const v of data.servants) {
    const s = sources.get(v.id);
    if (!s) continue;
    const all = (v.forms ?? []).flatMap(f => (f.appearances ?? []).map(a => a.lc ?? a.costume)).sort(byNumber);
    const actors = new Map();
    let target = s.id;
    // 变身保留外观时，目标灵基也必须等价。目标缺失时宁可分开。
    while (target && !actors.has(target) && sources.has(target)) {
      actors.set(target, [...(masks[-1] ?? []), ...(masks[target] ?? [])]);
      target = sources.get(target).script?.transformInfo?.saveTransform;
    }
    const byEffect = new Map(), keys = new Map();
    for (const look of all) {
      if (look > 4 && s.profile?.costume && !s.profile.costume[look]?.shortName) continue;
      const value = [];
      for (const [id, hides] of actors) value.push(signature(sources.get(id), look, hides));
      if (target && !actors.has(target)) value.push(look);
      const fingerprint = JSON.stringify(value);
      if (!byEffect.has(fingerprint)) byEffect.set(fingerprint, s.id + '@' + look);
      keys.set(look, byEffect.get(fingerprint));
    }
    index.set(s.id, keys);
  }
  cache.set(data, {version, index});
  return index;
}

/** 返回可用的 { battleForm, form, key }。战斗等价但羁绊 form 不同的外观仍各留一项。 */
export function combatForms(dataDir, data) {
  const groups = new Map(data.servants.map(s => [s.id, s.forms ?? []]));
  const index = indexOf(dataDir, data);
  return (id, build = {}, settings = {}, support = false) => {
    const max = build?.limitCount ?? 4;
    const pin = settings.battleForms?.[(support ? 's' : 'o') + id] ??
      (settings.actualAppearance ? max : build?.battleForm);
    const fixed = support ? null : settings.forms?.[id];
    const forms = groups.get(id), keys = index.get(id);
    if (!forms || !Number.isInteger(max) || max < 0 || max > 4) return [];
    const candidates = [];
    for (const [form, group] of forms.entries()) {
      if (fixed != null && fixed !== form) continue;
      for (const a of group.appearances ?? []) {
        const battleForm = a.lc ?? a.costume;
        if (pin != null && pin !== battleForm) continue;
        if (a.lc != null ? a.lc > max : !settings.costumes?.includes(a.costume)) continue;
        if (keys && !keys.has(battleForm)) continue;
        const key = keys?.get(battleForm) ?? id + '@' + battleForm;
        candidates.push({ battleForm, form, key });
      }
    }
    // 旧数据/测试夹具只有一个羁绊组、缺外观表时沿用原实际再临。
    if (forms.length <= 1 && !forms[0]?.appearances?.length && (fixed == null || fixed === 0)) {
      const x = pin ?? max;
      if (Number.isInteger(x) && x >= 0 && x <= max) return [{ battleForm: x, form: 0, key: id + '@' + x }];
    }
    const priority = x => x.battleForm <= 4 ? -x.battleForm : x.battleForm;
    candidates.sort((a, b) => priority(a) - priority(b));
    const seen = new Set();
    return candidates.filter(x => {
      const k = x.form + '/' + x.key;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
}
