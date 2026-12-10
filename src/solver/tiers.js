// Legacy callers use the same standard preset as the joint solver.
// Exact tier enumeration and account locks live in training.js.
import { createTraining } from './training.js';
export { TIERS, TIER_NAMES } from './tierNames.js';

const standard=createTraining();
export function applyTier(sv,tier){
  return standard.preset(sv,tier);
}

// 助战的默认练度（2026-12-06 用户选定：普通满级、冠位满配；2026-12-07 芙芙上限改为 3000，冠位满配跟着改）
const MAX_LV = { 0: 65, 1: 60, 2: 65, 3: 70, 4: 80, 5: 90 };

/** 助战的出击设定。grand：冠位战里的冠位助战（120 级、宝具 5、技能盘全开、Append 全满、芙芙 3000） */
export function supportServant(svt, { grand = false, bondCeNp50 = false } = {}) {
  if (grand) {
    return {
      svtId: svt.id, lv: 120, tdLv: 5, skillLvs: [10, 10, 10], appendLvs: [10, 10, 10, 10, 10], atkFou: 3000, hpFou: 3000,
      support: true, grand: true, classBoard: 'full', grandBoard: 'full', grandStats: 'max',
      ...(bondCeNp50 ? { bondCeNp50: true } : { bondCe: true }),
    };
  }
  return {
    svtId: svt.id, lv: MAX_LV[svt.r] ?? 80, tdLv: svt.r >= 5 ? 1 : 5, skillLvs: [10, 10, 10], appendLvs: [0, 0, 0, 0, 0],
    atkFou: 1000, hpFou: 1000, support: true,
  };
}
