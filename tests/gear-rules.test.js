// 魔术礼装按缺口挑选（src/solver/gearRules.js，SPEC 第 10 节 2026-12-09 用户经验）
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gearPlan, gearGate, gearAllowed, npMultiplier, chargeOf } from '../src/solver/gearRules.js';
import { mysticCodeOptions } from '../src/solver/mystic.js';

// 合成礼装：效果写成 mystic.js 的 key 格式（函数|对象|状态:[自身特性]:[对方特性]）
const card = (c) => `addStateShort|ptOne|upCommandall:[{"id":400${c}}]:[]`;
const partyCard = (c) => `addStateShort|ptAll|upCommandall:[{"id":400${c}}]:[]`;
const mc = (id, ...fx) => ({ id, effects: fx.map(([key, value, slot = 0]) => ({ key, value, slot, skill: 100 * id + slot, turn: 1 })) });
const ATK = 'addStateShort|ptOne|upAtk:[]:[]', NPD = 'addStateShort|ptOne|upNpdamage:[]:[]', CRIT = 'addStateShort|ptOne|upCriticaldamage:[]:[]';
const NP = 'gainNp|ptOne', NP_ALL = 'gainNp|ptAll', CUT = 'shortenSkill|ptOne', REFUND = 'addStateShort|ptOne|upDropnp:[]:[]';
const polar = mc(110, [ATK, 400, 1], [NPD, 200, 1]);                       // 极地服
const chaldea = mc(1, [ATK, 500, 1]);                                     // 迦勒底
const halloween = mc(190, [card(2), 300], [NPD, 200], [NP, 1000, 2]);    // 万圣节王室：红卡
const tropical = mc(120, [card(1), 300], [NPD, 200], [NP, 1000, 2]);     // 热带夏日：蓝卡
const pathfinder = mc(170, [card(3), 300], [NPD, 200], [NP, 1000, 2]);   // 迦勒底探路者：绿卡
const summer = mc(330, [card(1), 300], [CRIT, 300], [NP, 1000, 1], [NP, 1000, 2]); // 夏日街头：10%+10%
const winter = mc(410, [NP_ALL, 1000, 2]);                                // 冬日休闲：全队 10%
const atlas = mc(40, [CUT, 2, 2]);                                        // 阿特拉斯：减冷却 2
const fragment = mc(100, [NPD, 500], [REFUND, 500, 2]);                   // 2004 碎片：NP 获得 50%
const clan = mc(460, [partyCard(1), 200], [partyCard(2), 200], [partyCard(3), 200], ['addStateShort|ptOne|upCommandall:[{"id":4004}]:[]', 1000, 1], [NP, 1000, 2]);
const codes = [polar, chaldea, halloween, tropical, pathfinder, summer, winter, atlas, fragment, clan];
// 三人：0 号是宝具手；1 号有一个 30% 的单体充能技能，冷却 5
const team = (color = 2) => [
  { matchup: [[{ color }], [{ color }], [{ color }]] },
  { effects: [{ skill: 1, type: 'gainNp', target: 'ptOne', v: 3000 }], timing: [{ cd: 5 }] },
  {},
];
const ids = (plan) => plan.ranked.map((m) => m.id);

