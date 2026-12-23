// 仅羁绊计算与战斗共用同名副本的分配规则。只拆开手动锁定过的种类，
// 没锁的礼装仍按原来的礼装候选和满破设置自动分配。
import { buildInput, activeGrand } from '../core/input.js';
import { inventory } from './inventory.js';
import { lockedCESlots } from './ceStats.js';

export function pureBondInput(data, s, quest, restr, account) {
  const grandQuest = quest.kind === 'grand';
  const ctx = {grandQuest, grandId: grandQuest ? activeGrand(s, quest) : null};
  const ids = new Set();
  const cells = s.cells.map(c => {
    if (!c || c.kind === 'support') return c;
    const ks = lockedCESlots(c, ctx);
    for (const k of ks) ids.add(c.ces[k]);
    // 普通本不占用从冠位战保留的第二张礼装。
    if (c.ces?.length > 1 && !ks.includes(1) && Number.isInteger(c.ces[1]))
      return {...c, ces: [c.ces[0], null]};
    return c;
  });
  if (!ids.size) return buildInput(data, s, restr);
  const ces = {}, ownedCE = { ...s.ownedCE };
  for (const id of ids) {
    const stock = account?.ces?.[id];
    if (stock?.count) ces[id] = stock;
    else ownedCE[id] = false;
  }
  try {
    const bag = inventory(data, {ces}, {...s, cells, ownedCE, battleCEs: []});
    const r = buildInput(bag.data, bag.settings, restr);
    if (r.inp) r.inp.ceCopies = Object.fromEntries(bag.builds);
    return r;
  } catch (e) { return {error: e.message}; }
}
