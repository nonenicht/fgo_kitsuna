import { scoreOf } from '../core/bond.js';
import { rankGap } from './milestones.js';

// 与纯羁绊优化器共用字典序。搜索、剪枝和证明始终比较完整分数。
// 只有显示及百分比提示用目标本人的羁绊点数，不能把打包分数当作羁绊。
const scale = scoreOf('target', 0, 1, 0);

export function checkTargetScore(r) {
  if (!Number.isSafeInteger(r.score) || r.oth < 0 || r.oth >= scale ||
      r.score !== r.tgt * scale + r.oth) {
    throw Error('羁绊超出指定从者模式可精确排序的范围');
  }
}

export function bondObjective(settings) {
  const target = settings.mode === 'target';
  const info = { mode: settings.mode, targetId: target ? settings.targetId : null };
  const primary = n => target && Number.isFinite(n) ? Math.floor(n / scale) : n;
  const total = n => primary(n) + n % scale;
  const entry = e => target ? { ...e, bond: primary(e.bond), totalBond: total(e.bond),
    ...(e.alternatives && {alternatives:e.alternatives.map(entry)}) } : e;

  function projectBoard(board) {
    const initialUpper = primary(board.initialUpper);
    const tiers = {};
    for (const [key, t] of Object.entries(board.tiers)) {
      const rankBounds = t.rankBounds.map((b, i) => {
        const lower = t.results[i].bond;
        const gap = rankGap(primary(lower), primary(b.upper), initialUpper);
        // 主目标零差距时，仍可能有同分但全队更高的方案。
        const result = { ...b, ...gap, proven: b.proven };
        if (target && gap.gap === 0) result.totalUpper = total(b.upper);
        if (b.npUpper != null) {
          const np = rankGap(primary(lower), primary(b.npUpper), initialUpper);
          Object.assign(result, { npUpper: np.upper, npGap: np.gap, npGapPercent: np.gapPercent, npProven: lower === b.npUpper });
          if (target && !np.gap) result.npTotalUpper = total(b.npUpper);
        }
        return result;
      });
      tiers[key] = { ...t, rankBounds };
      if (target) {
        Object.assign(tiers[key], {
          results: t.results.map(entry), unverifiedAbove: t.unverifiedAbove.map(entry),
          openBound: primary(t.openBound), remainingUpper: primary(t.remainingUpper),
          ...(t.npRemainingUpper !== undefined && { npRemainingUpper: primary(t.npRemainingUpper) }),
        });
      }
    }
    return { ...board, initialUpper, tiers };
  }
  return { info, primary, projectBoard, projectEntry:entry };
}

