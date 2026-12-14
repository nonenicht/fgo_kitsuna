// 对同一关卡先按结算时间筛选同期活动，再按从者和再临合并。只在组装输入时做，搜索节点不读时钟。
import { phaseOf } from './quest.js';

function allows(c, q, phase, war) {
  if (c.wars?.length && !c.wars.includes(q.w)) return false;
  if (c.warGroups?.length && !c.warGroups.some(g => war?.groups?.includes(g))) return false;
  // 具体阶段优先，其次整关，最后全关通配。空范围不能扩大到全图。
  let best = -1, yes = false;
  for (const r of c.quests ?? []) {
    if (r.questId !== 0 && r.questId !== q.id || r.phase && r.phase !== phase) continue;
    const priority = (r.questId ? 2 : 0) + (r.phase ? 1 : 0);
    if (priority > best || priority === best && r.isExcepted) {
      best = priority;
      yes = !r.isExcepted;
    }
  }
  return yes;
}

// 使用时间段的起点作为快照。同一时段内不因开算秒数不同而使断点失效。
export function bondWindow(data, q, now = Math.floor(Date.now() / 1000)) {
  let from = 0, next = Infinity;
  const boundary = t => {
    if (!Number.isSafeInteger(t)) return;
    if (t <= now) from = Math.max(from, t);
    else next = Math.min(next, t);
  };
  boundary(q?.o);
  boundary(q?.c + 1);
  for (const c of data.bondCampaigns ?? []) {
    boundary(c.from);
    boundary(c.to + 1);
  }
  return { from, next };
}

function merge(row, campaigns) {
  const result = { ...row };
  let extra = 0;
  const max = new Map();
  for (const c of campaigns) {
    if (c.group) max.set(c.group, Math.max(c.rate, max.get(c.group) ?? 0));
    else extra += c.rate;
  }
  // 活动技能为零、由同期活动代发时，主活动的还原值不能再加一次。
  if (row?.representedBy?.some(id => campaigns.some(c => c.id === id))) extra -= row.replacedRate;
  const total = lc => {
    let value = extra + (!row?.limits || row.limits.includes(lc) ? row?.self ?? 0 : 0);
    for (const p of row?.additional ?? []) if (p.limits.includes(lc)) value += p.self;
    for (const [group, rate] of max) {
      const base = row?.maxGroups?.[group];
      value += Math.max(0, rate - (base?.[lc] ?? base?.['*'] ?? 0));
    }
    return value;
  };
  const common = total('*');
  delete result.limits;
  delete result.additional;
  result.self = common;
  if (row?.limits || row?.additional || row?.maxGroups) {
    const byDelta = new Map();
    for (let lc = 0; lc <= 4; ++lc) {
      const self = total(lc) - common;
      if (!self) continue;
      if (!byDelta.has(self)) byDelta.set(self, []);
      byDelta.get(self).push(lc);
    }
    if (byDelta.size) result.additional = Array.from(byDelta, ([self, limits]) => ({ self, limits }));
  }
  return result;
}

// 临时补发可能把原名单完整复制到较短时间的更大名单，且没有上限组。
// 无法从结构证明这种重复项可叠加时只计一次，并在面板提示，保留新增的受益人。
function overlapsReplacement(a, b) {
  return !a.group && !b.group && a.rate === b.rate && a.from < b.from && b.to < a.to &&
    a.ids?.length > 0 && b.ids?.length > a.ids.length && a.ids.every(id => b.ids.includes(id)) &&
    !a.wars && !b.wars && !a.warGroups && !b.warGroups &&
    a.quests.length === 1 && a.quests[0].questId === 0 && !a.quests[0].phase &&
    b.quests.length === 1 && b.quests[0].questId === 0 && !b.quests[0].phase;
}

export function resolveEventBond(data, q, s = {}, at = s.bondAsOf ?? Math.floor(Date.now() / 1000)) {
  const war = data.wars?.[q?.w];
  const rates = data.eventBond?.[war?.ev];
  const historical = !!q && q.c < at;
  const active = [], warnings = [];
  const result = { rates, active, warnings, historical, at };
  if (!q || historical || q.o > at || !data.bondCampaigns?.length) return result;
  const phase = phaseOf(q, s.questPhase)[0];
  const affected = new Map();
  for (const c of data.bondCampaigns) {
    if (at < c.from || at > c.to) continue;
    if (c.quests?.length && !allows(c, q, phase, war)) continue;
    if (c.unsupported || !c.quests?.length) {
      warnings.push(c.name + ' 的条件或倍率无法确认，暂未计入。');
      continue;
    }
    active.push(c);
  }
  for (const c of active) {
    const duplicate = active.some(b => overlapsReplacement(c, b));
    if (duplicate) {
      warnings.push(c.name + ' 的名单被另一项同期同倍率加成完整覆盖，未确认可重复领取，重叠部分只计一次。');
      continue;
    }
    for (const id of c.ids?.length ? c.ids : data.servants.map(v => v.id)) {
      if (!affected.has(id)) affected.set(id, []);
      affected.get(id).push(c);
    }
  }
  if (!affected.size) return result;
  result.rates = { ...rates };
  for (const [id, rows] of affected) result.rates[id] = merge(rates?.[id], rows);
  return result;
}
