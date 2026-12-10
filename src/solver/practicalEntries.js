// 新实战计算的结果交给原来的结果区（用户 2026-12-10：“你这次算法的替换只是替换了上一次的算法而已，其他是不替换的”）。
// 羁绊榜上的每一条转成原来结果区（joint.jsx 的 Plan）认得的格式：队伍（六格、实际礼装）、魔术礼装、打法、培养、羁绊明细。
// 打法按最弱牌规则直接写成简明打法（simple-1 的显示格式，用户 2026-12-10：“新结果的打法……就是我们说的最弱两张牌能够打过，
// 那就是随便任意任意卡牌能打过呀。虽然不完全是任意卡牌能打过”）：每面固定技能、选敌、宝具；
// 宝具清场 / 任意指令卡都能补的面普通卡写“任意卡”，要挑卡的面写出要哪位从者哪种颜色的卡。不再让引擎按完整手牌另算。
// 覆盖率记 100%（用户 2026-12-10：“既然最弱卡牌都能过，那不是本身也就代表是……百分之一百吗？……比他其他情况都比他好，那肯定也是行的”）。
import { engineServant } from '../account/toplogin.js';
import { trainingChanges } from './training.js';

const pad6 = (t) => [...t, null, null, null, null, null, null].slice(0, 6);
// 培养项（training.js 的 paths）：精细降配只降这些
const TRAINED = ['lv', 'skillLvs', 'appendLvs', 'atkFou', 'hpFou', 'cardStrengthens', 'commandCodes'];

/** 每面的技能安排（verifiedBond.js 的 hintPlanOf）→ 简明打法的程序（simple-plan.jsx 读的格式） */
export function weakHandProgram(plan) {
  const program = {};
  for (const w of plan) {
    let k = w.wave + ':0';
    for (const m of w.skills) { program[k] = { skill: m }; k += 's'; }
    const chain = w.chain ?? w.nps.map((np) => ({ np }));
    // 暴击照核对时标出（用户 2026-12-10：打法里认定暴击，就是满足了设定的暴击门槛，本来就必然暴击）
    const crit = (c) => (c.critical ? { critical: true } : {});
    const cards = chain.map((c) => (c.np != null ? { np: c.np } : w.level === 'pick' ? { svt: c.svt, ...(c.type && { color: c.type }), ...crit(c) } : crit(c)));
    while (cards.length < 3) cards.push({});
    program[k] = { cards: cards.slice(0, 3), enemy: w.enemyTarget ?? 0 };
  }
  return { model: 'simple-1', program };
}

/**
 * 一条羁绊榜结果（verifiedBond.js 的 publish 给出的 win）→ 原来结果区的一条。
 * quest：送进引擎的关卡（{ id, phase, enemyHash }）。照搬核对用的出击配置原样存在 verification.request 里，
 * 重放、精细降配这些要再打一遍的地方都用它（substitutes.js 的 replayRequest），不再按账号重建。
 */
export function practicalEntry({ win, data, account, quest }) {
  const layout = win.layout;
  const front = win.team;
  const supAt = layout.slice(0, 3).findIndex((c) => c?.kind === 'support');
  // 账号现有练度：出击配置里只把培养项（等级、技能、追加技能、芙芙、单卡强化、纹章）换回账号的，
  // 宝具等级、冠位、礼装、外观照出击时（按计算基准，用户 2026-12-10）。用来列出“需要培养”的改动，
  // 也是精细降配往下降的底（降配只降培养项）。
  const currentTeam = pad6(front.map((t, i) => {
    const c = layout[i];
    if (c?.kind !== 'own') return t;
    const have = engineServant(account, c.id, data, { activeGrandIds: [] });
    if (!have) return t;
    const out = structuredClone(t);
    for (const k of TRAINED) if (have[k] !== undefined) out[k] = structuredClone(have[k]); else delete out[k];
    return out;
  }));
  const battleTeam = pad6(front.map((t) => structuredClone(t)));
  const training = trainingChanges(currentTeam, battleTeam);
  const m = win.mysticCode;
  const mysticCode = m ? { id: m.id, name: data.mysticCodes?.[m.id]?.name ?? String(m.id), level: m.level ?? 10 } : null;
  const plan = win.hintPlan ?? [];
  return {
    key: [win.ids.join('/'), m?.id ?? 0, layout.slice(0, 3).map((c) => c?.ces?.[0] ?? '-').join(',')].join('|'),
    bond: win.bond, layout, support: win.support ?? null,
    supFront: supAt >= 0, supportRole: supAt >= 0 ? 'verifiedFront' : 'rearEquipmentOnly',
    supportBuild: supAt >= 0 ? structuredClone(front[supAt]) : null,
    mysticCode, currentTeam, battleTeam, scoreDetails: win.scoreDetails ?? null,
    lowestTier: training.length ? 'custom' : 'current', training,
    verification: {
      kind: 'practical', coverageModel: 'weak-hand-v1', level: win.level, plan,
      strategy: weakHandProgram(plan), coveragePercent: 100,
      // 照搬核对用的固定打法（技能、目标、宝具、指令卡、每面级别）。精细降配照搬它，过不了就算过不了，不重新找打法
      fixedPlan: win.fixedPlan ?? null,
      request: { quest, team: battleTeam, mysticCode: m ? { id: m.id, level: m.level ?? 10 } : null, options: win.options },
    },
  };
}

/** 备选榜只留显示要用的几项（找到打法的那套路线不往页面送） */
export const backupRow = (x) => ({ ids: x.ids, bond: x.bond ?? null, rank: x.rank ?? null, reason: x.reason, support: x.support ?? null });
