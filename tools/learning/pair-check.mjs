// 对拍：队友加成的“程序估算”和“引擎实测”（SPEC 第 10 节 2026-12-09）。
// 实测：把出手者和一位辅助放进同一场战斗，辅助把技能给出手者，只有出手者放宝具，读引擎结算的伤害（probePair）。
// 估算：src/solver/questRead.js 的 approxBoost（读技能效果表自己乘）。两者差得多，就说明估算漏了条件。
// 实测结果存到 .cache/learning/pairs/q<关卡>.json，读本（read-quests.mjs）会读它，辅助表就用实测值。
// 用法：node tools/learning/pair-check.mjs <账号文件> <引擎> <关卡编号> [每个关键面取几位出手者，默认 8] [辅助人数，默认 24] [并行，默认 3]
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { buildAccount, readLoginFile } from '../../src/account/toplogin.js';
import { benchCe, benchServant } from './bench.mjs';
import { readQuest, approxBoost } from '../../src/solver/questRead.js';
import { settleBranches } from '../../src/solver/margins.js';

const [accountFile, engine, questArg, nAtk = '8', nHelp = '24', workers = '3'] = process.argv.slice(2);
const questId = +questArg;
const data = JSON.parse(fs.readFileSync('public/data/data.json', 'utf8'));
const acc = buildAccount(readLoginFile(fs.readFileSync(accountFile, 'utf8')), data);
const svt = new Map(data.servants.map((s) => [s.id, s]));
const name = (id) => (svt.get(id)?.cn || svt.get(id)?.jp || String(id));
const pr = JSON.parse(fs.readFileSync(`.cache/learning/probes/q${questId}.json`, 'utf8'));
const roster = Object.entries(pr.probes).map(([id, x]) => ({ ...settleBranches(x.profile), id: +id, rarity: 5, tdLv: 5 }));
const byId = new Map(roster.map((p) => [p.id, p]));
const reading = readQuest({ waves: pr.waves, roster });
const phase = data.quests.find((x) => x.id === questId).ph.at(-1)[0];

// 先测谁由程序估算来排（估算只管排序）：每个关键面取靠前的合格出手者；辅助取估算倍数靠前的。
// 估算可能把人估低，所以辅助取得宽一些。
const attackers = [...new Set(reading.key.flatMap((w) => reading.waves[w].attackers.filter((a) => a.cls < 5).slice(0, +nAtk).map((a) => a.id)))];
const score = (x) => Math.max(...reading.key.map((w) => x.buff[w].all));
const helpers = reading.sheet.slice().sort((a, b) => score(b) - score(a)).slice(0, +nHelp).map((x) => x.id);
const pairs = attackers.flatMap((a) => helpers.filter((h) => h !== a).map((h) => [a, h]));
console.log(`关卡 ${questId}：出手者 ${attackers.length} 位，辅助 ${helpers.length} 位，共 ${pairs.length} 对`);

// 和试伤同一套基准（bench.mjs）：120 级、宝具 5、技能和追加技能满，带账号里攻击力最高的羁绊礼装
const bench = benchCe(acc, data);
const max = (id) => benchServant(acc, id, data, bench.ce);
function engineProc() {
  const p = spawn(engine, ['--serve', 'D:/dev/chaldea-data/dist', 'D:/dev/engine-cache'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const lines = readline.createInterface({ input: p.stdout });
  const waiting = new Map(); let ready; const readyP = new Promise((r) => (ready = r));
  lines.on('line', (l) => { if (!l.startsWith('{')) return; let x; try { x = JSON.parse(l); } catch { return; } if (x.ready) return ready(); waiting.get(x.id)?.(x); waiting.delete(x.id); });
  let seq = 0;
  return { readyP, close: () => p.stdin.end(), ask: (req) => new Promise((r) => { const id = ++seq; waiting.set(id, r); p.stdin.write(JSON.stringify({ ...req, id }) + '\n'); }) };
}
const rows = [], saved = {};
let next = 0, failed = 0;
const t0 = Date.now();
async function worker() {
  const e = engineProc();
  await e.readyP;
  while (next < pairs.length) {
    const [a, h] = pairs[next++];
    const r = await e.ask({ mode: 'probePair', quest: { id: questId, phase }, team: [max(a), max(h)], mysticCode: null, options: { probability: 80 } });
    if (!r.ok || r.probeErrors) { failed++; continue; }
    saved[a + '/' + h] = { damage: r.pair.damage };
    for (const w of reading.key) {
      const top = reading.waves[w].top, solo = byId.get(a).damage?.[w]?.[top] ?? 0, pair = r.pair.damage?.[w]?.[top] ?? 0;
      if (!solo || !pair) continue;
      rows.push({ a, h, w, measured: pair / solo, approx: approxBoost(byId.get(a), byId.get(h), w, top) });
    }
  }
  e.close();
}
await Promise.all(Array.from({ length: +workers }, worker));
for (const r of rows) r.err = r.approx / r.measured - 1;
const abs = rows.map((r) => Math.abs(r.err)).sort((x, y) => x - y);
const q = (p) => abs[Math.min(abs.length - 1, Math.floor(p * abs.length))];
const pct = (x) => (100 * x).toFixed(1) + '%';
console.log(`比较 ${rows.length} 项（每对每个关键面一项），引擎失败 ${failed} 对`);
console.log(`估算和实测的偏差：中位 ${pct(q(0.5))}，九成以内 ${pct(q(0.9))}，最大 ${pct(abs.at(-1))}；偏差超过 10% 的 ${rows.filter((r) => Math.abs(r.err) > 0.1).length} 项`);
console.log('偏差最大的 15 项（估算 / 实测）：');
for (const r of rows.slice().sort((x, y) => Math.abs(y.err) - Math.abs(x.err)).slice(0, 15)) {
  console.log(`  第 ${r.w + 1} 面 ${name(r.a)} + ${name(r.h)}：估 ×${r.approx.toFixed(2)}，实测 ×${r.measured.toFixed(2)}，偏 ${r.err > 0 ? '高' : '低'} ${pct(Math.abs(r.err))}`);
}
// 按辅助汇总：每位辅助的实测倍数（中位数）和估算倍数
const by = new Map();
for (const r of rows) (by.get(r.h) ?? by.set(r.h, []).get(r.h)).push(r);
const med = (xs) => xs.slice().sort((x, y) => x - y)[Math.floor(xs.length / 2)];
console.log('按辅助汇总（实测中位 / 估算中位）：');
for (const [h, rs] of [...by].sort((x, y) => med(y[1].map((r) => r.measured)) - med(x[1].map((r) => r.measured)))) {
  console.log(`  ${name(h)}：实测 ×${med(rs.map((r) => r.measured)).toFixed(2)}，估算 ×${med(rs.map((r) => r.approx)).toFixed(2)}`);
}
fs.mkdirSync('.cache/learning/pairs', { recursive: true });
fs.writeFileSync(`.cache/learning/pairs/q${questId}.json`, JSON.stringify({ questId, waves: pr.waves, attackers, helpers, pairs: saved }));
console.log(`实测用时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒（${workers} 个引擎，含启动），结果存到 .cache/learning/pairs/q${questId}.json`);
