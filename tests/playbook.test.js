// 打法简表（src/solver/playbook.js）：用手工搭的小策略树检查归纳结果和覆盖率。
import { describe, expect, it } from 'vitest';
import { summarize } from '../src/solver/playbook.js';

// 卡号 0–14：前排第 ⌊id/5⌋ 格的第 id%5+1 张。颜色：每骑 2 A、2 B、1 Q。
const cardTypes = Object.fromEntries(Array.from({ length: 15 }, (_, id) => [id, [1, 1, 2, 2, 3][id % 5]]));
const root = (branches, extra = {}) => ({ wave: 1, totalWays: 100, cardTypes, branches, ...extra });
const card = (id) => ({ svt: Math.floor(id / 5), card: id % 5, type: cardTypes[id] });
const NP0 = { np: 0 };
const skillA = [{ svt: 1, skill: 0, target: 0 }];
const skillB = [{ svt: 2, skill: 1 }];

describe('打法简表', () => {
  it('所有手牌技能和宝具都一样：固定操作；补卡按优先顺序也能复现，覆盖率和完整查表相同', () => {
    // 宝具 + 补卡：有 2 号（0 格 B）就出 2 号，再出 3 号（0 格 B），否则出 7 号（1 格 B）
    const t = root([
      { hand: [2, 3, 5, 6, 10], ways: 40, skills: skillA, cards: [NP0, card(2), card(3)] },
      { hand: [2, 5, 7, 8, 10], ways: 30, skills: skillA, cards: [NP0, card(2), card(7)] },
      { hand: [5, 7, 8, 10, 11], ways: 20, skills: skillA, cards: [NP0, card(7), card(8)] },
    ]);
    const s = summarize(t);
    expect(s.full).toBeCloseTo(0.9);
    expect(s.waves).toHaveLength(1);
    expect(s.waves[0].fixed).toBe(true);
    expect(s.waves[0].rules).toEqual([]);
    expect(s.coverage).toBeCloseTo(0.9);
  });

  it('按手里有没有某种卡决定开不开技能：归纳出一条规则', () => {
    // 手里有 0 格的 Q 卡（4 号）就开 skillB，否则开 skillA
    const t = root([
      { hand: [0, 4, 5, 6, 10], ways: 30, skills: skillB, cards: [NP0, card(4), card(0)] },
      { hand: [1, 4, 7, 8, 12], ways: 20, skills: skillB, cards: [NP0, card(4), card(1)] },
      { hand: [0, 1, 5, 6, 10], ways: 25, skills: skillA, cards: [NP0, card(0), card(1)] },
      { hand: [1, 2, 7, 8, 11], ways: 25, skills: skillA, cards: [NP0, card(1), card(2)] },
    ]);
    const s = summarize(t);
    const w = s.waves[0];
    expect(w.fixed).toBe(false);
    expect(w.rules.length).toBe(1);
    expect(s.full).toBeCloseTo(1);
    // 两种操作都按规则选对；补卡顺序可能有个别对不上，但覆盖率只会低不会高
    expect(s.coverage).toBeLessThanOrEqual(s.full + 1e-12);
    expect(s.coverage).toBeGreaterThan(0.5);
  });

  it('多面：共享节点的到达概率合并；第二面没覆盖到的手牌拉低完整查表覆盖率', () => {
    const wave2 = { wave: 2, totalWays: 10, resetDeck: true, branches: [
      { hand: [0, 1, 2, 3, 4], ways: 6, skills: [], cards: [NP0, card(0), card(1)] },
      { hand: [5, 6, 7, 8, 9], ways: 2, skills: [], cards: [NP0, card(5), card(6)] },
    ] };
    const t = root([
      { hand: [0, 1, 5, 6, 10], ways: 50, skills: skillA, cards: [NP0, card(0), card(1)], nextId: 'w2' },
      { hand: [2, 3, 7, 8, 11], ways: 50, skills: skillA, cards: [NP0, card(2), card(3)], nextId: 'w2' },
    ], { nodes: { w2: wave2 } });
    const s = summarize(t);
    expect(s.full).toBeCloseTo(0.8); // 第二面只覆盖 8/10
    expect(s.waves.map((w) => w.wave)).toEqual([1, 2]);
    expect(s.coverage).toBeLessThanOrEqual(s.full + 1e-12);
  });

  it('换牌：开技能后重新发牌，换牌后单独成一组', () => {
    const redraw = { wave: 1, totalWays: 10, branches: [{ hand: [0, 1, 2, 3, 4], ways: 10, skills: [], cards: [NP0, card(0), card(1)] }] };
    const t = root([{ hand: [5, 6, 7, 8, 9], ways: 100, skills: [{ mc: 2 }], redraw }]);
    const s = summarize(t);
    expect(s.waves.map((w) => w.phase)).toEqual([0, 1]);
    expect(s.waves[0].actions[s.waves[0].fallback].redraw).toBe(true);
    expect(s.full).toBeCloseTo(1);
    expect(s.coverage).toBeCloseTo(1);
  });

  it('归纳不出准确规则时：覆盖率保守下降，不会超过完整查表', () => {
    // 完全相同的手牌特征却用了不同技能（等价手牌的任意选择），规则无法区分
    const t = root([
      { hand: [0, 1, 5, 6, 10], ways: 50, skills: skillA, cards: [NP0, card(0), card(1)] },
      { hand: [0, 1, 5, 6, 10], ways: 30, skills: skillB, cards: [NP0, card(0), card(1)] },
    ]);
    const s = summarize(t);
    expect(s.full).toBeCloseTo(0.8);
    expect(s.coverage).toBeCloseTo(0.5);
  });
});

