import {faceMask} from './margins.js';
import {mergeListeners} from './practicalSchedule.js';
import {margin,bondTracker} from './depth.js';
import {reviewKey,challengeBank} from './family.js';
import {rosterKey,transferPrograms} from './teamPlans.js';
import {appearances} from './appearances.js';
import {combatForms} from './combatForms.js';
// 联合搜索。羁绊上界负责剪枝，战斗估分、邻队和既有打法只决定先试什么。
// 每个前排保留最低已验证档。各档累积开放，较高档可以原样使用低档的配置。
// 快筛失败和超时都保留为未决，不能据此排除较低档或签发无解结论。
// 只用于冠位战和单面本（SPEC 第 10 节 2026-12-11）。普通多面本走新实战计算（practicalRun.js），
// 原来的多面分支已删除。试伤发现是多面就直接报错。
import { timeRequests } from './requestTiming.js';
import { createTraining } from './training.js';
import { inventory } from './inventory.js';
import { prepareSupport } from './supportLayouts.js';
import { evaluateLayout } from '../core/bond.js';
import { createHash } from 'node:crypto';
import { DEFAULT_SETTINGS, buildInput, activeGrand, svtAllowed } from '../core/input.js';
import { createSupportConfig, supportCeLocks } from './supportConfig.js';
import { supportLayouts } from './supportLayouts.js';
import { bondObjective } from './bondObjective.js';
import { rankGap } from './milestones.js';
import { bindCells } from './locks.js';
import { bondNow } from './bondPool.js';
import { shareBondBounds } from './bondSymmetry.js';
import { phaseOf } from '../core/quest.js';
import { applyAccount, engineServant } from '../account/toplogin.js';
import { TIERS, TIER_NAMES, applyTier } from './tiers.js';

import { normalizeBattleOptions, applyBattleBoards, meetsCoverage } from './battleOptions.js';
import { eventChoicesFor } from '../core/input.js';
import { referenceInput,prefixPlan } from './reference.js';
import {reserveSkills,settleBranches} from './margins.js';
import {equipment} from './resourceOrder.js';
import { aidTeam,bossSignal,experiencePages,priority,neighboursFor,trialScore,cardShare,searchFeedback } from './experience.js';
import {orderCodes,rearProofKey} from './resourceOrder.js';
import { projectLayouts } from './projectLayouts.js';
import { preferProof, proofWaitMs } from './adaptive.js';

class Heap {
  constructor(score) {
    this.a = [];
    this.score = score;
  }
  get size() {
    return this.a.length;
  }
  peek() {
    return this.a[0];
  }
  push(x) {
    const a = this.a;
    a.push(x);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.score(a[p]) >= this.score(a[i])) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && this.score(a[l]) > this.score(a[m])) m = l;
        if (r < a.length && this.score(a[r]) > this.score(a[m])) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * @param {object} o
 *   data, account（账号快照）, settings（Kitsuna 设置，可省：用默认设置 + 账号）, questId, phase,
 *   engine（EnginePool）, mysticCodes（mysticCodeOptions 的 kept）,
 *   budgetMs（默认不限时）, topN（默认 5）, tiers（默认全部）,
 *   preferOwnGrand（冠位战另排己方冠位首发榜）, splitSupport（普通关卡另排助战前后排榜）,
 *   round1: { supports: 4, mcs: 3 }, verifyBudgetSec（每次验证的上限，默认 20）, log（进度回调）
 */
/** 搜索用的羁绊设置：账号投影 + 界面设置 + 礼装副本拆分。后排“可换成”（rearSwaps.js）也用它，保证和搜索算的是同一套羁绊 */
export function searchSettings({ account, settings, data, questId, phase }) {
  const actual = applyAccount(structuredClone(DEFAULT_SETTINGS), account, data).settings;
  // 界面的候选可以缩小账号范围。不能让未持有的后排或礼装混入上界和结果。
  // 例外：新实战计算和只算羁绊的后排范围里，用户选了“全角色”或自己加的账号没有的从者（rearOwned，practicalSettings.js 的 withRearRange，
  // 用户 2026-12-11），当作有。礼装照旧只用账号里有的。
  const supplied = settings ?? {};
  let s = { ...actual, ...supplied,
    ownedSvt: { ...supplied.ownedSvt, ...actual.ownedSvt, ...Object.fromEntries((supplied.rearOwned ?? []).map((id) => [id, true])) },
    ownedCE: { ...supplied.ownedCE, ...actual.ownedCE },
    ceMlb: actual.ceMlb, bond15: actual.bond15 };
  s = { ...s, questId, questPhase: phase ?? null, topN: 1 };
  if (!['team','target'].includes(s.mode)) throw Error('羁绊目标无效');
  // 第 2 张礼装（报酬提升位）只有冠位战的冠位从者才用。别的格子残留的第 2 张（换了关卡、换了冠位从者后看不见、也改不了）
  // 不当锁定：不建锁定副本、不占账号副本、不查填的值（和界面 lockedCESlots 同一规则）
  const quest = data.quests?.find((x) => x.id === questId);
  const grandId = quest?.kind === 'grand' ? activeGrand(s, quest) : null;
  if (s.cells?.some((c) => (c?.kind === 'ownAny' || c?.kind === 'own' && c.id !== grandId) && Number.isInteger(c.ces?.[1])))
    s = { ...s, cells: s.cells.map((c) => (c?.kind === 'ownAny' || c?.kind === 'own' && c.id !== grandId) && Number.isInteger(c.ces?.[1])
      ? { ...c, ces: [c.ces[0], null], ...(c.ceStats && { ceStats: [c.ceStats[0] ?? null, null] }) } : c) };
  const inv = inventory(data, account, s);
  return { s: inv.settings, data: inv.data, inv };
}

