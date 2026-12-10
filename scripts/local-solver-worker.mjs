import {freemem,availableParallelism,homedir} from 'node:os';
import {getHeapStatistics} from 'node:v8';
import {mkdirSync,appendFileSync} from 'node:fs';
import {join} from 'node:path';
import {workerCount,ENGINE_MIB,RESERVE_MIB} from '../src/solver/practicalSchedule.js';
let lastProgress,pressureStop=false,monitor;
function diagnostic(data){
  try{
    const dir=join(process.env.KITSUNA_HOME||process.env.LOCALAPPDATA&&join(process.env.LOCALAPPDATA,'FGO_Kitsuna')||join(homedir(),'FGO_Kitsuna'),'logs');
    mkdirSync(dir,{recursive:true});
    appendFileSync(join(dir,'solver.log'),JSON.stringify({at:new Date().toISOString(),pid:process.pid,...data})+'\n');
  }catch{} // 日志写入失败不影响返回榜单
}
process.on('uncaughtExceptionMonitor',e=>diagnostic({stack:e.stack}));
// 只由本地开发服务器通过 IPC 调用，不写入账号或榜单。
import {routes,review} from './clear-routes.mjs';
import {history} from './search-history.mjs';
import {openCheckpoint,engineStamp} from '../src/solver/checkpoint.js';
import { packUpdates } from '../src/ui/hand-strategy.js';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { EnginePool } from '../src/solver/engine.js';
import { BondPool } from '../src/solver/bondPool.js';
import { mysticCodeOptions } from '../src/solver/mystic.js';
import { TIERS } from '../src/solver/tiers.js';
import { normalizeBattleOptions, checkEngineOptions, validateBonusIds } from '../src/solver/battleOptions.js';
import { jointSearch } from '../src/solver/search.js';
import { verifyPlaybook, canAuditPlaybook } from '../src/solver/playbook-verify.js';
import { phaseOf } from '../src/core/quest.js';

// 网页数据 data.json：桌面版用 KITSUNA_SITE_DATA 指定（可能是自动更新后的版本），开发时读 public/data。
const siteData = () => process.env.KITSUNA_SITE_DATA ? pathToFileURL(process.env.KITSUNA_SITE_DATA) : new URL('../public/data/data.json', import.meta.url);
let engine, bonds;
const controller = new AbortController();
const { signal } = controller;
function cleanup() {
  engine?.stop();
  bonds?.stop();
  engine = bonds = null;
}
function stop() {
  cleanup();
  process.exit(0);
}
for (const signal of ['disconnect', 'SIGTERM', 'SIGINT']) process.once(signal, stop);
let compact;
// 新实战计算的结果（result.practical）格式不同，不压缩
const pack = msg => compact && msg.result && !msg.result.practical ? { ...msg, ...compact(msg.result) } : msg;
const send = (msg) => { if (process.connected) process.send(pack(msg)); };

