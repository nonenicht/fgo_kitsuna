// 魔术礼装：去掉被别的魔术礼装完全盖过的，剩下的按进攻价值排序（Node 用，读 Chaldea 的数据目录）。
// “盖过”：A 的每个效果（同种函数、同目标、同状态、同条件），B 都有，而且数值、回合、次数都不比 A 小。
// 这和单队验证器的假设一样：效果更多、更强不会让战斗更差。换人技能不会用，对清面没有影响的效果（见 IRRELEVANT_*）也不算。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function loadJson(dir, name) {
  return JSON.parse(readFileSync(join(dir, name), 'utf8'));
}

const OFFENSE = new Set(['upAtk', 'upNpdamage', 'upCommandall', 'upCommandatk', 'upDamage', 'upCriticaldamage']);
// 不模拟敌方行动（v7），这些效果对“能不能清掉”没有影响，比较时不算：回复、防御、回避、无敌、嘲讽、毅力、解除弱化、
// 弱化耐性、对敌人的行动不能（敌人不行动）。换牌、减敌充能、即死也不算（SPEC 第 10 节 2026-12-09：不考虑随机洗牌和敌方行动）。
const IRRELEVANT_FUNCS = new Set(['gainHp', 'gainHpPer', 'subState', 'replaceMember', 'cardReset', 'delayNpturn']);
const IRRELEVANT_BUFFS = new Set(['upDefence', 'avoidance', 'invincible', 'upHate', 'guts', 'gutsRatio',
  'upTolerance', 'avoidState', 'regainHp', 'upGainHp', 'donotAct', 'donotActCommandtype', 'upTolerancesubstate',
  'upToleranceSubstate', 'reduceHp', 'upMaxhp', 'downCriticalRateDamageTaken', 'downCriticalStarDamageTaken',
  'upNonresistInstantdeath']);
// 只对 Extra Attack（特性 4004）的卡加成。实用搜索只打宝具和补位卡，不算（曾被误当成所有卡色）。
const exOnly = (b) => /^upCommand/.test(b.type) && (b.ckSelfIndv ?? []).some((t) => t.id === 4004);

/**
 * @param {string} dataDir Chaldea 的 dist 目录
 * @param {object} owned { 魔术礼装id: 等级 }（账号里的）
 * @returns 按启发式排序的全部可用衣服 all，以及原来的分组 kept、dominated
 */
export function mysticCodeOptions(dataDir, owned, tables = combatTables(dataDir)) {
  const {mcs, BS, BF} = tables;
  const list = [];
  for (const mc of mcs) {
    const level = owned[mc.id];
    if (!level) continue;
    const effects = [];
    for (const sk of mc.skills) {
      const base = BS.get(sk.id) ?? sk;
      for (const f0 of base.functions ?? []) {
        const f = { ...(BF.get(f0.funcId) ?? {}), ...f0 };
        if (IRRELEVANT_FUNCS.has(f.funcType)) continue;
        if ((f.buffs ?? []).length && f.buffs.every((b) => IRRELEVANT_BUFFS.has(b.type) || exOnly(b))) continue;
        // Atlas 省略与第一级相同的字段。空对象也必须继承基础值。
        const sv = {...f.svals?.[0],...f.svals?.[Math.min(level, f.svals.length)-1]};
        const buffs = (f.buffs ?? []).map((b) => `${b.type}:${JSON.stringify(b.ckSelfIndv ?? [])}:${JSON.stringify(b.ckOpIndv ?? [])}`).join('+');
        effects.push({
          key: `${f.funcType}|${f.funcTargetType}|${buffs}|${JSON.stringify((f.functvals ?? []).map((t) => t.id))}`,
          skill:sk.id, slot:mc.skills.indexOf(sk), only:sv.Value2??0, cd:base.coolDown?.[level-1]??99, value: sv.Value ?? 0,
          turn: sv.Turn ?? 0,
          count: sv.Count ?? 0,
          offense: (f.buffs ?? []).some((b) => OFFENSE.has(b.type)) || f.funcType === 'gainNp',
        });
      }
    }
    // 进攻价值：己方的增伤（单位 0.1%）和充能（单位 0.01%，换算成 0.1%）。
    // 同一技能对几种卡色各加一次时只算一次：一张宝具卡只吃得到其中一种（以前三色各 20% 被算成 60%）。
    const best = new Map();
    for (const e of effects) {
      const [fn, tgt, buffs = ''] = e.key.split('|');
      if (!e.offense || !/pt|self/.test(tgt)) continue;
      const k = e.slot + '|' + (buffs.split(':')[0] || fn) + '|' + tgt;
      best.set(k, Math.max(best.get(k) ?? 0, fn === 'gainNp' ? e.value / 10 : e.value));
    }
    const score = [...best.values()].reduce((a, v) => a + v, 0);
    list.push({ id: mc.id, level, name: mc.name, score, effects });
  }
  const atLeast = (a, b) => (a === -1 || (b !== -1 && a >= b)); // -1 表示无限
  const covers = (b, a) =>
    a.effects.every((ea) => b.effects.some((eb) => eb.key === ea.key && eb.value >= ea.value && atLeast(eb.turn, ea.turn) && atLeast(eb.count, ea.count)));
  const kept = [];
  const dominated = [];
  for (const a of list) {
    const by = list.find((b) => b !== a && covers(b, a) && (!covers(a, b) || b.id < a.id));
    if (by) dominated.push({ id: a.id, name: a.name, by: by.id });
    else kept.push(a);
  }
  kept.sort((x, y) => y.score - x.score || x.id - y.id);
  // 效果覆盖只用于排序。解除弱化、独立技能目标等差异可能影响可行性。
  const byId = new Map(list.map(m => [m.id,m]));
  return { kept, dominated, all:[...kept,...dominated.map(m => byId.get(m.id))] };
}

// 一次手动核验只读一份。原名单、自选名单和技能提示共用，结束后随请求释放。
export function combatTables(dir) {
  return {
    mcs: loadJson(dir, 'mysticCodes.json'),
    BS: new Map(loadJson(dir, 'baseSkills.json').map(x => [x.id, x])),
    BF: new Map(loadJson(dir, 'baseFunctions.json').map(x => [x.funcId, x])),
  };
}
