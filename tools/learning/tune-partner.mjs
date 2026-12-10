// 搭档打分的逐个调参（坐标上升）：每次只改一个参数，在训练集上比较，变好超过 0.5 个百分点才保留，跑两轮。
// 目标：真实三人组在其主力生成顺序前 30 / 100 / 300 个出现的比例的平均。
// 用法：node tools/learning/tune-partner.mjs <代码根目录> [split，默认 train] [并行数，默认 4]
import { spawn } from 'node:child_process';
const [root, split = 'train', par = '4'] = process.argv.slice(2);
const grid = {
  wRatio: [1, 2, 3, 4], wJoint: [0, 0.5, 1, 2], wEarly: [0, 0.5, 1, 2], wSupply: [0, 0.5, 1, 2],
  wForce: [0, 0.3, 0.6, 1], w5: [0, 0.1, 0.3], fallback: [2, 4, 8],
  wLoop: [0, 0.25, 0.5, 1, 2], loopCap: [1, 2, 4],
};
// 多开收益（wLoop、loopCap）先调，再调其他权重。
const order = ['wLoop', 'loopCap', 'wRatio', 'wJoint', 'wEarly', 'wSupply', 'wForce', 'w5', 'fallback'];
const best = { wRatio: 2, wJoint: 1, wEarly: 1, wSupply: 1, wForce: 0.3, w5: 0.1, fallback: 4, wLoop: 0, loopCap: 2 };
const cache = new Map();
function run(tune) {
  const key = JSON.stringify(tune);
  if (cache.has(key)) return cache.get(key);
  const p = new Promise((resolve) => {
    const c = spawn(process.execPath, ['tools/learning/evaluate.mjs', root, 'partner', split, JSON.stringify({ tune })], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; c.stdout.on('data', (b) => (out += b));
    c.on('close', () => { const m = out.match(/RESULT (.*)/); const r = m ? JSON.parse(m[1]) : null; resolve(r ? (r.p30 + r.p100 + r.p300) / 3 : -1); });
  });
  cache.set(key, p);
  return p;
}
async function pool(tasks) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: +par }, async () => { while (i < tasks.length) { const k = i++; out[k] = await tasks[k](); } }));
  return out;
}
let base = await run(best);
console.log('起点', JSON.stringify(best), (100 * base).toFixed(1));
for (let round = 1; round <= 2; round++) {
  for (const k of order) {
    const values = grid[k];
    const scores = await pool(values.map((v) => () => run({ ...best, [k]: v })));
    const i = scores.indexOf(Math.max(...scores));
    const line = values.map((v, j) => `${v}:${(100 * scores[j]).toFixed(1)}`).join(' ');
    if (scores[i] > base + 0.005) { best[k] = values[i]; base = scores[i]; }
    console.log(`第 ${round} 轮 ${k} → ${best[k]}　（${line}）　当前 ${(100 * base).toFixed(1)}`);
  }
}
console.log('最终', JSON.stringify(best), (100 * base).toFixed(1));
