// 调参用的试伤（SPEC 第 10 节 2026-12-09）：账号里的五星，每个关卡各试两次。
//   两档都带账号里攻击力最高的羁绊礼装（tools/learning/bench.mjs；2026-12-10 起，之前不带礼装的试伤作废）。
//   宝具主力基准：120 级、宝具 5、技能和追加技能满、芙芙 2000、指令卡强化满；
//   暴击主力基准：100 级、宝具 2、技能 10/10/10、芙芙 1000、没有追加技能和指令卡强化（只取普通卡样本）。
// 职阶盘和灵基照账号。概率门槛 80%。只测数据集中有全五星三人组的关卡；已测过的跳过。
// 用法：node tools/learning/probe-roster.mjs <账号文件> <引擎> [并行数，默认 4] [数据集] [输出目录]
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { buildAccount, readLoginFile } from '../../src/account/toplogin.js';
import { benchCe, benchServant } from './bench.mjs';

const [accountFile, engine, workers = '4', datasetFile = '.cache/learning/dataset.json', out = '.cache/learning/probes'] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync('public/data/data.json', 'utf8'));
const acc = buildAccount(readLoginFile(fs.readFileSync(accountFile, 'utf8')), data);
const bench = benchCe(acc, data);
const five = Object.keys(acc.servants).map(Number).filter((id) => data.servants.find((x) => x.id === id)?.r === 5);
const dataset = JSON.parse(fs.readFileSync(datasetFile, 'utf8'));
const todo = dataset.quests.filter((q) => q.teams.some((t) => t.allFive) && !fs.existsSync(path.join(out, `q${q.questId}.json`)));
fs.mkdirSync(out, { recursive: true });
console.log(`五星 ${five.length} 位，待测关卡 ${todo.length}，并行 ${workers}`);

function engineProc() {
  const p = spawn(engine, ['--serve', 'D:/dev/chaldea-data/dist', 'D:/dev/engine-cache'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const lines = readline.createInterface({ input: p.stdout });
  const waiting = new Map(); let ready; const readyP = new Promise((r) => (ready = r));
  lines.on('line', (l) => { if (!l.startsWith('{')) return; let x; try { x = JSON.parse(l); } catch { return; } if (x.ready) return ready(); waiting.get(x.id)?.(x); waiting.delete(x.id); });
  let seq = 0;
  return { readyP, close: () => p.stdin.end(),
    ask: (req) => new Promise((r) => { const id = ++seq; waiting.set(id, r); p.stdin.write(JSON.stringify({ ...req, id }) + '\n'); }) };
}
let next = 0, done = 0;
async function worker() {
  const e = engineProc();
  await e.readyP;
  while (next < todo.length) {
    const q = todo[next++], phase = data.quests.find((x) => x.id === q.questId).ph.at(-1)[0];
    const probes = {};
    let waves = null, errors = 0;
    for (const id of five) {
      // 基准带礼装（bench.mjs；用户 2026-12-10）
      const max = benchServant(acc, id, data, bench.ce), crit = benchServant(acc, id, data, bench.ce, true);
      const ask = (sv) => e.ask({ mode: 'probe', quest: { id: q.questId, phase }, team: [sv], mysticCode: null, options: { probability: 80 } });
      const a = await ask(max);
      if (!a.ok) { errors++; continue; }
      const b = await ask(crit);
      waves ??= a.waves;
      probes[id] = { profile: { ...a.profile, faces: b.ok ? b.profile.faces : a.profile.faces } };
    }
    fs.writeFileSync(path.join(out, `q${q.questId}.json`), JSON.stringify({ questId: q.questId, waves, errors, probes }));
    done++;
    console.log(`${done}/${todo.length} ${q.questId} 波次 ${JSON.stringify(waves)} 失败 ${errors}`);
  }
  e.close();
}
await Promise.all(Array.from({ length: +workers }, worker));
console.log('完成');
