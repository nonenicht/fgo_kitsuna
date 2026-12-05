// 用真实数据测优化器速度：node scripts/bench.mjs
import fs from 'node:fs';
import { optimize } from '../src/core/optimizer.js';
import { buildInput, DEFAULT_SETTINGS } from '../src/core/input.js';

const data = JSON.parse(fs.readFileSync(new URL('../public/data/data.json', import.meta.url)));
const ordeal = data.quests.find((q) => q.kind === 'ordeal' && q.lv === '90++');
const grandSaber = data.quests.find((q) => q.grand?.key === '100' && q.lv === '100★★★');
const byNo = (no) => data.servants.find((s) => s.no === no).id;

const cases = [
  ['白纸化 全队 cost115', { questId: ordeal.id }],
  ['白纸化 全队 cost60', { questId: ordeal.id, costLimit: 60 }],
  ['白纸化 全队 cost40', { questId: ordeal.id, costLimit: 40 }],
  ['白纸化 特定从者(阿尔托莉雅)', { questId: ordeal.id, mode: 'target', targetId: byNo(2) }],
  ['白纸化 绊15×3 可加', { questId: ordeal.id, bond15: { [byNo(1)]: 1, [byNo(16)]: 1, [byNo(17)]: 2 } }],
  ['冠位 Saber 全队', { questId: grandSaber.id, grands: { 100: byNo(2) } }],
  ['冠位 Saber 特定从者', { questId: grandSaber.id, grands: { 100: byNo(2) }, mode: 'target', targetId: byNo(91) }],
];
const only = process.argv[2]; for (const [name, over] of cases.filter(([n]) => !only || n.includes(only))) {
  const s = { ...DEFAULT_SETTINGS, ...over };
  const b = buildInput(data, s);
  if (b.error) { console.log(name, b.error); continue; }
  const res = optimize(b.inp);
  const best = res.results[0];
  const names = best?.layout.cells.map((c) => (c?.kind === 'own' ? data.servants.find((x) => x.id === c.id).mc + '[' + c.ces.filter((x) => x != null).map((id) => data.ces.find((e) => e.id === id).no).join('+') + ']' : c?.kind === 'support' ? '助战[' + c.ces.filter((x) => x != null).map((id) => data.ces.find((e) => e.id === id).no).join('+') + ']' : '—'));
  console.log(`${name}: ${res.stats.ms}ms ceConfigs=${res.stats.ceConfigs} leaves=${res.stats.leaves} prunedCe=${res.stats.prunedCe} best=${best?.score}`);
  console.log('   ', names?.join(' | '), ' 前5分数:', res.results.map((r) => r.score).join(', '));
}
