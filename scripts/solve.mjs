// 联合搜索命令行：node scripts/solve.mjs --quest 关卡id --account 账号文件 [选项]
// 只支持单面关卡（冠位战、单面本）。普通多面本走新实战计算，旧搜索试伤读出多面会直接报错（SPEC 第 10 节 2026-12-11）。
//   --extra-buffs 文件  额外百分数，例如 {"704700":{"atk":20,"npSpecial":50}}，保留自动活动效果
//   --event-bonus 文件  仅供旧榜单复现，关闭从者自动活动加成
//   --random 0.900   固定伤害乱数（也可填 900），1.100 仅用于手动测试
//   --crit-all 42 --crit-focus 25   全体与集星暴击门槛
//   --coverage 100   整场发牌路径要求覆盖 100% 或 95%
//   --np-only   仅供复现旧版纯宝具对照
//   --bond-target 从者ID  最大化指定己方从者羁绊，同分时最大化全队总和
//   --grand-id 从者ID  冠位战指定本次生效的己方冠位，EX 双冠时必选
//   --global-only      只排全局榜，关闭站位分榜
//   --phase n          关卡阶段（缺省：最后一个有羁绊的阶段）
//   --check-substitutes n   搜索后另验各当前档榜首的至多 n 名替代助战
//   --locks 文件      JSON，可含 cells、supportIds、supportRow、supportSlot、ownSlots
//   --budget 分钟      可选时间上限（默认不限时）
//   --target-tier all|current|t1|t1x|high   提前停止要求达标的培养档，默认全部
//   --target-scope all|global|ownGrand|supportFront|supportBack   选择提前停止所需证明的榜单
//   --no-wave-fast    对照实验，关闭指定出卡面的快搜（suggestWaves），保留完整证明和手牌复核
//   --no-deadline     不设总时限，目标已证或当前算法没有更多尝试时结束
//   --target-rank n   各档前 n 名分数都已证明时可提前结束（默认与 --top 相同）
//   --checkpoint 分钟 --checkpoint-out 文件   另存该时点的完整榜单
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
import { normalizeBattleOptions, checkEngineOptions, parseRandom, validateBonusIds } from '../src/solver/battleOptions.js';
import { coverageLabel, skillLabel } from '../src/ui/hand-strategy.js';
import { jointSearch } from '../src/solver/search.js';
import { TIER_NAMES } from '../src/solver/tiers.js';

const args = process.argv.slice(2);
const controller = new AbortController();
process.once('SIGINT',()=>controller.abort());
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const { cells, ...locks } = opt('locks') ? JSON.parse(readFileSync(opt('locks'), 'utf8').replace(/^\uFEFF/, '')) : {};
if (Object.keys(locks).some(k => !['supportIds','supportRow','supportSlot','ownSlots','supportDefaults','supportOverrides','supportCEs'].includes(k)))
  throw Error('锁定文件含未知字段，请检查拼写');
const check = +opt('check-substitutes', 0);
if (!Number.isInteger(check) || check < 0) throw Error('替代助战人数必须为非负整数');
const topN = +opt('top', 5);
const targetRank = +opt('target-rank', topN);
const unlimited = args.includes('--no-deadline') || !args.includes('--budget');
if (unlimited && args.includes('--budget')) throw Error('不限时与分钟预算只能选一个');
const budgetMs = unlimited ? Infinity : +opt('budget', 15) * 60000;
const checkpointMs = +opt('checkpoint', 0) * 60000;
const checkpointOut = opt('checkpoint-out');
if (!Number.isInteger(topN) || !Number.isInteger(targetRank) || targetRank < 1 || targetRank > topN)
  throw Error('目标名次必须是 1 到 --top 之间的整数');
if (!(budgetMs > 0 && (unlimited || budgetMs <= 2147483647)) || !Number.isFinite(checkpointMs) || checkpointMs < 0 ||
    checkpointMs > 2147483647 || checkpointMs > budgetMs || Boolean(checkpointOut) !== Boolean(checkpointMs) ||
    (checkpointOut && checkpointOut === opt('out')))
  throw Error('请检查时间预算和检查点，检查点需要独立的输出文件且不能晚于预算');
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

