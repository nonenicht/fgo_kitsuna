import { locksForParty } from '../solver/lockedFront.js';

// 每份打法单独投影锁定。原始上下文还要供不换人的组合和其他借法使用。
// 活动页的突破标记与战斗页明确锁定的礼装等级是两份数据，换位时必须一起移动。
export function linkedLocks(ctx, team) {
  if (!team?.length || !ctx.cells?.length) return ctx;
  const cells=locksForParty(ctx.cells,team,ctx.settings?.supportLock);
  if (cells===ctx.cells) return ctx;
  const from=cells.findIndex(c=>c?.kind==='support');
  const fixedStats=ctx.fixedStats?.slice();
  if (fixedStats) {
    const to=cells.indexOf(ctx.cells[from],3);
    if (to<3) throw Error('活动编成没有为让位的己方从者保留后排格。');
    fixedStats[to]=fixedStats[from];
    fixedStats[from]=null;
  }
  return {...ctx,cells,fixedStats,settings:{...ctx.settings,cells}};
}
