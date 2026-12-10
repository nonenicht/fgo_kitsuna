// 新实战计算的结果交给原来的结果区（SPEC 第 10 节 2026-12-10）
import { describe, it, expect } from 'vitest';
import { weakHandProgram } from '../src/solver/practicalEntries.js';
import { hintPlanOf } from '../src/solver/verifiedBond.js';
import { replayRequest } from '../src/solver/substitutes.js';

// 一条路线：三人 [11, 22, 33]，第 1 面 22 号开技能、22 号宝具 + 两张普通卡（任意）；第 2 面 11 号宝具清场；第 3 面要挑卡
const route = {
  turns: [
    { proofSkills: [{ svt: 1, skill: 2 }, { mc: 2, target: 1 }], skills: [{ svt: 1, skill: 2, target: 1 }, { mc: 2, target: 1 }],
      attack: { target: 1, cards: [{ svt: 1, np: true }, { svt: 0, card: 1 }, { svt: 0, card: 0 }] } },
    { proofSkills: [], skills: [], attack: { target: 2, cards: [{ svt: 0, np: true }] } },
    { proofSkills: [{ svt: 2, skill: 0 }], skills: [{ svt: 2, skill: 0, target: 1 }],
      attack: { target: 0, cards: [{ svt: 0, card: 3, critical: true }, { svt: 2, np: true }, { svt: 1, card: 2 }] } },
  ],
  waves: [
    { level: 'any', cards: [{ svt: 0, card: 1, type: 1 }, { svt: 0, card: 0, type: 3 }] },
    { level: 'np', cards: [] },
    { level: 'pick', cards: [{ svt: 0, card: 3, type: 2 }, { svt: 1, card: 2, type: 1 }] },
  ],
};

describe('每面的技能安排（hintPlanOf）', () => {
  it('站位按编成顺序换算；技能只留必要目标；带上每面级别和出卡顺序', () => {
    const plan = hintPlanOf(route, [11, 22, 33], [22, 33, 11]);
    expect(plan[0]).toMatchObject({ wave: 1, skills: [{ svt: 0, skill: 2 }, { mc: 2, target: 0 }], nps: [0], enemyTarget: 1, level: 'any' });
    expect(plan[0].skills[0].target).toBeUndefined();
    expect(plan[2].chain).toEqual([{ svt: 2, card: 3, type: 2, critical: true }, { np: 1 }, { svt: 0, card: 2, type: 1 }]);
  });
});

describe('按最弱牌规则写成简明打法（weakHandProgram）', () => {
  const p = weakHandProgram(hintPlanOf(route, [11, 22, 33], [11, 22, 33])).program;
  it('技能按顺序串起来，最后是出卡和选敌', () => {
    expect(p['1:0']).toEqual({ skill: { svt: 1, skill: 2 } });
    expect(p['1:0s']).toEqual({ skill: { mc: 2, target: 1 } });
    expect(p['1:0ss']).toEqual({ cards: [{ np: 1 }, {}, {}], enemy: 1 });
  });
  it('宝具清场的面：宝具之外补成任意卡', () => {
    expect(p['2:0']).toEqual({ cards: [{ np: 0 }, {}, {}], enemy: 2 });
  });
  it('要挑卡的面：写出要哪位从者哪种颜色的卡，顺序照核对时的出卡', () => {
    expect(p['3:0s']).toEqual({ cards: [{ svt: 0, color: 2, critical: true }, { np: 2 }, { svt: 1, color: 1 }], enemy: 0 });
  });
});

describe('重放用照搬核对时存下的出击配置（replayRequest）', () => {
  const entry = { layout: [], verification: { kind: 'practical', request: { quest: { id: 1, phase: 3 }, team: [{ svtId: 11 }, null, null, null, null, null],
    mysticCode: { id: 40, level: 10 }, options: { coverage: 100, probability: 80 } } } };
  it('只要出击配置时直接给，打开手牌模型', () => {
    const r = replayRequest({ entry, quest: { id: 1 }, data: { quests: [] }, account: {}, baseOnly: true });
    expect(r).toEqual({ quest: { id: 1, phase: 3 }, team: [{ svtId: 11 }, null, null, null, null, null], mysticCode: { id: 40, level: 10 },
      options: { coverage: 100, probability: 80, hands: true } });
  });
  it('按全部发牌的手牌重放不适用，直接说明', () => {
    expect(() => replayRequest({ entry, quest: { id: 1 }, data: { quests: [] }, account: {} })).toThrow('最弱牌规则');
  });
});
