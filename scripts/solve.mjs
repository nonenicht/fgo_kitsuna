// 联合搜索命令行：node scripts/solve.mjs --quest 关卡id --account 账号文件 [选项]
//   --phase n          关卡阶段（缺省：最后一个有羁绊的阶段）
//   --budget 分钟      时间上限（默认 15）
//   --top n            每档前几名（默认 5）
//   --workers n        同时开几个引擎（默认 2，每个约 700 MB 内存）
//   --bond-threads n   算羁绊的后台线程数（默认 4）
//   --supports n --mcs n   第 1 轮每个前排试几个助战、几件魔术礼装（默认 4、3）
//   --out 文件         把完整结果写成 JSON
//   --exe / --data / --cache   引擎 exe、Chaldea 数据目录、缓存目录（默认 D:/dev/…）
// 账号文件：抓取工具保存的文件、游戏登录响应原文，或 import-account.mjs --out 写出的快照。
import { readFileSync, writeFileSync } from 'node:fs';
import { buildAccount, readLoginFile } from '../src/account/toplogin.js';
import { EnginePool } from '../src/solver/engine.js';
import { BondPool } from '../src/solver/bondPool.js';
import { mysticCodeOptions } from '../src/solver/mystic.js';
import { jointSearch } from '../src/solver/search.js';
import { TIER_NAMES } from '../src/solver/tiers.js';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const questId = +opt('quest');
const accountFile = opt('account');
if (!questId || !accountFile) {
  console.log('用法：node scripts/solve.mjs --quest 关卡id --account 账号文件 [--budget 分钟] [--top n] [--workers n] [--out 结果.json]');
  process.exit(1);
}
const dataDir = opt('data', 'D:/dev/chaldea-data/dist');
const data = JSON.parse(readFileSync(new URL('../public/data/data.json', import.meta.url), 'utf8'));
const text = readFileSync(accountFile, 'utf8');
const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
const account = parsed.kind === 'kitsuna-account' ? parsed : buildAccount(readLoginFile(text), data);

const nameOf = (id) => {
  const sv = data.servants.find((x) => x.id === id);
  return sv ? (sv.cn ?? sv.jp) : String(id);
};
const ceName = (id) => {
  if (id == null) return '—';
  const c = data.ces.find((x) => x.id === id);
  return c ? (c.cn ?? c.jp) : String(id);
};

const mcs = mysticCodeOptions(dataDir, account.mysticCodes).kept;
const engine = new EnginePool({
  exe: opt('exe', 'D:/dev/kitsuna-engine.exe'),
  dataDir,
  cacheDir: opt('cache', 'D:/dev/engine-cache'),
  workers: +opt('workers', 2),
});
const bonds = new BondPool({ data, dataUrl: new URL('../public/data/data.json', import.meta.url).href, workers: +opt('bond-threads', 4) });
bonds.start();
const t0 = Date.now();
await engine.start();
console.log(`引擎就绪（${engine.workers.length} 个，${((Date.now() - t0) / 1000).toFixed(1)} 秒）`);

let result;
try {
  result = await jointSearch({
    data,
    account,
    questId,
    phase: opt('phase') ? +opt('phase') : null,
    engine,
    bonds,
    mysticCodes: mcs,
    budgetMs: +opt('budget', 15) * 60 * 1000,
    topN: +opt('top', 5),
    round1: { supports: +opt('supports', 4), mcs: +opt('mcs', 3) },
    log: (m) => console.log(m),
  });
} finally {
  engine.stop();
  bonds.stop();
}

console.log(`\n${result.quest.name}（阶段 ${result.quest.phase}）`);
for (const [t, r] of Object.entries(result.tiers)) {
  console.log(`\n== ${r.name}：${r.results.length ? `找到 ${r.results.length} 套` : '没有找到'}${r.proven ? '（羁绊名次已证明）' : ''}`);
  r.results.forEach((e, i) => {
    const front = e.layout.slice(0, 3).map((c) => (c?.kind === 'own' ? `${nameOf(c.id)}[${ceName(c.ces[0])}${c.ces[1] != null ? '+' + ceName(c.ces[1]) : ''}]` : c?.kind === 'support' ? `助战 ${nameOf(e.support)}[${c.ces.map(ceName).join('+')}]` : '—'));
    const back = e.layout.slice(3).map((c) => (c?.kind === 'own' ? nameOf(c.id) : c?.kind === 'support' ? '助战（后排）' : '—'));
    console.log(`  ${i + 1}. 羁绊 ${e.bond}  前排：${front.join('、')}  后排：${back.join('、')}`);
    console.log(`     魔术礼装：${e.mysticCode?.name ?? '无'}；最低档：${TIER_NAMES[e.lowestTier]}${e.ownBondCeNp50 ? '；己方冠位羁绊礼装格用开局 NP 50%' : ''}${e.supportBondCeNp50 ? '；助战羁绊礼装格用开局 NP 50%' : ''}`);
    for (const tr of e.training) console.log(`     培养 ${nameOf(tr.svtId)}：${tr.changes.join('，')}`);
    for (const w of e.verification.plan ?? []) {
      const sk = (w.skills ?? []).map((x) => (x.mc != null ? `礼装${x.mc + 1}` : `${x.svt + 1}号${x.skill + 1}技${x.target != null ? '→' + (x.target + 1) + '号' : ''}`)).join('、');
      console.log(`     第 ${w.wave} 面：${sk || '不开技能'}；宝具 ${(w.nps ?? []).map((n) => n + 1 + '号').join('→')}`);
    }
  });
  if (!r.proven) {
    if (r.openBound != null) console.log(`  还没展开的分支，羁绊上界 ${r.openBound}`);
    if (r.unverifiedAbove.length) console.log(`  比榜单更高、但只用宝具没找到打法的前排 ${r.unverifiedAbove.length} 个（最高羁绊 ${r.unverifiedAbove[0].bond}）`);
  }
}
const st = result.stats;
console.log(`\n用时 ${(st.ms / 1000).toFixed(0)} 秒；看了 ${st.fronts} 个前排，验证 ${st.verifies} 次，羁绊优化 ${st.optimizerCalls} 次；己方候选 ${st.pool} 骑，助战候选 ${st.supports} 骑${st.searchedAll ? '；分支全部看完' : ''}`);
console.log(`假设：\n  ${result.assumptions.join('\n  ')}`);
if (opt('out')) {
  writeFileSync(opt('out'), JSON.stringify(result, null, 1));
  console.log(`完整结果：${opt('out')}`);
}
process.exit(0);