async function solve({ routeReview,inspectQuest,checkpointId, resume, refine, practicalRefine, traceRequest, playbookRequest, rearRequest, rearCheck, ceRequest, practical, account, settings, battleOptions: suppliedOptions, locks, minutes, unlimited = false, targetScope = 'all', targetTier = 'all', restr, version, substitutes = 0 }) {
  if(routeReview){
    const exe=process.env.KITSUNA_ENGINE??'D:/dev/kitsuna-engine.exe',dataDir=process.env.KITSUNA_DATA??'D:/dev/chaldea-data/dist';
    const store=routes(routeReview.id);
    engine=new EnginePool({exe,dataDir,cacheDir:process.env.KITSUNA_CACHE??'D:/dev/engine-cache',workers:1});
    await engine.start();
    return review(store,routeReview.k,engineStamp(exe,dataDir),engine,signal,
      p=>send({type:'status',message:'手动复核进行中 · '+(p.nodes??0)+' 个节点'}),routeReview.extended===true);
  }
  if(inspectQuest){
    const {id,phase,enemyHash}=inspectQuest;
    if(!Number.isSafeInteger(id)||id<=0||!Number.isSafeInteger(phase)||phase<=0||
        (enemyHash!=null&&!/^[A-Za-z0-9_-]{1,128}$/.test(enemyHash)))throw Error('请核对关卡、阶段和敌方版本');
    engine=new EnginePool({exe:process.env.KITSUNA_ENGINE??'D:/dev/kitsuna-engine.exe',
      dataDir:process.env.KITSUNA_DATA??'D:/dev/chaldea-data/dist',cacheDir:process.env.KITSUNA_CACHE??'D:/dev/engine-cache',workers:1});
    const [ready]=await engine.start();
    if(ready.fieldReleases!==1)throw Error('请更新支持场地条件的引擎');
    const r=await engine.request({mode:'rearCatalog',quest:{id,phase,...(enemyHash?{enemyHash}:{})}});
    if(!r.ok)throw Error(r.error??'无法读取场地条件');
    return {groups:r.fieldReleases??[],mechanics:r.questMechanics,enemyHash:r.enemyHash};
  }
  if (account?.kind !== 'kitsuna-account' || !account.servants || !account.ces || !account.mysticCodes)
    throw Error('请先在账号页导入并保存账号');
  if (account.region !== 'JP') throw Error('实战计算目前只支持日服账号');
  const dataDir = process.env.KITSUNA_DATA ?? 'D:/dev/chaldea-data/dist';
  const exe=process.env.KITSUNA_ENGINE??'D:/dev/kitsuna-engine.exe';
  if(rearRequest){
    // 后排可换成（SPEC 第 10 节 2026-12-07）：只算羁绊，用搜索核对分数的同一套计算，不启动引擎
    const data=JSON.parse(readFileSync(siteData(),'utf8'));
    if(data.generatedAt!==version)throw Error('数据已更新，请刷新后重试');
    const {rearAlternatives}=await import('../src/solver/rearSwaps.js');
    const {entry,quest,locks,settings:runSettings,restr:runRestr}=rearRequest;
    return {rear:rearAlternatives({entry,quest,account,settings:runSettings,data,locks,restr:runRestr})};
  }
  if(refine||practicalRefine||traceRequest||playbookRequest||rearCheck||ceRequest){
    // 打法审核只给已经验证过关的结果做：先查结果本身（不过关就不启动引擎），拿到发牌设置后再按所选覆盖率查一次
    if(playbookRequest&&!canAuditPlaybook(playbookRequest.entry?.verification,95))throw Error('只能给已经验证过关的结果生成打法');
    const data=JSON.parse(readFileSync(siteData(),'utf8'));
    if(data.generatedAt!==version)throw Error('数据已更新，请刷新后重试');
    const engineT0=Date.now();
    // 精细降配（新实战计算）开始和重算时多开几个引擎同时试（用户 2026-12-10），按“给电脑留的空闲内存”，最多 4 个；只核对一套时开 1 个
    let workers=1;
    if(practicalRefine&&practicalRefine.mode!=='check'){
      const {moreEngines}=await import('../src/solver/practicalSettings.js');
      workers=1+Math.max(0,Math.min(3,availableParallelism()-3,moreEngines({free:freemem(),bondThreads:0,keepFreeGB:practicalRefine.keepFreeGB??2})));
    }
    engine=new EnginePool({exe,dataDir,cacheDir:process.env.KITSUNA_CACHE??'D:/dev/engine-cache',workers});
    const started=await engine.start();
    const engineStartMs=Date.now()-engineT0;
    if(practicalRefine){
      // 新实战计算的精细降配（SPEC 第 10 节 2026-12-10）：只降 ATK 和追加技能；技能、宝具照原打法，普通卡按最弱牌规则当场判断。
      // mode：start 开始（找影响这关的追加技能、两个起点、谁和谁联动）；need 按页面上定下的值重算几位最少要的 ATK；check 核对整套
      const {entry,mode,state,which}=practicalRefine;
      const pr=await import('../src/solver/practicalRefine.js');
      const curves=pr.atkCurves(dataDir,entry.battleTeam.slice(0,3).filter(Boolean).map(t=>t.svtId));
      const model=pr.refineModel({entry,curves});
      let checks=0,stage='',last=0;
      const tell=()=>{if(Date.now()-last>=1000){last=Date.now();send({type:'progress',result:{practicalRefine:{stage,checks,partial:true}}});}};
      const ctx={entry,model,width:engine.workers.length,check:pr.makeCheck({entry,ask:req=>engine.request(req),onCheck:n=>{checks=n;tell();}})};
      const t0=Date.now();
      if(mode==='start'){
        const r=await pr.refineStart(ctx,{signal,onStage:x=>{stage=x;last=0;tell();}});
        return {practicalRefine:{model,...r,checks,seconds:(Date.now()-t0)/1000,engineMs:ctx.check.ms,sims:ctx.check.sims,engineStartMs,engines:engine.workers.length}};
      }
      if(mode==='need'){
        // 几位各算各的（按页面上现在的选择），同时发
        const needs={};
        await Promise.all((which??[]).map(async i=>{needs[i]=await pr.needS(ctx,state,i);}));
        return {practicalRefine:{needs,checks,seconds:(Date.now()-t0)/1000}};
      }
      if(mode==='check')return {practicalRefine:{ok:await ctx.check(pr.teamOf(ctx,state)),checks}};
      throw Error('精细降配的请求不对');
    }
    if(playbookRequest){
      // 打法审核（SPEC 第 10 节 2026-12-07）：只给已经验证过关的结果做，只在用户点开打法时由界面发起。
      // 结论只决定打法栏怎么写，不写回榜单，不改变这套配置过不过关。
      const {entry,quest,locks}=playbookRequest;
      const v=entry?.verification;
      const {replayRequest}=await import('../src/solver/substitutes.js');
      const request=replayRequest({entry,quest,data,account,locks,baseOnly:true});
      if(!canAuditPlaybook(v,request.options?.coverage))throw Error('只能给已经验证过关的结果生成打法');
      if(!started.every(r=>r.auditPolicy===1))throw Error('请更新本机战斗引擎，需要支持打法审核');
      const playbook=await verifyPlaybook({strategy:v.strategy,request,engine,signal,
        onProgress:p=>send({type:'progress',result:{playbook:p,partial:true}})});
      return {playbook};
    }
    if(ceRequest){
      // 精细降配的前排礼装攻击力（SPEC 第 10 节 2026-12-08）：按这条结果的打法找每位前排的礼装攻击力下限，
      // 再按下限让羁绊计算器分配礼装，用最终编成重放确认。只在界面上显示，不改这条结果的名次和结论。
      const {frontCeFloors}=await import('../src/solver/ceFloors.js');
      const {entry,quest,locks,settings:runSettings,restr:runRestr}=ceRequest;
      return {ceFloors:await frontCeFloors({entry,quest,locks,settings:runSettings,restr:runRestr,account,data,engine,dataDir,signal,
        onProgress:p=>send({type:'progress',result:{ceProgress:p}})})};
    }
    if(rearCheck){
      // 换了后排一格：用这条结果的同一套打法重放，全部发牌照样过（达到所选覆盖率）才算核对通过
      const {entry,quest,locks,swap}=rearCheck;
      const {rearReplayRequest}=await import('../src/solver/rearSwaps.js');
      const {checkReplay}=await import('../src/solver/substitutes.js');
      const req=rearReplayRequest({entry,quest,account,data,locks,swap});
      const r=await engine.request(req);
      const c=checkReplay(req,r);
      return {rearCheck:{ok:!!c.replayOK,coveragePercent:c.coveragePercent??null,
        reason:c.replayOK?'':String(r.reason??r.error??'同一套打法没能全部通过')}};
    }
    if(traceRequest){
      const {entry,quest,locks,branchIndices}=traceRequest;
      const {replayRequest}=await import('../src/solver/substitutes.js');
      const req=replayRequest({entry,quest,data,account,locks});
      const r=await engine.request({...req,mode:'traceHands',branchIndices});
      if(!r.pathVerified)throw Error(r.error??r.reason??'路径未通过复核');
      return {trace:r.trace};
    }
    const {refineTraining}=await import('../src/solver/refineTraining.js');
    return refineTraining({...refine,account,data,engine,signal,onProgress:result=>send({type:'progress',result})});
  }
  if (!['team','target'].includes(settings?.mode)) throw Error('请选择全队或特定从者模式');
  if (typeof unlimited !== 'boolean' || (!unlimited && (!Number.isFinite(minutes) || minutes <= 0 || minutes * 60000 > 2147483647)))
    throw Error('请检查时间预算');
  if (!['all', 'global', 'ownGrand', 'supportFront', 'supportBack'].includes(targetScope)) throw Error('请检查证明目标');
  if (targetTier !== 'all' && !TIERS.includes(targetTier)) throw Error('请检查目标培养档');
  if (!Number.isSafeInteger(settings.topN) || settings.topN < 1) throw Error('请检查榜单长度');
  if (!Number.isSafeInteger(substitutes) || substitutes < 0) throw Error('请检查替代助战复核数量');
  const battleOptions = normalizeBattleOptions(suppliedOptions,settings.questId);
  const file = siteData();
  const data = JSON.parse(readFileSync(file, 'utf8'));
  validateBonusIds(battleOptions,data);
  if (data.generatedAt !== version) throw Error('页面与本机游戏数据版本不同，请刷新后重试');
  const quest = data.quests.find(q => q.id === settings.questId);
  if (!quest) throw Error('请先选择关卡');
  if (targetScope === 'ownGrand' && quest.kind !== 'grand') throw Error('普通本不能选择己方冠位首发榜');
  const phase = phaseOf(quest, settings.questPhase)[0];
  if (!quest.kind && !quest.r?.[phase]) {
    if (restr?.v !== 2) throw Error('尚未取得关卡编成限制，请读取成功后重试');
    (quest.r ??= {})[phase] = restr;
  }
  if (quest.r?.[phase]?.notes?.length) throw Error('该关卡有未处理的编成限制，暂不能验证');
  if (quest.kind === 'grand' && !settings.grandSupport2) throw Error('冠位战实战计算目前只支持冠位助战');
  // 新实战计算（SPEC 第 10 节 2026-12-10）：普通多面本走 practicalRun.js；冠位战照旧；试伤发现是单面本时退回原来的搜索
  // 页面已经知道是单面本（practical.waves === 1，用户 2026-12-11 起数据里有面数）就直接用原来的搜索，候选页面已按单面本的默认算好
  if (practical && quest.kind !== 'grand' && practical.waves !== 1) {
    const r = await runPracticalJob({ practical, account, settings, data, file, quest, phase, battleOptions, minutes, unlimited });
    if (!r.singleWave) return r;
    // 新算法开的引擎先关掉（以前漏关，原来的搜索开自己的引擎后，这些引擎一直占着内存到计算结束）
    engine?.stop();
    engine = null;
    // 单面本（用户 2026-12-11）：候选从者默认三层全选。这关没设过时按单面本的默认重算候选；告诉页面记下“单面本”，页面的默认跟着换
    if (practical.waveKey) send({ type: 'questWaves', key: practical.waveKey, waves: 1 });
    const { withQuestCandidates } = await import('../src/solver/practicalSettings.js');
    const { questCategory } = await import('../src/core/input.js');
    settings = { ...settings, candidates: withQuestCandidates({ ...settings, ...practical.s }, { data, account, quest, questCategory, waves: 1 }).candidates };
    send({ type: 'status', message: '这是单面本，用原来的搜索' });
  }
  const mysticCodes = mysticCodeOptions(dataDir, account.mysticCodes).all;
  engine = new EnginePool({
    exe: process.env.KITSUNA_ENGINE ?? 'D:/dev/kitsuna-engine.exe',
    dataDir, cacheDir: process.env.KITSUNA_CACHE ?? 'D:/dev/engine-cache', workers: Math.min(2,workerCount(freemem(),availableParallelism())),
  });
  bonds = new BondPool({ data, dataUrl: file.href, workers: 2 });
  bonds.start();
  const ready = await engine.start();
  checkEngineOptions(ready,true,battleOptions);
  if(ready.some(r=>r.simpleRules!==1))throw Error('请更新支持简明打法证明的战斗引擎');
  if(!engine.battleForms||!engine.rearTeam||ready.some(r=>r.probability!==1||r.fieldReleases!==1||r.enemyVariants!==1))throw Error("请更新本机战斗引擎，需要支持六人、外观、概率门槛、敌方版本和场地条件");
  if (ready.some(r => r.replayProtocol !== 1 || !r.fastTrial)) throw Error('请先重新编译支持重放验证的战斗引擎');
  send({ type: 'status', message: '引擎已就绪。纯羁绊上限算出后约每两秒刷新，达到提示线时即时更新。点击停止会返回当前榜单。' });
  const stamp=engineStamp(exe,dataDir);
  let hot=0,ticks=0;
  monitor=setInterval(()=>{
    const {used_heap_size:heap,heap_size_limit:limit}=getHeapStatistics();
    if(++ticks%15===0)diagnostic({heap,limit,rss:process.memoryUsage().rss,workers:engine?.workers.length,service:lastProgress?.stats?.waveSearch?.service});
    hot=heap>limit*.70?hot+1:0;
    if(!signal.aborted&&(hot>=3||heap>limit*.84)){
      pressureStop=true;diagnostic({reason:'heap-pressure',heap,limit});controller.abort();
    }
  },2000);
  monitor.unref();
  const source={region:'JP',version,dataVersion:data.version,engine:stamp,startedAt:new Date().toISOString(),
    rosterMode:account.rosterMode??'owned',forms:settings.forms,costLimit:settings.costLimit,
    battleCEs:settings.battleCEs,candidates:settings.candidates,cells:settings.cells,restr};
  const result = await jointSearch({source,expandPool:async()=>{
      // 初始两进程已载入数据，只按此时的剩余内存增加。每增加一个再测一次。
      const initial=engine.workers.length;
      const limit=workerCount(freemem()+initial*ENGINE_MIB*1048576,availableParallelism());
      while(!signal.aborted&&engine.workers.length<limit&&freemem()>=(RESERVE_MIB+ENGINE_MIB)*1048576){
        await engine.start(1);
      }
      send({type:'status',message:'多面实战使用 '+engine.workers.length+' 个战斗引擎'});
      return engine.workers.length;
    },routeStore:checkpointId?()=>routes(checkpointId):null,history:checkpointId?()=>history(checkpointId,quest.id):null,onFields:(groups,mechanics)=>send({type:"fields",groups,mechanics}),
    account, settings, locks, data, questId: quest.id, phase, engine, bonds, mysticCodes,
    checkpoint:checkpointId?(questDigest,fieldDigest)=>openCheckpoint({id:checkpointId,resume,
      identity:{account,settings,locks,battleOptions,targetTier,targetScope,restr,version,phase,questDigest,fieldDigest,
        engine:stamp}}):undefined,
    signal, battleOptions, practical:true, simpleRules:true, proveHands:true, proveNp: ready.every(r => r.proveNp === 1),
    // 多面实战只追比当前第一名更高的解（用户 2026-12-09）：目标名次第 1 名，榜单仍按 topN 保留。
    // 找到一个解后，羁绊上界不超过第一名的组合都不再试；新找到的解排第一，其余依次下移，满了挤掉最低的。
    // 单面本照旧证明前 topN 名（SPEC review.5）。是不是多面由联合搜索探测后决定（practicalTargetRank）。
    // 多面本选“全部适用榜单”时只追全局榜第一名（practicalScope）；分类榜照样显示顺带找到的结果。
    preferOwnGrand: true, splitSupport: true, targetTier, targetScope, targetRank: settings.topN, practicalTargetRank: 1, practicalScope: 'global', topN: settings.topN,
    budgetMs: unlimited ? Infinity : minutes * 60000, liveProgressMs: 2000,
    // The complete archive travels with done (or once before an optional substitute check).
    onProgress: result => { if(!result.verifiedArchive){lastProgress=result;send({ type: 'progress', result });} },
  });
  if (substitutes && !signal.aborted) {
    send({ type: 'progress', result });
    send({ type: 'status', message: '搜索已结束。正在额外重放替代助战，可随时停止并保留榜单。' });
    try {
      const { verifySubstitutes } = await import('../src/solver/substitutes.js');
      // 搜索已完成。停止复核时直接保留完整搜索榜单，不公布尚未核实的替代名单。
      const stopped = new Promise(resolve => {
        if (signal.aborted) resolve(null);
        else signal.addEventListener('abort', () => resolve(null), { once: true });
      });
      const rows = signal.aborted ? null : await Promise.race([
        verifySubstitutes({ result, engine, data, account, limit: substitutes }), stopped,
      ]);
      if (rows == null) result.substitutesCancelled = true;
      else result.substitutes = rows;
    } catch (error) {
      result.substituteError = String(error.message ?? error);
    }
  }
  return result;
}

