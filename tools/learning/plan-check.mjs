// 简化验证：把一个三人组按选人模块排好的安排交给引擎“照方案打一遍”（engine/lib/kitsuna/plan_check.dart），并计时。
// 通过以后，再用引擎的普通回合接口把同一套操作独立重放一遍，确认真的打完。
// 基准和试伤一样（tools/learning/bench.mjs）：120 级、宝具 5、技能满，带账号里攻击力最高的羁绊礼装；概率门槛 80%，伤害按最低乱数。御主礼装用参数指定（10 级）。
// 用法：node tools/learning/plan-check.mjs <账号文件> <引擎> <关卡编号> <三个从者编号，逗号分隔> [重复几次计时，默认 5] [force 或 -] [御主礼装：编号（如 330 夏日街头）或 auto]
//   auto：打法不变，程序按缺口自己换御主礼装（src/solver/planVerify.js），礼装都按 10 级
//   加 force：能量不够时记下差多少，当作充满接着打，用来看后面的伤害和补刀（结果仍算不通过）
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { buildAccount, readLoginFile } from '../../src/account/toplogin.js';
import { benchCe, benchServant } from './bench.mjs';
import { readQuest } from '../../src/solver/questRead.js';
import { teamAssessor, describeTeam, planScript } from '../../src/solver/questTeams.js';
import { settleBranches } from '../../src/solver/margins.js';
import { mysticCodeOptions } from '../../src/solver/mystic.js';
import { verifyAround } from '../../src/solver/planVerify.js';

const [accountFile, engine, questArg, idsArg, repeatArg = '5', forceArg = '', mcArg = ''] = process.argv.slice(2);
const questId = +questArg, ids = idsArg.split(',').map(Number);
const data = JSON.parse(fs.readFileSync('public/data/data.json', 'utf8'));
const acc = buildAccount(readLoginFile(fs.readFileSync(accountFile, 'utf8')), data);
const svt = new Map(data.servants.map((s) => [s.id, s]));
const name = (id) => svt.get(id)?.cn || svt.get(id)?.jp || String(id);
const pr = JSON.parse(fs.readFileSync(`.cache/learning/probes/q${questId}.json`, 'utf8'));
const roster = Object.entries(pr.probes).map(([id, x]) => ({ ...settleBranches(x.profile), id: +id, rarity: 5, tdLv: 5 }));
const pf = `.cache/learning/pairs/q${questId}.json`;
const pairs = fs.existsSync(pf) ? JSON.parse(fs.readFileSync(pf, 'utf8')).pairs : null;
const reading = readQuest({ waves: pr.waves, roster, pairs });
const phase = data.quests.find((x) => x.id === questId).ph.at(-1)[0];

const t0 = performance.now();
const team = teamAssessor({ reading, roster, pairs }).assess(ids.slice().sort((a, b) => a - b));
const assessMs = performance.now() - t0;
if (!team) { console.log('这三个人担不起任何一套方案：' + ids.map(name).join(' + ')); process.exit(1); }
const plan = planScript(team, ids);
console.log('安排：' + describeTeam(team, name));
if (plan.unsupported) { console.log('这套安排里有只出卡的面，简化验证还不支持。'); process.exit(1); }

