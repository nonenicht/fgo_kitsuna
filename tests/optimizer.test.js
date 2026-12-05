import { describe, it, expect } from 'vitest';
import { optimize } from '../src/core/optimizer.js';
import { bondOf, evaluateLayout } from '../src/core/bond.js';
import { bruteForce } from './brute.js';
import { randomInstance } from './gen.js';

describe('结算公式', () => {
  it('两次取整的顺序', () => {
    // 2636 × 1.2 = 3163.2 → 3163；3163 × 1.30 = 4111.9 → 4111；+50
    expect(bondOf(2636, 200, 300, 50)).toBe(4161);
    expect(bondOf(3164, 0, 0, 0)).toBe(3164);
    expect(bondOf(3164, 240, 250, 0)).toBe(Math.floor(Math.floor(3164 * 1.24) * 1.25));
  });
});

describe('优化器与暴力穷举对拍', () => {
  for (let seed = 1; seed <= Number(process.env.SEEDS ?? 300); seed++) {
    it(`随机用例 #${seed}`, () => {
      const inp = randomInstance(seed);
      const bf = bruteForce(inp);
      const res = optimize(inp);
      if (bf.best === -Infinity) {
        expect(res.results.length).toBe(0);
        return;
      }
      expect(res.results.length).toBeGreaterThan(0);
      expect(res.results[0].score).toBe(bf.best);
      // 每套方案都要能被独立求值器复算出同样的分数，且合法
      let prev = Infinity;
      for (const r of res.results) {
        const ev = evaluateLayout(inp, r.layout);
        expect(ev.problems).toEqual([]);
        expect(ev.value).toBe(r.score);
        expect(r.score).toBeLessThanOrEqual(prev);
        prev = r.score;
        // 列出的每骑等价从者换上去，分数必须完全不变（cost 超限不算问题，界面会拦）
        r.layout.cells.forEach((c, i) => {
          for (const id of r.alts[i]?.svtAlts ?? []) {
            const cells = r.layout.cells.slice();
            cells[i] = { ...c, id, form: r.alts[i].altForms[id] ?? 0 };
            const ev2 = evaluateLayout(inp, { cells });
            expect(ev2.problems.filter((p) => !p.startsWith('cost '))).toEqual([]);
            expect(ev2.value).toBe(r.score);
          }
        });
      }
    });
  }
});
