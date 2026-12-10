// 新实战计算的实验入口：和 APP 的本机计算服务用同一份 src/solver/practicalRun.js（SPEC 第 10 节 2026-12-10）。
// 用法：node tools/learning/from-scratch.mjs <账号文件> <引擎> <关卡编号> [引擎个数，默认 3，填 auto 按 APP 的自动规则] [只用到第几层，0 起，默认 0] [总限时秒，默认 600] [设置 JSON]
// 设置 JSON（都可省）：supportIds（可借助战，从者编号）、supportRow（''|'front'|'back'，默认前后排都算）、stopAfter、boardSize、
//   bondThreads、options（战斗选项）、settings（页面设置，原样合并进去，也当羁绊设置）、page（只合并进页面设置）。
// 环境变量 KITSUNA_TOTAL_SECONDS 优先于第 6 个参数。路线和结果写在 .cache/learning/ 下。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildAccount, readLoginFile } from '../../src/account/toplogin.js';
import { runPractical, startEngines } from '../../src/solver/practicalRun.js';
import { EnginePool } from '../../src/solver/engine.js';
import { DEFAULT_SETTINGS } from '../../src/core/input.js';
import os from 'node:os';
import { DATA_DIR, ENGINE_CACHE } from './bench.mjs';

const [accountFile, engine, questArg, workersArg = '3', tierArg = '0', capArg = '600'] = process.argv.slice(2);
const config = process.argv[8] ? JSON.parse(fs.readFileSync(process.argv[8], 'utf8').replace(/^\uFEFF/, '')) : {};
const questId = +questArg, N = Math.max(1, +workersArg || 3), maxTier = +tierArg;
const data = JSON.parse(fs.readFileSync('public/data/data.json', 'utf8'));
const acc = buildAccount(readLoginFile(fs.readFileSync(accountFile, 'utf8')), data);
const svt = new Map(data.servants.map((x) => [x.id, x]));
const dup = new Set(); { const seen = new Set(); for (const x of data.servants) { const n = x.cn || x.jp; if (seen.has(n)) dup.add(n); seen.add(n); } }
const plain = (id) => svt.get(id)?.cn || svt.get(id)?.jp || String(id);
const name = (id) => (dup.has(plain(id)) ? `${plain(id)}（${svt.get(id)?.clsName}）` : plain(id));
const mcName = (id) => { const m = data.mysticCodes?.[id]; return m ? m.cn || m.name : '不带礼装'; };
const phase = data.quests.find((x) => x.id === questId).ph.at(-1)[0];
const quest = { id: questId, phase, ...(config.settings?.enemyHash && { enemyHash: config.settings.enemyHash }) };
const seconds = +(process.env.KITSUNA_TOTAL_SECONDS ?? capArg);
const lines = [], say = (x) => { console.log(x); lines.push(x); };
// 页面设置：只用到第 maxTier 层；可借助战按设置 JSON；其余用默认（培养“综合”档、宝具 5、礼装攻击力 2000）
// config.page：只给页面设置的部分（例如 benchOverrides），不当羁绊设置传给羁绊计算
const s = { ...DEFAULT_SETTINGS, ...(config.settings ?? {}), ...(config.page ?? {}),
  questCandidates: { [questId]: { mode: 'tiers', tiers: [0, 1, 2].map((i) => i <= maxTier) } },
  borrowRosters: { ordinary: config.supportIds?.length ? { base: 'custom', ids: config.supportIds, row: config.supportRow ?? '' } : { base: 'custom', ids: [], row: 'back' } },
  stopAfter: config.stopAfter ?? null, bondThreads: +(process.env.KITSUNA_BOND_WORKERS ?? config.bondThreads ?? 6), battleTopN: config.boardSize ?? 5 };

// 引擎：和 APP 用同一个引擎池（engine.js 的 EnginePool）和同一个开引擎的函数（practicalRun.js 的 startEngines）。
// 个数填数字就最多开到这个数；填 auto（或“自动”）最多开到 CPU 允许的个数。按“给电脑留的空闲内存”（设置 JSON 的 keepFreeGB
// 或环境变量 KITSUNA_KEEP_FREE_GB，默认 2 GB）开，算的过程中由 runPractical 增减。
const pool = new EnginePool({ exe: engine, dataDir: DATA_DIR, cacheDir: ENGINE_CACHE, workers: 1 });
const keepFreeGB = +(process.env.KITSUNA_KEEP_FREE_GB ?? config.keepFreeGB ?? 2);
const { engines, note: engineNote, max, grow } = await startEngines(pool, { want: workersArg === 'auto' || workersArg === '自动' ? 'auto' : N,
  bondThreads: s.bondThreads, keepFreeGB, free: os.freemem, cpus: os.availableParallelism() });