const bench = benchCe(acc, data);
const max = (id) => benchServant(acc, id, data, bench.ce);
console.log(`基准礼装：${bench.name}（攻击力 ${bench.atk}）`);
const p = spawn(engine, ['--serve', 'D:/dev/chaldea-data/dist', 'D:/dev/engine-cache'], { stdio: ['pipe', 'pipe', 'ignore'] });
const lines = readline.createInterface({ input: p.stdout });
const waiting = new Map(); let ready; const readyP = new Promise((r) => (ready = r));
lines.on('line', (l) => { if (!l.startsWith('{')) return; let x; try { x = JSON.parse(l); } catch { return; } if (x.ready) return ready(); waiting.get(x.id)?.(x); waiting.delete(x.id); });
let seq = 0;
const ask = (req) => new Promise((r) => { const id = ++seq; waiting.set(id, r); p.stdin.write(JSON.stringify({ ...req, id }) + String.fromCharCode(10)); });
await readyP;
const auto = mcArg === 'auto';
const base = { quest: { id: questId, phase }, team: ids.map(max), mysticCode: mcArg && !auto ? { id: +mcArg, level: 10 } : null, options: { probability: 80 } };
const dataDir = 'D:/dev/chaldea-data/dist';
const mcName = new Map(Object.values(data.mysticCodes).map((m) => [m.name, m.cn || m.name]));
if (!auto) console.log('御主礼装：' + (mcArg ? `编号 ${mcArg}（10 级）` : '不用'));
const times = [];
let res;
const send = { waves: plan.waves, spend: plan.spend, mcSpend: plan.mcSpend, force: forceArg === 'force' };
if (auto) {
  // 打法不变，按缺口换御主礼装
  const codes = mysticCodeOptions(dataDir, Object.fromEntries(JSON.parse(fs.readFileSync(dataDir + '/mysticCodes.json', 'utf8')).map((m) => [m.id, 10]))).kept;
  const colorOf = (k) => reading.waves.at(-1).attackers.find((a) => a.id === ids[k])?.color ?? 2;
  const s = performance.now();
  let calls = 0;
  const out = await verifyAround({ codes, colorOf, check: async (m) => {
    calls++;
    const r = await ask({ ...base, mysticCode: m ? { id: m.id, level: 10 } : null, mode: 'planCheck', plan: send });
    if (!r.ok) throw new Error(r.error);
    return r.plan;
  } });
  times.push(performance.now() - s, performance.now() - s);
  console.log(`御主礼装（${codes.length} 件里按缺口挑着试，一共打了 ${calls} 遍）：` + out.tried.map((x) => `${mcName.get(x.name) ?? x.name} ${x.ok ? '通过' : '不过（' + ({ np: '缺能量', damage: '缺伤害或补刀', unsupported: '打法不支持' }[x.kind] ?? x.kind) + '）'}`).join(' → '));
  base.mysticCode = out.code ? { id: out.code.id, level: 10 } : null;
  res = { ok: true, plan: out.result };
} else for (let i = 0; i <= +repeatArg; i++) {
  const s = performance.now();
  res = await ask({ ...base, mode: 'planCheck', plan: send });
  times.push(performance.now() - s);
}
if (!res.ok) { console.log('引擎报错：' + res.error); p.stdin.end(); process.exit(1); }
const r = res.plan;
const COLOR = { 1: '蓝卡', 2: '红卡', 3: '绿卡', 4: 'EX' };
const LEVEL = { np: '宝具打完就清场，指令卡随便出', any: '宝具之后还有敌人，任意指令卡补上都能清', pick: '宝具之后还有敌人，最差的一手牌里挑最强的也能清（要挑卡）' };
const who = (k) => name(ids[k]);
const skillName = (s) => (s.mc != null ? `御主礼装技能 ${s.mc + 1}` : `${who(s.svt)} 技能 ${s.skill + 1}`);
const wan = (x) => (x / 10000).toFixed(1) + ' 万';
for (const w of r.waves) {
  console.log(`\n第 ${w.wave + 1} 面　敌人：${(w.enemies ?? []).map((e) => wan(e.hp)).join(' / ')}`);
  const charge = (w.skills ?? []).filter((s) => s.for === 'np'), star = (w.skills ?? []).filter((s) => s.for === 'star'), buff = (w.skills ?? []).filter((s) => !s.for);
  if (charge.length) console.log('  充能：' + charge.map((s) => `${skillName(s)} → ${who(s.target)}（+${Math.round(s.gain / 100)}%）`).join('；'));
  if (buff.length) console.log('  加成：' + buff.map((s) => skillName(s) + (s.target !== s.svt ? ` → ${who(s.target)}` : '')).join('；'));
  if (star.length) console.log('  补刀前开给星技能：' + star.map(skillName).join('；'));
  if (w.short) console.log('  能量不够：' + w.short.map((x) => `${who(x.svt)} 只有 ${Math.round(x.gauge)}%`).join('、') + '（诊断：当作充满接着打）');
  if (w.np) console.log('  宝具：' + w.np.map((x) => `${who(x.svt)}（能量 ${Math.round(x.gauge)}%）`).join('、'));
  if (w.left) console.log('  宝具之后还活着：' + w.left.map((e) => wan(e.hp)).join(' / '));
  if (w.stars != null) console.log(`  出卡时有 ${w.stars} 颗星：${w.crit ? '全体暴击，补刀的卡按暴击算' : '不够全体暴击，补刀的卡按不暴击算'}`);
  if (w.cardKinds) console.log('  每种指令卡补刀能打：' + w.cardKinds.slice().sort((a, b) => a.damage - b.damage).map((c) => `${who(c.svt)} ${COLOR[c.type] ?? c.type}×${c.count} ${wan(c.damage)}`).join('；'));
  if (w.level) console.log('  结论：' + LEVEL[w.level] + (w.cards?.length ? `。实际补的是：${w.cards.map((c) => who(c.svt) + ' ' + (COLOR[c.type] ?? c.type)).join(' + ')}` : ''));
  if (w.weakest) console.log(`  最弱的 ${w.weakest.length} 张：${w.weakest.map((c) => who(c.svt) + ' ' + COLOR[c.type] + ' ' + wan(c.damage)).join(' + ')}；最差一手牌里最强的：${w.pick.map((c) => who(c.svt) + ' ' + COLOR[c.type] + ' ' + wan(c.damage)).join(' + ')}；全队最强的几张${w.bestHand ? '能' : '也不能'}清`);
}
console.log('\n' + (r.ok ? `通过。整体：${LEVEL[r.level]}` : `不通过：${r.reason}`));
const rest = times.slice(1).sort((a, b) => a - b);
console.log(auto ? `用时：选人评估 ${assessMs.toFixed(1)} 毫秒；换礼装连同照方案打一共 ${times[0].toFixed(0)} 毫秒`
  : `用时：选人评估 ${assessMs.toFixed(1)} 毫秒；引擎第一次 ${times[0].toFixed(0)} 毫秒（含读关卡），之后 ${rest.length} 次的中位数 ${rest[Math.floor(rest.length / 2)].toFixed(0)} 毫秒` +
  `（其中照方案打 ${r.ms.toFixed(0)} 毫秒，引擎一共模拟了 ${r.sims} 次动作）`);
if (r.ok) {
  const replay = await ask({ ...base, mode: 'script', turns: r.turns });
  console.log('独立重放：' + (replay.ok && replay.battleWin ? `三回合打完，战斗胜利（${replay.turns.length} 回合）` : '没有打完 ' + (replay.error ?? '')));
}
p.stdin.end();
