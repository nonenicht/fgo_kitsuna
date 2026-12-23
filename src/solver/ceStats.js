// 礼装的突破次数和等级（SPEC 第 10 节 2026-12-11）。网页和本机服务共用，不依赖 Node。
// 1. 编队里锁定的礼装：用户在格子里填的突破次数和等级（cells[i].ceStats[k] = { limitCount, lv }），
//    和 ces[k] 一一对应，只在 ces[k] 是礼装编号时有意义。填多少按多少算，不看账号。
// 2. 没锁定的己方礼装：培养面板勾了“礼装等级 · 允许升级”时，按账号里那张的突破次数取能升到的最高等级
//    （账号页给单张礼装设的等级上限、锁定照旧生效）。
import { ceLimits } from './trainingCatalog.js';

// 各星级礼装每个突破次数（0～4）的等级上限。目录里没有的新礼装按星级算（游戏数据 ascensionAdd.lvMax）
const RARITY_CAPS = { 1: [10, 20, 30, 40, 50], 2: [15, 25, 35, 45, 55], 3: [20, 30, 40, 50, 60], 4: [20, 35, 50, 65, 80], 5: [20, 40, 60, 80, 100] };
const rarityOf = new WeakMap();
function rarity(data, id) {
  if (!data?.ces) return null;
  let m = rarityOf.get(data);
  if (!m) { m = new Map(data.ces.map((c) => [c.id, c.r])); rarityOf.set(data, m); }
  return m.get(id) ?? null;
}

/** 这张礼装在这个突破次数下最高能升到几级 */
export function ceLevelCap(data, id, limitCount) {
  const n = Math.max(0, Math.min(4, Math.trunc(limitCount ?? 4)));
  const row = ceLimits[id];
  if (row?.[n] != null) return row[n];
  return RARITY_CAPS[rarity(data, id)]?.[n] ?? 100;
}

export const isCE = (v) => Number.isInteger(v);

/** 格子第 k 张礼装填的突破和等级（没填返回 null） */
export const ceStatsOf = (cell, k) => cell?.ceStats?.[k] ?? null;

/** 填的值哪里不对（对了返回 null） */
export function ceStatsError(data, id, st) {
  if (!Number.isInteger(st?.limitCount) || st.limitCount < 0 || st.limitCount > 4) return '请填突破次数';
  if (!Number.isInteger(st?.lv) || st.lv < 1) return '请填等级';
  const cap = ceLevelCap(data, id, st.limitCount);
  if (st.lv > cap) return '等级高于这个突破次数的上限（最高 Lv.' + cap + '）';
  return null;
}

/**
 * 这一格哪几张礼装算“锁定”、必须填突破和等级（和 buildInput 的规则一致）：
 * 己方格第 1 张（冠位战的冠位从者还有报酬提升位第 2 张）；“程序选人”格第 1 张；助战格前 supportSlots 张。
 */
export function lockedCESlots(cell, { grandQuest = false, grandId = null, supportSlots = 1, npcSupport = false } = {}) {
  if (!cell) return [];
  const ks = cell.kind === 'own' ? (grandQuest && cell.id === grandId ? [0, 1] : [0])
    : cell.kind === 'ownAny' ? [0]
      : cell.kind === 'support' && !npcSupport ? Array.from({ length: supportSlots }, (_, k) => k) : [];
  return ks.filter((k) => isCE(cell.ces?.[k]));
}

/** 编队里锁定礼装没填好的地方（界面和本机服务开算前都查） */
export function cellsCEProblems(data, cells = [], ctx = {}) {
  const out = [];
  const name = (id) => { const c = data?.ces?.find((x) => x.id === id); return c ? (c.cn || c.jp) : '#' + id; };
  (cells ?? []).forEach((cell, i) => {
    for (const k of lockedCESlots(cell, ctx)) {
      const id = cell.ces[k], why = ceStatsError(data, id, ceStatsOf(cell, k));
      if (why) out.push((i >= 6 ? '助战' : '第 ' + (i + 1) + ' 格') + '锁定的礼装 ' + name(id) + '：' + why);
    }
  });
  return out;
}

/** 锁定礼装交给战斗引擎和羁绊计算的样子；没锁定或没填返回 null */
export function lockedCeBuild(cell, k) {
  const id = cell?.ces?.[k], st = ceStatsOf(cell, k);
  if (!isCE(id) || !Number.isInteger(st?.limitCount) || !Number.isInteger(st?.lv)) return null;
  return { id, lv: st.lv, limitCount: st.limitCount, limitBreak: st.limitCount >= 4 };
}

/** 显示用：“满破 · Lv.100”“突破 2 · Lv.60” */
export const ceStatsText = (st) => (st ? (st.limitCount >= 4 ? '满破' : '突破 ' + st.limitCount) + ' · Lv.' + st.lv : '');

/**
 * 旧设置：cells[i].copyIndex[k]（选过账号里的第几张副本）换成那张副本的突破和等级。
 * 副本已不存在、或从没选过副本的旧锁定不填，留给用户填（用户 2026-12-11 选“留空，要我自己填”）。
 */
export function migrateCopyIndex(cells, account) {
  if (!Array.isArray(cells) || !cells.some((c) => c?.copyIndex)) return cells;
  return cells.map((c) => {
    if (!c?.copyIndex) return c;
    const { copyIndex, ...rest } = c;
    const stats = [...(rest.ceStats ?? [null, null])];
    copyIndex.forEach((idx, k) => {
      const id = rest.ces?.[k];
      if (idx == null || !isCE(id) || stats[k]) return;
      const copy = account?.ces?.[id]?.copies?.[idx];
      if (copy) stats[k] = { limitCount: copy.limitCount ?? 4, lv: copy.lv ?? 1 };
    });
    return stats.some(Boolean) ? { ...rest, ceStats: stats } : rest;
  });
}

/**
 * 没锁定的己方礼装在实战里按几级算。build：{ id, lv, limitCount, limitBreak, locked? }（库存副本）。
 * opts.raise：培养面板勾了“礼装等级 · 允许升级”；opts.training：账号页的 { ceLocks, ceCaps }。
 * 锁定的礼装按填的等级。勾了允许升级：取这个突破次数能升到的最高（账号页单张礼装的等级上限、锁定照旧生效），不低于现在的等级。
 */
export function ceUseLevel(data, build, opts = {}) {
  if (!build) return null;
  if (build.locked || !opts.raise) return build.lv;
  const key = String(build.id), training = opts.training ?? {};
  if ((training.ceLocks?.[key] ?? []).includes('lv')) return build.lv;
  const n = build.limitCount ?? (build.limitBreak ? 4 : 0);
  let lv = ceLevelCap(data, build.id, n);
  const cap = training.ceCaps?.[key]?.lv;
  if (Number.isFinite(cap)) lv = Math.min(lv, cap);
  return Math.max(build.lv ?? 1, lv);
}
