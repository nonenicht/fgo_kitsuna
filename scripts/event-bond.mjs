// Chaldea 将从者的活动被动、技能效果和作用对象分在三张表里。
// self、party 是己方从者生效的千分比。shop 仅在玩家确认兑换后相加。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function buildEventBond(engineDir) {
  const files = readdirSync(engineDir);
  const load = name => files.filter(f => new RegExp('^' + name + '(\\.\\d+)?\\.json$').test(f))
    .sort().flatMap(f => JSON.parse(readFileSync(join(engineDir, f), 'utf8')));
  return buildEventBondFromParts({
    servants: load('servants'), baseSkills: load('baseSkills'), baseFunctions: load('baseFunctions'),
    events: load('events'), constData: load('constData')[0],
  });
}

// 函数中的特性是作用条件。只看本活动的追加特性，不能将其他活动的同名特性并进来。
function matchingLimits(svt, eventId, traits) {
  const adds = (svt.traitAdd ?? []).filter(t => (!t.eventId || t.eventId === eventId) &&
    (!t.condType || t.condType === 'none'));
  const matches = list => list?.some(t => traits.has(t.id));
  return [0, 1, 2, 3, 4].filter(lc => {
    const asc = svt.ascensionAdd?.individuality?.ascension?.[lc];
    return matches(asc?.length ? asc : svt.traits) ||
      adds.some(t => (t.limitCount == null || t.limitCount === -1 || t.limitCount === lc) && matches(t.trait));
  });
}

function readEffect(svt, eventId, fn, values) {
  const v = values?.[0];
  const rate = v?.RateCount;
  // 未知倍率、额外关卡条件等，保留提示。不能用技能说明里的百分比代替倍率。
  if (values?.length !== 1 || !Number.isSafeInteger(rate) || rate <= 0 || v.AddCount ||
      (fn.funcTargetTeam && !['player', 'playerAndEnemy'].includes(fn.funcTargetTeam)) ||
      fn.funcquestTvals?.length || fn.overWriteTvalsList?.some(g => g.length)) return null;
  const traits = new Set((fn.functvals ?? []).map(t => t.id));
  if (v.Individuality && traits.size && !traits.has(v.Individuality)) return null;
  if (v.Individuality) traits.add(v.Individuality);
  if (fn.funcTargetType === 'ptFull') {
    // 当前全队技能均为玛修的“助战时无效”。特性筛选全队成员的技能不能当作全员加成。
    if (traits.size || v.ApplySupportSvt !== 0) return null;
    return { party: rate };
  }
  if (fn.funcTargetType !== 'self') return null;
  if (!traits.size) return { self: rate };
  const limits = matchingLimits(svt, eventId, traits);
  return limits.length ? { self: rate, limits } : null;
}

function addShop(row, rate, slots) {
  // 多个兑换条件也只获得一次技能。倍率不同的选项需要用户确认。
  if (!rate || (row.shop && row.shop !== rate)) {
    row.unconfirmed = true;
    return;
  }
  row.shop = rate;
  if (slots.length && slots.every(s => Number.isInteger(s) && s > 0))
    row.shopSlots = [...new Set([...(row.shopSlots ?? []), ...slots])].sort((a, b) => a - b);
}

function hasCondition(passive) {
  return Object.keys(passive).some(key => key.startsWith('cond') && passive[key]);
}

// 部分活动的赠礼技能供玩家选取，不直接挂在从者身上。同组每个选项各有一个名额。
function selectableSkills(constData, events, skills, svts, entry, onShopSkill) {
  const groups = new Map();
  for (const opt of constData.svtAllowedExtraPassives ?? []) {
    if (opt.fromPassive !== false || !opt.svtIds?.length) continue;
    const key = opt.eventId + '/' + opt.groupId;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(opt);
  }
  for (const group of groups.values()) {
    const { eventId } = group[0];
    // [0] 表示任选。兑换表中的持有条件能排除活动结束后才实装的从者。
    const eligible = new Set();
    for (const item of events.get(eventId)?.shop ?? []) {
      for (const cond of item.releaseConditions ?? [])
        if (cond.condType === 'svtGet') for (const id of cond.condValues ?? []) eligible.add(id);
    }
    group.forEach(({ skillId, svtIds }, index) => {
      const effects = (skills.get(skillId) ?? []).filter(e => e.values[0].EventId === eventId);
      if (effects.length) onShopSkill?.(eventId, index + 1, skillId);
      for (const { fn, values } of effects) {
        for (const id of svtIds.includes(0) ? eligible : svtIds) {
          const svt = svts.get(id);
          if (!svt) continue;
          const effect = readEffect(svt, eventId, fn, values);
          addShop(entry(eventId, id), !effect?.limits && effect?.self, [index + 1]);
        }
      }
    });
  }
}