describe('缺 NP', () => {
  it('缺 10% 以内：充能 10% 里本卡色宝具伤害最高的那件排第一（红万圣节、蓝热带夏日、绿探路者）', () => {
    for (const [color, first] of [[2, 190], [1, 120], [3, 170]]) {
      const plan = gearPlan(codes, team(color), { reason: 'np', actor: 0, wave: 2, gap: 800 });
      expect(plan.kind).toBe('np');
      expect(plan.blocked).toBe(false);
      expect(ids(plan)[0]).toBe(first);
      // 没有充能的纯伤害礼装补不上 NP
      expect(plan.feasible.has(110)).toBe(false);
      expect(plan.feasible.has(1)).toBe(false);
    }
  });
  it('缺 10–20%：只有能给一人 20% 的夏日街头直接补得上', () => {
    const plan = gearPlan(codes, team(), { reason: 'np', actor: 0, wave: 2, gap: 1500, cooldowns: [[0, 0, 0], [4, 0, 0], [0, 0, 0]] });
    expect(ids(plan)[0]).toBe(330);
    expect(chargeOf(summer)).toBe(20);
    expect(plan.feasible.has(190)).toBe(false);
  });
  it('缺很多（50%），冷却也不够让充能技能多开：任何礼装都补不上，这套打法不试换礼装', () => {
    const plan = gearPlan(codes, team(), { reason: 'np', actor: 0, wave: 3, gap: 5000, cooldowns: [[0, 0, 0], [4, 0, 0], [0, 0, 0]] });
    expect(plan.blocked).toBe(true);
    expect(plan.feasible.size).toBe(0);
  });
  it('缺 25%：直接充能补不上，但减冷却能让队友 30% 的充能技能多开一次（剩余冷却 2）', () => {
    const plan = gearPlan(codes, team(), { reason: 'np', actor: 0, wave: 3, gap: 2500, cooldowns: [[0, 0, 0], [2, 0, 0], [0, 0, 0]] });
    expect(plan.blocked).toBe(false);
    expect(ids(plan)[0]).toBe(40);
    // 缺 25% 仍在回收能补的范围（30% 以内），2004 碎片也保留
    expect(plan.feasible.has(100)).toBe(true);
  });
  it('原礼装在这一面给他的充能要先扣回来', () => {
    const row = { reason: 'np', actor: 0, wave: 2, gap: 800, masters: [{ mc: 2, target: 0, wave: 2 }] };
    // 原来穿着万圣节王室并把 10% 给了他，换成别的礼装就少了这 10%：实际缺 18%
    const plan = gearPlan(codes, team(), row, halloween);
    expect(plan.def.gap).toBeCloseTo(18);
    expect(ids(plan)[0]).toBe(330);
  });
});

describe('缺伤害', () => {
  // 常见情况：辅助叠了卡色 50%，攻击和威力各 30%
  const hit = { enemy: 0, actor: 0, np: true, damage: 100, atk: 1300, card: 1500, power: 1300, color: 2 };
  it('卡色括号是空的、攻击已叠 50% 时，公式选红卡加成更多的礼装（用户说“九成以上是极地服、但不绝对”的那一成）', () => {
    const plan = gearPlan(codes, team(), { reason: 'attack', actor: 0, wave: 3, remainingHp: [20], hits: [{ ...hit, atk: 1500, card: 1000, power: 1000 }], masters: [] });
    expect(ids(plan)[0]).toBe(190);
    expect(plan.feasible.has(110)).toBe(true);
  });
  it('只缺一点伤害：极地服排第一；没有加伤的礼装补不上', () => {
    const plan = gearPlan(codes, team(), { reason: 'attack', actor: 0, wave: 3, remainingHp: [20], hits: [hit], masters: [] });
    expect(plan.kind).toBe('attack');
    expect(ids(plan)[0]).toBe(110);
    expect(plan.feasible.has(330)).toBe(false); // 蓝卡加成对红卡宝具没用，暴伤对宝具没用
    expect(plan.feasible.has(410)).toBe(false);
  });
  it('差很多（要 5 倍伤害），冷却也不够让增伤技能多开：这套打法不试换礼装', () => {
    const plan = gearPlan(codes, team(), { reason: 'attack', actor: 0, wave: 3, remainingHp: [400], hits: [hit], masters: [], cooldowns: [[0, 0, 0], [4, 0, 0], [0, 0, 0]] });
    expect(plan.blocked).toBe(true);
  });
  it('没有逐击数据（旧引擎）时不判断补不补得上，只按宝具伤害倍数排', () => {
    const plan = gearPlan(codes, team(), { reason: 'attack', actor: 0, wave: 3, remainingHp: [400] });
    expect(plan.blocked).toBe(false);
    expect(ids(plan)[0]).toBe(110);
  });
});