export async function jointSearch(o) {
  const t0 = Date.now();
  const log = o.log ?? (() => {});
  const budgetMs = o.budgetMs ?? Infinity;
  const topN = o.topN ?? 5;
  const targetRank = o.targetRank ?? topN;
  if (!Number.isInteger(targetRank) || targetRank < 1 || targetRank > topN) throw new Error('目标名次必须在榜单范围内');
  const tiers = TIERS.filter((t) => !o.tiers || o.tiers.includes(t));
  if (!tiers.length || !Number.isInteger(topN) || topN <= 0) throw new Error('请指定有效的培养档和正整数榜单长度');
  let { data }=o;
  const {account}=o;
  const round1 = { supports: 4, mcs: 3, ...(o.round1 ?? {}) };
  // 第二个队列（很可能能过的前排）试得宽一些：它们负责尽早找到能过的队伍
  const likelyLimits = { supports: 3, mcs: 8, ...(o.likely ?? {}) };
  let mcOrder = o.mysticCodes; // 下面用引擎估过伤害后重新排序
  const timeLeft = () => budgetMs - (Date.now() - t0);

  // ---------- 关卡和设置 ----------
  const prepared = searchSettings({ account, settings: o.settings, data, questId: o.questId, phase: o.phase });
  const inv = prepared.inv;
  data = prepared.data;
  let s = prepared.s;
  const rankMode=o.simpleRules?'party':(s.rankMode??'legacy');
  if(!['legacy','party','six'].includes(rankMode))throw Error('未知排名方式');
  const multiple=rankMode!=='legacy';
  const trainer=o.trainer??(s.training||account.training?createTraining({account,data,options:s.training??{}}):null);
  const objective = bondObjective(s);
  const quest = data.quests.find((q) => q.id === o.questId);
  if (!quest) throw new Error(`没有这个关卡：${o.questId}`);
  const [phase] = phaseOf(quest, s.questPhase);
  const restr = quest.kind ? null : quest.r?.[phase] ?? null;
  const grandQuest = quest.kind === 'grand';
  const grandId = grandQuest ? activeGrand(s, quest) : null;
  // EX 同时持有两骑时，冠位战只让本次指定的一骑按冠位出击。
  // 普通本只按账号已有且用户仍指定的资格生效。培养预设不会擅自授予冠位。
  const designated = new Set([...Object.values(s.grands ?? {}), ...Object.values(s.grands2 ?? {})]);
  const activeGrandIds = grandQuest ? [grandId] : account.grands.filter(g=>designated.has(g.svtId)).map(g=>g.svtId);
  const ownOptions = { grandQuest, activeGrandIds };
  const useFast = grandQuest && o.fastTrial !== false;
  const base = buildInput(data, { ...s, cells: [null, null, null, null, null, null] }, restr);
  if (base.error) throw new Error(base.error);
  // 己方候选：能编入的己方从者（含必须上场的冠位从者）
  const pool = [...new Set([...base.inp.forced, ...base.inp.pool])].filter((id) => account.servants[id]);
  const missing = [...base.inp.forced].filter((id) => !account.servants[id]);
  if (missing.length) throw new Error(`账号里没有必须上场的从者：${missing.join('、')}`);
  // 助战候选：日服全部能编入这个关卡的从者（v7：初始候选可设全图鉴）
  // 关卡规定助战只能选 NPC 时没有玩家助战（第一版不处理 NPC 助战）
  const candidates = restr?.npcSupport ? [] : data.servants.filter((sv) => svtAllowed(quest, sv, restr));

  if (grandId && !account.grands.some(g => g.svtId === grandId))
    throw Error('当前战斗引擎按账号冠位读取技能盘。请选择账号实际冠位。');
  if (restr?.npcSupport || restr?.front?.length || restr?.grand?.length || (restr?.maxOwn != null && restr.maxOwn < 3))
    throw Error('此关含暂未支持的强制编成，不能可靠验证通关配队。');
  const locks = bindCells(s.cells, o.locks ?? {}, {
    pool, supports: candidates, account:inv.extra.length?{...account,ces:{...account.ces,...Object.fromEntries(inv.extra.map(c=>[c.id,{count:1}]))}}:account, data, grandId, forms: s.forms, supportSlots: base.inp.supportSlots,
  });
  const supports = locks.supports;
  base.inp.battleAuto=inv.auto;
  const six=!!o.engine.rearTeam;
  if(s.enemyHash&&!/^[A-Za-z0-9_-]{1,128}$/.test(s.enemyHash))throw Error('敌方版本编号格式错误');
  const battleQuest={id:quest.id,phase,...(s.enemyHash?{enemyHash:s.enemyHash}:{})};
  const rear=six?await o.engine.request({mode:'rearCatalog',quest:battleQuest}):null;
  if(six&&!rear?.ok)throw Error(rear?.error??'无法读取后排影响范围');
  if(s.enemyHash&&rear?.enemyHash!==s.enemyHash)throw Error('未取得指定敌方版本，请检查关卡阶段、版本号和本机引擎');
  if(six){
    const groups=rear.fieldReleases??[],choices=o.battleOptions?.fieldReleases??{};
    const need=new Set(groups.map(g=>String(g.id)));
    if(groups.length||Object.keys(choices).length||rear.questMechanics?.fieldAi)o.onFields?.(groups,rear.questMechanics);
    if([...need].some(k=>typeof choices[k]!=='boolean')||Object.keys(choices).some(k=>!need.has(k)))
      throw Error('请核对下方场地进度条件，逐组选择后重新计算。未指定的进度不能自动按失败处理。');
    // 先把条件送回页面，再检查各组是否能同时成立，避免把进度冲突当作大量战斗失败。
    if(need.size){
      const check=await o.engine.request({mode:'rearCatalog',quest:battleQuest,options:{fieldReleases:choices}});
      if(!check?.ok)throw Error(check?.error??'无法核对场地进度，请检查各组条件');
      if(check.fieldDigest!==rear.fieldDigest)throw Error('场地条件数据发生变化，请重新读取后计算');
    }
  }
  const checkpoint=o.checkpoint?.(rear?.questDigest??null,rear?.fieldDigest??null);
  // 清场记录和手动复核（冠位战和单面本仍用，SPEC 第 10 节 2026-12-11）
  const routeStore=o.routeStore?.(),watchRoutes=new Map(),parked=new Map();
  let lastRoutePoll=0;
  function parkSingle(k){
    const p=routeStore.policy();
    return !(({auto:true,pause:false})[p.choices[k]]??p.auto);
  }
  function pollRoutes(){
    if(!routeStore||Date.now()-lastRoutePoll<500)return;
    lastRoutePoll=Date.now();
    const p=routeStore.policy();
    const enabled=j=>!j.saved||(({auto:true,pause:false})[p.choices[j.saved]]??p.auto);
    for(let i=pendingChecks.length-1;i>=0;i--){
      const j=pendingChecks[i];
      if(!enabled(j)){parked.set(j.key,j);pendingChecks.splice(i,1);}
    }
    for(const [k,j] of parked)if(enabled(j)){parked.delete(k);pendingChecks.push(j);}
    const passed=routeStore.passedKeys?.();
    // 已经结束的手动候选可能有数千条。只访问用户实际复核通过的键。
    for(const k of passed??watchRoutes.keys()){
      const j=watchRoutes.get(k);if(!j)continue;
      if(j.running)continue;
      const r=routeStore.pass(k);
      if(!validHands(r))continue;
      const pass={...r,kind:'byHand',searchHint:j.plan,plan:r.strategy.mixedHint?[]:j.plan};
      const at=pendingChecks.indexOf(j);if(at>=0)pendingChecks.splice(at,1);
      parked.delete(j.key);activeChecks.delete(j.key);watchRoutes.delete(k);
      if(o.simpleRules)publishTeam(battleKey(j.req),pass);
      cache(exactCache,battleKey(j.req),pass,128);cache(hintChecks,j.key,pass,128);
      for(const accept of j.accept)accept(pass);
    }
  }
  const journal=o.history?.();
  journal?.wrap(o.engine,()=>Date.now()-t0);
  checkpoint?.wrap(o.engine);
  const shapeIndex=o.engine.battleForms&&o.engine.o?.dataDir?combatForms(o.engine.o.dataDir,data):null;
  const timing=timeRequests(o.engine);
  o={...o,engine:timing.engine};
  let restoring=false;
  const possible=new Set([...pool,...supports.map(s=>s.id)]);
  const frontOnly=rear?.frontOnly===true;
  const battleKey=req=>rearProofKey(req,frontOnly)??JSON.stringify(req);
  const relevant=six&&(rear.allRear||rear.questReadsRear||
    [...(rear.servants??[]),...(rear.frontReaders??[])].some(id=>possible.has(id))||
    (rear.ces?.length??0)>0||(rear.frontCeReaders?.length??0)>0);
  base.inp.expandForms=six&&!!o.engine.battleForms;
  const includeRear=six||rankMode==='six'||relevant;
  const concrete=six||rankMode==='six';
  // 助战格锁定的礼装按格子里填的突破和等级（SPEC 第 10 节 2026-12-11），盖过助战预设
  const config = createSupportConfig({ ...(o.locks ?? {}), ...supportCeLocks(s.cells, base.inp.supportSlots) }, {grandQuest, supports, data, supportSlots:base.inp.supportSlots});
  const appearancesFor=o.engine.battleForms?appearances(data,account,s,config,shapeIndex):function*(){yield []};
  s.allowedGroups={};
  for(const [id,sv] of Object.entries(base.inp.servants)){
    const valid=sv.forms.flatMap((_,form)=>appearancesFor([{kind:'own',id:+id,form}],null).next().done?[]:[form]);
    if(valid.length!==sv.forms.length)s.allowedGroups[id]=valid;
  }
  // 只有礼装可选集合和突破状态会改变这里的羁绊。相同条件的助战共用分支，
  // 每名实际参战者仍用自己的练度验证。两个站位都展开相同的礼装选择。
  const layouts = supportLayouts(config, supports, s, base.inp, locks);
  const constrained = locks.active || config.active;
  // ---------- 羁绊：固定前排一部分，其余交给优化器 ----------
  // o.bonds：BondPool（后台线程算）；没有就在主线程里算。结果按前排缓存（存的是 Promise，同一个前排只算一次）
  const bondPool = o.bonds ?? null;
  let optCalls = 0;
  const optCache = new Map();
  // 前排有程序选从者格子时，每种摆法单独算一次。证明阶段展开这套前排时要同样的几次，按输入原样复用
  const optionCache = new Map();
  const solveBond = (front, supFront, v = 0) => {
    const key = `${v}:${supFront ? 'F' : 'B'}:${[...front].sort((a, b) => a - b).join(',')}`;
    if (optCache.has(key)) return optCache.get(key);
    const options = locks.cellsOptions(front, supFront);
    if (!options.length) return Promise.resolve(null);
    const variant = layouts[v];
    const solveOne = (cells) => {
      cells.find(c => c?.kind === 'support').ces = [...variant.ces];
      const input = { ...s, cells, supportMlb:variant.mlb };
      optCalls++;
      const p = bondPool ? bondPool.bond(input, restr) : Promise.resolve(bondNow(data, input, restr));
      if (options.length > 1) optionCache.set(JSON.stringify([v, cells]), p);
      return p;
    };
    // 前排的“程序选从者”格由这套前排里的哪一位站，有几种摆法：各算一次，取羁绊最高的（SPEC 第 10 节 2026-12-07）。
    // 没有这种格子时只有一种摆法，和原来完全一样。
    const p = options.length === 1 ? solveOne(options[0]) : Promise.all(options.map(solveOne))
      .then(rs => rs.reduce((a, b) => (b && (!a || b.score > a.score) ? b : a), null));
    optCache.set(key, p);
    return p;
  };

  // 联合搜索目前只模拟三名玩家从者首发。特殊编成沿用原搜索，不发布站位差值。
  const special = !!(restr?.npcSupport || restr?.front?.length || restr?.grand?.length ||
    restr?.notes?.length || restr?.maxOwn != null);
  // 只有“程序选从者”格子、没有别的锁时，共享捷径也能用；复算用带这些格子的输入，才能核对这一格和指定礼装的 cost
  const anyOnly = locks.anyOnly && !config.active;
  const symInp = anyOnly ? buildInput(data, { ...s, cells: s.cells }, restr) : base;
  const bondOf = (!constrained || (anyOnly && !symInp.error)) && layouts.length === 1 && !special && !restr?.supportRow ?
    shareBondBounds({...symInp.inp,allowedGroups:s.allowedGroups}, solveBond) : solveBond;

  // ---------- 引擎上用的队伍 ----------
  const ceJson = id => {
    if (id == null) return undefined;
    if(inv.builds.has(id))return inv.builds.get(id);
    const c = account.ces[id];
    return { id, lv: c?.lv ?? 1, limitBreak: (c?.limitCount ?? 0) >= 4 };
  };
  const ownBattle = (cell, tier, bondCeNp50) => {
    const sv = engineServant(account, cell.id, data, { ...ownOptions, ce: ceJson(cell.ces[0]) });
    if (grandQuest && cell.id === grandId && cell.ces[1] != null) sv.equip3 = ceJson(cell.ces[1]);
    if (sv.grand && grandQuest) {
      delete sv.bondCe;
      delete sv.bondCeNp50;
      if (bondCeNp50) sv.bondCeNp50 = true;
      else sv.bondCe = true;
    }
    const start=applyBattleBoards(sv,grandQuest,battleOptions);
    return trainer?trainer.preset(start,tier):applyTier(start,tier);
  };
  const supportBattle = (id, cell, np50) => applyBattleBoards(config.build(id, cell, np50),grandQuest,battleOptions);

  // 每次搜索独立复用单人配置。后排、位置、外观仍逐队组装，战斗证明仍匹配完整请求。
  const builds = new Map();
  function unitBuild(c, supCell, combo, tier) {
    const support = c.kind === 'support';
    const key = JSON.stringify(support
      ? ['support',combo.sup,supCell?.ces,!!combo.supNp50]
      : ['own',c.id,c.ces,tier,!!combo.ownNp50]);
    let base = builds.get(key);
    if (!base) {
      base = support ? {sv:supportBattle(combo.sup,supCell,combo.supNp50),changes:[]}
                     : ownBattle(c,tier,combo.ownNp50);
      if (builds.size >= 4096) builds.delete(builds.keys().next().value);
      builds.set(key,base);
    }
    // battleForm 在本队单独赋值，嵌套的装备和技能配置在搜索中只读。
    return {sv:{...base.sv},changes:base.changes};
  }
  const teamFor = (frontCells, supCell, combo, tier) => {
    const changes = [];
    const team = (six?frontCells:frontCells.slice(0,3)).map((c) => {
      if(!c)return null;
      const r = unitBuild(c,supCell,combo,tier);
      if (r.changes.length) changes.push({ svtId: c.id, changes: r.changes });
      return r.sv;
    });
    const forms=combo.forms??appearancesFor(frontCells,combo.sup).next().value;
    if(forms)team.forEach((v,i)=>{if(v&&forms[i]!=null)v.battleForm=forms[i]});
    while (team.length < 6) team.push(null);
    return { team, changes };
  };
  const capacity = Math.max(1, o.engine.workers?.length ?? 1);
  const fronts = new Map();
  const prefer = !!(grandQuest && grandId && o.preferOwnGrand === true);
  const split = prefer || (!grandQuest && !special && o.splitSupport === true);
  const ownGrand = (f) => f.P.includes(grandId);
  const eligible = (f) => !prefer || ownGrand(f);
  const board = (accept, bound = Infinity) => ({
    accept, bound, lists: Object.fromEntries(tiers.map((t) => [t, []])),
  });
  const global = board(() => true);
  const preferred = split ? {
    ...(prefer ? { ownGrand: board(ownGrand) } : {}),
    supportBack: board((f) => eligible(f) && !f.supFront),
    supportFront: board((f) => eligible(f) && f.supFront),
  } : {};
  // Output only. Never use archive size or scores for pruning or stopping.
  const archive = new Map();
  const boards = [global, ...Object.values(preferred)];
  const targetTier = o.targetTier ?? 'all';
  const capFirst=!!trainer && targetTier==='custom' && tiers.includes('custom');
  // For a ceiling-only goal with two discrete builds, visit both on each
  // layout. Only then can a lower rear score bound BOTH builds. Expanded
  // training keeps its original complete intermediate-level iterator.
  const paired=capFirst&&!trainer.expanded&&tiers.length===2&&tiers[0]==='current';
  const firstTier=capFirst?'custom':tiers[0];
  function probeOwn(id){
    const sv=applyBattleBoards(engineServant(account,id,data,ownOptions),grandQuest,battleOptions);
    return capFirst?trainer.preset(sv,'custom').sv:sv;
  }
  const goalTiers = targetTier === 'all' ? tiers : tiers.filter(t=>t===targetTier);
  if (!goalTiers.length) throw Error('所选培养档不在本次搜索内');
  const hands=o.proveHands===true;
  const battleOptions=normalizeBattleOptions({...o.battleOptions,eventBondChoices:eventChoicesFor(data,quest,s)},quest.id);
  // o.practical：实战计算（本机服务固定传）。只认简明打法，入榜的打法要有完整的出牌程序（validHands）。
  const rules={...battleOptions,hands,...(o.simpleRules&&{simpleRules:true}),...(o.practical&&{simpleOnly:true})};
  const eventSkills=new Map();
  const proof = {enabled:hands || o.proveNp===true,hands,exactShare:0.1,layouts:0,reused:0,
    priority:checkpoint?.priority===true,restarts:0,blockers:[],boundChecks:0,boundRejected:0,boundUnknown:0,certifications:0,active:false,slices:0,nodes:0,exhausted:0,unknown:0,closed:0,passes:0};
  const targetScope = o.targetScope ?? 'all';
  const focusLane = targetScope === 'supportFront' ? 1 : targetScope === 'supportBack' ? 0 : null;
  const selected = new Map(Object.entries({global,...preferred})).get(targetScope);
  if (targetScope !== 'all' && !selected) throw Error('本次搜索没有指定的目标榜单');
  let stopReason = 'running';
  const requested=selected?[selected]:boards;
  const goals = () => requested.filter(b=>b.bound!==-Infinity);
  // 同一身份只占一个名次。未决输入须同时超过本身份已有分数和第 k 名，才可能改变前 k 名。
  // 未满 k 名时阈值为负无穷。用内部完整分数比较，保留本人同分时的全队目标。
  // 调度只看还能推进的分数。永久未决的输入只保留在证明上界中。
  function liveScore(f){
    const st=f.proofState;
    if(!st)return f.score;
    let score=Math.max(st.done?-Infinity:(st.ceiling??f.score),st.inFlight??-Infinity);
    for(const job of st.queue)score=Math.max(score,job.item.score);
    return score;
  }
  function pendingScore(f,i,b){
    const u=rawPendingScore(f,i);
    if(rankMode!=='party'||!Number.isFinite(u))return u;
    // 已达到该分数的同组只占一名，不能再用这组虚占下一名。
    const ids=f.supFront?layouts[f.v].ids:[null];
    return ids.some(id=>!b.lists[tiers[i]].some(e=>e.key===partyKey(f,id)&&e.bond>=u))?u:-Infinity;
  }
  // 复查与普通队列分离。即使原培养档已遍历完，也不能提前撤销待复查上界。
  const repairs=[],nextRound=[],directQueue=[];
  Object.assign(proof,{waiting:0,rechecks:0,recovered:0,superseded:0,causes:{},repairing:false});
  function rawPendingScore(f,i){
    const q=f.proofState?.repairBounds?.[i];
    while(q?.size&&q.peek().closed)q.pop();
    return Math.max(q?.peek()?.score??-Infinity,ordinaryUpper(f,i));
  }
  function ordinaryUpper(f,i){
    const st=f.proofState;
    if(paired&&st&&st.index===0)
      return Math.max(st.unresolved[i]??-Infinity,liveScore(f));
    if(!st || i>st.index)return f.score;
    return Math.max(st.unresolved[i]??-Infinity,i===st.index?liveScore(f):-Infinity);
  }
  // 热循环通常只需看堆顶。无需为每个时间片复制榜单、排序和生成展示字段。
  // 断点和参考打法可能先于试伤入榜。试伤读出面数之前不宣告完成：多面要报错，不能先交出结果。
  // 只数实战计算里试伤前入榜的见证，试伤后置为 null。
  let earlyWins=0;
  const conservative=()=>earlyWins>0;
  function countEarlyWin(team,pass){
    if(hands&&team&&o.practical&&earlyWins!=null&&validHands(pass))earlyWins++;
  }
  const npGoal = () => !conservative()&&proof.enabled && rootsReady && goals().every(b => {
    const open=openUpper(b);
    for(const t of goalTiers){
      const floor=threshold(b,t,targetRank);
      if(open>floor)return false;
      const i=tiers.indexOf(t);
      for(const f of fronts.values()){
        if(i>=f.best || f.score<=floor || !b.accept(f))continue;
        if(pendingScore(f,i,b)>Math.max(floor,f.achieved?.[i]??-Infinity))return false;
      }
    }
    return true;
  });
  const goalProven = () => selected ? targetProven(selected) : allTargetsProven();
  const threshold = (b, t, rank) => b.lists[t][rank - 1]?.bond ?? -Infinity;
  // 展示长度不参与派发。分别维护各请求榜和培养档的门槛，未满目标名次仍可探索。
  const below=(b,u,rank=targetRank)=>goalTiers.every(t=>u<=threshold(b,t,rank));
  const allFull=ub=>requested.every(b=>below(b,Math.min(ub,b.bound)));
  const skippedUpper=new Map();
  let scopedPrunes = 0;
  let verifies = 0, firstPassMs = null, hintAttempts = 0, hintHits = 0, rejectedPasses = 0;
  const running = new Set();
  const counts = { timeout: 0, error: 0, notFound: 0 };
  const engineErrors = new Set();
  let dispatch = 0, feedbackJobs = 0, downgradeJobs = 0, mergedTiers = 0;
  let fastTrials = 0, fastPasses = 0, completedVerifies = 0;
  const challenges = (b, f, rank) => b.accept(f) && goalTiers.some(t => tiers.indexOf(t) < f.best && f.score > threshold(b, t, rank));
  const threatens = (f, rank) => requested.some((b) => challenges(b, f, rank));
  // 某个站位或礼装组合的高上界不能阻止其他条件榜收敛。
  // 部分前排仍可能补入己方冠位。只有占满前排后才可据身份排除该分支。
  const scopedRoots = new Map();
  function branchUpper(b, n) {
    if (b === global) return n.ub;
    if ((b === preferred.supportFront && !n.supFront) || (b === preferred.supportBack && n.supFront)) return -Infinity;
    if (prefer && n.P.length === (n.supFront ? 2 : 3) && !ownGrand(n)) return -Infinity;
    return Math.min(n.ub, scopedRoots.get(2 * n.v + Number(n.supFront)) ?? -Infinity);
  }
  function canImprove(n) {
    return requested.some(b=>!below(b,branchUpper(b,n)));
  }
  // 提名已有完整前排。计算后排前先用站位上界，算完再用实际补全分。
  function competitive(n,ub=global.bound){
    return requested.some(b=>b.accept(n)&&!below(b,Math.min(ub,b.bound)));
  }
  function discard(n){
    // 未搜索的分支仍可能改变展示名次或其他分类榜，保留上界，不能宣布这些名次已证明。
    for(const b of boards){
      const u=branchUpper(b,n);
      if(u>thresholdFloorForDisplay(b))skippedUpper.set(b,Math.max(skippedUpper.get(b)??-Infinity,u));
    }
    heap.pop();scopedPrunes++;
  }
  function thresholdFloorForDisplay(b){
    let floor=Infinity;
    for(const t of tiers)floor=Math.min(floor,threshold(b,t,topN));
    return floor;
  }
  function openUpper(b) {
    let best=skippedUpper.get(b)??-Infinity;
    if (b === global) return Math.max(best,heap.peek()?.ub??-Infinity);
    for (const n of heap.a) if (n.ub > best) best = Math.max(best,branchUpper(b,n));
    return best;
  }
  const targetProven = b => !conservative()&&goalTiers.every(t => b.lists[t].length >= targetRank) &&
    openUpper(b) <= Math.min(...goalTiers.map(t => threshold(b,t,targetRank))) &&
    !Array.from(fronts.values()).some(f => b.accept(f) && goalTiers.some(t =>
      tiers.indexOf(t)<f.best && f.score>threshold(b,t,targetRank)));

  // 探测只排顺序。按空闲进程派发，时间到后停止追加请求。
  async function untilDeadline(p) {
    if (budgetMs === Infinity) return interruptible(p);
    let timer;
    try {
      await Promise.race([interruptible(p), new Promise((resolve) => { timer = setTimeout(resolve, Math.max(0, timeLeft())); })]);
    } finally {
      clearTimeout(timer);
    }
  }
  const ownProfiles=new Map(), supportProfiles=new Map();
  const rarity=new Map(data.servants.map(x=>[x.id,x.r]));
  let waves;
  const certifiedRoutes=new Set();
  // 同一实际前排与出手顺序可借用失败面的排序信息。不得用它签发证书。
  const feedbackByOrder=new Map();
  const feedbackState=searchFeedback(checkpoint?.feedback);
  const {driverYield,lanes:laneStats}=feedbackState;
  const saveFeedback=()=>checkpoint?.saveFeedback?.(feedbackState.snapshot());
  const feedbackKey=(team,actors,mask=[])=>JSON.stringify([team.slice(0,3),actors,mask]);
  const bonds=bondTracker();
  // 每位主力提名的队伍试跑的最好成绩，供候选生成分配深浅（SPEC 第 10 节 2026-12-09）。
  const bumpYield=(id,v)=>{if(id!=null&&v>(driverYield.get(id)??0))driverYield.set(id,v)};
  // 宝具主力和暴击主力两条队列各自的试跑成绩，决定暴击主力的名额（experience.js 的 cardShare）。
  function showLanes(){
    waveStats.cardShare=cardShare(laneStats);
    waveStats.laneScores={宝具:{次数:laneStats.np.n,总分:+laneStats.np.sum.toFixed(2)},暴击:{次数:laneStats.card.n,总分:+laneStats.card.sum.toFixed(2)}};
  }
  const waveStats={bondChanges:bonds.stats,attempts:0,hints:0,certified:0,cleared:0,simulations:0,checkSlices:0,checkNodes:0,checking:0};
  showLanes();
  // 试伤读出是多面就停下报错（multiWave）。多面分支已删除，旧搜索只管冠位战和单面本。
  const multiWave=()=>waves?.length>1;
  function singleWaveOnly(){
    if(multiWave())throw Error('旧搜索只支持单面关卡（冠位战和单面本）。这关有 '+waves.length+' 面，请用新实战计算。');
  }
  async function probeAll(items, fn, profiles) {
    let next = 0;
    const result = items.map(() => -1);
    await untilDeadline(Promise.all(Array.from({ length: Math.min(capacity, items.length) }, async () => {
      while (!o.signal?.aborted && next < items.length && timeLeft() > 0 && !multiWave()) {
        if(proof.reference?.state==='pass' && (goalProven()||npGoal()))break;
        const i = next++;
        const args=fn(items[i]);
        const r = await o.engine.request({ mode: 'probe', options:rules, quest:battleQuest, ...args });
        if (r.ok) {
          result[i] = r.damage;
          if(r.waves?.length)waves??=r.waves;
          // 宝具等级用于主力分档（SPEC 第 10 节 2026-12-09）。
          if(profiles && r.profile)profiles.set(args.team[0].svtId,{...settleBranches(r.profile),rarity:rarity.get(args.team[0].svtId),tdLv:args.team[0].tdLv});
          for(const entry of r.eventSkills??[])eventSkills.set(entry.svtId,entry);
        }
      }
    })));
    return result;
  }
  const heap = new Heap((n) => n.ub);
  const preferredDispatches = { supportBack: 0, supportFront: 0 };
  const milestones = [], reached = new Set();
  let rootsReady = false, changed = true;
  function thresholds() {
    if (!changed || firstPassMs == null) return;
    changed = false;
    const before = milestones.length;
    for (const [scope,b] of Object.entries({global,...preferred})) {
      if (!Number.isFinite(b.bound)) continue;
      const view = boardSnapshot(b);
      for (const tier of tiers) {
        const ranks = view.tiers[tier].rankBounds.slice(0,targetRank);
        for (const percent of [10,5,1]) {
          for (const kind of ['first','all']) {
            const need = kind === 'first' ? 1 : targetRank;
            // 一般上界达标时，限定模型也必然达标。只有后者更早时才另发提示。
            const model = ['general','np'].find(m => ranks.length >= need && ranks.slice(0,need).every(r =>
              100 * (m === 'np' ? r.npGap : r.gap) <= percent * view.initialUpper));
            if (!model) continue;
            const key = [scope,tier,percent,kind,model].join('/');
            if (reached.has(key)) continue;
            reached.add(key);
            const ms = Date.now()-t0;
            const rankCount = ranks.filter(r=>100*(model==='np'?r.npGap:r.gap)<=percent*view.initialUpper).length;
            milestones.push({scope,tier,percent,ms,rankCount,targetRank,kind,...(model==='np' && {model})});
            log([scope,TIER_NAMES[tier],model==='np'?(hands?'手牌模型':'限定宝具'):'一般上界',kind === 'first' ? '第 1 名' : '前 '+targetRank+' 名全部',
              '达到 '+percent+'%','用时 '+(ms/1000).toFixed(1)+' 秒'].join(' '));
          }
        }
      }
    }
    if (milestones.length !== before) o.onProgress?.(snapshot(),false);
  }
  function cancelledEarly() {
    stopReason = 'cancelled';
    clearProgressIfReady();
    return snapshot();
  }
  let clearProgressIfReady = () => {};
  const cancelled = new Promise(resolve => {
    if (o.signal?.aborted) resolve();
    else o.signal?.addEventListener('abort',()=>resolve(),{once:true});
  });
  const interruptible = p => o.signal ? Promise.race([p,cancelled]) : p;
  const bestRoot = new Map();
  const rowUpper = [ -Infinity, -Infinity ];
  for (const supFront of [true, false]) {
    const P = [...new Set([...locks.fixedFront, ...(!supFront && grandId ? [grandId] : [])])];
    for (const {id:v} of layouts) {
      if (timeLeft() <= 0) throw Error('计算助战礼装分支上界时预算耗尽。可延长预算或减少候选礼装。');
      if (o.signal?.aborted) return cancelledEarly();
      const r = await interruptible(bondOf(P, supFront, v));
      if (o.signal?.aborted) return cancelledEarly();
      if (!r) continue;
      if (r.score > (bestRoot.get(supFront)?.score ?? -Infinity)) bestRoot.set(supFront,{v,score:r.score});
      heap.push({ supFront, P, v, ub: r.score, exact: true, ...r });
      if (split) {
        const bound = prefer && supFront ? await interruptible(bondOf([grandId], true, v)) : r;
        if (o.signal?.aborted) return cancelledEarly();
        const i = Number(supFront);
        scopedRoots.set(2 * v + i, bound?.score ?? -Infinity);
        rowUpper[i] = Math.max(rowUpper[i], bound?.score ?? -Infinity);
      }
    }
  }
  if (constrained && !heap.size) throw Error('当前锁定条件没有合法编成，请检查位置、冠位、礼装和 Cost。');
  const probeMc = null; // 衣服在队伍确定之后单独计算
  if (split) {
    preferred.supportBack.bound = rowUpper[0];
    preferred.supportFront.bound = rowUpper[1];
    if (prefer) preferred.ownGrand.bound = Math.max(...rowUpper);
  }
  global.bound = heap.peek()?.ub ?? -Infinity;
  rootsReady = true;
  if (selected?.bound === -Infinity) throw Error('所选目标榜与编队限制冲突，没有合法布局。请换目标榜或调整锁定。');
  // 计时从进入联合搜索算起，估伤也计入。进度和最终结果使用同一套上界。
  let progressError, checkpointSent = false;
  function report(checkpoint = false) {
    if (checkpoint && checkpointSent) return;
    if (checkpoint) checkpointSent = true;
    saveFeedback();
    const result = snapshot();
    log(`用时 ${Math.round(result.stats.ms / 1000)} 秒，榜首 / 上界：` + tiers.map((t) => {
      const a = result.tiers[t];
      return `${a.name} ${a.results[0]?.bond ?? '待定'} / ${a.rankBounds[0]?.upper ?? a.remainingUpper ?? '无'}`;
    }).join('，'));
    for (const [key, b] of Object.entries(result.preferred ?? {})) {
      const label = key === 'ownGrand' ? '己方冠位前排'
        : (prefer ? '己方冠位前排、' : '') + (key === 'supportBack' ? '助战后排' : '助战前排');
      log(label + ' ' + tiers.map((t) => {
        const a = b.tiers[t];
        return `${a.name} ${a.results[0]?.bond ?? '待定'} / ${a.rankBounds[0]?.upper ?? a.remainingUpper ?? '无'}`;
      }).join('，'));
    }
    o.onProgress?.(result, checkpoint);
  }
  function timedReport(checkpoint) {
    try { report(checkpoint); } catch (error) { progressError = error; }
  }
  // 本机页面先显示纯羁绊上限，之后定期刷新，跨过提示线时仍立即推送。
  const live = Number.isFinite(o.liveProgressMs) && o.liveProgressMs > 0;
  if (live) o.onProgress?.(snapshot(), false);
  const liveTimer = live ? setInterval(() => {
    try { o.onProgress?.(snapshot(), false); } catch (error) { progressError = error; }
  }, o.liveProgressMs) : null;
  liveTimer?.unref?.();
  let progressTimer;
  const firstMinute = setTimeout(() => {
    timedReport(false);
    progressTimer = setInterval(() => timedReport(false), 60000);
    progressTimer.unref?.();
  }, Math.max(0, t0 + 60000 - Date.now()));
  firstMinute.unref?.();
  const checkpointTimer = Number.isFinite(o.checkpointMs)
    ? setTimeout(() => timedReport(true), Math.max(0, t0 + o.checkpointMs - Date.now())) : null;
  checkpointTimer?.unref?.();
  let boardTimer;
  // Publish the first entry synchronously, even without polling. Coalesce only
  // subsequent changes to avoid serializing large hand trees for every tie.
  function publishBoard(first) {
    if(restoring || !o.onProgress)return;
    const send=()=>{
      clearTimeout(boardTimer);boardTimer=undefined;
      try{o.onProgress(snapshot(),false);}catch(e){progressError=e;}
    };
    if(first)send();
    else if(!boardTimer)boardTimer=setTimeout(send,180);
  }
  function clearProgress() {
    clearTimeout(boardTimer);
    clearInterval(liveTimer);
    clearTimeout(firstMinute);
    clearInterval(progressTimer);
    clearTimeout(checkpointTimer);
  }
  clearProgressIfReady = clearProgress;
  const ownProbe=new Map(pool.map(id=>[id,-1])),likely=[];
  let pages=null;
  let context=null;
  const nearbySeeds=[],nearSeen=new Set(),expanded=new Set(),events=[];
  function note(stage,info){
    events.push({ms:Date.now()-t0,stage,...info});
    if(events.length>160)events.shift();
    if(journal){
      const actors=info.actors?.map(i=>stage==='提名'?(i==='support'?info.support:i):info.ids?.[i]);
      journal.add({...events.at(-1),actors,lead:actors?.at(-1)});
    }
  }
  function adjacent(team,actors,feedback){
    if(!context||!actors?.length||actors.some(i=>!Number.isInteger(i)||i<0||i>2))return;
    const ids=team.slice(0,3).map(x=>x?.svtId),si=team.slice(0,3).findIndex(x=>x?.support);
    const tag=JSON.stringify([ids,si,actors,feedback?.wave,feedback?.reason]);if(expanded.has(tag))return;expanded.add(tag);
    const fresh=[];
    for(const n of neighboursFor(context,ids,si,actors,feedback)){
      const k=JSON.stringify([n.P,n.sup,n.actors]);if(nearSeen.has(k))continue;
      nearSeen.add(k);fresh.push(n);
    }
    for(let i=fresh.length;i>0;i-=512)nearbySeeds.unshift(...fresh.slice(Math.max(0,i-512),i));
    note('换搭档',{ids,actors,count:fresh.length});
  }
  function refill(){
    if(!pages||expertPos<expertSeeds.length)return;
    const batch=pages.next();
    if(batch.done){pages=null;return;}
    expertSeeds=batch.value;expertPos=0;
    if(proof.experience)proof.experience.seeds+=expertSeeds.length;
  }
  function codesFor(f,sup,actors,mask=[]){
    const cells=f.frontCells??f.layout?.slice(0,3)??[];
    const team=cells.map(c=>c?.kind==='support'?supportProfiles.get(sup)??{}:ownProfiles.get(c?.id)??{});
    return orderCodes(waveCodes,team,waves,actors,-1,null,null,mask);
  }
  let waveCodes=[],expertSeeds=[],ownSeeds=[[],[]],maxStrength=1;
  for(const v of layouts)v.order=[...v.ids];
  async function initializeHints(){
    // 试伤只用来排尝试顺序，不影响结果。前排锁满时，上不了前排的人不出手（后排效果另按六格引擎核对），
    // 所以只探测可能上前排的人：助战不能上前排就不探测助战；己方前排没有空位就只探测锁定的前排
    // （SPEC 第 10 节 2026-12-07：锁定前排三骑时，原来要先给几百骑各试一次伤害，白费几分钟）。
    const supportFrontOk = locks.allows(true);
    const ownFrontOpen = 3 - locks.fixedFront.length - (supportFrontOk && !locks.allows(false) ? 1 : 0) > 0;
    const supportDamage = supportFrontOk
      ? await probeAll(supports, (sv) => ({ team: [supportBattle(sv.id, null, false)], mysticCode: probeMc }),supportProfiles)
      : supports.map(() => -1);
    if (o.signal?.aborted) return;
    singleWaveOnly();
    const supportOrder = supports.map((sv, i) => ({ id: sv.id, damage: supportDamage[i] }))
      .sort((a, b) => b.damage - a.damage).map((p) => p.id);
    for (const v of layouts) {
      const allowed = new Set(v.ids);
      v.order = supportOrder.filter(id => allowed.has(id));
    }
    const probedPool = ownFrontOpen ? pool : pool.filter((id) => locks.fixedFront.includes(id));
    const ownDamage = await probeAll(probedPool, (id) => ({ team: [probeOwn(id)], mysticCode: probeMc }),ownProfiles);
    if (o.signal?.aborted) return;
    singleWaveOnly();

    probedPool.forEach((id, i) => ownProbe.set(id, ownDamage[i]));
    proof.probes = { supports: supportFrontOk ? supports.length : 0, own: probedPool.length, skippedOwn: pool.length - probedPool.length };
    // 不再拿参考队为所有队伍打分。衣服在实际候选和分工确定后排序。
    mcOrder=[...o.mysticCodes];
    earlyWins=null;
    waveCodes=[...mcOrder];
    if(!waveCodes.length)waveCodes.push(null);
    pages=hands && o.experience!==false ? experiencePages(context={
      waves,lazyMixed:true,warming:()=>!proof.experience,codes:waveCodes,critAll:rules.critAll,critFocus:rules.critFocus,own:ownProfiles,support:supportProfiles,fixed:locks.fixedFront,back:locks.fixedBack,
      elapsed:()=>Date.now()-t0,driverYield:id=>driverYield.get(id)??0,cardShare:()=>cardShare(laneStats),rotation:feedbackState.rotation,
      grand:grandQuest?grandId:null,allowFront:bestRoot.has(true),allowBack:bestRoot.has(false)
    }) : [];
    if(!hands||o.experience===false)pages=null;
    refill();
    proof.experience={seeds:expertSeeds.length,attempts:0,passes:0,groups:{both:0,advantage:0,special:0,other:0}};
    if(expertSeeds.length)log('关底与辅助首批候选 '+expertSeeds.length+' 组，与常规搜索交错验证。');

    // 只用伤害最高的 40 骑组合（不限职阶的关卡候选可能有几百骑，三骑的组合太多）；冠位从者总在里面
    const strong = [...pool].sort((x, y) => ownProbe.get(y) - ownProbe.get(x)).slice(0, 40);
    for (const id of [...locks.fixedFront, grandId]) if (id && !strong.includes(id)) strong.push(id);
    for (let i = 0; i < strong.length; i++) {
      for (let j = i + 1; j < strong.length; j++) {
        const a = ownProbe.get(strong[i]);
        const b = ownProbe.get(strong[j]);
        const h = Math.max(a, b) + Math.min(a, b) / 4;
        likely.push({ supFront: true, P: [strong[i], strong[j]], h });
        if (grandQuest && grandId) {
          if (strong[i] !== grandId && strong[j] !== grandId) {
            const g = ownProbe.get(grandId);
            const top = [a, b, g].sort((x, y) => y - x);
            likely.push({ supFront: false, P: [grandId, strong[i], strong[j]], h: top[0] + top[1] / 4 });
          }
        } else {
          for (let k = j + 1; k < strong.length; k++) {
            const c = ownProbe.get(strong[k]);
            const top = [a, b, c].sort((x, y) => y - x);
            likely.push({ supFront: false, P: [strong[i], strong[j], strong[k]], h: top[0] + top[1] / 4 });
          }
        }
      }
    }
    if (locks.active) {
      const valid = likely.filter(n => locks.cells(n.P, n.supFront));
      likely.length = 0;
      for (const n of valid) likely.push(n);
    }
    for (const n of likely) n.v = bestRoot.get(n.supFront)?.v ?? 0;
    likely.sort((x, y) => y.h - x.h);
    ownSeeds = split ? [false, true].map((supFront) => likely
      .filter((n) => n.supFront === supFront && eligible(n)).sort((a, b) => strength(b) - strength(a))) : [];
    maxStrength = Math.max(1, ...ownSeeds.map((a) => a.length ? strength(a[0]) : 0));
  }
  const pendingChecks=[],activeChecks=new Map();
  // Independent bounded hints. The original heap is never popped by this
  // lane. Failed, timed-out and untried hints cannot close a proof branch.
  let expertDispatch=0;
  const expertJobs=[],history=new Map(),expertSeen=new Set(),driverTries=new Map();
  // Cache only ordering hints. Layout projections must stay in descending bond order.
  const ownRanks=new Map(),borrowRanks=new Map(),supportOrders=new Map(),frontRanks=new WeakMap();
  function rankActor(id,borrowed){
    const cache=borrowed?borrowRanks:ownRanks;
    if(!cache.has(id))cache.set(id,bossSignal((borrowed?supportProfiles:ownProfiles).get(id),waves).rank);
    return cache.get(id);
  }
  // 给一套前排打分：每位都当一次出手者。其余两位对他的实际帮助（aidTeam，两人的增益合起来算）不少于 1，
  // 也就是大约“伤害翻倍或充满一槽”，就多算一级。只看技能数据，不看是谁（SPEC 第 10 节 2026-12-08）。
  function teamRank(f,sup){
    const ids=sup==null?f.P:[...f.P,sup];
    const ps=ids.map((id,i)=>(i===f.P.length?supportProfiles:ownProfiles).get(id));
    return Math.max(0,...ids.map((id,i)=>{
      const r=rankActor(id,i===f.P.length);
      if(!r)return 0;
      const aid=aidTeam(ps.filter((p,k)=>k!==i),ps[i],waves);
      return 2*Math.floor(r)+Number(aid>=1)+r%1;
    }));
  }
  function proofSupports(f){
    let ids=supportOrders.get(f);
    if(!ids){
      const ranks=new Map(layouts[f.v].order.map(id=>[id,teamRank(f,id)]));
      ids=[...layouts[f.v].order].sort((a,b)=>ranks.get(b)-ranks.get(a));
      supportOrders.set(f,ids);
    }
    return ids;
  }
  function frontRank(f){
    if(!hands||o.experience===false)return 0;
    if(!frontRanks.has(f)){
      let best=teamRank(f,null);
      if(f.supFront){
        // proofSupports 已按 teamRank 从高到低排好每一位可借的助战，第一位就是最高的
        const ids=proofSupports(f);
        if(ids.length)best=Math.max(best,teamRank(f,ids[0]));
      }
      frontRanks.set(f,best);
    }
    return frontRanks.get(f);
  }
  let expertPos=0,expertTurn=0;
  function offerExpert(f,n){
    const actors=n.actors.map(id=>f.frontCells.findIndex(c=>id==='support'?c.kind==='support':c.kind==='own'&&c.id===id));
    if(actors.includes(-1)){note('分工与站位不符',{ids:n.P,support:n.sup});return;}
    const sup=n.sup??(concrete?layouts[f.v].order[0]:null);
    if(sup!=null&&!layouts[f.v].ids.includes(sup))return;
    const mode=sup==null?'auto':config.profile(sup).bondMode;
    const modes=grandQuest?[[true,true],[false,false],[true,false],[false,true]]:[[false,false]];
    const variants=[];
    const ordered=codesFor(f,sup,actors,n.cardWaves).slice();
    for(const [k,mc] of ordered.entries())
      for(const [j,tier] of [...new Set([goalTiers[0],tiers[0]])].entries())
        for(const [m,[a,b]] of modes.entries()){
          const combo={sup,mc,ownNp50:a&&f.P.includes(grandId),
            supNp50:grandQuest&&(mode==='auto'?b&&f.supFront:mode==='np50')};
          const waveActors=n.cardWaves?actors:undefined;
          const key=JSON.stringify([frontKey(f),comboKey(combo),tier,waveActors,n.cardWaves]);
          if(expertSeen.has(key))continue;
          expertSeen.add(key);
          variants.push({f,combo,tier,waveActors,cardWaves:n.cardWaves,driverTier:n.driverTier,driver:n.driver,group:n.group,quality:n.quality,why:n.why,near:n.why==='沿用分工换队友',penalty:k+j+.55*m});
        }
    // 每种分工只占一个排队位置，派发后再补下一件衣服。
    if(variants.length){
      const j=variants.shift();
      expertJobs.push({...j,queuedAt:Date.now(),variants});
    }
  }
  const pairTries=new Map();
  function takeExpert(focus=-Infinity,near=null){
    const b=selected??global;
    const lower=threshold(b,goalTiers[0],targetRank);
    const floor=Number.isFinite(lower)?lower:threshold(b,goalTiers[0],1);
    const explore=expertDispatch%4===2;
    while(expertJobs.length){
      let at=0,high=-Infinity;const oldest=++expertDispatch%9===0;
      for(let i=0;i<expertJobs.length;i++){
        const job=expertJobs[i];
        if(near!==null&&job.near!==near)continue;
        if(Number.isFinite(focus)&&!canLead(job.f,job.f.score,focus))continue;
        const tries=driverTries.get(job.driver)??0;
        const part=pairTries.get(frontKey(job.f)+'/'+job.combo.sup)??0;
        const fresh=explore&&!part?1e5:0;
        const value=oldest?1/(1+i):fresh+priority(job,history,floor,b.bound)/((1+tries)*(1+part))+
          (expertDispatch%3===0&&tries===0?1:0)+(expertDispatch%4===0&&part===0?.5:0);
        if(value>high){high=value;at=i;}
      }
      if(high===-Infinity)return null;
      const j=expertJobs.splice(at,1)[0],{f,combo,tier}=j;
      if(!useful(f)||!appearancesFor(f.layout,combo.sup).next().value)continue;
      if(j.variants?.length){
        const next=j.variants.shift();expertJobs.push({...next,queuedAt:j.queuedAt,variants:j.variants});
      }
      const h=history.get(j.group)??{tries:0,wins:0,ms:0};
      history.set(j.group,h);
      const input=teamFor(f.layout,f.supCell,combo,tier);
      const key=JSON.stringify([input.team.slice(0,3),combo.mc?.id,j.cardWaves]);
      if(scoutSeen.has(key))continue;
      scoutSeen.add(key);
      const pair=frontKey(f)+'/'+combo.sup;
      pairTries.set(pair,(pairTries.get(pair)??0)+1);
      note('派发',{ids:input.team.slice(0,3).map(x=>x?.svtId),actors:j.waveActors,mc:combo.mc?.id,why:j.why});
      driverTries.set(j.driver,(driverTries.get(j.driver)??0)+1);
      return {...j,...input,fastTrial:true,scout:true,experience:h};
    }
    return null;
  }
  const width = (n) => n.supFront ? 2 : 3;
  const poolIndex = new Map(pool.map((id, i) => [id, i]));
  const neighbours = [];
  const suggested = new Set();
  let li = 0, ni = 0, turn = 0;
  // 将两名己方队友的估伤都计入，避免固定冠位的高伤害掩盖第二名队友的差异。
  const strength = (n) => n.P.reduce((sum, id) => sum + (id === grandId ? 0 : Math.max(0, ownProbe.get(id))), 0);
  const seedIndex = [0, 0];
  let seedTurn = 0;

  // 先保持估伤最高的己方成员，复用已通过队的助战、礼装和操作建议。
  // 每次实际验证仍用新队的完整输入。分支定界队列继续覆盖其余组合。
  function suggestNeighbours(f, combo, plan) {
    const ordered = [...f.P].sort((a, b) => ownProbe.get(a) - ownProbe.get(b));
    for (const replace of ordered) {
      if (locks.fixedFront.includes(replace) || (!f.supFront && grandQuest && replace === grandId)) continue;
      for (const id of pool) {
        if (f.P.includes(id)) continue;
        const n = { v:f.v, supFront: f.supFront, P: f.P.map((x) => x === replace ? id : x) };
        const key = frontKey(n);
        if (suggested.has(key) || fronts.has(key)) continue;
        suggested.add(key);
        neighbours.push({ ...n, suggestion: { combo, plan } });
      }
    }
  }

  // 等待羁绊计算时节点仍留在堆内，截止时不会丢掉在途分支的上界。
  function pastCutoff() {
    if (stopped || o.signal?.aborted) return true;
    const elapsed = Date.now() - t0;
    if (Number.isFinite(o.checkpointMs) && elapsed >= o.checkpointMs) report(true);
    return elapsed >= budgetMs;
  }
  let proposalTurn=0;
  async function discover() {
    // 候选生成和羁绊堆交错，堆已展开完也可继续对已有前排更换分工。
    for(let steps=0;!stopped&&timeLeft()>0;steps++){
      if(steps&&steps%12===0){await new Promise(resolve=>setTimeout(resolve,0));if(pastCutoff())return null;}
      if(allFull(global.bound))return null;
      const heapReady=heap.size&&!allFull(heap.peek().ub);
      const propose=++proposalTurn%2===1||!heapReady;
      if(propose&&expertJobs.length<8192)refill();
      if(propose&&expertJobs.length<8192&&(expertPos<expertSeeds.length||nearbySeeds.length)){
        const seed=nearbySeeds.length&&(proposalTurn%4<2||expertPos>=expertSeeds.length)?nearbySeeds.shift():expertSeeds[expertPos++];
        note('提名',{detail:seed.driverInfo,ids:seed.P,support:seed.sup,actors:seed.actors,why:seed.why,partnerRank:seed.partnerRank,partnerCount:seed.partnerCount,pareto:seed.pareto,preferredCode:seed.preferredCode,lift:seed.lift});
        const v=seed.supFront?layouts.find(x=>x.ids.includes(seed.sup))?.id:bestRoot.get(false)?.v;
        if(v==null || !locks.cells(seed.P,seed.supFront)){note('锁位或助战不符',{ids:seed.P,support:seed.sup});continue;}
        const n={...seed,v};
        const prior=fronts.get(frontKey(n));
        if(prior){offerExpert(prior,n);if(!heapReady)return null;continue;}
        if(!competitive(n))continue;
        const r=await bondOf(n.P,n.supFront,v);
        if(pastCutoff())return null;
        if(r&&competitive(n,r.score))return {...n,...r,limits:likelyLimits,expertSeed:n};
        note(r?'羁绊界不能改善榜单':'无合法补全',{ids:seed.P,support:seed.sup});
        continue;
      }
      if(!heapReady)return null;
      const slot=turn++%8;
      if (split && (slot === 0 || slot === 1 || slot === 4)) {
        const lane = focusLane ?? (seedTurn++ % (prefer ? 3 : 2) === 1 ? 1 : 0);
        const seed = ownSeeds[lane][seedIndex[lane]++];
        if (seed && competitive(seed) && !fronts.has(frontKey(seed))) {
          const r = await bondOf(seed.P, seed.supFront, seed.v);
          if (pastCutoff()) return null;
          if (r && competitive(seed,r.score)) return { ...seed, ...r, limits: likelyLimits };
        }
      }
      const useNeighbour = ni < neighbours.length && slot === 1;
      const useLikely = li < likely.length && (slot === 2 || (firstPassMs == null && li < 10 && slot !== 0));
      if (useNeighbour || useLikely) {
        const n = useNeighbour ? neighbours[ni++] : likely[li++];
        if (fronts.has(frontKey(n))||!competitive(n)) continue;
        const r = await bondOf(n.P, n.supFront, n.v);
        if (pastCutoff()) return null;
        if (r && competitive(n,r.score)) return { ...n, ...r, limits: likelyLimits };
        continue;
      }
      const n = heap.peek();
      changed = true;
      if (!canImprove(n)) { discard(n); continue; }
      if (!n.exact) {
        const r = await bondOf(n.P, n.supFront, n.v);
        if (pastCutoff()) return null;
        heap.pop();
        changed = true;
        if (r) heap.push({ ...n, ub: r.score, exact: true, ...r });
        continue;
      }
      if (n.P.length === width(n)) {
        if (fronts.has(frontKey(n))) { heap.pop(); continue; }
        return { ...n, limits: round1, fromHeap: true };
      }
      heap.pop();
      const forced = !n.supFront && grandQuest ? grandId : null;
      const from = Math.max(-1, ...n.P.filter((id) => id !== forced && !locks.fixedFront.includes(id)).map((id) => poolIndex.get(id))) + 1;
      for (let k = from; k < pool.length; k++) {
        if (n.P.includes(pool[k]) || locks.fixedBack.includes(pool[k])) continue;
        const P = [...n.P, pool[k]];
        heap.push({ v:n.v, supFront: n.supFront, P, ub: n.ub, exact: false });
        if (bondPool && k - from < 8) bondOf(P, n.supFront, n.v).catch(() => {});
      }
    }
    return null;
  }

  const partyKey=(f,support)=>rosterKey(f.supFront?[...f.P,support]:f.P);
  const sixKey=(layout,support,combo,v)=>JSON.stringify([
    layout.map(c=>c&&[c.kind,c.id,c.form,c.ces,c.ceBuilds]),support,combo.ownNp50,combo.supNp50,layouts[v].mlb]);
  function record(f, combo, tier, result, changes, item=f, actualTeam=null) {
    if(o.simpleRules&&!validHands(result))throw Error('拒绝未审核的简明打法');
    if (hands && result?.strategy && actualTeam) rememberStrategy(actualTeam, combo.mc?.id, result);
    const archiveOnly = f.best <= tiers.indexOf(tier);
    if (firstPassMs == null) {
      firstPassMs = Date.now() - t0;
      log(`首套通过，用时 ${firstPassMs} 毫秒，羁绊 ${objective.primary(item.score)}，培养档 ${TIER_NAMES[tier]}`);
    }
    const startTier=tiers.indexOf(tier);
    // A mixed strategy can seed a neighbour with the original skill suggestion.
    // Only the independently checked decision tree is a playable result.
    const hint=result.plan?.length?result.plan:result.searchHint;
    f.achieved??=[];
    if(!multiple)for(let j=startTier;j<tiers.length;j++) f.achieved[j]=Math.max(f.achieved[j]??-Infinity,item.score);
    if(!archiveOnly&&!multiple&&item.score===f.score)f.best=startTier;
    if(!archiveOnly && hint && (item===f || !f.hint)) {
      if (!f.hint) suggestNeighbours(f, combo, hint);
      changed = true;

      f.hint = hint;
      if (useFast) cache(witnesses,frontKey(f),{f,combo,tier,hintPlan:hint},64);
      // 高分前排可能早已展开。新见证也要反向传给这些前排，不能只提示将来发现的邻队。
      if (useFast) for (const other of fronts.values()) {
        if (other === f || other.v !== f.v || other.supFront !== f.supFront || !threatens(other, targetRank)) continue;
        if (other.P.filter((id) => f.P.includes(id)).length < f.P.length - 1) continue;
        const c = { ...combo, ownNp50: combo.ownNp50 && other.P.includes(grandId) };
        transfers.push({ f: other, combo: c, tier, hintPlan: hint, fastTrial: true });
      }
      for (const t of tiers.slice(0, startTier)) {
        downgrade.push({ f, combo, tier: t, hintPlan: hint });
      }
    }
    changed=true;
    const support = combo.sup ?? (constrained ? layouts[f.v].order[0] : null);
    const supportBuild = support == null ? null : supportBattle(support, item.layout.find(c=>c?.kind==='support'), combo.supNp50);
    const layout=inv.restore(item.layout).map(c=>c&&({...c}));
    const supCell=item.layout.find(c=>c?.kind==='support');
    const currentTeam=teamFor(item.layout,supCell,combo,'current').team;
    const battleTeam=actualTeam??teamFor(item.layout,supCell,combo,tier).team;
    layout.forEach((c,i)=>{if(c&&battleTeam[i]?.battleForm!=null)c.battleForm=battleTeam[i].battleForm});
    if(supportBuild&&layout.find(c=>c?.kind==='support')?.battleForm!=null)
      supportBuild.battleForm=layout.find(c=>c?.kind==='support').battleForm;
    const identity=rankMode==='legacy'?frontKey(f):rankMode==='party'?
      partyKey(f,support):sixKey(layout,support,combo,f.v);
    const prepared=prepareSupport(data,{...s,cells:item.layout,supportMlb:layouts[f.v].mlb});
    const scoredInput=buildInput(prepared.data,prepared.settings,restr);
    if(scoredInput.error)throw Error(scoredInput.error);
    const scoreDetails=evaluateLayout(scoredInput.inp,{cells:prepared.encode(item.layout)});
    if(scoreDetails.value!==item.score)throw Error('实战编成计分与羁绊搜索不一致');
    if(scoreDetails.problems.length)throw Error(scoreDetails.problems.join('，'));
    const entry = {
      currentTeam,battleTeam,scoreDetails,
      foundMs: Date.now() - t0, key:identity, bond: item.score, supFront: f.supFront, layout,
      support, supportBuild, supportMlb:layouts[f.v].mlb,
      supportRole: f.supFront ? 'verifiedFront' : six&&!frontOnly?'verifiedRear':'rearEquipmentOnly',
      mysticCode: combo.mc ? { id: combo.mc.id, name: combo.mc.name, level: combo.mc.level } : null,
      ownBondCeNp50: combo.ownNp50, supportBondCeNp50: !!supportBuild?.bondCeNp50,
      lowestTier: tier, lowestTierProven: tier === TIERS[0], training: changes,
      ...(result.reference && {fromReference:true}),
      verification: { trace:result.trace, kind: result.kind, plan: result.plan ?? [], ...(hands && {strategy:result.strategy,coveragePercent:result.coveragePercent,coverageFraction:result.coverageFraction}), note: result.note, replayVerified: true, hintHit: !!result.hintHit },
    };
    if(o.practical&&earlyWins!=null){
      // 试伤前入榜的见证（断点、参考打法）：按参战三人奖励一次，记进羁绊变化统计。
      const key=familyOf({team:battleTeam});
      if(!result.reference&&feedbackState.win(key,result))showLanes();
      const front=JSON.stringify([battleTeam.slice(0,3),layout.slice(0,3),entry.mysticCode]);
      const event=bonds.record(tier,key,front,objective.primary(item.score),entry.foundMs,restoring,0);
      if(event)note('已验证羁绊',{ids:idsOf(battleTeam),mc:combo.mc?.id,detail:{...event,组累计引擎毫秒:0}});
    }
    const archiveId=createHash('sha256').update(JSON.stringify([
      layout,battleTeam,support,entry.supportMlb,entry.mysticCode,tier,...(o.simpleRules?[]:[result.strategy??result.plan])
    ])).digest('hex');
    entry.archiveId=archiveId;
    const fresh=!archive.has(archiveId);
    if(fresh)archive.set(archiveId,{...entry,scopes:['global',...Object.keys(preferred).filter(k=>preferred[k].accept(f))]});
    if(fresh&&checkpoint&&!restoring)checkpoint.win({archiveId,
      f:{P:f.P,supFront:f.supFront,v:f.v,layout:f.layout,score:f.score},item:{layout:item.layout,score:item.score},
      combo,tier,result,changes,team:battleTeam
    });
    if(archiveOnly){countEarlyWin(actualTeam,result);return;}
    let firstOnBoard=false,rankChanged=false;
    for (const b of boards.filter((b) => b.accept(f))) for (const t of tiers.slice(startTier)) {
      const a = b.lists[t];
      if(!a.length)firstOnBoard=true;
      const i = a.findIndex((x) => x.key === entry.key);
      const previous=a[i];
      const keep=i>=0 && (previous.bond>entry.bond || (previous.bond===entry.bond && tiers.indexOf(previous.lowestTier)<=startTier));
      if(keep&&!multiple)continue;
      let ranked=entry;
      if(previous&&multiple){
        const {alternatives=[],...old}=previous;
        const first=keep?old:entry;
        const signature=x=>JSON.stringify([x.layout,x.battleTeam,x.mysticCode,x.support,x.lowestTier]);
        const unique=new Map([[signature(first),first]]);
        for(const other of [keep?entry:old,...alternatives]){
          const id=signature(other);
          if(!unique.has(id))unique.set(id,other);
        }
        ranked={...first,alternatives:[...unique.values()].slice(1).sort((a,b)=>b.bond-a.bond)};
      }
      if((!selected || selected===b) && goalTiers.includes(t) && (i<0 || entry.bond>a[i].bond) &&
          (a.length<targetRank || entry.bond>a[targetRank-1].bond))lastProgress=Date.now();
      if (i >= 0) a.splice(i, 1);
      a.push(ranked);
      a.sort((x, y) => y.bond - x.bond || x.key.localeCompare(y.key));
      if (a.length > topN) a.pop();
      if(a.includes(ranked))rankChanged=true;
    }
    // 单面本不封组，保留名次证明（SPEC 第 10 节 2026-12-08）。
    countEarlyWin(actualTeam,result);
    if(rankChanged)publishBoard(firstOnBoard);
  }

  // 早期交错试助战、礼装和开局充能。随后按需枚举剩余笛卡尔积。
  function* combinations(f,proofOrder=false) {
    const sups = proofOrder && hands && o.experience!==false && f.supFront
      ? proofSupports(f) : f.supFront || concrete ? layouts[f.v].order : [null];
    const mcs = waveCodes.length ? codesFor(f,sups[0]) : (mcOrder.length ? mcOrder : [null]);
    const own = grandQuest && (six || f.P.includes(grandId));
    const sup = grandQuest && (f.supFront||six);
    const variants = [[false, false], ...(own || sup ? [[own, sup]] : []),
      ...(own && sup ? [[false, true], [true, false]] : [])];
    const early = new Set();
    function* add(c, remember) {
      const key = comboKey(c);
      if (early.has(key)) return;
      if (remember) early.add(key);
      yield c;
    }
    if (f.suggestion) {
      const c = f.suggestion.combo;
      yield* add({ ...c, ownNp50: own && c.ownNp50 }, true);
    }
    const ns = Math.min(sups.length, f.limits.supports);
    const nm = Math.min(mcs.length, f.limits.mcs);
    if (ns && nm) {
      yield* add({ sup: sups[0], mc: mcs[0], ownNp50: false, supNp50: false }, true);
      if (ns > 1) yield* add({ sup: sups[1], mc: mcs[0], ownNp50: false, supNp50: false }, true);
      if (variants.length > 1) yield* add({ sup: sups[0], mc: mcs[0], ownNp50: own, supNp50: sup }, true);
    }
    for (let d = 0; d < ns + nm - 1; d++) {
      for (let i = 0; i < ns; i++) {
        const j = d - i;
        if (j < 0 || j >= nm) continue;
        for (const [ownNp50, supNp50] of variants.slice(0, 2))
          yield* add({ sup: sups[i], mc: mcs[j], ownNp50, supNp50 }, true);
      }
    }
    for (const support of sups) for (const mc of mcs) for (const [ownNp50, supNp50] of variants)
      yield* add({ sup: support, mc, ownNp50, supNp50 }, false);
  }

  function* jobs(f) {
    // 每次先试当前和高投入，另外两档保留，绝不由高档快筛失败推断低档失败。
    const order = [...new Set([firstTier,tiers[0], tiers.at(-1), ...tiers])];
    // 在几个搭配之间交错，不让首个搭配连续占满所有进程。
    const iter = combinations(f);
    for (;;) {
      const group = [];
      for (let i = 0; i < 3; i++) {
        const next = iter.next();
        if (next.done) break;
        group.push(next.value);
      }
      if (!group.length) return;
      for (const tier of order) for (const combo of group) {
        if (tiers.indexOf(tier) >= f.best) continue;
        yield { f, combo, tier };
      }
    }
  }

  // 新前排先拿少量机会，随后与高分待决前排交错。优先级只决定派发顺序。
  const fresh = [];
  const deeper = new Heap((f) => f.score - 25 * f.sent);
  const downgrade = [];
  const nearby = new Heap((j) => j.priority);
  const witnesses = new Map();
  const transfers = new Heap((j) => j.f.score);
  // 同分或相近分的队轮流扩展。尝试次数只降优先级，不改变证明所用的真实上界。
  const leaders = new Heap((f) => f.score - 30 * f.trials);
  const challengers = new Heap((f) => f.score - 30 * f.trials);
  let fastTurn = 0;
  const prefQueues = [false, true].map(() => new Heap((f) =>
    f.score + 1600 * strength(f) / maxStrength - 45 * f.prefSent));
  let prefTurn = 0;
  let discovering = null, exhausted = false, tick = 0, stopped = false, discoveryWait=0;
  // 每次只等一次唤醒。避免把每次派发都挂在同一个截止 Promise 上，直到结束才释放。
  let wake, failure;
  function notify() { wake?.(); }
  function fail(error) { failure = error; notify(); }
  function enqueue(f) {
    if (f.best === 0) return;
    if (f.sent < Math.max(3, Math.min(6, capacity * 2))) fresh.push(f);
    else deeper.push(f);
  }
  function register(n) {
    if (n.fromHeap) heap.pop();
    const f = { ...n, best: Infinity, sent: 0, hint: n.suggestion?.plan };
    if (!locks.matches(f.layout)) throw Error('羁绊布局与锁定位置或礼装不一致');
    f.frontCells = f.layout.slice(0, 3);
    f.supCell = f.layout.find((c) => c?.kind === 'support');
    if(n.expertSeed)offerExpert(f,n.expertSeed);
    f.aliases = new Map();
    f.claims = new Map();
    f.observed = {};
    f.jobs = jobs(f);
    if (split && eligible(f)) {
      f.prefSent = 0;
      f.prefNormal = jobs(f);
      f.prefFast = useFast ? trialJobs(f) : null;
      prefQueues[Number(f.supFront)].push(f);
    }
    if (useFast) {
      f.trials = 0;
      f.trialJobs = trialJobs(f);
      leaders.push(f);
    }
    changed = true;
    fronts.set(frontKey(f), f);
    if(hands && waves?.length===1 && firstPassMs==null && scoutQueue.length<32)
      scoutQueue.push(scoutJobs(f));
    // 先前已通过的相邻队也能给新展开的前排提供搜索起点。仍要独立验算。
    if(useFast && threatens(f,targetRank)) for(const w of witnesses.values()){
      if(w.f.v!==f.v || w.f.supFront!==f.supFront ||
          f.P.filter(id=>w.f.P.includes(id)).length<f.P.length-1)continue;
      const combo={...w.combo,ownNp50:w.combo.ownNp50 && f.P.includes(grandId)};
      transfers.push({...w,f,combo,fastTrial:true});
    }
    enqueue(f);
    if (fronts.size % 10 === 0) log(`已看 ${fronts.size} 个前排，验证 ${verifies} 次，用时 ${((Date.now() - t0) / 1000).toFixed(0)} 秒`);
  }
  function useful(f) {
    if (f.best === 0) return false;
    // 榜上已有的组也按目标门槛派发，已取得的见证照旧保留。
    return threatens(f, targetRank);
  }
  // 只有己方设定随档位而变。对每个己方羁绊礼装选项，比较完整序列化的队伍输入。
  // 输入完全相同就直接按最低档派发，保留该档的培养差额。失败仍是未决。
  function claim({ f, combo, tier, hintPlan, fastTrial = false }) {
    if (!useful(f)) return null;
    if(concrete && combo.sup==null)combo={...combo,sup:layouts[f.v].order[0]};
    if (combo.sup != null) {
      if (!layouts[f.v].ids.includes(combo.sup)) throw Error('助战不在此礼装分支');
      const mode = config.profile(combo.sup).bondMode;
      if (grandQuest && mode !== 'auto') combo = { ...combo, supNp50:mode === 'np50' };
    }
    if(!appearancesFor(f.layout,combo.sup).next().value)return null;
    if(combo.forms)combo={...combo,forms:undefined};
    if (!f.aliases.has(combo.ownNp50)) {
      const first = new Map();
      const aliases = tiers.map((t) => {
        const key = JSON.stringify(teamFor(f.layout, f.supCell, combo, t).team);
        if (!first.has(key)) first.set(key, t);
        return first.get(key);
      });
      f.aliases.set(combo.ownNp50, aliases);
    }
    const actual = f.aliases.get(combo.ownNp50)[tiers.indexOf(tier)];
    const i = tiers.indexOf(actual);
    if (i >= f.best) return null;
    // 快试和常规验证分开记。前者未命中时，后者仍可完整派发。
    const k = (fastTrial ? 'fast:' : '') + comboKey(combo);
    const mask = f.claims.get(k) ?? 0;
    // 获得新打法后，允许已快筛过的较低档再用该打法验证一次。
    const bit = 1 << (i + (hintPlan ? tiers.length : 0));
    if (mask & bit) {
      if (actual !== tier) mergedTiers++;
      return null;
    }
    f.claims.set(k, mask | bit | (1 << i));
    const input=teamFor(f.layout,f.supCell,combo,actual);
    if(exactCache.size && exactCache.get(battleKey(requestOf(input.team,combo)))===false)return null;
    return { f, combo, tier: actual, hintPlan, fastTrial, ...input };
  }

  // 先横向试不同助战、礼装、充能和档位。这里只找见证，完整组合仍由 jobs 枚举。
  function* trialJobs(f) {
    const sups = f.supFront || concrete ? layouts[f.v].order : [null];
    const mcs = waveCodes.length ? codesFor(f,sups[0]) : (mcOrder.length ? mcOrder : [null]);
    const own = f.P.includes(grandId);
    const variants = [[false, false], ...(own || f.supFront ? [[own, f.supFront]] : []),
      ...(own && f.supFront ? [[false, true], [true, false]] : [])];
    const order = [...new Set([firstTier,tiers[0], tiers.at(-1), ...tiers])];
    if (f.suggestion) {
      const c = f.suggestion.combo;
      yield { f, combo: { ...c, ownNp50: own && c.ownNp50 }, tier: firstTier, fastTrial: true };
    }
    // 沿助战、礼装、变体、培养档的排序下标之和逐层扩展，避免耗尽某一维才换下一维。
    for (let d = 0; d <= sups.length + mcs.length + variants.length + order.length - 4; d++) {
      for (let i = 0; i <= Math.min(d, sups.length - 1); i++) {
        for (let j = 0; j <= Math.min(d - i, mcs.length - 1); j++) {
          for (let v = 0; v < variants.length; v++) {
            const tier = order[d - i - j - v];
            if (!tier || tiers.indexOf(tier) >= f.best) continue;
            const [ownNp50, supNp50] = variants[v];
            yield { f, combo: { sup: sups[i], mc: mcs[j], ownNp50, supNp50 }, tier, fastTrial: true };
          }
        }
      }
    }
  }
  function takeTrial(queue, rank) {
    while (queue.size && timeLeft() > 0) {
      const f = queue.pop();
      if (!threatens(f, rank)) {
        if (queue === leaders && threatens(f, targetRank)) challengers.push(f);
        continue;
      }
      const next = f.trialJobs.next();
      if (next.done) continue;
      const job = claim(next.value);
      if (job) f.trials++;
      queue.push(f);
      if (job) return job;
    }
    return null;
  }

  // 同关卡内，打到更后面、剩余 HP 更少的组合优先换一件魔术礼装再试。
  // 每四次派发最多给一次反馈机会，分数只用于排序。
  function followClosest(f, combo, tier, closest, fastTrial) {
    if (!Number.isFinite(closest?.enemyHpLeft) || !Number.isFinite(closest.wave)) return;
    const index = mcOrder.indexOf(combo.mc);
    const priority = f.score + 200 * closest.wave - 100 * Math.log10(1 + Math.max(0, closest.enemyHpLeft));
    if (fastTrial) nearby.push({ f, combo, tier, priority });
    if (index < 0 || index + 1 >= mcOrder.length) return;
    nearby.push({ f, combo: { ...combo, mc: mcOrder[index + 1] }, tier, priority });
  }
  // 两个位置各自保留机会。专用队列和通用队列共享派发记录，避免重复模拟。
  function takePreferred(lane) {
    const queue = prefQueues[lane];
    while (queue.size && timeLeft() > 0) {
      const f = queue.pop();
      if (!useful(f)) continue;
      const fast = f.prefFast && (!f.prefNormal || f.prefSent % 4 !== 0);
      const next = (fast ? f.prefFast : f.prefNormal).next();
      if (next.done) {
        if (fast) f.prefFast = null;
        else f.prefNormal = null;
        if (f.prefNormal || f.prefFast) queue.push(f);
        continue;
      }
      const job = claim(next.value);
      if (job) f.prefSent++;
      queue.push(f);
      if (job) {
        preferredDispatches[lane ? 'supportFront' : 'supportBack']++;
        return job;
      }
    }
    return null;
  }
  // 首解探索只改变派发顺序。按实际前排分散短试，后排不同的输入
  // 仍由完整队列逐个验证，不能凭前排相同复用失败或收紧上界。
  const scoutQueue=[], scoutSeen=new Set();
  let scoutTurn=0;
  function* scoutJobs(f){
    const sups=f.supFront ? layouts[f.v].order.slice(0,3) : [concrete?layouts[f.v].order[0]:null];
    const mcs=diverseCodes(waveCodes.length?codesFor(f,sups[0]):mcOrder);
    const modes=grandQuest?[[true,true],[false,false],[true,false],[false,true]]:[[false,false]];
    const target=goalTiers[0];
    for(const mc of mcs)for(const sup of sups)for(const [ownNp50,supNp50] of modes){
      yield {f,combo:{sup,mc,ownNp50:ownNp50&&f.P.includes(grandId),supNp50:supNp50&&f.supFront},tier:target,fastTrial:true};
    }
  }
  function takeScout(){
    // 限制单次同步工作量，避免大量重复候选阻塞停止按钮。
    for(let n=0;n<32 && scoutQueue.length && timeLeft()>0;n++){
      const gen=scoutQueue.shift(),next=gen.next();
      if(next.done)continue;
      scoutQueue.push(gen);
      const raw=next.value;
      if(!useful(raw.f))continue;
      // 不占用常规队列的 claim 位。短试超时后仍可按正常预算验证。
      const {f,combo,tier}=raw;
      if(combo.sup!=null){
        const mode=config.profile(combo.sup).bondMode;
        if(grandQuest&&mode!=='auto')combo.supNp50=mode==='np50';
      }
      if(!appearancesFor(f.layout,combo.sup).next().value)continue;
      const input=teamFor(f.layout,f.supCell,combo,tier);
      const key=JSON.stringify([input.team.slice(0,3),combo.mc?.id]);
      if(scoutSeen.has(key))continue;
      scoutSeen.add(key);
      proof.scouts=(proof.scouts??0)+1;
      return {...raw,...input,scout:true};
    }
    return null;
  }
  // Already claimed fast inputs are retained, never silently discarded.
  const laterFast=[];
  function rankedFast(floor){
    if(!Number.isFinite(floor))return laterFast.shift()??nextJob();
    const at=laterFast.findIndex(j=>canLead(j.f,(j.item??j.f).score,floor));
    if(at>=0)return laterFast.splice(at,1)[0];
    const suggested=takeExpert(floor);
    if(suggested)return suggested;
    for(let i=0;i<12&&laterFast.length<256;i++){
      const job=nextJob();
      if(!job)return null;
      if(canLead(job.f,(job.item??job.f).score,floor))return job;
      laterFast.push(job);
    }
    return null;
  }
  function nextJob() {
    if(expertJobs.length && ++expertTurn%(firstPassMs==null?2:4)===1){
      const j=takeExpert();if(j)return j;
    }
    if(firstPassMs==null && scoutQueue.length && ++scoutTurn%12!==0){
      const job=takeScout();
      if(job)return job;
    }
    if (split) {
      const slot = prefTurn++ % 6;
      // 单独指定站位榜时让该榜多拿一部分战斗请求。其他榜的上界与搜索仍然保留。
      const job = focusLane != null && slot < 4 ? takePreferred(focusLane)
        : slot === 0 || (prefer && slot === 3) ? takePreferred(0) : slot === 1 ? takePreferred(1) : null;
      if (job) return job;
    }
    while (downgrade.length) {
      const job = claim(downgrade.shift());
      if (job) { downgradeJobs++; return job; }
    }
    const slot = ++dispatch % 12;
    if (useFast && slot % 3 === 1) {
      while (transfers.size) {
        const job = claim(transfers.pop());
        if (job) return job;
      }
    }
    if (useFast && slot !== 0 && slot !== 6 && (firstPassMs != null || slot % 2 === 1)) {
      const job = (++fastTurn % 5 === 0 && takeTrial(challengers, targetRank)) ||
        takeTrial(leaders, 1) || takeTrial(challengers, targetRank);
      if (job) return job;
    }
    if (useFast ? slot === 6 : slot % 4 === 0) {
      while (nearby.size) {
        const job = claim(nearby.pop());
        if (job) { feedbackJobs++; return job; }
      }
    }
    while ((fresh.length || deeper.size) && timeLeft() > 0) {
      const deep = deeper.size && (!fresh.length || tick++ % 4 === 3);
      const f = deep ? deeper.pop() : fresh.shift();
      if (!useful(f)) continue;
      const next = f.jobs.next();
      if (next.done) continue;
      const job = claim(next.value);
      if (job) f.sent++;
      enqueue(f);
      if (job) return job;
    }
    // 常规队列已空时也要消化最后一个成功方案产生的提示。
    for (const queue of [transfers, nearby]) {
      while (queue.size && timeLeft() > 0) {
        const job = claim(queue.pop());
        if (job) return job;
      }
    }
    return useFast ? takeTrial(leaders, 1) || takeTrial(challengers, targetRank) : null;
  }
  // 在快搜中穿插用户指定的战斗礼装。固定该格后重新求完整补全及其分数。
  // 此建议不移除任何证明分支，也不能把原队的上界记作新队的分数。
  let equipmentTurn=0;
  function tryEquipment(job){
    if(!inv.auto.length||++equipmentTurn%3!==0)return false;
    const {f,combo,tier}=job,variant=layouts[f.v];
    const cells=locks.cells(f.P,f.supFront);
    if(!cells)return false;
    const free=cells.slice(0,3).filter(c=>c&&c.kind!=='support'&&c.ces[0]==='auto');
    if(!free.length)return false;
    const n=Math.floor(equipmentTurn/3)-1,id=inv.auto[Math.floor(n/free.length)%inv.auto.length];
    if(cells.some(c=>c&&c.kind!=='support'&&c.ces.includes(id)))return false;
    const c=free[n%free.length];
    c.ces=[id,...c.ces.slice(1)];
    cells.find(x=>x?.kind==='support').ces=[...variant.ces];
    const cfg={...s,cells,supportMlb:variant.mlb};
    optCalls++;
    const p=Promise.resolve(bondPool?bondPool.bond(cfg,restr):bondNow(data,cfg,restr));
    running.add(p);
    p.then(item=>{
      running.delete(p);
      if(!stopProof()){
        if(item&&locks.matches(item.layout)&&appearancesFor(item.layout,combo.sup).next().value){
          if(item.score>f.score)throw Error('参战礼装补全超过原上界');
          const sup=item.layout.find(x=>x?.kind==='support');
          launch({...job,item,...teamFor(item.layout,sup,combo,tier)});
        }else launch(job);
      }
      notify();
    }).catch(fail);
    return true;
  }
  function launch({ f, combo, tier, team, changes, item=f, hintPlan = f.hint, fastTrial = false, waveActors, cardWaves=[], scout=false, experience, group, near=false, driver=null }) {
    if (hintPlan) hintAttempts++;
    if (fastTrial) fastTrials++;
    verifies++;
    const release=meter(near?1:0),started=Date.now();
    if(experience){experience.tries++;proof.experience.attempts++;proof.experience.groups[group]++;}
    const finish=()=>{
      if(experience)experience.ms+=Math.max(1,Date.now()-started);
      release();
    };
    let delivered=false;
    const accepted=pass=>{
      if(o.simpleRules&&delivered)return;
      delivered=true;
      if(experience){experience.wins++;proof.experience.passes++;}
      bumpYield(driver,2);
      record(f,combo,tier,pass,changes,item,team);
    };
    accepted.useful=()=>rankMode!=='party'||needed(f,tiers.indexOf(tier),item.score,partyKey(f,combo.sup));
    if(o.simpleRules&&!accepted.useful()){finish();return;}
    if(o.simpleRules){
      const id=battleKey(requestOf(team,combo)),win=sharedWins.get(id)??exactCache.get(id);
      if(win&&validHands(win)){accepted(win);finish();return;}
    }
    // 指定出卡面的候选（经验候选里的“末面强制出卡”）先用 suggestWaves 找打法。
    // 分工只是一条建议。即使全程模拟成功，也要按实际手牌独立复核才可入榜。
    if(hands&&o.engine.suggestWaves&&cardWaves.length){
      const req=requestOf(team,combo);
      const p=(async()=>{
        waveStats.attempts++;
        const profiles=team.slice(0,3).map(x=>(x?.support?supportProfiles:ownProfiles).get(x?.svtId)??{});
        const feedback=feedbackByOrder.get(feedbackKey(team,waveActors,cardWaves));
        waveStats.cardTrials=(waveStats.cardTrials??0)+1;
        const forecast=waveActors?.length===waves.length&&waveActors.every(i=>i>=0&&i<3)
          ?equipment(combo.mc,profiles,waves,waveActors,feedback,cardWaves):null;
        const masterWave=forecast?.at.slice().sort((a,b)=>b.value-a.value)[0]?.wave;
        const r=await o.engine.request({...req,mode:'suggestWaves',waveActors,cardWaves,masterWave,
          previousDeficits:feedback?.byWave??(feedback?[feedback]:[]),
          masterPlan:forecast?.at.map(x=>({...x,slot:combo.mc?.effects?.find(e=>e.skill===x.skill)?.slot})).filter(x=>Number.isInteger(x.slot)&&x.value>0),
          reserveNp:forecast?.needs.map(x=>x.after),reserveSkills:forecast?reserveSkills(profiles,waves,waveActors,cardWaves):[],
          budgetSeconds:Math.max(.001,Math.min(waveActors?5:2,timeLeft()/1000))});
        // 最后一面锁卡打暴击的试跑算暴击队列，其余算宝具队列。
        if(r.ok&&!checkpoint?.reused?.(r)){
          const mask=r.status==='hint'&&r.plan?.length===waves.length?faceMask(r.plan):cardWaves;
          feedbackState.trial(mask.includes(waves.length)?'card':'np',trialScore(r,waves));
          showLanes();
        }
        if(r.obstacle)r.obstacle={...r.obstacle,cardWaves};
        if(o.simpleRules&&r.ok&&r.status==='hint'&&Array.isArray(r.plan)){
          [r.plan,...(r.alternatives??[])].forEach((plan,i)=>plan.forEach((w,j)=>{
            const cards=r.examples?.[i]?.[j];
            if(Array.isArray(cards)&&cards.length===3&&!w.cardPattern)w.cardPattern=cards.map(c=>c?.np??-1);
          }));
        }
        if(routeStore&&r.ok&&r.status==='hint'&&Array.isArray(r.plan)){
          [r.plan,...(r.alternatives??[])].forEach((plan,i)=>routeStore.add(req,plan,r.examples?.[i],o.source.engine));
        }
        if(stopProof())return;
        completedVerifies++;
        waveStats.simulations+=r.simulations??0;
        waveStats.cleared=Math.max(waveStats.cleared,r.clearedWaves??0);
        bumpYield(driver,r.ok&&r.status==='hint'&&r.plan?.length===waves.length?1:Math.min(1,(r.clearedWaves??0)/waves.length));
        note('逐面',{obstacle:r.obstacle,ids:team.slice(0,3).map(x=>x?.svtId),mc:combo.mc?.id,actors:waveActors,detail:{普通卡面:cardWaves},cleared:r.clearedWaves,status:r.status});
        const line=r.plan?.map(x=>x.nps?.[0]??x.actor)??waveActors;
        if(r.ok&&line?.length===waves.length&&(r.clearedWaves??0)>=waves.length-1)adjacent(team,line,r.obstacle);
        if(r.ok&&r.obstacle){
          cache(feedbackByOrder,feedbackKey(team,waveActors,cardWaves),r.obstacle,256);
          waveStats.lastDeficit=r.obstacle;
        }
        if(!r.ok){counts.error++;if(engineErrors.size<5)engineErrors.add(String(r.error));return;}
        if(r.status!=='hint' || !Array.isArray(r.plan)){counts.notFound++;return;}
        // Preserve every distinct winning prefix, including those needing face cards.
        // Queue alternatives before yielding; all use the same coverage and replay checks.
        const plans=new Map([r.plan,...(r.alternatives??[])].map(p=>[JSON.stringify(p),p]));
        const accept=pass=>{
          certifiedRoutes.add(createHash('sha256').update(JSON.stringify([req,pass.searchHint??pass.plan])).digest('hex'));
          waveStats.certified=certifiedRoutes.size;accepted(pass);
        };
        waveStats.hints+=plans.size;
        waveStats.cardHints=(waveStats.cardHints??0)+plans.size;
        proof.certifications+=plans.size;
        const samples=new Map([r.plan,...(r.alternatives??[])].map((p,i)=>[JSON.stringify(p),i?r.alternativeMargins?.[i-1]:r.margins]));
        for(const [i,plan] of [...plans.values()].entries())
          await submitCheck(req,plan,accept,false,0,i>0,i===0&&r.npPrefixClear===true,samples.get(JSON.stringify(plan)));
      })().finally(finish);
      running.add(p);
      p.then(()=>{running.delete(p);notify();},fail);
      return;
    }
    const p = o.engine.request({
      mode: 'verify', options:rules, quest:battleQuest, team,
      mysticCode: combo.mc ? { id: combo.mc.id, level: combo.mc.level } : null,
      screen: true, quick: true, hintPlan, fastTrial,
      budgetSeconds: Math.min(scout?2:Infinity,o.verifyBudgetSec ?? 20, Math.max(0.001, timeLeft() / 1000)),
    }).then(async (r) => {
      if (stopped || o.signal?.aborted) return;
      // 定时器可能晚于引擎响应执行。先冻结到点前的榜单，再判本次结果能否入账。
      const elapsed = Date.now() - t0;
      if (Number.isFinite(o.checkpointMs) && elapsed >= o.checkpointMs) report(true);
      if (o.signal?.aborted || elapsed >= budgetMs) return;
      completedVerifies++;
      // 记录同一实际培养档中观测到的最好尝试。它不是伤害上界，不能用于排除。
      const observed = f.observed[tier] ??= { attempts: 0, reachedWave: 0, leastHpLeft: null };
      observed.attempts++;
      const closest = r.closest;
      if (closest?.wave > 0 && Number.isFinite(closest.enemyHpLeft) &&
          (closest.wave > observed.reachedWave || (closest.wave === observed.reachedWave &&
            (observed.leastHpLeft == null || closest.enemyHpLeft < observed.leastHpLeft)))) {
        observed.reachedWave = closest.wave;
        observed.leastHpLeft = closest.enemyHpLeft;
      }
      if (r.hintHit) hintHits++;
      if (r.status !== 'pass') {
        counts[r.status === 'timeout' || r.status === 'notFound' ? r.status : 'error']++;
        if (r.error && engineErrors.size < 5) engineErrors.add(String(r.error));
        followClosest(f, combo, tier, r.closest, fastTrial);
        // 宝具未清场仍可能由普通卡补足。只接受已按当前覆盖率独立重放的完整策略。
        const hint=r.closest?.finishHint;
        if(hands && Array.isArray(hint) && hint.length===r.waves && hint.length){
          proof.finishHints=(proof.finishHints??0)+1;
          return submitCheck(requestOf(team,combo),hint,pass=>{
            proof.finishPasses=(proof.finishPasses??0)+1;
            accepted(pass);
          },true,r.closest.enemyHpLeft);
        }
        return;
      }
      if (r.ok === false || r.replayVerified !== true || !Array.isArray(r.plan) || !r.plan.length || r.plan.length !== r.waves ||
          !r.plan.every((w, i) => w?.wave === i + 1 && Array.isArray(w.skills) && Array.isArray(w.nps) && w.nps.length > 0)) {
        rejectedPasses++;
        return;
      }
      if(hands){
        proof.certifications++;
        return submitCheck(requestOf(team,combo),r.plan,pass=>{
          if(fastTrial)fastPasses++;
          accepted(pass);
        });
      }
      if (fastTrial) fastPasses++;
      record(f, combo, tier, r, changes,item,team);
    }).finally(finish);
    running.add(p);
    p.then(() => { running.delete(p); notify(); }, fail);
  }
  // 证明与快搜共享见证。分支只有在所有更高分补全及允许的低档都已覆盖时才关闭。
  // 四类任务按实际占用工作进程的毫秒数轮转。短期欠额封顶，空队列让出时间。
  const debt=[0,0,0,0],activeTime=[0,0,0,0],spent=[0,0,0,0];
  let clock=Date.now(),weights=[.45,.25,.25,.05];
  function tickTime(){
    const now=Date.now(),dt=Math.max(0,now-clock),total=activeTime.reduce((a,b)=>a+b,0);clock=now;
    for(let i=0;i<4;i++){
      spent[i]+=dt*activeTime[i];
      debt[i]=Math.max(-30000,Math.min(30000,debt[i]+dt*(weights[i]*total-activeTime[i])));
    }
  }
  function meter(i){tickTime();activeTime[i]++;return ()=>{tickTime();activeTime[i]--};}
  let rotations=0;
  function lanes(){
    tickTime();
    const order=[0,1,2,3].sort((a,b)=>debt[b]-debt[a]-1500*(activeTime[b]-activeTime[a]));
    // 时间片可能很长。每 16 次再给每类一次独立机会，证明和新候选均不饿死。
    const force=(rotations++)%16;
    return force<4?[force,...order.filter(x=>x!==force)]:order;
  }
  const exactCache = new Map(), hintChecks = new Map();
  const stopProof = () => stopped || o.signal?.aborted || timeLeft() <= 0;
  let proofTurn = 0, lastAdapt = -Infinity, lastProgress = t0, lastClosure = t0;
  function cache(map,key,value,limit=4096) {
    if (map.size >= limit && !map.has(key)) map.delete(map.keys().next().value);
    map.set(key,value);
  }
  // 同前排复用已证明的打法（SPEC 第 10 节 2026-12-07）。通过的手牌策略按“前排三格 + 魔术礼装”记下来，
  // 新组合前排相同时（后排、只影响羁绊的礼装、培养不同）先用 replayHands 把整套打法放到新组合上重新核对。
  // 重放是对新输入的完整独立核对（所有发牌路径都要按原操作打过，覆盖率达到门槛），通过即可入榜，结论同样严格；
  // 不通过或出错就照常证明，所以不会多删或误判任何组合。每个前排最多记 3 套打法。
  const provenByFront = new Map(),rosterPrograms=new Map();
  const idsOf=t=>t.slice(0,3).map(x=>x?.svtId);
  const transferKey=(t,mc)=>JSON.stringify([rosterKey(idsOf(t)),mc??null]);
  function* mappedPrograms(req){
    for(const x of rosterPrograms.get(transferKey(req.team,req.mysticCode?.id))??[])
      yield* transferPrograms(x.strategy,x.ids,idsOf(req.team));
  }
  const frontKeyOf = (team, mcId) => JSON.stringify([team.slice(0, 3).map((s) => (s ? [s.svtId, !!s.support] : null)), mcId ?? null]);
  function rememberStrategy(team, mcId, pass) {
    if(o.simpleRules&&pass.strategy?.program){
      const k=transferKey(team,mcId),ids=idsOf(team),old=rosterPrograms.get(k)??[];
      rosterPrograms.set(k,[{ids,strategy:pass.strategy},...old.filter(x=>x.strategy!==pass.strategy)].slice(0,3));
    }
    const key = frontKeyOf(team, mcId);
    const list = provenByFront.get(key) ?? [];
    if (list.some((x) => x.strategy === pass.strategy)) return;
    list.unshift({ strategy: pass.strategy, plan: pass.plan ?? [] });
    provenByFront.set(key, list.slice(0, 3));
  }
  async function replayProven(job, req, team) {
    // 等待中的输入也能看到后来找到的策略。只跳过本输入已经试过的同一策略。
    const tried=job.replayed??=new WeakSet();
    const seen=job.programs??=new Set();
    const options=[...(provenByFront.get(frontKeyOf(team, req.mysticCode?.id))??[])];
    if(o.simpleRules)for(const strategy of mappedPrograms(req))options.push({strategy,plan:[]});
    for (const { strategy, plan } of options) {
      if(o.simpleRules){
        const id=JSON.stringify(strategy);
        if(seen.has(id))continue;
        seen.add(id);
      }
      if(tried.has(strategy))continue;
      tried.add(strategy);
      if (stopProof()) return null;
      proof.replays = (proof.replays ?? 0) + 1;
      const r = await o.engine.request({ ...req, mode: 'replayHands', strategy,
        budgetSeconds: Math.max(.001, Math.min(8, timeLeft() / 1000)) });
      if (validHands(r)) {
        proof.replayPasses = (proof.replayPasses ?? 0) + 1;
        // 引擎原样传回同一套打法。沿用已记下的那份：记打法时不会把副本当成新打法挤掉别的打法、
        // 也不会对同一组合重复重放；已验证方案存档和传给界面的数据也只存一份。
        const same = r.strategy === strategy || JSON.stringify(r.strategy) === JSON.stringify(strategy);
        return { ...r, ...(same && { strategy }), kind: 'byHand', plan: r.plan ?? plan };
      }
    }
    return null;
  }
  function requestOf(team,combo) {
    return {quest:battleQuest,team,options:rules,
      mysticCode:combo.mc ? {id:combo.mc.id,level:combo.mc.level} : null};
  }
  function validHands(r) {
    if(o.practical&&(!r?.strategy?.program||Object.values(r.strategy.program).some(a=>a.test||a.miss||a.cards?.some(c=>c.np==null&&c.lockedSlot==null&&Object.keys(c).length))))return false;
    return (!o.simpleRules||r?.strategy?.model==='simple-1') && r?.ok===true && r.proofModel==='hands-v1' && r.status==='pass' &&
      r.replayVerified===true && r.strategy && meetsCoverage(r,rules.coverage);
  }
  // 每次只验证所选阈值。纯宝具快搜仅提供动作建议，必须另证合法三卡和发牌覆盖。
  // 一次只占一个时间片。相同输入合并复核，保留所有等待入榜的编成。
  const hardHands=new Map();
  async function submitCheck(req,plan,accept,finishCards=false,residual=0,defer=false,npClear=false,sample=null){
    // simple.dart 的固定模板由 hintPlan 决定，finishCards 只影响旧验证器和展示。
    const saved=routeStore&&!finishCards?routeStore.add(req,plan,null,o.source.engine,null):null;
    const key=o.simpleRules?reviewKey(battleKey(req),plan,false):JSON.stringify([req,plan,finishCards]);
    if(hintChecks.has(key)||activeChecks.has(key))waveStats.mergedReviews=(waveStats.mergedReviews??0)+1;
    if(hintChecks.has(key)){
      const pass=hintChecks.get(key);
      if(pass && !stopProof())accept(pass);
      else if(saved&&watchRoutes.has(saved))mergeListeners(watchRoutes.get(saved).accept,[accept]);
      return;
    }
    if(activeChecks.has(key)){
      const same=activeChecks.get(key);
      if(!same.accept.includes(accept))same.accept.push(accept);
      return;
    }
    const handKey=JSON.stringify(req.team.slice(0,3).map(x=>x?.svtId));
    const job={margin:margin(sample,npClear),key,req,plan,finishCards,handKey,npClear,alternative:defer,family:familyOf(req),born:Date.now(),elapsed:0,residual:Number.isFinite(residual)?residual:Infinity,accept:[accept],serial:++checkSerial,slices:0};
    if(saved){job.saved=saved;watchRoutes.set(saved,job);lastRoutePoll=0;}
    activeChecks.set(key,job);waveStats.checking=activeChecks.size;
    if(o.simpleRules&&(!saved||!parkSingle(saved))){
      // 在发现者的工作槽内立即试宝具前缀。尚未完成则回到公平队列。
      job.running=true;
      try{await checkSlice(job,true)}finally{job.running=false}
      return;
    }
    if(defer||(saved&&parkSingle(saved))||(finishCards&&firstPassMs==null)){
      pendingChecks.push(job);return;
    }
    job.running=true;try{await checkSlice(job)}finally{job.running=false}
  }
  // 正常引擎每片至少推进一个节点。若反复返回相同的搜索状态，放宽片长后仍无进展则保留未决。
  function advancing(job,next){
    // check 包含累计节点数，单看它无法发现同一状态反复返回。只保留最近的状态摘要。
    const key=createHash('sha256').update(JSON.stringify(next.frame??next)).digest('hex');
    const recent=job.recent??=[];
    job.stalls=recent.includes(key)?(job.stalls??0)+1:0;
    recent.push(key);
    if(recent.length>8)recent.shift();
    return job.stalls<3;
  }
  // 反例库按实际输入分开保留，同站位可以共享提示。
  const examples=challengeBank();
  const familyOf=req=>rosterKey(idsOf(req.team));
  // 同一战斗输入已通过的打法。其他等它的复核直接沿用。
  const sharedWins=new Map();
  function publishTeam(id,pass){
    if(!validHands(pass))return;
    sharedWins.set(id,pass);cache(exactCache,id,pass,128);
    for(let i=pendingChecks.length-1;i>=0;i--){
      const j=pendingChecks[i];if(!j||battleKey(j.req)!==id)continue;
      pendingChecks.splice(i,1);activeChecks.delete(j.key);
      if(j.saved)watchRoutes.delete(j.saved);
      for(const accept of j.accept)accept(pass);
    }
  }
  async function checkSlice(job,probe=false){
    const {key,req,plan,cursor}=job;
    if(stopProof())return;
    const identity=battleKey(req);
    const win=sharedWins.get(identity)??exactCache.get(identity);
    if(o.simpleRules&&win&&validHands(win)){
      activeChecks.delete(key);cache(hintChecks,key,win,128);
      if(job.saved){watchRoutes.delete(job.saved);routeStore.teamPass?.(job.saved,win)}
      for(const accept of job.accept)accept(win);
      return;
    }
    if(plan?.some(w=>w.nps?.length===0))probe=false;
    if(!cursor)job.hardHand=hardHands.get(job.handKey);
    const seconds=job.finishCards?Math.min(4,1.5*2**job.slices++):4;
    const started=Date.now();
    const seeds=examples.get(identity,JSON.stringify(idsOf(req.team)));
    const r=await o.engine.request({...req,mode:'certifyHands',hintPlan:plan,cursor,examplesToChallenge:seeds,...(probe&&{npProbe:true}),...(job.finishCards&&{finishCards:true}),...(job.hardHand&&{hardHand:job.hardHand}),
      budgetSeconds:Math.max(.001,Math.min(probe?1:seconds*2**(job.stalls??0),timeLeft()/1000))});
    if(r.failedExample?.length){
      examples.add(identity,JSON.stringify(idsOf(req.team)),r.failedExample);
      waveStats.counterexamples=examples.size;
    }
    if(r.npState==='certifying'||r.cursor?.frame?.npDone)job.npClear=true;
    else if(r.npState==='needsReview')job.npClear=false;
    // 自动复核不转手动（转手动只在原来的多面分支里有），记录里照旧写 manualDepth:false。
    if(job.saved){routeStore.save(job.saved,'main',{...r,manualDepth:false});lastRoutePoll=0;}
    if(stopProof())return;
    const now=Date.now();job.elapsed+=now-started;
    const timingInfo={route:job.serial,serviceMs:job.elapsed,waitMs:Math.max(0,now-job.born-job.elapsed)};
    waveStats.lastCheck={...timingInfo,status:r.status};
    waveStats.checkSlices++;waveStats.checkNodes+=Number.isSafeInteger(r.nodes)?r.nodes:0;
    if(r.status==='pending' && r.cursor!=null && advancing(job,r.cursor)){
      job.cursor=r.cursor;
      pendingChecks.push(job);
      return;
    }
    activeChecks.delete(key);waveStats.checking=activeChecks.size;
    if(Array.isArray(r.hardHand)&&r.hardHand.length===5)cache(hardHands,job.handKey,r.hardHand,128);
    note('手牌复核',{...timingInfo,ids:req.team.slice(0,3).map(x=>x?.svtId),mc:req.mysticCode?.id,status:r.status});
    const pass=validHands(r)?{...r,kind:'byHand',searchHint:plan,plan:job.finishCards||r.strategy.mixedHint?[]:plan}:null;
    // 已完成的任务只保留手动通过时需要的接收者。大型游标只在运行中或断点文件里保留。
    if(job.saved&&watchRoutes.has(job.saved))watchRoutes.set(job.saved,{key,req,plan,accept:job.accept,family:job.family});
    job.cursor=null;
    cache(hintChecks,key,pass,128);
    if(pass){
      if(job.saved)watchRoutes.delete(job.saved);
      if(o.simpleRules){
        publishTeam(identity,pass);
      }
      cache(exactCache,battleKey(req),pass,128);
      for(const accept of job.accept)accept(pass);
    }
  }
  function resumeCheck(){
    let i=0;
    if(firstPassMs==null){
      const oldest=++resumeTurn%8===0;
      for(let j=1;j<pendingChecks.length;j++){
        const a=pendingChecks[j],b=pendingChecks[i];
        if(oldest?a.serial<b.serial:a.residual<b.residual || (a.residual===b.residual && a.serial<b.serial))i=j;
      }
    }
    const finish=meter(2);
    const job=pendingChecks.splice(i,1)[0];job.running=true;
    const p=checkSlice(job).finally(()=>{
      job.running=false;
      finish();
    });
    running.add(p);
    p.then(()=>{running.delete(p);notify();},fail);
  }
  let checkSerial=0,resumeTurn=0,repairTurn=0,repairBusy=false;
  // 同一名次身份已有不低于该上界的见证时，继续验证它不能改善该榜。
  // 检查所有可继承该配置的目标档和站位榜。降配另行求解。
  const improves=(b,t,key,score)=>score>threshold(b,t,targetRank)&&
    !b.lists[t].some(e=>e.key===key&&e.bond>=score);
  function needed(f,i,score,key){
    return goalTiers.some(t=>tiers.indexOf(t)>=i&&goals().some(b=>b.accept(f)&&improves(b,t,key,score)));
  }
  function usefulScore(f,i,score) {
    if(rankMode==='party'){
      if(!f.supFront)return needed(f,i,score,partyKey(f,null));
      return layouts[f.v].ids.some(id=>needed(f,i,score,partyKey(f,id)));
    }
    return goalTiers.some(t=>{
      const j=tiers.indexOf(t);
      return j>=i && j<f.best && score>(f.achieved?.[j]??-Infinity) &&
        goals().some(b=>b.accept(f) && score>threshold(b,t,targetRank));
    });
  }
  // The rear bond problem is independent of training, verification and time.
  // Cache only identical constrained solves, never a battle verdict across rears.
  // 同前排、同战斗输入只验证一次。按前排排名时仅取最优合法后排补全。
  // 六人榜仍保留不同后排，复用相同战斗输入的已验证策略或不可行证明。
  const collapseRear=frontOnly&&rankMode==='party';
  proof.collapseRear=collapseRear;
  const projectedBond=new Map();
  async function* proofInputs(f,i) {
    const variant=layouts[f.v];
    const worth=score=>usefulScore(f,i,score);
    const solve=(cells,part)=>{
      if(part.excluded==null&&part.closedRear==null){
        const hit=optionCache.get(JSON.stringify([f.v,cells]));
        if(hit)return hit.then(r=>r&&structuredClone(r));
      }
      const input={...s,cells,supportMlb:variant.mlb,rearExcluded:part.excluded,rearClosed:part.closedRear};
      const key=JSON.stringify([f.v,cells,part.excluded??null,part.closedRear??null]);
      if(projectedBond.has(key)){
        proof.rearBondHits=(proof.rearBondHits??0)+1;
        return projectedBond.get(key).then(r=>r&&structuredClone(r));
      }
      optCalls++;
      const pending=Promise.resolve(bondPool ? bondPool.bond(input,restr) : bondNow(data,input,restr));
      cache(projectedBond,key,pending,2048);
      return pending.then(r=>r&&structuredClone(r));
    };
    async function* projections(){
      yield f;
      if (hands || o.expandLayouts===true)
        yield* projectLayouts({f,locks,variant,inp:base.inp,solve,worth,includeRear:includeRear&&!collapseRear,frontForms:collapseRear,orderRear:!collapseRear&&(relevant||rankMode==="six"),stop:stopProof,
          onUpper:upper=>{
            const st=f.proofState;
            if(upper>(st.ceiling??f.score))throw Error('后排剩余上界逆序');
            st.ceiling=upper;
            // liveScore separately includes queued and in-flight work.
            return proof.leaderFocus&&upper<=leaderFloor();
          }});
    }
    for await (const item of projections()) {
      if(stopProof()) return;
      if(!item){ yield null; continue; }
      if(item!==f) proof.layouts++;
      const layout=item.layout, front=layout.slice(0,3), sup=layout.find(c=>c?.kind==='support');
      const seen=new Set();
      let skipped=0;
      // 每次从一个培养迭代器取一个配置，交错不同助战和衣服。
      // 后续档可能很大，不能让第一件衣服的全部培养组合挡住其他衣服。
      const streams=[];
      function* variants(raw){
        const key=rankMode==='party'?partyKey(f,raw.sup):rankMode==='six'?
          sixKey(inv.restore(item.layout),raw.sup,raw,f.v):null;
        const useful=()=>!key||needed(f,i,item.score,key);
        if(!useful())return;
        let n=0;
        for(const forms of appearancesFor(layout,raw.sup)){
          if(stopProof()||!worth(item.score)||!useful())return;
          if(++n%32===0)yield null;
          const combo={...raw,forms};
          // Try the requested ceiling before the current build on the SAME layout.
          // This extra witness never closes the later exhaustive training stream.
          if(capFirst && tiers[i]==='current'){
            const high=teamFor(layout,sup,combo,'custom');
            const low=teamFor(layout,sup,combo,'current');
            if(JSON.stringify(high.team)!==JSON.stringify(low.team))
              yield {item,combo,...high,tier:'custom',slices:0,preview:!paired};
            if(!useful())return;
          }
          if(trainer?.expanded){
            const current=teamFor(layout,sup,combo,'current').team;
            for(const input of trainer.variants(current,tiers[i],tiers[i-1],null,true)){
              if(!useful())return;
              yield input?{item,combo,...input,tier:tiers[i],slices:0}:null;
            }
          }else{
            const input=teamFor(layout,sup,combo,tiers[i]);
            if(tiers.slice(0,i).some(t=>JSON.stringify(teamFor(layout,sup,combo,t).team)===JSON.stringify(input.team)))continue;
            yield {item,combo,...input,tier:tiers[i],slices:0};
          }
        }
      }
      function advance(){
        const it=streams.shift(),next=it.next();
        if(next.done)return null;
        streams.push(it);
        return next.value;
      }
      for(const raw of combinations(f,true)){
        if(stopProof()||!worth(item.score))break;
        if(++skipped%128===0)yield null;
        if(concrete&&raw.sup==null)continue;
        const mode=raw.sup==null?'auto':config.profile(raw.sup).bondMode;
        const combo=mode==='auto'?raw:{...raw,supNp50:mode==='np50'};
        const key=comboKey(combo);
        if(seen.has(key))continue;
        seen.add(key);
        streams.push(variants(combo));
        yield advance();
      }
      while(streams.length&&!stopProof()&&worth(item.score))yield advance();
    }
  }
  function finishTier(st){
    if(st.done && !st.queue.length && !st.repairBounds && (paired?!st.unresolved.some(Number.isFinite):!Number.isFinite(st.unresolved[st.index]))){
      proof.closed++;
      lastClosure=Date.now();
    }
    st.index=paired?tiers.length:st.index+1;
    st.gen=null;st.done=false;st.ceiling=null;st.queue.length=0;changed=true;
  }
  // A rank floor is a dispatch preference only. In particular never pass it to
  // projectLayouts.worth, finishTier, allFull, or any proof of infeasibility.
  function leaderFloor(){
    if(!selected||goalTiers.length!==1||targetRank<2||!Number.isFinite(threshold(selected,goalTiers[0],1)))return -Infinity;
    // 第一名已闭合时继续优先下一名。只用于调度，完整榜单仍按 K 剪枝。
    const t=goalTiers[0],i=tiers.indexOf(t);
    const upper=[...fronts.values()].reduce((u,f)=>selected.accept(f)?Math.max(u,pendingScore(f,i,selected)):u,openUpper(selected));
    for(let k=1;k<=targetRank;k++){
      const floor=threshold(selected,t,k);
      if(upper>floor)return Number.isFinite(floor)?floor:threshold(selected,t,1);
    }
    return -Infinity;
  }
  function canLead(f,score,floor){
    return score>floor && selected.accept(f);
  }
  function nextProof(){
    if(!proof.enabled)return null;
    const active=[];
    for(const f of fronts.values()){
      const st=f.proofState;
      if(st?.busy)continue;
      // 当前档剩余配置连更高档的门槛也无法改善时，直接进入下一档。
      // 更高档从原始上界重新开始。异常分数已按可沿用范围写入 unresolved。
      if(st && st.index<tiers.length && !usefulScore(f,st.index,liveScore(f))){
        finishTier(st);
      }
      if((st?.index??0)<tiers.length && usefulScore(f,st?.index??0,f.score))
        active.push({f,score:liveScore(f)});
    }
    const floor=leaderFloor();
    const leaders=Number.isFinite(floor)?active.filter(({f,score})=>canLead(f,score,floor)):[];
    proof.leaderFocus=leaders.length>0;
    if(!active.length)return null;
    if(leaders.length)proof.leaderTurns=(proof.leaderTurns??0)+1;
    // 轮流照顾不同榜。每八次优先最久未处理的分支，避免单一困难输入占满预算。
    const seq=++proofTurn, bs=goals(), lane=bs[seq%bs.length];
    const fair=seq%8===0;
    // Alternate matchup and upper-bound work. Every eighth dispatch stays FIFO.
    const matchup=!fair && seq%(firstPassMs==null?2:4)===1 && hands && o.experience!==false;
    let best;
    for(const {f,score} of leaders.length?leaders:active){
      const i=f.proofState?.index??0;
      const local=lane?.accept(f) && goalTiers.some(t=>tiers.indexOf(t)>=i && score>threshold(lane,t,targetRank));
      const age=f.proofState?.last??0;
      const rawRank=matchup?frontRank(f):0;
      // Rotate within a matchup class instead of repeatedly selecting one attacker.
      const rank=rawRank ? Math.floor(rawRank)+(.1+.8*(rawRank%1))/(1+(f.matchTurns??0)) : 0;
      if(!best || (fair ? age<best.age : Number(local)>Number(best.local) ||
        (local===best.local && (rank>best.rank || rank===best.rank &&
          (score>best.score || score===best.score && age<best.age)))))
        best={f,local,age,score,rank};
    }
    if(matchup){
      best.f.matchTurns=(best.f.matchTurns??0)+1;
      proof.matchupTurns=(proof.matchupTurns??0)+1;
      if(best.rank>=6)proof.doubleTurns=(proof.doubleTurns??0)+1;
      if(best.rank>=7)proof.doubleHelperTurns=(proof.doubleHelperTurns??0)+1;
    }
    const f=best.f;
    const state=f.proofState??={index:0,unresolved:[],queue:[],turn:0};
    state.last=seq;
    return {f,state};
  }
  async function proofStep(f,state){
    const i=state.index;
    state.gen??=proofInputs(f,i);
    let job;
    // 新输入先做廉价约束检查。未决任务轮转续算，限制每个前排同时保存的游标数量。
    // 长时间未决时每十六轮放行一个新输入，避免前八个困难输入阻挡后续廉价检查。
    state.turn++;
    const floor=leaderFloor();
    const high=Number.isFinite(floor)&&selected.accept(f)
      ?state.queue.findIndex(j=>j.item.score>floor):-1;
    const lowQueue=proof.leaderFocus&&high<0&&!state.done&&(state.ceiling??f.score)>floor;
    if(!lowQueue && state.queue.length && (state.done || (proof.priority && state.queue.length>=8) ||
        (state.queue.length>=8 ? state.turn%16!==0 : state.turn%4===0))){
      job=state.queue.splice(Math.max(0,high),1)[0];
    } else if(!state.done){
      const next=await state.gen.next();
      if(stopProof())return;
      state.done=next.done;
      job=next.value;
      // projectLayouts 按羁绊非增顺序生成。已越过的分数只需为排队、在途和异常输入保留。
      if(job){
        if(job.item.score>(state.ceiling??f.score))throw Error('战斗布局分数逆序，不能收紧上界');
        state.ceiling=job.item.score;
        if(proof.leaderFocus && job.item.score<=floor && high<0){
          state.queue.push(job);
          proof.deferred=(proof.deferred??0)+1;
          return;
        }
        if(high>=0 && job.item.score<=floor){
          state.queue.push(job);
          job=state.queue.splice(high,1)[0];
        }
      }
    }
    if(!job){
      if(state.done && !state.queue.length)finishTier(state);
      return;
    }
    state.inFlight=job.item.score;
    const {item,combo,team,tier,changes}=job;
    if(!usefulScore(f,i,item.score))return;
    const req=requestOf(team,combo), key=job.exactKey??=battleKey(req);
    if(exactCache.has(key)){
      proof.reused++;
      const pass=exactCache.get(key);
      if(pass)record(f,combo,tier,pass,changes,item,team);
      return;
    }
    // 前排相同、已经证明过的打法先重放核对；通过就不用从头证明
    if(hands){
      const replayed=await replayProven(job,req,team);
      if(stopProof())return;
      if(replayed){
        if(o.simpleRules)publishTeam(key,replayed);
        cache(exactCache,key,replayed,128);
        proof.passes++;
        record(f,combo,tier,replayed,changes,item,team);
        return;
      }
    }
    if(!job.checked && o.engine.boundNp){
      job.checked=true;
      proof.boundChecks++;
      const r=await o.engine.request({...req,mode:'boundNp',budgetSeconds:Math.max(.001,Math.min(1,timeLeft()/1000))});
      if(stopProof())return;
      if(r.ok===true && r.proofModel===(hands?'hands-bound-v1':'np-bound-v1') && r.status==='impossible'){
        cache(exactCache,key,false);proof.boundRejected++;lastClosure=Date.now();return;
      }
      proof.boundUnknown++;
      state.queue.push(job);
      return;
    }
    proof.slices++;
    const seconds=Math.min(4,0.4*2**Math.min(4,job.slices++))*2**(job.stalls??0);
    const r=await o.engine.request({...req,mode:hands?'proveHands':'proveNp',cursor:job.cursor,
      budgetSeconds:Math.max(.001,Math.min(seconds,timeLeft()/1000))});
    if(stopProof())return;
    proof.nodes+=Number.isSafeInteger(r.nodes)?r.nodes:0;
    const valid=r.ok===true && r.proofModel===(hands?'hands-v1':'np-dfs-v1');
    if(valid && r.status==='pending' && r.cursor!=null && advancing(job,r.cursor)){
      job.cursor=r.cursor;state.queue.push(job);return;
    }
    if(valid && (!o.simpleRules||r.simpleModel===1) && r.status==='exhausted'){
      cache(exactCache,key,false);proof.exhausted++;lastClosure=Date.now();return;
    }
    if(valid && (hands ? validHands(r) : r.status==='pass' && r.replayVerified===true &&
        Array.isArray(r.plan) && r.plan.length>0 && r.plan.length===r.waves &&
        r.plan.every((w,j)=>w?.wave===j+1 && Array.isArray(w.skills) && w.nps?.length))){
      const pass=hands?{...r,kind:'byHand',plan:r.plan??[]}:r;
      if(o.simpleRules)publishTeam(key,pass);
      cache(exactCache,key,pass,128);
      proof.passes++;
      record(f,combo,tier,pass,changes,item,team);
      return;
    }
    if(job.preview)return; // 完整培养流另行覆盖
    const reason=job.stalls>=3?'续算状态重复':String(r.error??r.reason??'引擎未提供完整证明');
    const kind=job.stalls>=3?'游标停滞':r.unknownKind??(r.status==='pass'?'见证未通过校验':'精确验证异常');
    proof.causes[kind]=(proof.causes[kind]??0)+1;
    const start=paired?tiers.indexOf(tier):i;
    if(job.cursor!=null)proof.restarts++;
    const task={f,item,combo,team,tier,changes,key,start,reason,kind,slices:0};
    proof.lastDeferred={kind,reason,score:objective.primary(item.score),tier,team:team.map(s=>s?.svtId),mc:req.mysticCode?.id};
    task.ticket={score:item.score,closed:false};
    state.repairBounds??=[];
    for(let j=start;j<tiers.length;j++)(state.repairBounds[j]??=new Heap(x=>x.score)).push(task.ticket);
    repairs.push(task);proof.waiting++;
    if(proof.waiting===1)log('精确验证有未决项，保留上界，先继续常规搜索。');
  }
  function retire(task){
    task.ticket.closed=true;proof.waiting--;
    changed=true;
  }
  // 只在所有普通工作耗尽后取一片。每轮重新检查名次和身份，优先轮转，避免困难输入独占。
  async function repairStep(){
    if(!repairs.length)while(nextRound.length)repairs.push(nextRound.pop());
    const t=repairs.pop()??directQueue.pop(),{f,item,combo,team,tier,changes,key,start}=t;
    const identity=rankMode==='party'?partyKey(f,combo.sup):rankMode==='six'?
      sixKey(inv.restore(item.layout),combo.sup,combo,f.v):null;
    if(!usefulScore(f,start,item.score)||(identity&&!needed(f,start,item.score,identity))){
      proof.superseded++;retire(t);return;
    }
    const done=pass=>{
      if(pass)record(f,combo,tier,pass,changes,item,team);
      proof.recovered++;retire(t);
    };
    if(exactCache.has(key)){done(exactCache.get(key));return;}

    proof.rechecks++;
    const direct=t.direct===true;
    const req={...requestOf(team,combo),mode:hands?'proveHands':'proveNp',exactRecovery:true,
      uninterrupted:direct,cursor:t.cursor,budgetSeconds:Math.max(.001,Math.min(3,timeLeft()/1000))};
    let r;
    await untilDeadline(o.engine.request(req).then(value=>{r=value;}));
    if(!r || stopProof())return; // 在途上界仍保留
    proof.nodes+=Number.isSafeInteger(r.nodes)?r.nodes:0;
    const valid=r.ok===true&&r.proofModel===(hands?'hands-v1':'np-dfs-v1');
    if(valid&&(!o.simpleRules||r.simpleModel===1)&&r.status==='exhausted'){
      cache(exactCache,key,false);proof.exhausted++;done(false);return;
    }
    if(valid&&(hands?validHands(r):r.status==='pass'&&r.replayVerified===true&&
      Array.isArray(r.plan)&&r.plan.length>0&&r.plan.length===r.waves&&
      r.plan.every((w,j)=>w?.wave===j+1&&Array.isArray(w.skills)&&w.nps?.length))){
      const pass=hands?{...r,kind:'byHand',plan:r.plan??[]}:r;
      if(o.simpleRules)publishTeam(key,pass);
      cache(exactCache,key,pass,128);proof.passes++;done(pass);return;
    }
    if(!direct&&valid&&r.status==='pending'&&r.cursor!=null&&advancing(t,r.cursor)){
      t.cursor=r.cursor;nextRound.push(t);return;
    }
    // 最后一次完全不依赖游标。只在普通队列已空时运行，仍受用户停止控制。
    if(!direct){
      t.direct=true;t.cursor=undefined;proof.restarts++;directQueue.push(t);return;
    }
    const reason=String(r.error??r.reason??'完整重算未得到可验证结论');
    if(proof.blockers.length<12)proof.blockers.push({tier,score:objective.primary(item.score),
      team:team.map(s=>s?.svtId),mc:req.mysticCode?.id,reason:t.kind+'（'+t.reason+'），独立重算后 '+reason});
    for(let j=start;j<tiers.length;j++)f.proofState.unresolved[j]=Math.max(f.proofState.unresolved[j]??-Infinity,item.score);
    proof.unknown++;retire(t);
    if(engineErrors.size<5)engineErrors.add(reason);
  }
  function launchProof({f,state}){
    if(!proof.active)log('开始分段验证高分候选，继续并行寻找可行方案。');
    proof.active=true;state.busy=true;
    const finish=meter(3);
    const p=proofStep(f,state).finally(()=>{
      // 截止时任务可能从队列取出但尚未完成，不能丢掉它的上界。
      if(!stopProof())state.inFlight=null;
      changed=true;finish();state.busy=false;
    });
    running.add(p);
    p.then(()=>{running.delete(p);notify();},fail);
  }
  function adapt(){
    const now=Date.now();
    if(now-lastAdapt<500)return;
    lastAdapt=now;
    const bs=goals();
    let gap=0,filled=true,found=false;
    for(const b of bs){
      const view=boardSnapshot(b);
      for(const t of goalTiers){
        const ranks=view.tiers[t].rankBounds.slice(0,targetRank);
        found||=ranks.length>0;
        filled&&=ranks.length>=targetRank;
        for(const r of ranks)gap=Math.max(gap,(r.npGapPercent??r.gapPercent??100)/100);
      }
    }
    // 仅在外层已展开完时使用小候选集信号，按战斗输入数估计，不能当作剪枝依据。
    let count=0;
    if(!heap.size)for(const f of fronts.values()){
      const i=f.proofState?.index??0;
      if(i<tiers.length && usefulScore(f,i,f.score))
        count+=(f.supFront?layouts[f.v].ids.length:1)*Math.max(1,mcOrder.length);
      if(count>100)break;
    }
    const progress={found,filled,gap,idleMs:now-lastProgress};
    if(hands && !proof.priority){
      proof.waitMs=proofWaitMs(progress);
      proof.idleMs=progress.idleMs;
    }
    if(hands && !proof.priority && preferProof(progress)){
      proof.priority=true;
      checkpoint?.prioritize?.();
      proof.priorityMs=now-t0;
      log('第 '+(proof.priorityMs/1000).toFixed(1)+' 秒进入证明优先阶段。目标名次已有 '+Math.floor(proof.idleMs/1000)+' 秒没有提高。');
    }
    tickTime();
    weights=proof.priority?[.18,.12,.2,.5]:found?[.2,.3,.2,.3]:[.45,.25,.25,.05];
    proof.workerMs=[...spent];proof.recent=events.slice();proof.expertPending=expertJobs.length;
    proof.exactShare=weights[3];

  }


  // The reference is a witness, never a constraint on the frontier. Register
  // the unrestricted best completion of its front, not the user's layout.
  let referenceJob=null,referenceBusy=false,referenceTurn=0;
  function referenceStatus(state,message){
    proof.reference={state,message};
    log(message);
    if(!stopped)o.onProgress?.(snapshot(),false);
  }
  async function prepareReference(ref){
    if(!hands)throw Error('参考打法需要手牌验证');
    if(!Array.isArray(ref.waves)||!ref.waves.length)throw Error('请填写每面操作');
    const n=referenceInput(ref,{s,inv,locks,layouts,base:base.inp,pool,grandId,config,mcOrder,catalog:data.mysticCodes});
    const {P,supFront,v,combo,cells,mlb}=n;
    if(!bestRoot.has(supFront))throw Error('参考站位不属于本次允许的搜索范围');
    const item=bondNow(data,{...s,cells,supportMlb:mlb},restr);
    if(!item||!locks.matches(item.layout))throw Error('编队不符合当前锁位、持有、Cost 或关卡条件');
    const root=await bondOf(P,supFront,v);
    if(!root||item.score>root.score)throw Error('参考队不在当前搜索范围内，请核对候选和锁位');
    const forms=appearancesFor(item.layout,combo.sup).next().value;
    if(!forms)throw Error('没有允许的外观');
    combo.forms=forms;
    const tier=tiers[0],sup=item.layout.find(c=>c?.kind==='support');
    const {team,changes}=teamFor(item.layout,sup,combo,tier);
    const front={P,supFront,v,...root,limits:round1};
    if(!fronts.has(frontKey(front)))register(front);
    referenceJob={front,item,combo,tier,team,changes,
      req:requestOf(team,combo),plan:ref.waves,prefix:prefixPlan(ref.waves)};
  }
  async function referenceSlice(){
    const j=referenceJob;
    if(!j||stopProof())return;
    const {front,item,combo,tier,team,changes}=j;
    if(o.simpleRules)j.prefix=null;
    const q=j.prefix?{mode:'certifyHands',hintPlan:j.prefix}:{mode:'proveHands',referencePlan:j.plan};
    let r;
    try{
      r=await o.engine.request({...j.req,...q,cursor:j.cursor,
        budgetSeconds:Math.max(.001,Math.min(3,timeLeft()/1000))});
    }catch(e){r={error:String(e)};}
    if(stopProof())return;
    if(r.status==='pending'&&r.cursor&&advancing(j,r.cursor)){
      j.cursor=r.cursor;return;
    }
    if(!validHands(r)||(j.prefix?r.strategy.mixedHint:!r.referenceMatched)){
      if(j.prefix){j.prefix=null;j.cursor=undefined;j.stalls=0;return;}
      referenceJob=null;
      referenceStatus('miss','参考未通过或未能核实：'+(r.error??r.reason??'未取得完整验证')+'。自由搜索继续。');
      return;
    }
    referenceJob=null;
    const f=fronts.get(frontKey(front));
    proof.reference={state:'pass',message:'参考打法通过，羁绊 '+objective.primary(item.score)+'。已作为可行解，其他队伍仍可参与排名。'};
    record(f,combo,tier,{...r,kind:'byHand',plan:[],reference:true},changes,item,team);
    o.onProgress?.(snapshot(),false);
  }
  let initializing=false;
  function continueReference(){
    referenceBusy=true;
    // Let a long reference advance alongside the roster probes. After startup
    // it competes for short slices with the normal search and proof lanes.
    const p=(async()=>{
      do { await referenceSlice(); }
      while(initializing && referenceJob && !stopProof());
    })().finally(()=>{referenceBusy=false;running.delete(p);notify();});
    running.add(p);p.catch(fail);
  }


  if(checkpoint){
    restoring=true;
    for(const w of checkpoint.wins()){
      const k=frontKey(w.f);
      if(!fronts.has(k))register({...w.f,limits:round1});
      record(fronts.get(k),w.combo,w.tier,w.result,w.changes,w.item,w.team);
    }
    restoring=false;
  }
  o.signal?.addEventListener('abort', notify);
  let expired = false;
  const timer = budgetMs === Infinity ? null : setTimeout(() => { expired = true; notify(); }, Math.max(0, timeLeft()));
  try {
    if(hands && s.reference?.enabled && !stopProof()){
      referenceStatus('checking','优先核对参考打法。未通过验证前不计入下界。');
      try {await prepareReference(s.reference);}
      catch(e){referenceStatus('miss','参考方案未采用：'+e.message+'。自由搜索继续。');}
      if(referenceJob)await referenceSlice();
      if(referenceJob&&!stopProof()){
        initializing=true;
        continueReference();
      }
    }
    try {
      if(!stopProof()&&!goalProven()&&!npGoal())await initializeHints();
    } finally { initializing=false; }
    if(failure)throw failure;
    let lastYield=Date.now(),idleDiscovery=false;
    while (!o.signal?.aborted && !expired && timeLeft() > 0) {
      // 已缓存的证明可连续在微任务中完成。让出事件循环，确保新前排、停止和进度能运行。
      if(Date.now()-lastYield>=32){
        await new Promise(resolve=>setTimeout(resolve,0));lastYield=Date.now();
        if(stopProof())break;
      }
      pollRoutes();
      thresholds();
      if (o.signal?.aborted) break;
      if (progressError) throw progressError;
      if (Number.isFinite(o.checkpointMs) && Date.now() - t0 >= o.checkpointMs) report(true);
      if ((o.targetRank != null || hands) && (goalProven() || npGoal())) break;
      if(proof.enabled)adapt();
      // 只要堆顶仍可能提高榜首，就继续收紧上界，不必等战斗队列消化完。
      const tighten = heap.size && !allFull(heap.peek().ub);
      // 已有足够高分前排可供证明时，避免提前展开整个组合空间。
      // 未展开部分始终留在堆中，仍然计入每个名次的上界。
      let ahead=0;
      if(proof.priority)for(const f of fronts.values()){
        const i=f.proofState?.index??0;
        const score=liveScore(f);
        if(i<tiers.length && score>=(heap.peek()?.ub??-Infinity) && usefulScore(f,i,score))ahead++;
        if(ahead>=capacity*2)break;
      }
      const moreHints=!allFull(global.bound)&&expertJobs.length<512&&(nearbySeeds.length||expertPos<expertSeeds.length||pages);
      // 同分高界前排可能有大量配装。限流不能一直阻挡尚未展开的其他前排。
      const releaseHeap=heap.size&&!allFull(heap.peek().ub)&&(idleDiscovery||++discoveryWait>=32);
      if (!discovering && (releaseHeap || ((!exhausted||moreHints) && (ahead<capacity*2 || expertPos<expertSeeds.length || nearbySeeds.length || (pages&&expertJobs.length<512)) && (moreHints || proof.priority || tighten || fresh.length < capacity)))) {
        discoveryWait=0;idleDiscovery=false;
        discovering = (async()=>{
          for(let k=0;k<6&&!pastCutoff();k++){
            const n=await discover();
            if(pastCutoff())break;
            if(!n){exhausted=true;break}
            register(n);exhausted=false;
            if(!context||expertJobs.length>=512)break;
            await new Promise(resolve=>setTimeout(resolve,0));
          }
        })().then(()=>{
          discovering = null;
          notify();
        }).catch(fail);
      }
      while (running.size < capacity && timeLeft() > 0) {
        if(referenceJob&&!referenceBusy&&++referenceTurn%4===1){continueReference();continue;}
        const floor=leaderFloor();
        const focus=proof.enabled&&proof.leaderFocus&&Number.isFinite(floor);
        let sent=false;
        for(const lane of lanes()){
          if(lane===3){
            if(!proof.enabled||(!proof.priority&&Date.now()-t0<(o.proofAfterMs??0)&&!hands))continue;
            const deep=nextProof();if(deep){launchProof(deep);sent=true;break;}
          }else if(lane===2){
            if(pendingChecks.length){
              if(!repairBusy&&proof.waiting&&(repairs.length||nextRound.length||directQueue.length)&&++repairTurn%16===0){
                repairBusy=true;
                const p=repairStep().finally(()=>{repairBusy=false});
                running.add(p);p.then(()=>{running.delete(p);notify()},fail);
              }else resumeCheck();
              sent=true;break;
            }
          }else{
            const near=lane===1;
            // 优先有望超过榜首的组合，同时保留低名次和不同资源方向的机会。
            let job=takeExpert(focus?floor:-Infinity,near);
            if(!job&&near)job=takeExpert(-Infinity,true);
            if(!job&&!near)job=rankedFast(focus?floor:-Infinity);
            if(!job&&!near&&expertJobs.length)job=takeExpert();
            if(job){if(job.scout||!tryEquipment(job))launch(job);sent=true;break;}
          }
        }
        if(sent)continue;
        if(referenceJob&&!referenceBusy){continueReference();continue;}
        const fallback=nextProof();
        if(!fallback&&focus&&!proof.leaderFocus)continue;
        if (!fallback) break;
        launchProof(fallback);
      }
      if (!running.size && !discovering) {
        idleDiscovery=true;
        if (exhausted && (allFull(global.bound)||!(expertJobs.length<512&&(nearbySeeds.length||expertPos<expertSeeds.length||pages)))) {
          if(heap.size&&!allFull(heap.peek().ub)){exhausted=false;continue;}
          if(!proof.waiting)break;
          if(!proof.repairing){repairs.sort((a,b)=>a.item.score-b.item.score);proof.repairing=true;log("常规搜索已完成，检查仍可能改变排名的未决输入。");}
          await repairStep();
          if(proof.rechecks%16===0)await new Promise(resolve=>setTimeout(resolve,0));
          continue;
        }
        continue;
      }
      await new Promise((resolve) => { wake = resolve; });
      if (failure) throw failure;
    }
  } finally {
    o.signal?.removeEventListener('abort', notify);
    stopped = true;
    clearTimeout(timer);
    clearProgress();
    saveFeedback();
  }
  if (progressError) throw progressError;
  changed = true;
  thresholds();
  stopReason = o.signal?.aborted ? 'cancelled' : goalProven() ? 'proven' : npGoal() ? 'npProven' : expired || timeLeft() <= 0 ? 'budget' : proof.unknown ? 'blocked' : 'exhausted';
  if(stopReason==='proven'||stopReason==='npProven'){
    proof.superseded+=proof.waiting;proof.waiting=0;
  }
  if(proof.reference?.state==='checking')proof.reference={state:'unfinished',message:'搜索已结束，参考打法尚未核实，未用作下界。'};
  const finalResult = snapshot();
  finalResult.verifiedArchive=[...archive.values()].sort((a,b)=>b.bond-a.bond||a.foundMs-b.foundMs).map(objective.projectEntry);
  o.onProgress?.(finalResult, false);
  return finalResult;

  function boardSnapshot(b) {
    // 同一前排只计一次。未展开堆顶可能代表许多队，保守地给每个名次留一个位置。
    const open = rootsReady ? openUpper(b) : -Infinity;
    const openUb = Number.isFinite(open) ? open : null;
    const lists = b.lists;
    const tierProof = Object.fromEntries(tiers.map((t, i) => {
      const pending = [...fronts.values()].filter((f) => b.accept(f) && f.best > i && f.score > threshold(b, t, topN))
        .sort((a, b) => b.score - a.score);
      const remainingUpper = Math.max(openUb ?? -Infinity, pending[0]?.score ?? -Infinity);
      // 同一前排可能已有较低分可行礼装。计算第 k 名上界时每个身份只计一次。
      const rankUppers = unresolved => {
        if(multiple)return [...lists[t].map(e=>e.bond),...Array(lists[t].length).fill(Math.max(openUb??-Infinity,unresolved[0]?.score??-Infinity))].sort((a,b)=>b-a);
        const scores=new Map(lists[t].map(e=>[e.key,e.bond]));
        for(const f of unresolved.slice(0,topN)){
          const k=frontKey(f);
          scores.set(k,Math.max(f.score,scores.get(k)??-Infinity));
        }
        return [...scores.values(),...Array(lists[t].length).fill(openUb??-Infinity)].sort((a,b)=>b-a);
      };
      const upperScores=rankUppers(pending);
      // 只针对请求的榜、档、名次剪枝。不能把这些排除结论转给其他目标。
      const covered=goalTiers.includes(t) && (!selected || selected===b);
      const npPending = covered ? pending.flatMap(f=>{
        const score=pendingScore(f,i,b);
        return score>threshold(b,t,targetRank) && score>(f.achieved?.[i]??-Infinity) ? [{...f,score}] : [];
      }).sort((a,b)=>b.score-a.score) : pending;
      const npScores = rankUppers(npPending).map((v,k)=>k<targetRank?v:upperScores[k]);
      // 即使只证明了前 k 名，后面的分数也不可能超过第 k 名。
      for(let k=targetRank;k<npScores.length;k++)npScores[k]=Math.min(npScores[k],npScores[k-1]);
      const rankBounds = lists[t].map((e,k) => ({
        ...rankGap(e.bond,conservative()?Math.max(e.bond,b.bound):upperScores[k],b.bound),
        ...(proof.enabled&&!conservative() && {npUpper:npScores[k],npGap:npScores[k]-e.bond}),
      }));
      return [t, {
        proven: rankBounds.length > 0 && rankBounds.every((r) => r.proven) &&
          (rankBounds.length === topN || remainingUpper === -Infinity),
        rankBounds, openBound: openUb, remainingUpper: Number.isFinite(remainingUpper) ? remainingUpper : null,
        npRemainingUpper: npPending.length || openUb!=null ? Math.max(openUb??-Infinity,npPending[0]?.score??-Infinity) : null,
        npUnverifiedCount:npPending.length, unverifiedCount: pending.length,
        unverifiedAbove: pending.slice(0, 10).map((f) => ({ key:frontKey(f), bond: f.score, front: f.P,
          supportFront: f.supFront, supportCEs:f.supCell.ces, supportMlb:layouts[f.v].mlb, observed: structuredClone(f.observed) })),
      }];
    }));
    return objective.projectBoard({
      tiers: Object.fromEntries(tiers.map((t) => [t, { name: TIER_NAMES[t], results: [...lists[t]], ...tierProof[t] }])),
      targetProven: targetProven(b),
      initialUpper: Number.isFinite(b.bound) ? b.bound : null,
    });
  }

  // 被关卡限制排除的站位没有可比较的名次，也不应挡住其余榜单提前结束。
  function allTargetsProven() {
    return boards.every((b) => b.bound === -Infinity || targetProven(b));
  }

  function snapshot() {
    const searchedAll = rootsReady && boards.every(b=>openUpper(b)<=thresholdFloorForDisplay(b));
    const ranked = Object.fromEntries(Object.entries(preferred).map(([k, b]) => [k, boardSnapshot(b)]));
    // 两边均有见证时，榜首之差位于 [前下界 − 后上界，前上界 − 后下界]。
    // 空榜没有可行下界，不能以零代替。此处仅比较站位分数，不推断借人难度。
    const frontMinusBack = split && Object.fromEntries(tiers.map((t) => {
      const f = ranked.supportFront.tiers[t], b = ranked.supportBack.tiers[t];
      const fl = f.results[0]?.bond, bl = b.results[0]?.bond;
      return [t, fl == null || bl == null ? null : {
        observed: fl - bl, lower: fl - b.rankBounds[0].upper, upper: f.rankBounds[0].upper - bl,
      }];
    }));
    return {
      ...(constrained ? { locks: { ...locks.requested, ...config.requested } } : {}),
      verifiedCount:archive.size,
      source:o.source,rankMode,trainingOptions:s.training??{},checkpoint:checkpoint?{...checkpoint.stats}:null,rearCatalog:rear,trainingExpanded:!!trainer?.expanded,
      eventSkills:[...eventSkills.values()].sort((a,b)=>a.svtId-b.svtId),
      battleOptions, quest: { ...battleQuest,enemyHash:rear?.enemyHash??s.enemyHash??null,name:quest.jp,activeGrandIds, actualAppearance:!!s.actualAppearance,battleForms:s.battleForms??{}, costumes:s.costumes??[], battleOptions, proveHands:hands },
      objective: objective.info, initialUpper:Number.isFinite(global.bound) ? objective.primary(global.bound) : null, milestones:[...milestones],
      tiers: boardSnapshot(global).tiers,
      ...(split ? { preferred: ranked, frontMinusBack } : {}),
      stats: { history:journal?.summary(),requestTiming:timing.snapshot(), budgetMs:Number.isFinite(budgetMs)?budgetMs:null, waveSearch:{...waveStats,bondChanges:structuredClone(bonds.stats)}, ms: Date.now() - t0, fronts: fronts.size, verifies, optimizerCalls: optCalls, scopedPrunes, pool: pool.length,
        supports: supports.length, searchedAll, firstPassMs, hintAttempts, hintHits, rejectedPasses, inFlight: running.size,
        ...counts, engineErrors:[...engineErrors], completedVerifies, feedbackJobs, downgradeJobs, mergedTiers, fastTrials, fastPasses, targetRank,
        targetTier, proof:{...proof,practical:conservative(),blockers:[...proof.blockers]}, targetScope, stopReason, goalProven:goalProven(), targetProven: targetProven(global), allTargetsProven: allTargetsProven(), preferredDispatches: { ...preferredDispatches } },
      assumptions: [
        ...(s.mode==='target' ? ['按指定己方从者的羁绊排序，同分时优先全队总和。上界、差距和提示按本人点数显示，最优证明还要求排除同分但总和更高的方案。'] : []),
        ...(special ? ['本关有特殊编成限制，联合搜索可能漏掉指定首发或无法模拟 NPC，未提供站位比较。'] : []),
        ...(!grandQuest && !quest.kind && !restr ? ['本地没有该阶段的编成限制记录，按无限制计算。'] : []),
        ...(split && !six ? ['站位比较限于三人首发。助战后排仍需匹配礼装。前排列出已验证的助战，其他替代人选需另验。'] : []),
        ...(hands ? ['覆盖率针对整场合法发牌和本次固定判定参数。按本次培养范围、首发顺序和允许的礼装搜索。未知机制不作不可行证明。'] :
          proof.enabled ? ['仅对限定宝具操作和选出的布局验证。未覆盖普攻与其他配装。'] : []),
        ...(grandQuest ? ['冠位战仅本次指定的己方冠位启用冠位效果。'] :
          ['普通本对账号已有且本次仍指定的己方冠位启用基础加成。培养档不会自动授予新冠位。普通助战按非冠位计算。']),
        '按账号持有、实际礼装突破、绊上限和当前冠位计算。灵衣仅限勾选可用的编号。',
        o.engine.battleForms?"按实际出击外观计算战斗和羁绊。":"旧引擎仅按默认战斗外观模拟，不能证明所有外观最优。",
        rankMode==='six'?'按完整编成、助战和礼装排名。':rankMode==='party'?'按前排从者组合分组，同名人数保留。助战身份和装备仍分别验算。':'按己方前排和助战礼装分支排名。',
        '同分不保证列全。证明只适用于当前编成范围与羁绊分数。',
        frontOnly?'助战在前排时按所列配置验证。助战在后排时仍须符合编队限制。':six?'助战前后排都按所列配置验证。': '助战前排只确认列出的配置。助战后排只要求礼装和编成符合限制，未模拟其被动。未列出的替代助战没有据此判为不可用。',
        frontOnly?'固定前三格参加战斗。所有后排从者和礼装只参与编队与羁绊计算。':six?'验证实际后排，禁止换人和补位。':'后排不参与战斗。',
        '快速尝试未通过、超时和未尝试均保留为未决。',
        '培养档累积开放，可沿用较低档已验证的原配置；最低已知档不保证培养最低。',
      ],
    };
  }
}

const frontKey = (n) => (n.v ? n.v + "/" : "") + `${n.supFront ? 'F' : 'B'}:${[...n.P].sort((a, b) => a - b).join(',')}`;
const comboKey = (c) => `${c.sup}|${c.mc?.id}|${c.ownNp50}|${c.supNp50}`;

// 初始顺序保留试伤第一名，再分别加入充能、出星、暴击和宝具增伤代表。
// 效果数值仅用于同类比较，不假定排序有支配性。
export function diverseCodes(codes){
  if(!codes.length)return [null];
  const out=new Set([codes[0]]);
  for(const pattern of [/upAtk|upNpdamage|upCommandatk/i,/gainNp\|/i,/gainStar|starWeight|starGather/i,/upCriticaldamage/i,/upNpdamage/i]){
    let best,score=0;
    for(const c of codes){
      const value=(c.effects??[]).reduce((v,e)=>v+(pattern.test(e.key)?Math.max(0,e.value):0),0);
      if(value>score){score=value;best=c;}
    }
    if(best)out.add(best);
  }
  return [...new Set([...out,...codes])];
}
