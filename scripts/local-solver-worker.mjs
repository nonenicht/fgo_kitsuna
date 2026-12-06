// 只由本地开发服务器通过 IPC 调用，不写入账号或榜单。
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
const pack = msg => compact && msg.result ? { ...msg, ...compact(msg.result) } : msg;
const send = (msg) => { if (process.connected) process.send(pack(msg)); };

async function solve({ inspectQuest,checkpointId, resume, refine, traceRequest, account, settings, battleOptions: suppliedOptions, locks, minutes, unlimited = false, targetScope = 'all', targetTier = 'all', restr, version, substitutes = 0 }) {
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
  if(refine||traceRequest){
    const data=JSON.parse(readFileSync(siteData(),'utf8'));
    if(data.generatedAt!==version)throw Error('数据已更新，请刷新后重试');
    engine=new EnginePool({exe,dataDir,cacheDir:process.env.KITSUNA_CACHE??'D:/dev/engine-cache',workers:1});
    await engine.start();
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
  const mysticCodes = mysticCodeOptions(dataDir, account.mysticCodes).all;
  engine = new EnginePool({
    exe: process.env.KITSUNA_ENGINE ?? 'D:/dev/kitsuna-engine.exe',
    dataDir, cacheDir: process.env.KITSUNA_CACHE ?? 'D:/dev/engine-cache', workers: 2,
  });
  bonds = new BondPool({ data, dataUrl: file.href, workers: 2 });
  bonds.start();
  const ready = await engine.start();
  checkEngineOptions(ready,true,battleOptions);
  if(!engine.battleForms||!engine.rearTeam||ready.some(r=>r.probability!==1||r.fieldReleases!==1||r.enemyVariants!==1))throw Error("请更新本机战斗引擎，需要支持六人、外观、概率门槛、敌方版本和场地条件");
  if (ready.some(r => r.replayProtocol !== 1 || !r.fastTrial)) throw Error('请先重新编译支持重放验证的战斗引擎');
  send({ type: 'status', message: '引擎已就绪。纯羁绊上限算出后约每两秒刷新，达到提示线时即时更新。点击停止会返回当前榜单。' });
  const stamp=engineStamp(exe,dataDir);
  const source={region:'JP',version,dataVersion:data.version,engine:stamp,startedAt:new Date().toISOString(),
    rosterMode:account.rosterMode??'owned',forms:settings.forms,costLimit:settings.costLimit,
    battleCEs:settings.battleCEs,candidates:settings.candidates,cells:settings.cells,restr};
  const result = await jointSearch({source,onFields:(groups,mechanics)=>send({type:"fields",groups,mechanics}),
    account, settings, locks, data, questId: quest.id, phase, engine, bonds, mysticCodes,
    checkpoint:checkpointId?(questDigest,fieldDigest)=>openCheckpoint({id:checkpointId,resume,
      identity:{account,settings,locks,battleOptions,targetTier,targetScope,restr,version,phase,questDigest,fieldDigest,
        engine:stamp}}):undefined,
    signal, battleOptions, proveHands:true, proveNp: ready.every(r => r.proveNp === 1),
    preferOwnGrand: true, splitSupport: true, targetTier, targetScope, targetRank: settings.topN, topN: settings.topN,
    budgetMs: unlimited ? Infinity : minutes * 60000, liveProgressMs: 2000,
    onProgress: result => send({ type: 'progress', result }),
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

process.once('message', async input => {
  if (!process.connected) return stop();
  process.on('message', message => {
    if (message?.type === 'stop') controller.abort();
  });
  if (input.compactStrategies) compact = packUpdates();
  let message;
  try {
    message = { type: 'done', result: await solve(input) };
  } catch (error) {
    message = { type: 'error', message: String(error.message ?? error) };
  } finally {
    cleanup();
  }
  if (process.connected) process.send(pack(message), () => process.exit(0));
  else process.exit(0);
});