const proveHands = !args.includes('--np-only');
if (args.includes('--event-bonus') && args.includes('--extra-buffs')) throw Error('新旧加成参数不能混用');
const battleOptions = normalizeBattleOptions({
  pointBuffs:args.includes('--point-buffs') ? JSON.parse(readFileSync(opt('point-buffs'),'utf8').replace(/^\uFEFF/,'')) : undefined,
  manualEvent:args.includes('--event-bonus'),
  extraBuffs:args.includes('--extra-buffs') ? JSON.parse(readFileSync(opt('extra-buffs'),'utf8').replace(/^\uFEFF/,'')) : {},
  eventBonus:args.includes('--event-bonus') ? JSON.parse(readFileSync(opt('event-bonus'),'utf8').replace(/^\uFEFF/,'')) : {},
  random:parseRandom(opt('random',900)),critAll:+opt('crit-all',42),critFocus:+opt('crit-focus',25),coverage:+opt('coverage',100),
},questId);
validateBonusIds(battleOptions,data);
const settings = cells ? { cells } : {};
if (args.includes('--bond-target')) {
  settings.mode = 'target';
  settings.targetId = +opt('bond-target');
  if (!Number.isSafeInteger(settings.targetId) || !account.servants[settings.targetId])
    throw Error('--bond-target 必须指定已持有的己方从者 ID');
}
if (args.includes('--grand-id')) {
  const key = data.quests.find(q=>q.id===questId)?.grand?.key;
  const id = +opt('grand-id');
  if (!key || !account.grands.some(g=>g.key===key && g.svtId===id))
    throw Error('--grand-id 必须是账号在本次冠位战可用的冠位从者');
  settings.grandUse = { [key]:id };
}
const nameOf = (id) => {
  const sv = data.servants.find((x) => x.id === id);
  return sv ? (sv.cn ?? sv.jp) : String(id);
};
const ceName = (id) => {
  if (id == null) return '—';
  const c = data.ces.find((x) => x.id === id);
  return c ? (c.cn ?? c.jp) : String(id);
};

const {codeLevels}=await import('../src/solver/refineSelection.js');
const mcs = mysticCodeOptions(dataDir, codeLevels(data.mysticCodes,settings.practicalCodes)).all;
const engine = new EnginePool({
  exe: opt('exe', 'D:/dev/kitsuna-engine.exe'),
  dataDir,
  cacheDir: opt('cache', 'D:/dev/engine-cache'),
  workers: +opt('workers', 2),
});
const bonds = new BondPool({ data, dataUrl: new URL('../public/data/data.json', import.meta.url).href, workers: +opt('bond-threads', 4) });
bonds.start();
const t0 = Date.now();
let result, saved = false;
function savePoint(snapshot) {
  writeFileSync(checkpointOut, JSON.stringify({ ...snapshot, stats: {
    ...snapshot.stats, engineBusyMs: engine.stats.ms, engineCompleted: engine.stats.requests,
  } }, null, 1), { flag: 'wx' });
  saved = true;
}
try {
  const ready = await engine.start();
  if(args.includes('--no-wave-fast')){
    engine.suggestWaves=false;
    console.log('对照实验，关闭指定出卡面的快搜。');
  }
  checkEngineOptions(ready,proveHands,battleOptions);
  if(battleOptions.pointBuffs)console.log('本关活动点数档次',JSON.stringify(battleOptions.pointBuffs));
  console.log('己方和助战均按满职阶盘。冠位战生效的冠位按满冠位盘和最大统计。');
  if (!battleOptions.manualEvent) console.log('保留本地活动效果。额外乘区加成', JSON.stringify(battleOptions.extraBuffs));
  else console.log('旧版复现。从者活动攻击加成按手动输入，未填为零。场地和礼装另计。',
    Object.entries(battleOptions.eventBonus).map(([id,n])=>nameOf(+id)+' +'+n+'%').join('、'));
  console.log(proveHands ? '整场发牌覆盖要求 '+battleOptions.coverage+'%' : '仅宝具对照', '固定伤害乱数',
    (battleOptions.random/1000).toFixed(3),battleOptions.random===1100?'（手动测试值）':'',
    '全体和集星暴击所需星数',battleOptions.critAll,battleOptions.critFocus);
  if (ready.some((r) => r.replayProtocol !== 1 || !r.fastTrial)) {
    throw new Error('战斗引擎版本过旧。请在 engine 目录重新编译 bin/kitsuna_engine.dart，并用 --exe 指向新文件。');
  }
  console.log(`引擎就绪（${engine.workers.length} 个，${((Date.now() - t0) / 1000).toFixed(1)} 秒）`);
  result = await jointSearch({
    data,
    account,
    questId, locks, settings,
    phase: opt('phase') ? +opt('phase') : null,
    engine,
    bonds,
    mysticCodes: mcs,
    preferOwnGrand: !args.includes('--global-only'),
    splitSupport: !args.includes('--global-only'),
    battleOptions, proveHands, proveNp:ready.every(r=>r.proveNp===1), targetTier:opt('target-tier','all'), signal:controller.signal, budgetMs, topN, targetRank, targetScope:opt('target-scope', 'all'), checkpointMs: checkpointMs || undefined,
    onProgress(snapshot, checkpoint) {
      if (checkpoint && checkpointOut && !saved) savePoint(snapshot);
    },
    round1: { supports: +opt('supports', 4), mcs: +opt('mcs', 3) },
    log: (m) => console.log(m),
  });
  if (checkpointOut && !saved) savePoint(result);
  result.stats.engineBusyMs = engine.stats.ms;
  result.stats.engineCompleted = engine.stats.requests;
  if (check && !controller.signal.aborted) {
    const { verifySubstitutes } = await import('../src/solver/substitutes.js');
    try {
      result.substitutes = await verifySubstitutes({ result, engine, data, account, limit:check });
    } catch (error) {
      result.substituteError = String(error.message ?? error);
      console.warn('替代复核失败，保留搜索结果', result.substituteError);
      result.substitutes = [];
    }
    for (const row of result.substitutes) console.log(
      row.scope + ' 当前配置榜首原操作已验证助战 ' + row.confirmed.map(nameOf).join('、') +
      '。另测 ' + row.attempted + ' 人，未通过者仍可能有其他打法。');
  }
} finally {
  engine.stop();
  bonds.stop();
}

