// 用读本模块（src/solver/questRead.js）把所有有试伤数据的三面 90++ 本读一遍，写成核对报告。
// 不读共享配队。试伤用 .cache/learning/probes（账号五星、满配基准）。
// 用法：node tools/learning/read-quests.mjs [源码根目录，默认 .] [输出文件，默认 .cache/learning/quest-reading.md]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root = '.', out = '.cache/learning/quest-reading.md'] = process.argv.slice(2);
const imp = (p) => import(pathToFileURL(path.resolve(root, p)));
const { readQuest, describeReading } = await imp('src/solver/questRead.js');
const { settleBranches } = await imp('src/solver/margins.js');
const data = JSON.parse(fs.readFileSync('public/data/data.json', 'utf8'));
const svt = new Map(data.servants.map((s) => [s.id, s]));
const plain = (id) => svt.get(id)?.cn || svt.get(id)?.jp || String(id);
// 同名的从者（比如两位莉莉丝）带上职阶
const dup = new Set(); { const seen = new Set(); for (const s of data.servants) { const n = s.cn || s.jp; if (seen.has(n)) dup.add(n); seen.add(n); } }
const name = (id) => (dup.has(plain(id)) ? `${plain(id)}（${svt.get(id)?.clsName}）` : plain(id));
const quests = new Map(data.quests.map((q) => [q.id, q]));
const dir = '.cache/learning/probes';

const rows = [];
let skipped = 0;
for (const f of fs.readdirSync(dir).sort()) {
  const pr = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  if (pr.waves?.length !== 3) continue;
  // 旧版试伤（没有记加成的敌人特性条件）读出来的加成偏高，不用（用户 2026-12-09：“不要误导”）
  if ((Object.values(pr.probes ?? {})[0]?.profile?.probe ?? 1) < 2) { skipped++; continue; }
  const q = quests.get(pr.questId);
  if (q?.lv !== '90++' || q.ap !== 40) continue;
  const roster = Object.entries(pr.probes).map(([id, x]) => ({ ...settleBranches(x.profile), id: +id, rarity: 5, tdLv: 5 }));
  // 有引擎实测的“出手者 + 辅助”（tools/learning/pair-check.mjs）就一起读进来
  const pf = `.cache/learning/pairs/q${pr.questId}.json`;
  const pairs = fs.existsSync(pf) ? JSON.parse(fs.readFileSync(pf, 'utf8')).pairs : null;
  rows.push({ id: pr.questId, name: q.cn || q.jp, opened: q.o, reading: readQuest({ waves: pr.waves, roster, pairs }), roster });
}
rows.sort((a, b) => b.opened - a.opened);

const count = (list, key) => { const m = new Map(); for (const x of list) m.set(key(x), (m.get(key(x)) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
const lines = ['# 三面 90++ 本的读本结果（核对用）', '',
  `共 ${rows.length} 个本。试伤用账号里的五星、满配基准，不读共享配队。判断只决定先试什么，不证明能不能过。`, ''];
const KIND = { A: 'A 难点只在最后一面', B: 'B 第一面和最后一面', C: 'C 第二面和最后一面', D: 'D 三面都要规划' };
lines.push('## 汇总', '', '| 类型 | 本数 |', '|---|---|');
for (const [k, n] of count(rows, (r) => r.reading.kind).sort()) lines.push(`| ${KIND[k]} | ${n} |`);
const SHAPE = { single: '单怪', small: '小怪群', bigSmall: '大怪带小怪', multiBig: '多个大怪' };
lines.push('', '| 面 | 单怪 | 小怪群 | 大怪带小怪 | 多个大怪 | 易 | 中 | 难 | 极难 |', '|---|---|---|---|---|---|---|---|---|');
for (const w of [0, 1, 2]) {
  const ws = rows.map((r) => r.reading.waves[w]);
  const c = (f) => ws.filter(f).length;
  lines.push(`| 第 ${w + 1} 面 | ${['single', 'small', 'bigSmall', 'multiBig'].map((s) => c((x) => x.shape === s)).join(' | ')} | ${['easy', 'medium', 'hard', 'beyond'].map((p) => c((x) => x.pressure === p)).join(' | ')} |`);
}
const opt = new Map();
const label = (o) => o.text.replace(/（.*?）$/, '');
for (const r of rows) for (const w of r.reading.waves) for (const o of w.options) opt.set(o.kind + '｜' + label(o), (opt.get(o.kind + '｜' + label(o)) ?? 0) + 1);
lines.push('', '易：很多人单独一发宝具就能清。中：带上队友的持续加成（放了以后到最后一面都在）后很多人能清。难：要把爆发加成也压在这一面，或只有少数人能清。极难：加成全压上，一发宝具也清不掉。', '', '各种打法选项出现的面数：', '');
for (const [k, n] of [...opt].sort((a, b) => b[1] - a[1])) lines.push(`- ${k.split('｜')[1]}：${n}`);
// 需要留意的本：关键面没有合格出手者，或最好的人也打不到三成
const warn = rows.filter((r) => r.reading.waves.some((w) => r.reading.key.includes(w.index) && (w.qualified === 0 || w.best < 0.3)));
const lockN = rows.filter((r) => r.reading.skeletons.some((s) => s.kind === 'lockFront')).length;
lines.push('', `前面的关键面可以锁卡五张暴击过的本：${lockN} 个`);
lines.push('', `关键面里“没有合格出手者，或最好的人打不到三成”的本：${warn.length} 个${warn.length ? '（' + warn.map((r) => r.id).join('、') + '）' : ''}`, '');

lines.push('## 逐个关卡', '');
for (const r of rows) {
  lines.push(`### ${r.id} ${r.name}（${r.reading.waves.map((w) => w.n).join('-')}，${KIND[r.reading.kind]}）`, '');
  for (const l of describeReading(r.reading, name)) lines.push(l.startsWith('　') ? l : '- ' + l);
  lines.push('');
}
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, lines.join('\n'));
// 完整的数据（程序用）。Markdown 只是给人核对的视图。
fs.writeFileSync(out.replace(/\.md$/, '.json'), JSON.stringify({ version: 1, generatedAt: new Date().toISOString(),
  quests: rows.map((r) => ({ id: r.id, name: r.name, reading: r.reading })) }));
console.log(`读了 ${rows.length} 个本${skipped ? '，跳过旧版试伤 ' + skipped + ' 个' : ''}，报告写到 ${out}`);
console.log(count(rows, (r) => r.reading.kind).sort().map(([k, n]) => KIND[k] + ' ' + n).join('；'));