describe('按打法记录：换了打法、缺口变了要重新判断', () => {
  it('分工 A 缺 NP 太多 → 不试换礼装；同一分工换了打法后只缺一点伤害 → 重新允许极地服', () => {
    const family = {}, actors = [0, 0, 0];
    const tryPolar = { job: { waveActors: actors, combo: { mc: polar } } };
    const other = { job: { waveActors: [1, 1, 0], combo: { mc: polar } } };
    gearGate(family, actors, gearPlan(codes, team(), { reason: 'np', actor: 0, wave: 3, gap: 5000, cooldowns: [[0, 0, 0], [4, 0, 0], [0, 0, 0]] }));
    expect(gearAllowed(family, tryPolar)).toBe(false);
    expect(gearAllowed(family, other)).toBe(true); // 别的分工不受影响
    const hit = { enemy: 0, actor: 0, np: true, damage: 100, atk: 1500, card: 1000, power: 1000, color: 2 };
    gearGate(family, actors, gearPlan(codes, team(), { reason: 'attack', actor: 0, wave: 3, remainingHp: [20], hits: [hit], masters: [] }));
    expect(gearAllowed(family, tryPolar)).toBe(true);
  });
});

describe('礼装数据的两个错误', () => {
  it('EX 卡加成（特性 4004）对宝具不算：460 只剩全队三色各 20%', () => {
    expect(npMultiplier(clan, 2)).toBeCloseTo(1600 / 1400);
  });
  it('默认进攻分：同一技能的多色全队卡加成只算一次，EX 卡加成、换牌不算', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kitsuna-mc-'));
    const fn = (funcId, funcType, funcTargetType, buffs = []) => ({ funcId, funcType, funcTargetType, buffs });
    const buff = (type, ...ck) => ({ type, ckSelfIndv: ck.map((id) => ({ id })) });
    fs.writeFileSync(path.join(dir, 'mysticCodes.json'), JSON.stringify([
      { id: 460, name: 'clan', skills: [{ id: 1 }, { id: 2 }, { id: 3 }] },
      { id: 30, name: 'mage', skills: [{ id: 4 }, { id: 5 }] },
    ]));
    fs.writeFileSync(path.join(dir, 'baseSkills.json'), JSON.stringify([
      { id: 1, coolDown: [16], functions: [11, 12, 13].map((funcId) => ({ funcId, svals: [{ Value: 200, Turn: 1 }] })) },
      { id: 2, coolDown: [7], functions: [{ funcId: 14, svals: [{ Value: 1000, Turn: 1 }] }] },
      { id: 3, coolDown: [10], functions: [{ funcId: 15, svals: [{ Value: 1000 }] }] },
      { id: 4, coolDown: [15], functions: [{ funcId: 15, svals: [{ Value: 2000 }] }] },
      { id: 5, coolDown: [15], functions: [{ funcId: 16, svals: [{ Value: 1 }] }] },
    ]));
    fs.writeFileSync(path.join(dir, 'baseFunctions.json'), JSON.stringify([
      fn(11, 'addStateShort', 'ptAll', [buff('upCommandall', 4001)]),
      fn(12, 'addStateShort', 'ptAll', [buff('upCommandall', 4002)]),
      fn(13, 'addStateShort', 'ptAll', [buff('upCommandall', 4003)]),
      fn(14, 'addStateShort', 'ptOne', [buff('upCommandall', 4004)]),
      fn(15, 'gainNp', 'ptOne'),
      fn(16, 'cardReset', 'self'),
    ]));
    const r = mysticCodeOptions(dir, { 460: 1, 30: 1 });
    const by = new Map(r.all.map((m) => [m.id, m]));
    expect(by.get(460).score).toBe(200 + 100); // 三色各 20% 只算一次，加充能 10%；EX 100% 不算
    expect(by.get(460).effects.some((e) => e.key.includes('4004'))).toBe(false);
    expect(by.get(30).effects.some((e) => e.key.startsWith('cardReset'))).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
