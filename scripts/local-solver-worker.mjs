import {freemem,availableParallelism,homedir} from 'node:os';
import {getHeapStatistics} from 'node:v8';
import {mkdirSync,appendFileSync} from 'node:fs';
import {join} from 'node:path';
import {workerCount} from '../src/solver/practicalSchedule.js';
import {practicalControl} from './practical-control.mjs';
import {recentProbes} from './probe-reuse.mjs';
import {linkedBorrower} from './linked-borrow.mjs';
import {interactiveEngines} from './interactive-engines.mjs';
const session=interactiveEngines(),manualCache={};
const localEngine=workers=>({workers,exe:process.env.KITSUNA_ENGINE??'D:/dev/kitsuna-engine.exe',
  dataDir:process.env.KITSUNA_DATA??'D:/dev/chaldea-data/dist',cacheDir:process.env.KITSUNA_CACHE??'D:/dev/engine-cache'});
let borrow = null, ahead=null, surrendered=false;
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
import { EnginePool, cancelAfterStop } from '../src/solver/engine.js';
import { BondPool } from '../src/solver/bondPool.js';
import { mysticCodeOptions } from '../src/solver/mystic.js';
import { TIERS } from '../src/solver/tiers.js';
import { normalizeBattleOptions, checkEngineOptions, validateBonusIds } from '../src/solver/battleOptions.js';
import { eventChoicesFor } from '../src/core/input.js';
import { bondWindow } from '../src/core/campaign-bond.js';
import { jointSearch } from '../src/solver/search.js';
import { verifyPlaybook, canAuditPlaybook } from '../src/solver/playbook-verify.js';
import { phaseOf } from '../src/core/quest.js';

// 网页数据 data.json：桌面版用 KITSUNA_SITE_DATA 指定（可能是自动更新后的版本），开发时读 public/data。
const siteData = () => process.env.KITSUNA_SITE_DATA ? pathToFileURL(process.env.KITSUNA_SITE_DATA) : new URL('../public/data/data.json', import.meta.url);
let engine, bonds;
// 新实战计算最近一次发出的榜单（停止后出错时照样用它发 done，不发 error，SPEC 第 10 节 2026-12-11）
let practicalBoard = null;
let verifiedManualBest = -Infinity;
let controller = new AbortController(),signal=controller.signal;
function cleanup() {
  ahead?.close();ahead=null;
  engine?.stop();
  bonds?.stop();
  engine = bonds = null;
}
function stop() {
  control.close();
  session.close();
  cleanup();
  process.exit(0);
}
for (const signal of ['disconnect', 'SIGTERM', 'SIGINT']) process.once(signal, stop);
let compact;
// 新实战计算的结果（result.practical）和备选榜的手动核验（result.practicalRecheck）格式不同，不压缩
const pack = msg => compact && msg.result && !msg.result.practical && !msg.result.practicalRecheck ? { ...msg, ...compact(msg.result) } : msg;
const send = (msg) => { if (process.connected) process.send(pack(msg)); };

let control=practicalControl({signal,send});