// 新实战计算：引擎个数、后台线程、停止条件都来自页面设置（practical.s）
async function runPracticalJob({ practical, account, settings, data, file, quest, phase, battleOptions, minutes, unlimited }) {
  const { runPractical, startEngines } = await import('../src/solver/practicalRun.js');
  const { stopAndSpeed } = await import('../src/solver/practicalSettings.js');
  const s = { ...settings, ...practical.s };
  const speed = stopAndSpeed(s);
  const dataDir = process.env.KITSUNA_DATA ?? 'D:/dev/chaldea-data/dist';
  // 引擎个数（用户 2026-12-10）：按“给电脑留的空闲内存”定（startEngines），算的过程中由 runPractical 增减
  engine = new EnginePool({ exe: process.env.KITSUNA_ENGINE ?? 'D:/dev/kitsuna-engine.exe', dataDir,
    cacheDir: process.env.KITSUNA_CACHE ?? 'D:/dev/engine-cache', workers: 1 });
  const { engines, ready, note: count, max, grow } = await startEngines(engine, { want: speed.engines, bondThreads: speed.bondThreads,
    keepFreeGB: speed.keepFreeGB, free: freemem, cpus: availableParallelism(), signal });
  checkEngineOptions(ready, true, battleOptions);
  const enemyHash = settings.enemyHash ?? null;
  const q = { id: quest.id, phase, ...(enemyHash && { enemyHash }) };
  // 羁绊榜每一条转成原来结果区的格式（practicalEntries.js），备选榜只留显示用的几项
  const { practicalEntry, backupRow } = await import('../src/solver/practicalEntries.js');
  // quest：原来结果区要的关卡信息（名字、阶段、发牌设置），和原来搜索的结果一样
  const shown = { ...q, name: quest.jp, battleOptions, activeGrandIds: [] };
  const toBoard = (report) => ({ quest: shown, board: report.board.map((win) => practicalEntry({ win, data, account, quest: q })),
    backup: report.backup.map(backupRow), boardSize: report.boardSize });
  send({ type: 'status', message: `新实战计算：${count}。试伤、读本，然后组队找打法` });
  const out = await runPractical({ data, account, s, quest: q, restr: quest.r?.[phase] ?? null, engines, dataDir, options: battleOptions,
    seconds: unlimited ? 3600 * 24 * 30 : minutes * 60, signal, bondSettings: practical.bondSettings ?? settings, waves: practical.waves ?? null, worker: { dataUrl: file.href, account },
    memory: { free: freemem, keepFreeGB: speed.keepFreeGB, max, grow }, engineNote: count,
    log: (m) => send({ type: 'status', message: m }),
    onStage: (label, sec) => send({ type: 'status', message: label + '（' + sec.toFixed(0) + ' 秒）' }),
    onProgress: (x) => send({ type: 'progress', result: { practical: { progress: x }, partial: true } }),
    onBoard: (report) => send({ type: 'progress', result: { practical: toBoard(report), partial: true } }),
  });
  if (out.singleWave) return out;
  const { report, slow, ...rest } = out;
  return { practical: { ...rest, ...toBoard(report) } };
}

process.once('message', async input => {
  if (!process.connected) return stop();
  process.on('message', message => {
    if (message?.type === 'stop') controller.abort();
  });
  if (input.compactStrategies) compact = packUpdates();
  let message;
  try {
    message = { type: 'done', result: await solve(input) };
    if(pressureStop&&message.result?.stats)message.result.stats.stopReason='memory';
  } catch (error) {
    const stack=String(error.stack??error);
    diagnostic({stack,heap:process.memoryUsage().heapUsed});
    const reason=String(error.message??error);
    message=lastProgress?{type:'done',result:{...lastProgress,stats:{...lastProgress.stats,stopReason:'interrupted',failure:reason}}}
      :{type:'error',message:reason,stack};
    message.stack=stack;
  } finally {
    clearInterval(monitor);cleanup();
  }
  if (process.connected) process.send(pack(message), () => process.exit(0));
  else process.exit(0);
});