const t0 = performance.now(), el = () => ((performance.now() - t0) / 1000).toFixed(1);
fs.mkdirSync('.cache/learning', { recursive: true });
const file = `.cache/learning/scratch-${questId}.${Date.now()}.routes.jsonl`;
fs.writeFileSync(file, '');
const event = (kind, x) => fs.appendFileSync(file, JSON.stringify({ kind, seconds: +el(), ...x }) + '\n');
const warned = new Set();
say(`关卡 ${questId}；只用到第 ${maxTier + 1} 层；${engineNote}；总限时 ${seconds} 秒；可借助战 ${(config.supportIds ?? []).map(name).join('、') || '无（助战在后排）'}`);
say('本次路线：' + file);
let out;
try {
  out = await runPractical({ data, account: acc, s, quest, engines, dataDir: DATA_DIR, options: { probability: 80, ...config.options }, seconds,
    bondSettings: config.settings, worker: { dataFile: 'public/data/data.json', accountFile }, memory: { free: os.freemem, keepFreeGB, max, grow }, engineNote,
    log: (m) => { if (!warned.has(m)) { warned.add(m); say('未判定：' + m); } },
    onEngines: (n, m) => say(`${el()} 秒 · ${m}`), progressSeconds: +(process.env.KITSUNA_PROGRESS_SECONDS ?? 60),
    onStage: (label, sec) => say(`${label}：${sec.toFixed(1)} 秒`),
    onProgress: (x) => { say(`进度 ${x.seconds.toFixed(0)} 秒：三人组已列出 ${x.generated} 个（${x.complete ? '已列完' : '还在列'}）；引擎试过 ${x.tried} 个（找到打法 ${x.found}，全部安排都不行 ${x.none}，正在算 ${x.running}）；按羁绊剪掉 ${x.pruned} 个；羁绊上限已算 ${x.uppers} 个；还在排队 ${x.waiting} 个；主进程内存 ${(process.memoryUsage().heapUsed / 2 ** 30).toFixed(1)} GB；引擎 ${x.engines} 个；空闲内存 ${(os.freemem() / 2 ** 30).toFixed(1)} GB`); event('progress', x); },
    onRoute: (r) => { event('candidate', r); say(`${el()} 秒 · ${r.ids.map((i) => name(i % 1e9)).join(' + ')} · ${r.level} 基准最弱牌通过，核对实际编成`); },
    onWin: (w, best, rank, size) => { event('verified', { ...w, rank }); say(`${el()} 秒 · 最弱牌规则通过 ${w.ids.map((i) => (i >= 1e9 ? '借 ' + name(i - 1e9) : name(i))).join(' + ')} · ${w.support != null ? '借 ' + name(w.support) + ' 放前排' : '助战在后排'} · 羁绊 ${w.bond} · 排第 ${rank} 名${rank <= size ? '，进榜' : '，进备选'} · 当前最高 ${best.bond}`); },
  });
} finally { pool.stop(); }
if (out.singleWave) { say('这是单面本，新算法只用于多面本'); process.exit(0); }
const st = out.stats, rep = out.report;
say(`结束：一共 ${out.seconds.toFixed(1)} 秒。引擎试过 ${st.tried} 组：找到打法 ${st.found} 组（进榜 ${rep.board.length}，备选 ${rep.backup.length}），全部安排都不行 ${st.none} 组，做到一半到时间 ${st.cut} 组，还没轮到 ${st.untouched ?? 0} 组；按羁绊剪掉 ${st.pruned} 组；羁绊上限算了 ${st.uppers} 组${st.stoppedBy === 'count' ? '；凑够设定的解数停下' : ''}`);
if (out.engineChanges.closed || out.engineChanges.added) say(`按空闲内存中途关掉 ${out.engineChanges.closed} 次、加开 ${out.engineChanges.added} 次，最后 ${out.engines} 个引擎`);
say(`打法方案 ${out.plans.length} 套：${out.plans.map((p) => p.label + (p.on ? '' : '（关）')).join('；')}`);
const LEVEL = { np: '宝具清场', any: '任意指令卡都能补', pick: '要挑卡' };
say(''); say(`羁绊榜（前 ${rep.boardSize} 名）`);
for (const x of rep.board) say(`${x.rank}. ${x.ids.map((i) => (i >= 1e9 ? '借 ' + name(i - 1e9) : name(i))).join(' + ')} · ${x.bond}（${LEVEL[x.level] ?? x.level}，${mcName(x.mysticCode?.id)}，${x.support != null ? '借 ' + name(x.support) + ' 放前排' : '助战在后排'}）`);
if (!rep.board.length) say('尚无按最弱牌规则通过的编成');
say(''); say('备选榜');
for (const x of rep.backup) say(`${x.ids.map((i) => (i >= 1e9 ? '借 ' + name(i - 1e9) : name(i))).join(' + ')} · ${x.bond ?? '—'} · ${x.reason}`);
if (!rep.backup.length) say('没有');
// 引擎时间按三人组的种类分：含单独编号的助战（多是账号没有的）／不含
const kinds = new Map();
for (const [sec, ids, , hit] of out.slow ?? []) {
  const k = ids.some((i) => i >= 1e9) ? '含单独编号的助战' : '都是参与的从者';
  const v = kinds.get(k) ?? { n: 0, sec: 0, hit: 0 }; v.n++; v.sec += sec; if (hit) v.hit++; kinds.set(k, v);
}
say(''); say('引擎时间按三人组分类（试过的组；含找到打法后核对实际编成的时间）');
for (const [k, v] of kinds) say(`${k}：${v.n} 组，引擎时间合计 ${v.sec.toFixed(0)} 秒，找到打法 ${v.hit} 组`);
const top = (out.slow ?? []).slice().sort((a, b) => b[0] - a[0]).slice(0, 12);
say('最耗时的组：' + top.map(([sec, ids, n, hit]) => `${ids.map((i) => (i >= 1e9 ? '借 ' + name(i - 1e9) : name(i))).join('+')} ${sec.toFixed(0)} 秒（${n} 条安排${hit ? '，找到' : ''}）`).join('；'));
fs.writeFileSync(`.cache/learning/scratch-${questId}.md`, lines.join('\n'));
fs.writeFileSync(`.cache/learning/scratch-${questId}.json`, JSON.stringify({ questId, timing: out.timing, seconds: out.seconds, report: rep, stats: st, plans: out.plans, routes: file }));
