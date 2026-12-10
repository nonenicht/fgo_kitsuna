// 候选的档位（SPEC 第 10 节 2026-12-10）
import { it, expect } from 'vitest';
import { candidateTier, PURE_SUPPORTS } from '../src/solver/pureSupports.js';

it('档位：五星宝具 3 以上和点名的纯辅助是第一档，其余五星第二档，四星及以下第三档', () => {
  expect(candidateTier({ id: 1, rarity: 5, tdLv: 3 })).toBe(0);
  expect(candidateTier({ id: 1, rarity: 5, tdLv: 2 })).toBe(1);
  expect(candidateTier({ id: 1, rarity: 4, tdLv: 5 })).toBe(2);
  // 纯辅助不看宝具数：梅林宝具 1 也是第一档
  expect(candidateTier({ id: 500800, rarity: 5, tdLv: 1 })).toBe(0);
  // 斯卡哈·斯卡蒂术阶和裁阶都算
  expect(PURE_SUPPORTS).toContain(503900);
  expect(PURE_SUPPORTS).toContain(901400);
  expect(PURE_SUPPORTS).toHaveLength(10);
});
