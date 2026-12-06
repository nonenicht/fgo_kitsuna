import { afterAll, describe, it, expect } from 'vitest';
import { optimize } from '../src/core/optimizer.js';
import { bondOf, evaluateLayout } from '../src/core/bond.js';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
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

it('同 Cost 的封顶从者不能互相删光，换候选顺序也要保留梦火加成', () => {
  const pool = [2, 3, 4, 5, 6, 7];
  const servants = Object.fromEntries([1, ...pool].map(id => [id, {
    id, cost: 4, b15: id === 1 ? 0 : 1, forms: [{ t: [id] }],
  }]));
  // 登记不同的礼装条件，使六骑分属不同原子组。本次不装备礼装。
  const ceEff = Object.fromEntries(pool.map(id => [id, { kind: 'pct', v: 100, to: 'pt', cond: [[id]] }]));
  const inp = { base: 1000, mode: 'team', topN: 1, costLimit: 20, grandQuest: false,
    servants, pool, forced: [1], cells: Array(6).fill(null), ceCost: {}, ceEff, supEff: {}, ownAuto: [], supAuto: [] };
  const best = bruteForce(inp).best;
  expect(best).toBe(2480);
  for (const order of [pool, [...pool].reverse()]) {
    const r = optimize({ ...inp, pool: order }).results[0];
    expect(r.score).toBe(best);
    expect(evaluateLayout(inp, r.layout).problems).toEqual([]);
  }
});

describe('优化器与暴力穷举对拍', () => {
  // 大用例的同步穷举可能超过一分钟。单独线程让测试进程能持续处理超时和进度消息。
  let worker;
  afterAll(async () => { await worker?.terminate(); });
  for (let seed = 1; seed <= Number(process.env.SEEDS ?? 300); seed++) {
    it(`随机用例 #${seed}`, async () => {
      const inp = randomInstance(seed);
      worker ??= new Worker(new URL('./brute-worker.mjs', import.meta.url));
      const reply = once(worker, 'message');
      worker.postMessage(inp);
      const [bf] = await reply;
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
    }, 180000);
  }
});
