// 复核实战榜单（含普通本）。只输出复核结论，不保存账号或战斗输入。
// node scripts/audit-grand.mjs 账号文件 输出.json 榜单1.json [榜单2.json ...]
// 可用 KITSUNA_ENGINE、KITSUNA_DATA、KITSUNA_CACHE 指定本地引擎和数据。
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { replayRequest, checkReplay } from '../src/solver/substitutes.js';
import { EnginePool } from '../src/solver/engine.js';
import { inventory } from '../src/solver/inventory.js';
import { auditInventoryLayout } from '../src/solver/auditInventory.js';
import { createTraining } from '../src/solver/training.js';
import { TIERS } from '../src/solver/tiers.js';
import { DEFAULT_SETTINGS, buildInput } from '../src/core/input.js';
import { prepareSupport } from '../src/solver/supportLayouts.js';
import { evaluateLayout } from '../src/core/bond.js';
import { applyAccount, buildAccount, readLoginFile } from '../src/account/toplogin.js';

const [accountFile, output, ...boards] = process.argv.slice(2);
if (!accountFile || !output || !boards.length) throw Error('请提供账号文件、复核输出路径和至少一份实战榜单');
const exe = process.env.KITSUNA_ENGINE ?? 'D:/dev/kitsuna-engine.exe';
const read = path => readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
const sha = value => createHash('sha256').update(value).digest('hex');
const data = JSON.parse(read(new URL('../public/data/data.json', import.meta.url)));
const text = read(accountFile);
const parsed = JSON.parse(text);
const account = parsed.kind === 'kitsuna-account' ? parsed : buildAccount(readLoginFile(text), data);
const settings = applyAccount(structuredClone(DEFAULT_SETTINGS), account, data).settings;
const pool = new EnginePool({
  exe, workers: 1,
  dataDir: process.env.KITSUNA_DATA ?? 'D:/dev/chaldea-data/dist', cacheDir: process.env.KITSUNA_CACHE ?? 'D:/dev/engine-cache',
});
const cache = new Map();

async function replay(req) {
  const key = sha(JSON.stringify(req));
  if (cache.has(key)) return cache.get(key);
  const r = await pool.request(req);
  const check = checkReplay(req, r);
  const result = {
    caseId: key.slice(0, 16), ...check,
    warningCount: r.warnings?.length ?? 0,
    ...(!check.replayOK && { status: r.status ?? 'error', hintHit: !!r.hintHit, replayVerified: !!r.replayVerified }),
  };
  cache.set(key, result);
  return result;
}

