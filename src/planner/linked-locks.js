import {supportMoves} from '../core/support.js';
import { locksForParty } from '../solver/lockedFront.js';

// 每份打法单独投影锁定。原始上下文还要供不换人的组合和其他借法使用。
// 活动页的突破标记与战斗页明确锁定的礼装等级是两份数据，换位时必须一起移动。
export function linkedLocks(ctx, team) {
  if (!team?.length || !ctx.cells?.length) return ctx;
  const friend=ctx.settings?.supportLock;
  const pos=team.slice(0,3).findIndex(m=>m?.support||m?.kind==='support');
  const moves=supportMoves(ctx.cells,friend,pos<0?'back':'front');
  const move=moves.find(({at,to})=>pos>=0?pos===at:
    ctx.cells.slice(3).every(Boolean)&&to<3&&
    (team[to]?.ce===undefined||(team[to].ce?.id??null)===(ctx.cells[at]?.ces?.[0]??null)));
  const cells=move?.cells??locksForParty(ctx.cells,team,friend);
  if (cells===ctx.cells) return ctx;
  const from=cells.findIndex(c=>c?.kind==='support');
  const fixedStats=ctx.fixedStats?.slice();
  if (fixedStats) {
    const to=move?.to??cells.indexOf(ctx.cells[from],3);
    if (to<0) throw Error('活动编成没有为让位的己方从者保留后排格。');
    fixedStats[to]=fixedStats[from];
    fixedStats[from]=null;
  }
  return {...ctx,cells,fixedStats,settings:{...ctx.settings,cells}};
}