describe('打法简表（真实策略）', () => {
  it('剑冠美杜莎回归用例的手牌策略（454 种手牌）：归纳成一个固定操作加补卡顺序，照简表打覆盖 100%', async () => {
    const { readFileSync } = await import('node:fs');
    const root = JSON.parse(readFileSync(new URL('./fixtures/strategy-grand-saber-medusa.json', import.meta.url), 'utf8'));
    const s = summarize(root);
    expect(s.full).toBeCloseTo(1);
    expect(s.coverage).toBeCloseTo(1);
    expect(s.waves).toHaveLength(1);
    expect(s.waves[0].fixed).toBe(true);
  });

  // 用户 2026-12-07 的截图：一技能后手牌锁成 0 号的五张，二技能给 1 号后手牌锁成 1 号的五张。
  // 两次换牌后的局面必须分成两段、各自固定，不能合成一段再用“手里有没有某张卡”区分。
  it('同一面换两次牌：分成“第 1 次换牌后”“第 2 次换牌后”，手牌固定时给出五张和整条出牌', () => {
    const lockGrand = { wave: 1, totalWays: 1, resetDeck: true, forced: true, branches: [
      { hand: [5, 6, 7, 8, 9], ways: 1, skills: [{ svt: 1, skill: 0 }, { mc: 0 }], enemyTarget: 1,
        cards: [{ np: 1 }, card(7), card(9)], nextId: 'w2' },
    ] };
    const lockSelf = { wave: 1, totalWays: 1, resetDeck: true, forced: true, branches: [
      { hand: [0, 1, 2, 3, 4], ways: 1, skills: [{ svt: 0, skill: 1, target: 1 }], redrawId: 'g' },
    ] };
    const wave2 = { wave: 2, totalWays: 10, resetDeck: true, branches: [
      { hand: [5, 6, 7, 8, 10], ways: 10, skills: [], cards: [{ np: 1 }, card(5), card(6)] },
    ] };
    const s1 = [{ svt: 0, skill: 0 }];
    const t = root([
      { hand: [0, 5, 6, 10, 11], ways: 60, skills: s1, redrawId: 's' },
      { hand: [1, 2, 7, 12, 13], ways: 40, skills: s1, redrawId: 's' },
    ], { nodes: { s: lockSelf, g: lockGrand, w2: wave2 } });
    const s = summarize(t);
    expect(s.waves.map((w) => [w.wave, w.phase])).toEqual([[1, 0], [1, 1], [1, 2], [2, 0]]);
    expect(s.waves.map((w) => w.redraws)).toEqual([2, 2, 2, 0]);
    const [start, first, second] = s.waves;
    expect(start.fixed).toBe(true);
    expect(start.hand).toBeNull();
    expect(start.actions[start.fallback].nextPhases).toEqual([1]);
    // 第 1 次换牌后：手牌固定是 0 号的五张，唯一操作是二技能给 1 号，再换牌
    expect(first.fixed).toBe(true);
    expect(first.rules).toEqual([]);
    expect(first.hand).toEqual([0, 1, 2, 3, 4]);
    expect(first.actions[first.fallback].redraw).toBe(true);
    expect(first.actions[first.fallback].nextPhases).toEqual([2]);
    // 第 2 次换牌后：手牌固定是 1 号的五张，直接给整条出牌
    expect(second.fixed).toBe(true);
    expect(second.rules).toEqual([]);
    expect(second.hand).toEqual([5, 6, 7, 8, 9]);
    expect(second.cards).toEqual([{ np: 1 }, card(7), card(9)]);
    expect(first.weight).toBeCloseTo(1);
    expect(second.weight).toBeCloseTo(1);
    expect(s.full).toBeCloseTo(1);
    expect(s.coverage).toBeCloseTo(1);
  });

  it('共享节点：不同路径换牌次数不同时取最多的（换牌总是往下跳），到达概率等所有来路都算完再往下传', () => {
    // 根 →(换牌) A →(换牌) X；根 →(换牌) X。X 算第 2 次换牌后；X 的到达概率 = 0.3 + 0.7。
    const X = { wave: 1, totalWays: 2, branches: [
      { hand: [0, 1, 5, 6, 10], ways: 1, skills: [], cards: [NP0, card(0), card(1)] },
      { hand: [2, 3, 7, 8, 11], ways: 1, skills: [], cards: [NP0, card(2), card(3)] },
    ] };
    const A = { wave: 1, totalWays: 1, branches: [
      { hand: [4, 9, 12, 13, 14], ways: 1, skills: [{ mc: 1 }], redrawId: 'x' },
    ] };
    const t = root([
      { hand: [5, 6, 7, 8, 9], ways: 30, skills: [{ mc: 2 }], redrawId: 'x' },
      { hand: [0, 1, 2, 3, 4], ways: 70, skills: skillA, redrawId: 'a' },
    ], { nodes: { x: X, a: A } });
    const s = summarize(t);
    expect(s.waves.map((w) => w.phase)).toEqual([0, 1, 2]);
    expect(s.waves[1].weight).toBeCloseTo(0.7);
    expect(s.waves[2].weight).toBeCloseTo(1);
    // 根上两种操作都换牌，各自指向下面的段落
    const nexts = Object.values(s.waves[0].actions).map((a) => a.nextPhases).sort();
    expect(nexts).toEqual([[1], [2]]);
    expect(s.waves[1].actions[s.waves[1].fallback].nextPhases).toEqual([2]);
    expect(s.full).toBeCloseTo(1);
    expect(s.coverage).toBeCloseTo(1);
  });
});
