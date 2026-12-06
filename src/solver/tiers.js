// 培养档（需求 v7 第 7 节）。各档累积开放；只提高，不降低已有的强化；宝具等级永远不自动提高。
// 第一版按各档的“常规值”验证（v7 11.1：只验证常规值时结果标“基础预设通过”），不做档内逐项降配。
//
//   current  当前配置：账号里的实际练度
//   t1       T1 基础：90 级（允许 100 级以内圣杯），主动技能全 10，银芙芙 1000，前三个 Append 满级
//   t1x      T1 额外：再加第四、第五个 Append 满级，100 级
//   high     高投入：金芙芙 2000，120 级，每张指令卡 ATK +500
// 纹章（v7 允许自由配置）第一版不动。礼装等级不在这里处理。

export const TIERS = ['current', 't1', 't1x', 'high'];
export const TIER_NAMES = { current: '当前配置', t1: 'T1 基础', t1x: 'T1 额外', high: '高投入' };

const up = (cur, v) => Math.max(cur ?? 0, v);

/**
 * 把一骑己方从者的出击设定（engineServant 的结果）提高到某一档。返回 { sv, changes }，changes 是给用户看的培养差额。
 */
export function applyTier(sv, tier) {
  const t = TIERS.indexOf(tier);
  if (t <= 0) return { sv, changes: [] };
  const out = { ...sv, skillLvs: [...sv.skillLvs], appendLvs: [...sv.appendLvs], cardStrengthens: [...(sv.cardStrengthens ?? [0, 0, 0, 0, 0])] };
  const changes = [];
  const lv = t >= 3 ? 120 : t >= 2 ? 100 : 90;
  if (out.lv < lv) {
    changes.push(`等级 ${out.lv}→${lv}`);
    out.lv = lv;
  }
  const skills = out.skillLvs.map((l) => up(l, 10));
  if (skills.some((l, i) => l !== out.skillLvs[i])) changes.push(`技能 ${out.skillLvs.join('/')}→${skills.join('/')}`);
  out.skillLvs = skills;
  const fou = t >= 3 ? 2000 : 1000;
  if ((out.atkFou ?? 0) < fou || (out.hpFou ?? 0) < fou) {
    changes.push(`芙芙 ${out.atkFou ?? 0}/${out.hpFou ?? 0}→${up(out.atkFou, fou)}/${up(out.hpFou, fou)}`);
    out.atkFou = up(out.atkFou, fou);
    out.hpFou = up(out.hpFou, fou);
  }
  const appendCount = t >= 2 ? 5 : 3;
  const appends = out.appendLvs.map((l, i) => (i < appendCount ? up(l, 10) : l));
  if (appends.some((l, i) => l !== out.appendLvs[i])) changes.push(`Append ${out.appendLvs.join('/')}→${appends.join('/')}`);
  out.appendLvs = appends;
  if (t >= 3) {
    const cards = out.cardStrengthens.map((v) => up(v, 500));
    if (cards.some((v, i) => v !== out.cardStrengthens[i])) changes.push(`指令卡 ATK ${out.cardStrengthens.join('/')}→${cards.join('/')}`);
    out.cardStrengthens = cards;
  }
  return { sv: out, changes };
}

// 助战的默认练度（2026-12-06 用户选定：普通满级、冠位满配）
const MAX_LV = { 0: 65, 1: 60, 2: 65, 3: 70, 4: 80, 5: 90 };

/** 助战的出击设定。grand：冠位战里的冠位助战（120 级、宝具 5、技能盘全开、Append 全满、芙芙 2000） */
export function supportServant(svt, { grand = false, bondCeNp50 = false } = {}) {
  if (grand) {
    return {
      svtId: svt.id, lv: 120, tdLv: 5, skillLvs: [10, 10, 10], appendLvs: [10, 10, 10, 10, 10], atkFou: 2000, hpFou: 2000,
      support: true, grand: true, classBoard: 'full', grandBoard: 'full', grandStats: 'max',
      ...(bondCeNp50 ? { bondCeNp50: true } : { bondCe: true }),
    };
  }
  return {
    svtId: svt.id, lv: MAX_LV[svt.r] ?? 80, tdLv: svt.r >= 5 ? 1 : 5, skillLvs: [10, 10, 10], appendLvs: [0, 0, 0, 0, 0],
    atkFou: 1000, hpFou: 1000, support: true,
  };
}