async function solve({ _sideAlone, localProbes,routeReview,inspectQuest,checkpointId, resume, refine, practicalRefine, practicalRecheck, traceRequest, playbookRequest, rearRequest, rearCheck, ceRequest, practical, account, settings, battleOptions: suppliedOptions, locks, minutes, unlimited = false, targetScope = 'all', targetTier = 'all', restr, version, substitutes = 0 }) {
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
  if (account?.kind !== 'kitsuna-account' || !account.servants || !account.ces)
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
    if(practicalRefine&&!['check','placement'].includes(practicalRefine.mode)){
      const {moreEngines,keepBytes}=await import('../src/solver/practicalSettings.js');
      const free=freemem(),keepFreeGB=practicalRefine.keepFreeGB??2;
      // freemem 已扣除在用的引擎，不能把它们的占用量再扣一次。
      const retained=free>=keepBytes(keepFreeGB)?session.size:0;
      workers=Math.max(1,Math.min(4,availableParallelism()-2,Math.max(1,retained)+
        moreEngines({free,bondThreads:0,keepFreeGB})));
    }
    let ready;
    if(practicalRefine){
      const one=practicalRefine.mode==='linked'&&practicalRefine.exchangePart==='locked';
      if(one)workers=Math.min(workers,Math.max(1,session.size));
      const loan=session.acquire(localEngine(workers));
      engine=loan.pool;ready=loan.first;
    }else{
      engine=new EnginePool({exe,dataDir,cacheDir:process.env.KITSUNA_CACHE??'D:/dev/engine-cache',workers});
      ready=engine.start();
    }
    const started=await ready;
    const engineStartMs=Date.now()-engineT0;
    if(practicalRefine){
      // 原打法固定宝具和普通技能。比较御主礼装时另试账号的宝具等级、出手分工和技能时机。
      // mode：start 开始（找影响这关的追加技能、两个起点、谁和谁联动）；need 按页面上定下的值重算几位最少要的 ATK；check 核对整套
      const {entry:original,mode,state,which}=practicalRefine;
      const comparing=(mode==='compare'||mode==='compareDeep')&&!original.activityStages;
      const entry=comparing?(await import('../src/solver/refineRoster.js')).withRoster(original,account):original;
      const pr=await import('../src/solver/practicalRefine.js');
      const curves=pr.atkCurves(dataDir,entry.battleTeam.slice(0,3).filter(Boolean).map(t=>t.svtId));
      // 礼装等级和从者等级、芙芙联动（用户 2026-12-11）：只读没锁定的己方礼装的 ATK；锁定的不动，不用读
      const ceIds=entry.battleTeam.slice(0,3).filter((t,i)=>Number.isInteger(t?.ce?.id)&&entry.ceLocked?.[i]===false).map(t=>t.ce.id);
      if(!entry.activityStages&&entry.placement&&['start','compare','compareDeep'].includes(mode))
        for(const slot of entry.placement)if(slot.free&&slot.ce?.id)ceIds.push(slot.ce.id);
      const ceCurves=pr.ceAtkCurves(dataDir,ceIds);
      const model=pr.refineModel({entry,curves,ceCurves});
      let checks=0,stage='',last=0;
      const tell=()=>{if(Date.now()-last>=1000){last=Date.now();send({type:'progress',result:{practicalRefine:{stage,checks,partial:true}}});}};
      const activity=entry.activityStages ? await import('../src/solver/activityRefine.js') : null;
      const ctx={entry,model,width:engine.workers.length,hintOf:activity?.activityHints,
        check:(activity?.activityCheck??pr.makeCheck)({entry,signal,ask:req=>engine.request(req),onCheck:n=>{checks=n;tell();}})};
      const t0=Date.now();
      async function improve(rows){
        if(entry.manualPlacement||!entry.placement&&!entry.activityStages)return;
        const {improvePlacement}=await import('../src/solver/refinePlacement.js');
        const before=checks;
        try{
          const better=await improvePlacement({entry,model,rows,curves,ceCurves,ask:req=>engine.request(req),signal,
            onCheck:n=>{checks=before+n;tell()}});
          if(better)Object.assign(better.row,better.value);
        }catch(e){
          if(signal?.aborted)throw e;
          console.warn('礼装换位未完成，保留原验证结果。'+e.message);
        }
      }
      if(mode==='placement'){
        const proof=await ctx.check.detail(entry.battleTeam.slice(0,3));
        const {verified,hintPlanOf}=await import('../src/solver/proofPlan.js');
        const {refinedPlan}=await import('../src/solver/refineCards.js');
        const ok=verified(proof)&&!proof.budget;
        const wave=Number.isInteger(proof.failAt)&&!/^第\s*\d+\s*面/.test(proof.reason)?'第 '+(proof.failAt+1)+' 面 · ':'';
        return {practicalRefine:{ok,reason:ok?'':wave+(proof.reason||'换位后未通过'),checks,
          ...(ok&&{hint:hintPlanOf(proof,[0,1,2],[0,1,2]),level:proof.level,plan:refinedPlan(proof,entry.verification.fixedPlan)})}};
      }
      function fixedCeAtk(){
        const fixed=model.filter(m=>m.own && m.ceFixed && m.ce);
        const curves=pr.ceAtkCurves(dataDir,fixed.map(m=>m.ce.id));
        return model.map(m=>m.own && m.ceFixed && m.ce ? curves[m.ce.id]?.[m.ce.lv-1]??0 : 0);
      }
      if(mode==='compare'||mode==='compareDeep'){
        const {allowedCodes,compareCodes}=await import('../src/solver/refineCodes.js');
        const compare=activity?.compareActivity??(mode==='compare'?(await import('../src/solver/refineShort.js')).shortCompare:compareCodes);
        const tables=(await import('../src/solver/mystic.js')).combatTables(dataDir);
        const codes=allowedCodes(dataDir,data.mysticCodes,{practicalCodes:practicalRefine.codes},entry.refineCodes,tables);
        let meta;
        if(comparing)try{
          meta=(await import('../src/solver/manualTables.js')).readTeamEffects(dataDir,tables,entry.battleTeam.slice(0,3));
        }catch(e){console.warn('未读到技能排序数据，沿用原有核验顺序。'+e.message);}
        const result=await compare({entry,model,codes,meta,curves,ceCurves,deep:mode==='compareDeep',preference:practicalRefine.preference,fixedCe:fixedCeAtk(),ask:req=>engine.request(req),width:ctx.width,signal,
          progress:p=>{if(p.found||Date.now()-last>=500){last=Date.now();send({type:'progress',result:{practicalRefine:{...p,partial:true}}});}}});
        if(result.rows?.length){
          const {preferred}=await import('../src/solver/refinePreference.js');
          const best=preferred(result.rows,practicalRefine.preference??'atkFirst');
          if(best?.attack>0){
            await improve(result.rows.filter(r=>r.attack>0&&r.extra<=best.extra));
            for(const row of result.rows.filter(r=>r.orders)){
              const info=result.outfits?.find(c=>c.id===row.mysticCode.id);
              if(info)info[row.mode]={attack:row.attack,extra:row.extra,npExtra:row.npExtra};
            }
          }
        }
        return {practicalRefine:result};
      }
      if(mode==='linked'){
        const {linkedTable}=await import('../src/solver/refineTable.js');
        const stages=entry.activityStages;
        const stageAtk=stages&&pr.ceAtkCurves(dataDir,stages.flatMap(s=>s.verification.request.team.map(m=>m.ce?.id)));
        const offsets=stages?.map(s=>s.verification.request.team.map(m=>stageAtk[m.ce?.id]?.[(m.ce?.lv??100)-1]??0));
        const extras={fixedCe:offsets?.[0]??fixedCeAtk(),stageOffsets:offsets};
        const part=practicalRefine.exchangePart??'all';
        const live=practicalRefine.liveRows===true;
        let prev=0,at=0;
        const result=await linkedTable(ctx,state,{exchangeSlot:practicalRefine.exchangeSlot,exchangePart:part,prioritize:live,signal,extraTiers:practicalRefine.extraTiers,
          onProgress:(n,total,rows,hints)=>{
            stage='已检查 '+n+' / '+total+' 组三人搭配';
            if(live && rows.length>prev && (!prev || Date.now()-at>=750)){
              prev=rows.length;at=last=Date.now();
              send({type:'progress',result:{practicalRefine:{partial:true,stage,checks,
                preview:{...extras,rows:[...rows],hints:[...hints],checked:n}}}});
            }else tell();
          }});
        return {practicalRefine:{...result,...extras}};
      }
      if(mode==='start'){
        const r=await pr.refineStart(ctx,{signal,onStage:x=>{stage=x;last=0;tell();}});
        const {verified,hintPlanOf}=await import('../src/solver/verifiedBond.js');
        const {checkRealTiers}=await import('../src/solver/refineTable.js');
        const {refinedPlan}=await import('../src/solver/refineCards.js');
        const checkedStarts={};
        for(const [key,start] of Object.entries(r.starts)){
          const anchor=pr.discreteState(model,start);
          const {actual,proof,extra}=await checkRealTiers(ctx,anchor,signal);
          const ok=verified(proof)&&!proof.budget;
          checkedStarts[key]={actual,...(extra&&{linkedSource:{anchor,extraTiers:extra}}),ok,reason:proof.reason,
            ...(ok&&!activity&&{plan:refinedPlan(proof,entry.verification.fixedPlan),level:proof.level,mysticCode:entry.verification.request.mysticCode}),
            hint:ok?(ctx.hintOf?ctx.hintOf(proof):hintPlanOf(proof,[0,1,2],[0,1,2])):null};
        }
        const first=checkedStarts[practicalRefine.preference??'atkFirst'];
        await improve([first]);
        return {practicalRefine:{model,...r,checkedStarts,checks,seconds:(Date.now()-t0)/1000,engineMs:ctx.check.ms,sims:ctx.check.sims,engineStartMs,engines:engine.workers.length}};
      }
      if(mode==='need'){
        // 几位各算各的（按页面上现在的选择），同时发
        const needs={};
        await Promise.all((which??[]).map(async i=>{needs[i]=await pr.needS(ctx,state,i);}));
        return {practicalRefine:{needs,checks,seconds:(Date.now()-t0)/1000}};
      }
      if(mode==='check'){
        const proof=await ctx.check.detail(pr.teamOf(ctx,state));
        const {verified,hintPlanOf}=await import('../src/solver/verifiedBond.js');
        const {refinedPlan}=await import('../src/solver/refineCards.js');
        const ok=verified(proof)&&!proof.budget;
        const wave=Number.isInteger(proof.failAt)&&!/^第\s*\d+\s*面/.test(proof.reason)?'第 '+(proof.failAt+1)+' 面 · ':'';
        return {practicalRefine:{ok,reason:ok?'':wave+(proof.reason||'未完成整队核验'),
          ...(ok&&!activity&&{plan:refinedPlan(proof,entry.verification.fixedPlan),level:proof.level}),
          hint:ok?(ctx.hintOf?ctx.hintOf(proof):hintPlanOf(proof,[0,1,2],[0,1,2])):null,checks}};
      }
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
  if (practicalRecheck) {
    // 备选榜的手动核验（SPEC 第 10 节 2026-12-11）：设置、发牌、编成限制用那次计算发过来的原样（request），
    // 下面的检查和主计算一样走一遍，找打法的基准队伍才和那次一样。不限时，点停止才停。
    const r = practicalRecheck.request ?? {};
    ({ settings, practical, battleOptions: suppliedOptions, restr } = r);
    unlimited = true;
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
  if (settings.bondVersion && settings.bondVersion !== data.generatedAt)
    throw Error('游戏数据已更新，请按最新数据重新计算后再核验');
  const bondAsOf = settings.bondAsOf ?? bondWindow(data, quest).from;
  settings = { ...settings, bondAsOf };
  if (practical?.bondSettings) practical.bondSettings = { ...practical.bondSettings, bondAsOf };
  const eventChoices = eventChoicesFor(data,quest,settings);
  delete battleOptions.eventBondChoices;
  if (Object.keys(eventChoices).length) battleOptions.eventBondChoices = eventChoices;
  if (targetScope === 'ownGrand' && quest.kind !== 'grand') throw Error('普通本不能选择己方冠位首发榜');
  const phase = phaseOf(quest, settings.questPhase)[0];
  if (!quest.kind && !quest.r?.[phase]) {
    if (restr?.v !== 2) throw Error('尚未取得关卡编成限制，请读取成功后重试');
    (quest.r ??= {})[phase] = restr;
  }
  if (quest.r?.[phase]?.notes?.length) throw Error('该关卡有未处理的编成限制，暂不能验证');
  if (quest.kind === 'grand' && !settings.grandSupport2) throw Error('冠位战实战计算目前只支持冠位助战');
  {
    // 编队里锁定的礼装必须填突破次数和等级（SPEC 第 10 节 2026-12-11）。页面开算前已经查过，这里再查一次，防旧页面
    const { supportFields } = await import('../src/core/support.js');
    const { cellsCEProblems } = await import('../src/solver/ceStats.js');
    const { activeGrand } = await import('../src/core/input.js');
    const grandQuest = quest.kind === 'grand';
    const bad = cellsCEProblems(data, supportFields(settings), { grandQuest, grandId: grandQuest ? activeGrand(settings, quest) : null,
      supportSlots: grandQuest && settings.grandSupport2 ? 2 : 1, npcSupport: !!quest.r?.[phase]?.npcSupport });
    if (bad.length) throw Error(bad[0]);
  }
  if (practicalRecheck) {
    if (!practical || quest.kind === 'grand' || practical.waves === 1) throw Error('手动核验只用于普通多面本的新实战计算');
    if (practicalRecheck.quest?.id != null && practicalRecheck.quest.id !== quest.id) throw Error('关卡和那次计算不同，请重新计算');
    return runPracticalRecheck({ _sideAlone, practicalRecheck, practical, account, settings, data, quest, phase, battleOptions });
  }
  // 新实战计算（SPEC 第 10 节 2026-12-10）：普通多面本走 practicalRun.js；冠位战照旧；试伤发现是单面本时退回原来的搜索
  // 页面已经知道是单面本（practical.waves === 1，用户 2026-12-11 起数据里有面数）就直接用原来的搜索，候选页面已按单面本的默认算好
  if (quest.r?.[phase]?.waves === 1) control.close();
  if (practical && quest.kind !== 'grand' && practical.waves !== 1) {
    const r = await runPracticalJob({ localProbes,practical, account, settings, data, file, quest, phase, battleOptions, minutes, unlimited });
    if (!r.singleWave) return r;
    // 点了停止：单面本也不再开原来的搜索（SPEC 第 10 节 2026-12-11）
    if (signal.aborted) return { practical: stoppedBoard() };
    // 新算法开的引擎先关掉（以前漏关，原来的搜索开自己的引擎后，这些引擎一直占着内存到计算结束）
    engine?.stop();
    engine = null;
    // 改走原来的搜索：它出错时按原来的办法报（带它最近的进度），不能拿新算法的空榜当结果
    practicalBoard = null;
    // 单面本（用户 2026-12-11）：候选从者默认三层全选。这关没设过时按单面本的默认重算候选；告诉页面记下“单面本”，页面的默认跟着换
    if (practical.waveKey) send({ type: 'questWaves', key: practical.waveKey, waves: 1 });
    const { withQuestCandidates,candidateBattleAccount } = await import('../src/solver/practicalSettings.js');
    const { questCategory } = await import('../src/core/input.js');
    settings = { ...settings, candidates: withQuestCandidates({ ...settings, ...practical.s }, { data, account, quest, questCategory, waves: 1 }).candidates };
    account=candidateBattleAccount({data,account,s:{...settings,...practical.s},quest});
    send({ type: 'status', message: '这是单面本，用原来的搜索' });
  }
  control.close();
  const {codeLevels}=await import('../src/solver/refineSelection.js');
  const mysticCodes = mysticCodeOptions(dataDir, codeLevels(data.mysticCodes,practical?.s?.practicalCodes??settings.practicalCodes)).all;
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
    battleCEs:settings.battleCEs,candidates:settings.candidates,cells:settings.cells,supportLock:settings.supportLock,restr};
  const result = await jointSearch({source,routeStore:checkpointId?()=>routes(checkpointId):null,history:checkpointId?()=>history(checkpointId,quest.id):null,onFields:(groups,mechanics)=>send({type:"fields",groups,mechanics}),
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
async function runPracticalJob({ localProbes,practical, account, settings, data, file, quest, phase, battleOptions, minutes, unlimited }) {
  const { runPractical, startEngines, referenceSession } = await import('../src/solver/practicalRun.js');
  const { stopAndSpeed } = await import('../src/solver/practicalSettings.js');
  const s = { ...settings, ...practical.s };
  const speed = stopAndSpeed(s);
  const dataDir = process.env.KITSUNA_DATA ?? 'D:/dev/chaldea-data/dist';
  const enemyHash = settings.enemyHash ?? null;
  const q = { id: quest.id, phase, ...(enemyHash && { enemyHash }) };
  // 羁绊榜每一条转成原来结果区的格式（practicalEntries.js），备选榜只留显示用的几项
  const { practicalEntry, backupRow, referenceRow } = await import('../src/solver/practicalEntries.js');
  // quest：原来结果区要的关卡信息（名字、阶段、发牌设置），和原来搜索的结果一样
  const shown = { ...q, name: quest.jp, battleOptions, activeGrandIds: [] };
  // reference：参考打法（没验证，页面在榜上方单独一行显示，SPEC 第 10 节 2026-12-11）
  const toBoard = (report) => (practicalBoard = { quest: shown, board: report.board.map((win) => practicalEntry({ win, data, account, quest: q })),
    backup: report.backup.map(x => x.kind === 'below' ? {...backupRow(x),entry:practicalEntry({win:x,data,account,quest:q})} : backupRow(x)), boardSize: report.boardSize, ...(report.reference && { reference: referenceRow(report.reference) }) });
  const setup={data,account,s,quest:q,restr:quest.r?.[phase]??null,dataDir,options:battleOptions,
    bondSettings:practical.bondSettings??settings,waves:practical.waves??null};
  let early=null;
  // 还没出榜就停了：交一个空榜（榜长和 practicalSetup 的一样算）
  toBoard({ board: [], backup: [], boardSize: Number.isSafeInteger(s.battleTopN) ? s.battleTopN : s.topN ?? 5 });
  if(!practical.activityOnly&&(quest.r?.[phase]?.waves??practical.waves)>1){
    const show=reference=>{
      send({type:'progress',result:{practical:toBoard({board:[],backup:[],boardSize:early.st.boardSize,reference}),partial:true}});
    };
    if(s.reference?.enabled){
      early=referenceSession(setup);
      show(early.current);
    }
    control.onMultiWave();
    control.bindReference(ref=>{
      if(signal.aborted)throw Error('本轮计算已经停止，不能再应用参考打法。');
      early??=referenceSession(setup);
      const row=early.update(ref);
      show(row);
      return referenceRow(row);
    });
  }
  engine = new EnginePool({ exe: process.env.KITSUNA_ENGINE ?? 'D:/dev/kitsuna-engine.exe', dataDir,
    cacheDir: process.env.KITSUNA_CACHE ?? 'D:/dev/engine-cache', workers: 1 });
  // 点了停止（用户 2026-12-11：“可以等五秒再放弃”）：列名单立刻停；引擎手上的请求最多再等 5 秒，没做完就取消，按“没证明完”算
  const pool = engine;
  const release = cancelAfterStop(pool, signal, { ms: 5000,
    onWait: () => send({ type: 'status', message: '已停止列名单，正在等引擎做完手上这一步（最多 5 秒）' }),
    onCancel: (n) => send({ type: 'status', message: `引擎 ${n} 个请求没做完，已取消（按没证明完算），正在收尾` }) });
  try {
    // 引擎个数（用户 2026-12-10）：按“给电脑留的空闲内存”定（startEngines），算的过程中由 runPractical 增减
    const { engines, ready, note: count, max, grow } = await startEngines(pool, { want: speed.engines, bondThreads: speed.bondThreads,
      keepFreeGB: speed.keepFreeGB, free: freemem, cpus: availableParallelism(), signal, pause:control.pause });
    if (signal.aborted) return { practical: stoppedBoard() };
    checkEngineOptions(ready, true, battleOptions);
    send({ type: 'status', message: `新实战计算：${count}。试伤、读本，然后组队找打法` });
    borrow = linkedBorrower({pool, ready, quest:q, send, signal, activityOnly:!!practical.activityOnly});
    return await practicalBody({ engines, count, max, grow });
  } finally { borrow = null; release(); }

  async function practicalBody({ engines, count, max, grow }) {
    if((quest.r?.[phase]?.waves??practical.waves)>1)control.onMultiWave();
    // 只增量发送本次出现的候选。活动线程负责各阶段的实际证明，不写入战斗榜。
    const activity=practical.activityOnly ? {
      activityCells:practical.activityCells,
      onActivity:candidates=>send({type:'progress',result:{partial:true,
        practical:{quest:shown,activityDraft:candidates}}}),
    } : {};
    async function openProbes(e){
      if(localProbes===undefined||!e||signal.aborted)return null;
      try{
        const meta=await e.ask({mode:'rearCatalog',quest:q});
        if(!meta?.ok||meta.questMechanics?.waves<2||signal.aborted)return null;
        return recentProbes({previous:localProbes,source:{
          engine:engineStamp(pool.o.exe,dataDir),version:data.generatedAt,
          questDigest:meta.questDigest,fieldDigest:meta.fieldDigest
        },save:book=>send({type:'localProbes',book})});
      }catch{return null}
    }
    const out = await runPractical({ ...setup, ...activity, openProbes, engines, searchPolicy: 'balanced',
      pause:control.pause, onMultiWave:control.onMultiWave,
      bindReference:fn=>control.bindReference(fn && (ref=>referenceRow(fn(ref)))),
      manualBest: () => verifiedManualBest,
      seconds: unlimited ? 3600 * 24 * 30 : minutes * 60, signal, worker: { dataUrl: file.href, account },
      memory: { free: freemem, keepFreeGB: speed.keepFreeGB, max, grow }, engineNote: count,
      log: (m) => send({ type: 'status', message: m }),
      onStage: (label, sec) => send({ type: 'status', message: label + '（' + sec.toFixed(0) + ' 秒）' }),
      onProgress: (x) => send({ type: 'progress', result: { practical: { progress: x }, partial: true } }),
      onBoard: (report) => send({ type: 'progress', result: { practical: toBoard(report), partial: true } }),
    },early);
    if (out.singleWave) return signal.aborted ? { practical: stoppedBoard() } : out;
    const { report, slow, ...rest } = out;
    return { practical: { ...rest, ...toBoard(report) } };
  }
}

// 停止后交的榜：最近一次发出的榜单（没有就是空的），注明是点停止停下的
function stoppedBoard() {
  return { ...(practicalBoard ?? { board: [], backup: [] }), stats: { tried: 0, found: 0, pruned: 0, stoppedBy: 'user' } };
}

// 备选榜的手动核验（SPEC 第 10 节 2026-12-11）：照搬和修补用一个引擎，进入深搜后可用空闲资源预取即将轮到的分工。
// 进度：{ practicalRecheck: { stage（finish 照搬原打法核完 / search 重新找打法）, checks, layout, of, partial } }。
// 通过：{ ok: true, entry（和羁绊榜一样的一条）, score（排名用的分数）}；没通过：{ ok: false, reason, tried, jobs, left, stopped }。
async function runPracticalRecheck({ _sideAlone, practicalRecheck, practical, account, settings, data, quest, phase, battleOptions }) {
  const { recheckBackup } = await import('../src/solver/practicalRun.js');
  const { practicalEntry } = await import('../src/solver/practicalEntries.js');
  const dataDir = process.env.KITSUNA_DATA ?? 'D:/dev/chaldea-data/dist';
  const loan=session.acquire(localEngine(1));engine=loan.pool;
  // 编成和数据加载互相独立。所有入口都在首份请求前检查引擎版本。
  const ready = loan.ready.then(info=>checkEngineOptions(info,true,battleOptions));
  ready.catch(()=>{});
  const enemyHash = settings.enemyHash ?? null;
  const q = { id: quest.id, phase, ...(enemyHash && { enemyHash }) };
  send({ type: 'status', message: '正在准备引擎和实际编成' });
  const run=practicalRecheck.draft?(await import('../src/solver/manualBattle.js')).manualBattle:recheckBackup;
  if(_sideAlone&&!surrendered&&!practicalRecheck.draft){
    const {manualAhead}=await import('./manual-ahead.mjs');
    if(!surrendered)ahead=manualAhead({options:localEngine(1),settings:{...settings,...practical.s},signal,
      check:info=>checkEngineOptions(info,true,battleOptions)});
  }
  const r = await run({ draft:practicalRecheck.draft, manualCache, forecast:ahead?.offer, data, account, s: { ...settings, ...practical.s }, quest: q, restr: quest.r?.[phase] ?? null, dataDir,
    options: battleOptions, bondSettings: practical.bondSettings ?? settings, waves: practical.waves ?? null,
    entry: practicalRecheck.entry, placementChange:practicalRecheck.placementChange, codeIds:practicalRecheck.codeIds, tryBare:practicalRecheck.tryBare, ask: async(req) => {
      await ready;
      if(signal.aborted)return {ok:false,cancelled:true};
      return ahead?ahead.take(req,q=>engine.request(q)):engine.request(req);
    }, signal,
    log: (m) => send({ type: 'status', message: m }),
    onProgress: (p) => send({ type: 'progress', result: { practicalRecheck: { ...p, checks:p.checks??engine.stats.requests, partial: true } } }) });
  if(!signal.aborted)await ready;
  if(r.simulation)return {practicalRecheck:{...r,allowMainBest:false}};
  if (r.ok) return { practicalRecheck: { ok: true, allowMainBest:r.allowMainBest, ...(r.review?.length&&{review:r.review}), entry: practicalEntry({ win: r.win, data, account, quest: q }), score: r.win.score } };
  const { reason, tried, jobs, left, stopped, failedWave, incomplete } = r;
  return { practicalRecheck: { ok: false, reason, tried, jobs, left, stopped, failedWave, incomplete } };
}

async function runInput(input){
  if (!process.connected) return stop();
  if(input._prepareEngine){
    session.acquire(localEngine(1));
    process.once('message',runInput);
    return;
  }
  const interactive=input._interactive===true && (input.practicalRefine||input.practicalRecheck);
  const receive=message => {
    if(message?.type==='yieldAhead'){surrendered=true;ahead?.close();return;}
    if (message?.type === 'linkedCheck' || message?.type === 'linkedCancel') {
      if (borrow) void borrow(message);
      else if (message.type === 'linkedCheck')
        send({type:'linkedReply', id:message.id, body:{retry:true, error:'等待主引擎就绪，稍后自动继续活动核验。'}});
      return;
    }
    if (message?.type === 'stop') controller.abort();
    control.receive(message);
    if (message?.type === 'verifiedManualBest' && Number.isSafeInteger(message.score))
      verifiedManualBest = Math.max(verifiedManualBest, message.score);
  };
  process.on('message',receive);
  if(interactive)signal.addEventListener('abort',()=>engine?.cancel(),{once:true});
  if (input.compactStrategies) compact = packUpdates();
  let message;
  try {
    message = { type: 'done', result: await solve(input) };
    if(pressureStop&&message.result?.stats)message.result.stats.stopReason='memory';
  } catch (error) {
    const stack=String(error.stack??error);
    diagnostic({stack,heap:process.memoryUsage().heapUsed});
    const reason=String(error.message??error);
    // 新实战计算点了停止以后出的错（例如引擎还没就绪就被取消）：照样发 done，带上最近一次的榜单（SPEC 第 10 节 2026-12-11）
    message=signal.aborted&&practicalBoard?{type:'done',result:{practical:stoppedBoard()}}:lastProgress?{type:'done',result:{...lastProgress,stats:{...lastProgress.stats,stopReason:'interrupted',failure:reason}}}
      :{type:'error',message:reason,stack};
    message.stack=stack;
  } finally {
    ahead?.close();ahead=null;
    control.close();
    clearInterval(monitor);
    process.off('message',receive);
  }
  if(process.connected&&interactive&&message.type==='done'&&!signal.aborted&&session.release()){
    engine=null;
    controller=new AbortController();signal=controller.signal;control=practicalControl({signal,send});
    compact=null;surrendered=false;
    lastProgress=null;pressureStop=false;
    process.once('message',runInput);
    process.send({...message,_interactive:true},error=>{if(error)stop()});
    return;
  }
  cleanup();
  session.close();
  if (process.connected) process.send(pack(message), () => process.exit(0));
  else process.exit(0);
}
process.once('message',runInput);