export function buildEventBondFromParts({ servants, baseSkills, baseFunctions, events = [], constData = {}, onShopSkill }) {
  if (!servants.length || !baseSkills.length || !baseFunctions.length) throw Error('缺少 Chaldea 从者、技能或函数数据');
  const functions = new Map(baseFunctions.filter(f => f.funcType === 'servantFriendshipUp').map(f => [f.funcId, f]));
  const skills = new Map();
  for (const skill of baseSkills) {
    const effects = (skill.functions ?? []).filter(f => functions.has(f.funcId) && f.svals?.[0]?.EventId > 0);
    if (effects.length) skills.set(skill.id, effects.map(f => ({ fn: functions.get(f.funcId), values: f.svals })));
  }
  const svts = new Map(servants.filter(s => (s.collectionNo == null || s.collectionNo > 0) &&
      (!s.type || ['normal', 'heroine'].includes(s.type)))
    .map(s => [s.id, s]));
  const byEvent = new Map(events.map(e => [e.id, e]));
  const out = {};
  const entry = (ev, id) => (out[ev] ??= {})[id] ??= {};
  for (const svt of svts.values()) {
    const active = new Map();
    for (const skill of svt.extraPassive ?? []) {
      const effects = skills.get(skill.id);
      if (!effects) continue;
      for (const cond of skill.extraPassive ?? []) {
        const eventId = cond.eventId;
        if (!eventId || !effects.some(e => e.values[0].EventId === eventId)) continue;
        // 亚种特异点的主线加成也带 EventId，但没有对应活动地图。
        if (byEvent.size && !byEvent.get(eventId)?.warIds?.length) continue;
        const release = cond.releaseConditions ?? [];
        const shop = release.length && release.every(c => c.condType === 'shopFlagOn');
        // 关卡进度、日期等条件无法从编队推断。有的活动延长期重复挂了同一被动。
        if (hasCondition(cond) || (release.length && !shop)) {
          const covered = skill.extraPassive.some(other => other.eventId === eventId &&
            !other.releaseConditions?.length && !hasCondition(other));
          if (!covered) entry(eventId, svt.id).unconfirmed = true;
          continue;
        }
        const key = eventId + '/' + (cond.num ?? skill.id) + '/' + (shop ? 'shop' : 'base');
        const priority = cond.priority ?? 0;
        if (active.has(key) && active.get(key).priority >= priority) continue;
        active.set(key, { eventId, effects, priority, shop, release });
      }
    }
    const maxima = new Map();
    for (const { eventId, effects, shop, release } of active.values()) {
      for (const { fn, values } of effects) {
        const v = values[0];
        if (v.EventId !== eventId) continue;
        const row = entry(eventId, svt.id);
        const effect = readEffect(svt, eventId, fn, values);
        if (!effect) { row.unconfirmed = true; continue; }
        if (shop) {
          const slots = release.map(c => byEvent.get(eventId)?.shop?.find(item => item.id === c.condId)?.slot);
          addShop(row, !effect.limits && effect.self, slots);
          continue;
        }
        // 同一个上限组的赢家可能随再临而变，先逐形态结算，再压缩为通用值和差额。
        const target = effect.self ? 'self' : 'party';
        for (const lc of target === 'party' ? ['*'] : effect.limits ?? ['*', 0, 1, 2, 3, 4]) {
          let delta = effect[target];
          if (v.OnlyMaxFuncGroupId) {
            const key = [eventId, target, lc, v.OnlyMaxFuncGroupId].join('/');
            const previous = maxima.get(key) ?? 0;
            if (delta <= previous) continue;
            maxima.set(key, delta);
            delta -= previous;
          }
          if (lc === '*') row[target] = (row[target] ?? 0) + delta;
          else {
            row.forms ??= {};
            row.forms[lc] = (row.forms[lc] ?? 0) + delta;
          }
        }
      }
    }
  }
  for (const rows of Object.values(out)) for (const row of Object.values(rows)) {
    if (!row.forms) continue;
    const extra = new Map();
    for (const [lc, total] of Object.entries(row.forms)) {
      const value = total - (row.self ?? 0);
      if (value <= 0) continue;
      if (!extra.has(value)) extra.set(value, []);
      extra.get(value).push(+lc);
    }
    delete row.forms;
    if (extra.size === 1 && !row.self) [row.self, row.limits] = [...extra][0];
    else if (extra.size) row.additional = [...extra].map(([self, limits]) => ({ self, limits }));
  }
  selectableSkills(constData, byEvent, skills, svts, entry, onShopSkill);
  return out;
}