const report = { engineSha256: sha(readFileSync(exe)), quests: [] };
try {
  const ready = await pool.start();
  if (ready.some((r) => r.replayProtocol !== 1)) throw Error('请重新编译支持独立重放的引擎');
  for (const file of boards) {
    const raw = read(file);
    const board = JSON.parse(raw);
    const id = board.quest.id;
    const quest = { ...board.quest,id, phase: board.quest.phase, activeGrandIds:board.quest.activeGrandIds,
      battleOptions:board.quest.battleOptions ?? board.battleOptions, proveHands:board.quest.proveHands ?? board.stats?.proof?.hands };
    if(Object.keys(quest.battleOptions?.pointBuffs??{}).length && ready.some(r=>r.pointBuffs!==1))
      throw Error('请更新支持活动点数档次校验的引擎');
    if (quest.battleOptions?.extraBuffs && !quest.battleOptions.manualEvent && ready.some(r=>r.extraBuffs!==1))
      throw Error('请更新支持自动活动效果和额外乘区加成的引擎');
    if (quest.battleOptions?.manualEvent && ready.some(r=>r.manualEvent!==1)) throw Error('请更新支持手动活动加成的引擎');
    if (quest.proveHands && ready.some(r=>r.proveHands!==1)) throw Error('请更新支持手牌策略重放的引擎');
    const key = data.quests.find(q=>q.id===id)?.grand?.key;
    const grandUse = { [key]:quest.activeGrandIds?.[0] };
    Object.assign(settings,{forms:board.source?.forms??{},costLimit:board.source?.costLimit??settings.costLimit});
    const objective = board.objective ?? {mode:'team'};
    // 编队锁定的礼装（2026-12-11 起按格子里填的突破和等级建锁定副本）：榜单的 locks.cells 存的是那次计算的锁定副本编号，
    // 真实编号和填的值在结果的 ceBuilds（locked）里。按原格子顺序重建，锁定副本编号才和 locks.cells 对得上
    const lockBuild=(i,k)=>{
      for(const group of [board,...Object.values(board.preferred??{})])for(const tier of TIERS)
        for(const r of group.tiers?.[tier]?.results??[]){const b=r.layout?.[i]?.ceBuilds?.[k];if(b?.locked)return b;}
      return null;
    };
    const lockCells=(board.locks?.cells??Array(6).fill(null)).map((c,i)=>{
      if(!c||c.kind==='support')return null;
      const builds=(c.ces??[]).map((v,k)=>Number.isInteger(v)?lockBuild(i,k):null);
      if(!builds.some(Boolean))return null;
      return {...c,ces:(c.ces??[]).map((v,k)=>builds[k]?.id??v),ceStats:builds.map(b=>b&&{limitCount:b.limitCount??(b.limitBreak?4:0),lv:b.lv})};
    });
    const inv=inventory(data,account,{...settings,cells:lockCells});
    const base = buildInput(inv.data, { ...inv.settings, ...objective, grandUse, questId: id, questPhase: quest.phase,
      topN: 1, cells: board.locks?.cells ?? Array(6).fill(null) });
    if (base.error || base.phase !== quest.phase) throw Error('关卡输入不匹配');
    const rows = [];
    for (const [scope, group] of Object.entries({global: board, ...board.preferred})) {
      for (const tier of TIERS) {
        for (const [i, entry] of (group.tiers[tier]?.results ?? []).entries()) {
          const cells = [...(board.locks?.cells ?? Array(6).fill(null))];
          const modern=entry.layout.some(c=>c?.ceBuilds);
          const encoded=modern?auditInventoryLayout(inv,entry.layout,cells):entry.layout;
          const index = entry.layout.findIndex(c => c?.kind === 'support');
          cells[index] = entry.layout[index];
          const prepared = prepareSupport(modern?inv.data:data, { ...(modern?inv.settings:settings), ...objective, grandUse, questId:id, questPhase:quest.phase,
            cells, supportMlb:entry.supportMlb });
          const input = buildInput(prepared.data, prepared.settings);
          if (input.error) throw Error(input.error);
          const scored = evaluateLayout(input.inp, { cells: prepared.encode(encoded) });
          const computed = objective.mode === 'target' ? scored.target : scored.total;
          const bondOK = computed === entry.bond && (objective.mode!=='target' || entry.totalBond===scored.total)
            && scored.problems.length === 0;
          const front = entry.layout.slice(0, 3);
          const hasGrand = front.some(c => c?.kind === 'own' && c.id === base.inp.grandId);
          const supportFront = front.some(c => c?.kind === 'support');
          const locks = board.locks ?? {};
          const slot = entry.layout.findIndex(c => c?.kind === 'support') + 1;
          const lockOK = (!locks.supportIds || locks.supportIds.includes(entry.support)) &&
            (!locks.supportSlot || slot === locks.supportSlot) &&
            (!locks.supportRow || supportFront === (locks.supportRow === 'front')) &&
            Object.entries(locks.ownSlots ?? {}).every(([pos,id]) => entry.layout[pos-1]?.id === id) &&
            (locks.cells ?? []).every((c,i) => !c || ((c.kind === 'support' ? entry.layout[i]?.kind === 'support' : entry.layout[i]?.id === c.id) &&
              (c.ces ?? []).every((ce,k) => ce === 'auto' || ce === (encoded[i]?.ces[k] ?? null))));
          const scopeOK = lockOK && supportFront === entry.supFront && (scope === 'global' || !base.inp.grandQuest || hasGrand) &&
            (scope !== 'supportBack' || !supportFront) && (scope !== 'supportFront' || supportFront);
          // Reclassify actual training independently when the input domain
          // was exported. Older preset-only reports did not save inventory.
          const used=entry.currentTeam && board.trainingOptions!=null
            ? createTraining({account,options:{...board.trainingOptions,expanded:true}}).identify(entry.currentTeam,entry.battleTeam)
            : entry.lowestTier;
          const tierOK = used!=null && TIERS.indexOf(used)<=TIERS.indexOf(entry.lowestTier) && TIERS.includes(entry.lowestTier) && TIERS.indexOf(entry.lowestTier) <= TIERS.indexOf(tier);
          const result = { ...await replay(replayRequest({ entry, quest, data, account, locks })) };
          if (entry.verification.kind==='byHand' && (result.coveragePercent!==entry.verification.coveragePercent ||
            (entry.verification.coverageFraction && JSON.stringify(result.coverageFraction)!==JSON.stringify(entry.verification.coverageFraction)))) result.sameTrace=false;
          rows.push({ scope, scopeOK, tier, rank: i + 1, bond: entry.bond, usedTier: entry.lowestTier, tierOK, bondOK,
            ...(!bondOK && { computed, computedTotal: scored.total, problems: scored.problems.length }), ...result,
            passed: scopeOK && bondOK && tierOK && result.replayOK && result.sameTrace });
        }
      }
    }
    report.quests.push({ ...quest, sourceSha256: sha(raw), rows });
  }
} finally {
  pool.stop();
}
const rows = report.quests.flatMap(q => q.rows);
report.summary = {
  rows: rows.length, uniqueRequests: cache.size, passed: rows.filter(x => x.passed).length,
  replayFailures: rows.filter(x => !x.replayOK).length, bondFailures: rows.filter(x => !x.bondOK).length,
  tierFailures: rows.filter(x => !x.tierOK).length, traceDifferences: rows.filter(x => !x.sameTrace).length,
  rowsWithWarnings: rows.filter(x => x.warningCount).length,
};
writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report.summary));
if (!rows.length || report.summary.passed !== rows.length) process.exitCode = 1;