console.log(`\n${result.quest.name}（阶段 ${result.quest.phase}）`);
if (!battleOptions.manualEvent) {
  console.log('本地自动活动技能仅列已探测记录，生效条件见技能。',result.eventSkills?.length??0,'骑');
  for (const row of result.eventSkills??[]) console.log(nameOf(row.svtId),row.skills.map(sk=>sk.name+'（'+sk.id+'）'+(sk.detail??'')).join(' / '));
}
if (result.objective.mode==='target') console.log('指定从者',nameOf(result.objective.targetId),'，同分按全队总和排序');
const boards = [];
if (result.preferred) {
  const { ownGrand, supportBack, supportFront } = result.preferred;
  const prefix = ownGrand ? '己方冠位前排、' : '';
  if (ownGrand) boards.push(['优先 · 己方冠位前排（助战可在前排）', ownGrand]);
  boards.push([prefix + '助战后排（仍需匹配羁绊礼装）', supportBack],
    [prefix + '助战前排（列出已验证的助战）', supportFront]);
  console.log(`\n${prefix}助战前排减后排的榜首羁绊差（正值表示前排更高）`);
  for (const [t, d] of Object.entries(result.frontMinusBack)) {
    const text = d ? `已找到的差值 ${d.observed}，当前范围内最优差值在 [${d.lower}, ${d.upper}]`
      : '至少一侧没有已验证方案，无法比较';
    console.log(`  ${TIER_NAMES[t]} ${text}`);
  }
}
boards.push(['全局', result]);
for (const [label, board] of boards) {
  console.log(`\n—— ${label} ——`);
  if (board !== result && board.initialUpper == null) {
    console.log('按当前编成条件，该站位没有候选。');
    continue;
  }
  console.log('忽略战斗的最高羁绊',board.initialUpper ?? '—');
  printTiers(board.tiers);
}
function printTiers(tiers) {
  for (const r of Object.values(tiers)) {
    console.log(`\n== ${r.name}：${r.results.length ? `找到 ${r.results.length} 套` : '没有找到'}${r.proven ? '（当前搜索范围内的羁绊名次已证明）' : ''}`);
    r.results.forEach((e, i) => {
      const front = e.layout.slice(0, 3).map((c) => (c?.kind === 'own' ? `${nameOf(c.id)}[${ceName(c.ces[0])}${c.ces[1] != null ? '+' + ceName(c.ces[1]) : ''}]` : c?.kind === 'support' ? `助战 ${nameOf(e.support)}[${c.ces.map(ceName).join('+')}]` : '—'));
      const back = e.layout.slice(3).map((c) => (c?.kind === 'own' ? nameOf(c.id) : c?.kind === 'support' ? '助战' + (e.support ? nameOf(e.support) : '') + '（后排，' + c.ces.map(ceName).join('+') + '）' : '—'));
      console.log(`  ${i + 1}. 羁绊 ${e.bond}${e.totalBond!=null?'（全队 '+e.totalBond+'）':''}  前排：${front.join('、')}  后排：${back.join('、')}`);
      console.log(`     魔术礼装：${e.mysticCode?.name ?? '无'}；已验证的最低档：${TIER_NAMES[e.lowestTier]}${e.ownBondCeNp50 ? '；己方冠位羁绊礼装格用开局 NP 50%' : ''}${e.supportBondCeNp50 ? '；助战羁绊礼装格用开局 NP 50%' : ''}`);
      for (const tr of e.training) console.log(`     培养 ${nameOf(tr.svtId)}：${tr.changes.join('，')}`);
      if (e.verification.kind === 'byHand') {
        console.log('     已验证整场发牌覆盖',coverageLabel(e.verification), '（当前模拟条件）');
        console.log('     按手牌分支操作。使用 --out 保存完整策略，见 verification.strategy。');
        if(e.verification.plan?.length) console.log('     以下仅列固定前缀，完整三卡与洗牌操作请查看策略。');
      }
      for (const w of e.verification.plan ?? []) {
        const sk = (w.skills ?? []).map(skillLabel).join('、');
        const enemy = w.enemyTarget == null ? '' : '选敌' + (w.enemyTarget + 1) + '号，';
        console.log('     第 ' + w.wave + ' 面，' + (sk || '不开技能') + '。' + enemy +
          '宝具 ' + (w.nps ?? []).map(n => n + 1 + '号').join('→'));
      }
    });
    for (const [i, bound] of r.rankBounds.entries()) {
      console.log(`  第 ${i + 1} 名分数上界 ${bound.upper}，差距 ${bound.gap}${bound.proven ? '（当前范围内分数已证）' : bound.gap===0 ? '（本人分数已证，全队同分排序未定）' : ''}`);
    }
    for (const [i,b] of r.rankBounds.entries()) if (b.npGap != null)
      console.log('  第',i+1,proveHands?'名手牌模型上界':'名宝具模型上界',b.npUpper,'差距',b.npGap,'（'+b.npGapPercent+'%）',b.npProven?'模型内已证':'未证');
    if (result.stats.proof.enabled && r.npRemainingUpper===null && r.results.length<result.stats.targetRank)
      console.log('  当前战斗模型内没有更多候选。');
    if (r.openBound != null) console.log(`  未展开分支上界 ${r.openBound}`);
    if (r.unverifiedCount) console.log(`  仍可能进榜的未决分支 ${r.unverifiedCount} 个，最高 ${r.unverifiedAbove[0].bond}`);
  }
}
const st = result.stats;
if (st.proof.enabled) console.log("数学检查",st.proof.boundChecks,"排除",st.proof.boundRejected,"未决",st.proof.boundUnknown,"额外布局",st.proof.layouts);
if (st.proof.enabled) console.log('第二阶段已展开',st.proof.nodes,'个操作节点，完整排除',st.proof.exhausted,'个固定配置，未决异常',st.proof.unknown);
const tierLabel = st.targetTier === 'all' ? '各档' : TIER_NAMES[st.targetTier];
console.log('停止目标', st.targetScope, tierLabel+'前', st.targetRank, '名。', {
  blocked:'仍有无法判定的输入，证明受阻。',npProven:'当前战斗模型内目标已证，不能推及未建模的打法。',cancelled:'已停止，保留已验证结果。',proven:'目标分数已证。',budget:'已到时间上限，仍有未决分支。',exhausted:'当前算法没有更多尝试，目标仍未证明。'
}[st.stopReason]);
for(const b of st.proof.blockers??[])console.warn('未决输入',b);
if (st.error) console.warn('引擎错误', st.error, st.engineErrors);
console.log(`按一般上界判断，全局目标为${tierLabel}前 ${targetRank} 名分数，${st.targetProven ? '当前范围内已证明' : '尚未全部证明'}`);
if (st.firstPassMs != null) console.log(`首次通过用时 ${(st.firstPassMs / 1000).toFixed(1)} 秒`);
console.log(`\n用时 ${(st.ms / 1000).toFixed(0)} 秒；看了 ${st.fronts} 个前排，验证 ${st.verifies} 次，羁绊优化 ${st.optimizerCalls} 次；己方候选 ${st.pool} 骑，助战候选 ${st.supports} 骑${st.searchedAll ? '；剩余分支不能改善各档榜单或已全部展开' : ''}`);
console.log(`假设：\n  ${result.assumptions.join('\n  ')}`);
if (opt('out')) {
  writeFileSync(opt('out'), JSON.stringify(result, null, 1));
  console.log(`完整结果：${opt('out')}`);
}
process.exit(0);
