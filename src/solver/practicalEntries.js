// 榜单和降配共用引擎输出的选敌、宝具位置和挑牌条件。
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
    const cards = chain.map((c) => (c.np != null ? { np: c.np, ...(c.color!=null && {color:c.color}), ...(c.td!=null && {td:c.td}) } : w.level === 'pick' && !w.choices && !w.pickRule ? { svt: c.svt, ...(c.type && { color: c.type }), ...crit(c) } : (w.critAll === false ? {} : crit(c))));
    while (cards.length < 3) cards.push({});
    program[k] = { cards: cards.slice(0, 3), enemy: w.enemyTarget ?? 0, ...(w.skillTarget!=null&&{skillTarget:w.skillTarget}), ...(w.choices&&{choices:w.choices}), ...(w.pickRule&&{pickRule:w.pickRule}) };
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
  // 前排三格的礼装是不是编队里锁定的（verifiedBond.js 的 ceLock）。旧结果没有这一项，都当锁定（不动礼装，和以前一样）
  const ceLocked = Array.isArray(win.ceLocked) ? win.ceLocked.slice(0, 3) : [true, true, true];
  // 账号现有练度：出击配置里只把培养项（等级、技能、追加技能、芙芙、单卡强化、纹章）换回账号的，
  // 宝具等级、冠位、外观照出击时（按计算基准，用户 2026-12-10）。用来列出“需要培养”的改动，
  // 也是精细降配往下降的底（降配只降培养项）。
  // 没锁定的己方礼装：出击时可能按能升到的最高等级算（ceStats.js 的 ceUseLevel），这里换回账号里那张的等级，
  // 没升到的就进培养清单（用户 2026-12-11）。账号里没有这位从者时，从者照出击时，礼装照样比。锁定的礼装不动。
  const currentTeam = pad6(front.map((t, i) => {
    const c = layout[i];
    if (c?.kind !== 'own') return t;
    const have = engineServant(account, c.id, data, { activeGrandIds: [] });
    const out = structuredClone(t);
    if (have) for (const k of TRAINED) if (have[k] !== undefined) out[k] = structuredClone(have[k]); else delete out[k];
    if(win.manualDraft&&t.skillLvs?.includes(0)&&out.skillLvs)
      out.skillLvs=out.skillLvs.map((v,j)=>t.skillLvs[j]===0?0:v);
    const copy = c.ceBuilds?.[0];
    if (ceLocked[i] === false && copy && !copy.locked && out.ce?.id === copy.id && Number.isInteger(copy.lv)) out.ce = { ...out.ce, lv: copy.lv };
    return out;
  }));
  const battleTeam = pad6(front.map((t) => structuredClone(t)));
  const ceName = (id) => { const x = data.ces?.find((e) => e.id === id); return x ? x.cn || x.jp : '#' + id; };
  const training = trainingChanges(currentTeam, battleTeam, { ceName, onlyUp:win.manualDraft });
  const m = win.mysticCode;
  const mysticCode = m ? { id: m.id, name: data.mysticCodes?.[m.id]?.name ?? String(m.id), level: m.level ?? 10 } : null;
  const plan = win.hintPlan ?? [];
  return {
    key: [win.ids.join('/'), m?.id ?? 0, layout.slice(0, 3).map((c) => c?.ces?.[0] ?? '-').join(','),
      front.map((m,i)=>m?.battleForm??layout[i]?.battleForm??m?.limitCount??'-').join(','),JSON.stringify(plan),
      ...(win.manualDraft?[JSON.stringify(front.map(m=>[m.lv,m.tdLv,m.limitCount,m.skillLvs,m.appendLvs,m.atkFou,m.cardStrengthens,m.ce]))]:[])].join('|'),
    ...(win.manualExceptions?.length&&{manualExceptions:[...win.manualExceptions]}),
    // score：排名用的分数（特定从者模式下不一定等于 bond）。手动核验通过后，页面按它和榜上的比（用户 2026-12-11）
    bond: win.bond, ...(Number.isFinite(win.score) && { score: win.score }), layout, support: win.support ?? null,
    supFront: supAt >= 0, supportRole: supAt >= 0 ? 'verifiedFront' : 'rearEquipmentOnly',
    supportBuild: supAt >= 0 ? structuredClone(front[supAt]) : null,
    // 助战礼装满不满破（编队锁了没满破的助战礼装时为 false），后排可换成、前排礼装攻击力按它重算羁绊
    ...(win.supportMlb && { supportMlb: win.supportMlb.slice() }),
    ceLocked,placement:win.placement,manualPlacement:win.manualPlacement,
    mysticCode, refineCodes:win.refineCodes, currentTeam, battleTeam, scoreDetails: win.scoreDetails ?? null,
    lowestTier: training.length ? 'custom' : 'current', training,
    verification: {
      kind: 'practical', coverageModel: win.coverageModel ?? 'weak-hand-v1', level: win.level, plan,
      strategy: weakHandProgram(plan), coveragePercent: win.coverageModel === 'cards-v2' ? 100 : null,
      // 照搬核对用的固定打法（技能、目标、宝具、指令卡、每面级别）。精细降配照搬它，过不了就算过不了，不重新找打法
      fixedPlan: win.fixedPlan ?? null,
      request: { quest, team: battleTeam, mysticCode: m ? { id: m.id, level: m.level ?? 10 } : null, options: win.options },
    },
  };
}

/**
 * 备选榜给页面的一条。kind（verifiedBond.js 的 rankBoard）：below 打得过、排不进榜；layoutsFailed 基准队伍找到打法、
 * 实际编成没过；unsupported 这类编成不核对实际编成。jobs / left / tried：实际编成有几种、几种没有确定结论、这次核对了几种。
 * 只有 layoutsFailed 带路线（route）和已有确定结论的实际编成指纹（done），手动核验时原样送回（用户 2026-12-11）。
 * 失败提示嵌入 route，随已有的手动核验请求传递。旧记录没有提示时仍按原路径核验。
 * 别的不带路线，免得每次刷新榜单都送一大包。
 */
/**
 * 参考打法给页面的一行（practicalRun.js 的 referenceFloor，SPEC 第 10 节 2026-12-11）：三人在组队里的编号、羁绊、
 * 排名分数、六格编成（和羁绊榜的 layout 一样）、助战是谁、说明。没验证过，不带打法。
 */
export const referenceRow = (x) => (x ? { ids: x.ids, bond: x.bond, ...(Number.isFinite(x.score) && { score: x.score }),
  layout: x.layout, support: x.support ?? null, note: x.note ?? '' } : null);

export const backupRow = (x) => ({ ids: x.ids, ...(x.placement&&{placement:x.placement}), ...(x.opening&&{opening:x.opening}), ...(x.formChoice && {formChoice:x.formChoice}), bond: x.bond ?? null, rank: x.rank ?? null, reason: x.reason, support: x.support ?? null,
  kind: x.kind ?? null, ...(x.position && {position:x.position}), ...(Number.isFinite(x.score) && { score: x.score }), mysticCode: x.mysticCode ?? null, scope: x.scope ?? null,
  ...(x.preview?.length && { preview:x.preview }), ...(x.jobs != null && { jobs: x.jobs }), ...(x.left != null && { left: x.left }), ...(x.tried != null && { tried: x.tried }),
  ...(x.kind === 'layoutsFailed' && { route: x.failHint&&x.route ? {...x.route,failHint:x.failHint} : x.route, done: x.done ?? [] }) });
