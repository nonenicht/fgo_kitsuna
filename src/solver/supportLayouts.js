import { supportOf } from '../core/support.js';
import { lockedCeBuild } from './ceStats.js';

// 助战身份只在相同的礼装突破条件下共用羁绊上界，战斗仍使用实际身份。
// 助战格锁定的礼装：config.profile 的 ceMlb 已按格子里填的突破改过（supportConfig.js 的 supportCeStats）。
export function supportLayouts(config, supports, s, baseInp, locks) {
  const count = baseInp.supportSlots ?? 1;
  const options = config.ceOptions ?? [];
  if (!Array.isArray(options) || options.slice(count).some(x => x != null)) throw Error('助战礼装候选超过可用槽位');
  const fixed = [supportOf(s), supportOf(locks?.requested)];
  const choices = Array.from({ length: count }, (_, k) => {
    const list = options[k];
    if (list != null && (!Array.isArray(list) || !list.length || list.some(id => !Number.isInteger(id) || id <= 0))) {
      throw Error(`第 ${k + 1} 个助战礼装位需要非空的候选 ID 列表`);
    }
    // null 表示明确不装备，只有未指定和 auto 允许由优化器决定。
    const pinned = new Set(fixed.map(c => c?.ces?.[k]).filter(id => id !== undefined && id !== 'auto'));
    if (pinned.size > 1) throw Error(`第 ${k + 1} 个助战礼装位的锁定条件冲突`);
    if (!pinned.size) return list == null ? null : [...new Set(list)];
    const [id] = pinned;
    if (list != null && !list.includes(id)) throw Error(`第 ${k + 1} 个助战礼装位与候选列表冲突`);
    return [id];
  });
  const idOf = sv => sv?.id ?? sv;
  const allowed = locks?.supports && new Set(locks.supports.map(idOf));
  const groups = new Map();
  for (const id of new Set(supports.map(idOf))) {
    if (allowed && !allowed.has(id)) continue;
    const flags = config.profile(id).ceMlb;
    const mlb = Array.from({ length: count }, (_, k) => flags?.[k] ?? true);
    if (mlb.some(x => typeof x !== 'boolean')) throw Error(`助战 ${id} 的礼装突破设置无效`);
    const key = mlb.join(',');
    if (!groups.has(key)) groups.set(key, { ids: [], mlb });
    groups.get(key).ids.push(id);
  }
  if (!groups.size) throw Error('当前限制下没有可用助战');
  const result = [];
  for (const { ids, mlb } of groups.values()) {
    let layouts = [[]];
    for (let k = 0; k < count; k++) {
      // 原羁绊优化器的自动助战礼装按满破计。未满破时逐个固定，空位也保留。
      const values = choices[k] ?? (mlb[k] ? ['auto'] : [...new Set([...baseInp.supAuto, null])]);
      layouts = layouts.flatMap(prefix => values.map(v => [...prefix, v]));
    }
    for (const ces of layouts) result.push({ id: result.length, ids, ces, mlb });
  }
  return result;
}

// 编队助战格锁定的礼装按格子里填的突破算满不满破（SPEC 第 10 节 2026-12-11），没锁的位按满破。
// 给 prepareSupport 的 supportMlb；结果里没存 supportMlb 时（后排可换成、前排礼装攻击力）用它补。
export function lockedSupportMlb(cells, count = 1) {
  const cell = cells?.find(c => c?.kind === 'support');
  return Array.from({ length: count }, (_, k) => lockedCeBuild(cell, k)?.limitBreak ?? true);
}

// 同一张礼装可以同时是己方装备、满破助战装备和未满破助战装备。
// 给未满破的固定槽位分配仅限本次羁绊求值的内部 ID，防止按原 ID 合并不同效果。
export function prepareSupport(data, settings) {
  const flags = settings.supportMlb ?? [];
  if (!Array.isArray(flags) || flags.some(x => typeof x !== 'boolean')) throw Error('助战礼装突破设置必须是布尔数组');
  const unchanged = { data, settings, restore: cells => cells, encode: cells => cells };
  if (!flags.includes(false)) return unchanged;
  const support = settings.cells?.find(c => c?.kind === 'support');
  const byId = new Map(data.ces.map(ce => [ce.id, ce]));
  const virtual = [];
  let next = -1;
  for (const [slot, mlb] of flags.entries()) {
    if (mlb) continue;
    const id = support?.ces?.[slot];
    if (id === null) continue;
    const ce = byId.get(id);
    if (!ce) throw Error(`第 ${slot + 1} 个未满破助战礼装位必须固定有效礼装或显式留空`);
    while (byId.has(next)) next--;
    const copy = { ...ce, id: next-- };
    if (ce.bond) copy.bond = { ...ce.bond, mlb: ce.bond.base };
    virtual.push({ slot, id, copy });
  }
  if (!virtual.length) return unchanged;
  function translate(cells, forward) {
    return cells.map(cell => {
      if (cell?.kind !== 'support') return cell;
      const ces = [...cell.ces];
      for (const { slot, id, copy } of virtual) {
        const [from, to] = forward ? [id, copy.id] : [copy.id, id];
        if (ces[slot] === from) ces[slot] = to;
      }
      return { ...cell, ces };
    });
  }
  const encode = cells => translate(cells, true);
  const restore = cells => translate(cells, false);
  // 内部 ID 只能出现在指定槽位，不能被自动选择到己方或另一个助战位。
  const ownedCE = { ...settings.ownedCE };
  for (const { copy } of virtual) ownedCE[copy.id] = false;
  const friendCEs = settings.supportMode === 'list' ? settings.friendCEs : data.ces.filter(c => c.bond).map(c => c.id);
  return {
    data: { ...data, ces: [...data.ces, ...virtual.map(v => v.copy)] },
    settings: { ...settings, ownedCE, supportMode: 'list', friendCEs, cells: encode(settings.cells) },
    restore, encode,
  };
}
