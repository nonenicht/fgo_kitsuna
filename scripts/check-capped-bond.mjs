// 使用本机已生成的公开 JP 数据。无需账号、网络或战斗引擎。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_SETTINGS, buildInput } from '../src/core/input.js';
import { evaluateLayout } from '../src/core/bond.js';
import { optimize } from '../src/core/optimizer.js';
import { bruteForce } from '../tests/brute.js';

const data = JSON.parse(readFileSync(new URL('../public/data/data.json', import.meta.url), 'utf8'));
const capped = [100100, 200200, 300400, 400300, 501900, 600500];
for (const lunch of [false, true]) {
  const { inp, bond } = buildInput(data, {
    ...DEFAULT_SETTINGS, questId: 93040101, questPhase: 1, costLimit: 115, topN: 1,
    candidates: { ordeal: [700600, ...capped] },
    bond15: Object.fromEntries(capped.map(id => [id, 1])),
    ownedCE: Object.fromEntries(data.ces.map(c => [c.id, lunch && c.id === 9401970])),
    cells: [null, null, { kind: 'support', ces: [9403520] }, null, null, null],
  });
  const best = optimize(inp).results[0];
  const exact = bruteForce(inp);
  const check = evaluateLayout(inp, best.layout);
  console.log({ lunch, bond, score: best.score, exhaustive: exact.best, layouts: exact.count });
  assert.deepEqual(check.problems, []);
  assert.equal(check.value, best.score);
  assert.equal(best.score, exact.best);
}
