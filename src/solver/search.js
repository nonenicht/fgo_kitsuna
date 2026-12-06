import {appearances} from './appearances.js';
// 联合搜索。羁绊上界负责剪枝，战斗估分、邻队和既有打法只决定先试什么。
// 每个前排保留最低已验证档。各档累积开放，较高档可以原样使用低档的配置。
// 快筛失败和超时都保留为未决，不能据此排除较低档或签发无解结论。
import { timeRequests } from './requestTiming.js';
import { createTraining } from './training.js';
import { inventory } from './inventory.js';
import { prepareSupport } from './supportLayouts.js';
import { evaluateLayout } from '../core/bond.js';
import { createHash } from 'node:crypto';
import { DEFAULT_SETTINGS, buildInput, activeGrand, svtAllowed } from '../core/input.js';
import { createSupportConfig } from './supportConfig.js';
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
import { waveTeams } from './waveTeams.js';
import { projectLayouts } from './projectLayouts.js';
import { proofShare, preferProof, proofWaitMs, workerBalance } from './adaptive.js';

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
  const actual = applyAccount(structuredClone(DEFAULT_SETTINGS), account, data).settings;
  // 界面的候选可以缩小账号范围。不能让未持有的后排或礼装混入上界和结果。
  const supplied = o.settings ?? {};
  let s = { ...actual, ...supplied,
    ownedSvt: { ...supplied.ownedSvt, ...actual.ownedSvt },
    ownedCE: { ...supplied.ownedCE, ...actual.ownedCE },
    ceMlb: actual.ceMlb, bond15: actual.bond15 };
  s = { ...s, questId: o.questId, questPhase: o.phase ?? null, topN: 1 };
  if (!['team','target'].includes(s.mode)) throw Error('羁绊目标无效');
  const inv=inventory(data,account,s);
  data=inv.data;s=inv.settings;
  const rankMode=s.rankMode??'legacy';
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
  checkpoint?.wrap(o.engine);
  const timing=timeRequests(o.engine);
  o={...o,engine:timing.engine};
  let restoring=false;
  const possible=new Set([...pool,...supports.map(s=>s.id)]);
  const relevant=six&&(rear.allRear||rear.questReadsRear||
    [...(rear.servants??[]),...(rear.frontReaders??[])].some(id=>possible.has(id))||
    (rear.ces?.length??0)>0||(rear.frontCeReaders?.length??0)>0);
  base.inp.expandForms=six&&!!o.engine.battleForms;
  const includeRear=six||rankMode==='six'||relevant;
  const concrete=six||rankMode==='six';
  const config = createSupportConfig(o.locks ?? {}, {grandQuest, supports, data, supportSlots:base.inp.supportSlots});
  const appearancesFor=o.engine.battleForms?appearances(data,account,s,config):function*(){yield []};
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
  const solveBond = (front, supFront, v = 0) => {
    const key = `${v}:${supFront ? 'F' : 'B'}:${[...front].sort((a, b) => a - b).join(',')}`;
    if (optCache.has(key)) return optCache.get(key);
    const cells = locks.cells(front, supFront);
    if (!cells) return Promise.resolve(null);
    const variant = layouts[v];
    cells.find(c => c?.kind === 'support').ces = [...variant.ces];
    const input = { ...s, cells, supportMlb:variant.mlb };
    optCalls++;
    const p = bondPool ? bondPool.bond(input, restr) : Promise.resolve(bondNow(data, input, restr));
    optCache.set(key, p);
    return p;
  };

  // 联合搜索目前只模拟三名玩家从者首发。特殊编成沿用原搜索，不发布站位差值。
  const special = !!(restr?.npcSupport || restr?.front?.length || restr?.grand?.length ||
    restr?.notes?.length || restr?.maxOwn != null);
  const bondOf = !constrained && layouts.length === 1 && !special && !restr?.supportRow ? shareBondBounds({...base.inp,allowedGroups:s.allowedGroups}, solveBond) : solveBond;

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

  const teamFor = (frontCells, supCell, combo, tier) => {
    const changes = [];
    const team = (six?frontCells:frontCells.slice(0,3)).map((c) => {
      if(!c)return null;
      if (c.kind === 'support') return supportBattle(combo.sup, supCell, combo.supNp50);
      const r = ownBattle(c, tier, combo.ownNp50);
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
  const boards = [global, ...Object.values(preferred)];
  const targetTier = o.targetTier ?? 'all';
  const goalTiers = targetTier === 'all' ? tiers : tiers.filter(t=>t===targetTier);
  if (!goalTiers.length) throw Error('所选培养档不在本次搜索内');
  const hands=o.proveHands===true;
  const battleOptions=normalizeBattleOptions(o.battleOptions,quest.id);
  const rules={...battleOptions,hands};
  const eventSkills=new Map();
  const proof = {enabled:hands || o.proveNp===true,hands,exactShare:0.1,layouts:0,reused:0,
    priority:checkpoint?.priority===true,restarts:0,blockers:[],boundChecks:0,boundRejected:0,boundUnknown:0,certifications:0,active:false,slices:0,nodes:0,exhausted:0,unknown:0,closed:0,passes:0};
  const targetScope = o.targetScope ?? 'all';
  const focusLane = targetScope === 'supportFront' ? 1 : targetScope === 'supportBack' ? 0 : null;
  const selected = new Map(Object.entries({global,...preferred})).get(targetScope);
  if (targetScope !== 'all' && !selected) throw Error('本次搜索没有指定的目标榜单');
  let stopReason = 'running';
  const goals = () => selected ? [selected] : boards.filter(b=>b.bound!==-Infinity);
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
  function rawPendingScore(f,i){
    const st=f.proofState;
    if(!st || i>st.index)return f.score;
    return Math.max(st.unresolved[i]??-Infinity,i===st.index?liveScore(f):-Infinity);
  }
  // 热循环通常只需看堆顶。无需为每个时间片复制榜单、排序和生成展示字段。
  const npGoal = () => proof.enabled && rootsReady && goals().every(b => {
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
  const allFull = (ub) => boards.every((b) => tiers.every((t) => Math.min(ub, b.bound) <= threshold(b, t, topN)));
  let scopedPrunes = 0;
  let verifies = 0, firstPassMs = null, hintAttempts = 0, hintHits = 0, rejectedPasses = 0;
  const running = new Set();
  const counts = { timeout: 0, error: 0, notFound: 0 };
  const engineErrors = new Set();
  let dispatch = 0, feedbackJobs = 0, downgradeJobs = 0, mergedTiers = 0;
  let fastTrials = 0, fastPasses = 0, completedVerifies = 0;
  const challenges = (b, f, rank) => b.accept(f) && tiers.some((t, i) => i < f.best && f.score > threshold(b, t, rank));
  const threatens = (f, rank) => boards.some((b) => challenges(b, f, rank));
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
    return boards.some(b => {
      const u = branchUpper(b,n);
      return tiers.some(t => u > threshold(b,t,topN));
    });
  }
  function openUpper(b) {
    if (b === global) return heap.peek()?.ub ?? -Infinity;
    let best = -Infinity;
    for (const n of heap.a) if (n.ub > best) best = Math.max(best,branchUpper(b,n));
    return best;
  }
  const targetProven = b => goalTiers.every(t => b.lists[t].length >= targetRank) &&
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
  let waves;
  const waveStats={attempts:0,hints:0,certified:0,cleared:0,simulations:0,checkSlices:0,checkNodes:0,checking:0};
  async function probeAll(items, fn, profiles) {
    let next = 0;
    const result = items.map(() => -1);
    await untilDeadline(Promise.all(Array.from({ length: Math.min(capacity, items.length) }, async () => {
      while (!o.signal?.aborted && next < items.length && timeLeft() > 0) {
        const i = next++;
        const args=fn(items[i]);
        const r = await o.engine.request({ mode: 'probe', options:rules, quest:battleQuest, ...args });
        if (r.ok) {
          result[i] = r.damage;
          if(r.waves?.length)waves??=r.waves;
          if(profiles && r.profile)profiles.set(args.team[0].svtId,r.profile);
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
  const probeMc = mcOrder[0] ? { id: mcOrder[0].id, level: mcOrder[0].level } : null;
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
  function clearProgress() {
    clearInterval(liveTimer);
    clearTimeout(firstMinute);
    clearInterval(progressTimer);
    clearTimeout(checkpointTimer);
  }
  clearProgressIfReady = clearProgress;
  const supportDamage = await probeAll(supports, (sv) => ({ team: [supportBattle(sv.id, null, false)], mysticCode: probeMc }),supportProfiles);
  if (o.signal?.aborted) return cancelledEarly();
  const supportOrder = supports.map((sv, i) => ({ id: sv.id, damage: supportDamage[i] }))
    .sort((a, b) => b.damage - a.damage).map((p) => p.id);
  for (const v of layouts) {
    const allowed = new Set(v.ids);
    v.order = supportOrder.filter(id => allowed.has(id));
  }
  const ownDamage = await probeAll(pool, (id) => ({ team: [applyBattleBoards(engineServant(account, id, data, ownOptions),grandQuest,battleOptions)], mysticCode: probeMc }),ownProfiles);
  if (o.signal?.aborted) return cancelledEarly();
  const ownProbe = new Map(pool.map((id, i) => [id, ownDamage[i]]));
  const topOwn = [...pool].sort((x, y) => ownProbe.get(y) - ownProbe.get(x))[0];
  const refTeam = [applyBattleBoards(engineServant(account, topOwn, data, ownOptions),grandQuest,battleOptions), ...(supportOrder.length ? [supportBattle(supportOrder[0], null, false)] : [])];
  const mcScores = await probeAll(mcOrder, (m) => ({ team: refTeam, mysticCode: { id: m.id, level: m.level } }));
  if (o.signal?.aborted) return cancelledEarly();
  const mcDamage = new Map(mcOrder.map((m, i) => [m.id, mcScores[i]]));
  const npCharge = (m) => (m.effects ?? []).filter((e) => e.key.startsWith('gainNp|')).reduce((a, e) => a + e.value, 0) / 100;
  mcOrder = [...o.mysticCodes].sort((x, y) => mcDamage.get(y.id) * (1 + npCharge(y) / 100) - mcDamage.get(x.id) * (1 + npCharge(x) / 100));
  log(`魔术礼装排序：${mcOrder.slice(0, 8).map((m) => m.name).join('、')}…`);

  // 多面优先按各面分工选择队友，保留充能辅助和尾面单体。单骑首面排序只作补充。
  const multi=hands && o.engine.suggestWaves && waves?.length>1;
  const seeds=multi?waveTeams({waves,own:ownProfiles,support:supportProfiles,
    fixed:locks.fixedFront,back:locks.fixedBack,allowFront:bestRoot.has(true),allowBack:bestRoot.has(false)}):[];
  const waveJobs=[],pendingChecks=[],activeChecks=new Map();
  let seedPos=0,waveTurn=0;
  const strengthMC=m=>(m.effects??[]).filter(e=>e.offense && /upAtk:|upDamage:|upNpdamage:/.test(e.key))
    .reduce((s,e)=>s+e.value*(e.key.includes('upAtk:')?1:.4),0);
  const waveCodes=[...new Set([[...mcOrder].sort((a,b)=>strengthMC(b)-strengthMC(a))[0],
    [...mcOrder].sort((a,b)=>npCharge(b)-npCharge(a))[0],
    [...mcOrder].sort((a,b)=>strengthMC(b)-strengthMC(a))[1],...mcOrder])].filter(Boolean);
  if(!waveCodes.length)waveCodes.push(null);
  if(multi)log('逐面搜索 · 各面敌方 HP '+JSON.stringify(waves)+' · 初始分工建议 '+seeds.length+' 组');
  function offerWave(f,n){
    const actors=n.actors.map(id=>f.frontCells.findIndex(c=>id==='support'?c.kind==='support':c.kind==='own' && c.id===id));
    if(actors.includes(-1))return;
    // 同一队的其他助战、衣服和档位仍会在通用队列中验证。
    for(const [k,mc] of waveCodes.slice(0,3).entries()){
      for(const [j,tier] of [...new Set([tiers[0],tiers.at(-1)])].entries()){
        waveJobs.push({f,combo:{sup:n.sup,mc,ownNp50:false,supNp50:false},tier,waveActors:actors,
          priority:n.priority-4*k-2.5*j});
      }
    }
    // takeWave 从队首取。越靠前的分工、衣服和当前档位，扣分越少。
    waveJobs.sort((a,b)=>b.priority-a.priority);
  }
  const likely = [];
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
  const width = (n) => n.supFront ? 2 : 3;
  const poolIndex = new Map(pool.map((id, i) => [id, i]));
  const neighbours = [];
  const suggested = new Set();
  let li = 0, ni = 0, turn = 0;
  // 将两名己方队友的估伤都计入，避免固定冠位的高伤害掩盖第二名队友的差异。
  const strength = (n) => n.P.reduce((sum, id) => sum + (id === grandId ? 0 : Math.max(0, ownProbe.get(id))), 0);
  const ownSeeds = split ? [false, true].map((supFront) => likely
    .filter((n) => n.supFront === supFront && eligible(n)).sort((a, b) => strength(b) - strength(a))) : [];
  const seedIndex = [0, 0];
  let seedTurn = 0;

  // 先保持估伤最高的己方成员，复用已通过队的助战、礼装和操作建议。
  // 每次实际验证仍用新队的完整输入。分支定界队列继续覆盖其余组合。
  function suggestNeighbours(f, combo, plan) {
    const ordered = [...f.P].sort((a, b) => ownProbe.get(a) - ownProbe.get(b));
    for (const replace of ordered) {
      if (!f.supFront && grandQuest && replace === grandId) continue;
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
  async function discover() {
    while (!stopped && heap.size && !allFull(heap.peek().ub) && timeLeft() > 0) {
      const slot = turn++ % 8;
      if(seedPos<seeds.length && (slot%2===0 || !fronts.size)){
        const seed=seeds[seedPos++];
        const v=seed.supFront?layouts.find(x=>x.ids.includes(seed.sup))?.id:bestRoot.get(false)?.v;
        if(v==null || !locks.cells(seed.P,seed.supFront) ||
            (grandId && !seed.supFront && !seed.P.includes(grandId)))continue;
        const n={...seed,v};
        const prior=fronts.get(frontKey(n));
        if(prior){offerWave(prior,n);continue;}
        const r=await bondOf(n.P,n.supFront,v);
        if(pastCutoff())return null;
        if(r && !allFull(r.score))return {...n,...r,limits:likelyLimits,waveSeed:n};
        continue;
      }
      if (split && (slot === 0 || slot === 1 || slot === 4)) {
        const lane = focusLane ?? (seedTurn++ % (prefer ? 3 : 2) === 1 ? 1 : 0);
        const seed = ownSeeds[lane][seedIndex[lane]++];
        if (seed && !fronts.has(frontKey(seed))) {
          const r = await bondOf(seed.P, seed.supFront, seed.v);
          if (pastCutoff()) return null;
          if (r && !allFull(r.score)) return { ...seed, ...r, limits: likelyLimits };
        }
      }
      const useNeighbour = ni < neighbours.length && slot === 1;
      const useLikely = li < likely.length && (slot === 2 || (firstPassMs == null && li < 10 && slot !== 0));
      if (useNeighbour || useLikely) {
        const n = useNeighbour ? neighbours[ni++] : likely[li++];
        if (fronts.has(frontKey(n))) continue;
        const r = await bondOf(n.P, n.supFront, n.v);
        if (pastCutoff()) return null;
        if (r && !allFull(r.score)) return { ...n, ...r, limits: likelyLimits };
        continue;
      }
      const n = heap.peek();
      changed = true;
      if (!canImprove(n)) { heap.pop(); scopedPrunes++; continue; }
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

  const partyKey=(f,support)=>JSON.stringify([[...f.P].sort((a,b)=>a-b),f.supFront?support:null]);
  const sixKey=(layout,support,combo,v)=>JSON.stringify([
    layout.map(c=>c&&[c.kind,c.id,c.form,c.ces,c.ceBuilds]),support,combo.ownNp50,combo.supNp50,layouts[v].mlb]);
  function record(f, combo, tier, result, changes, item=f, actualTeam=null) {
    if (f.best <= tiers.indexOf(tier)) return;
    if (firstPassMs == null) {
      firstPassMs = Date.now() - t0;
      log(`首套通过，用时 ${firstPassMs} 毫秒，羁绊 ${objective.primary(item.score)}，培养档 ${TIER_NAMES[tier]}`);
    }
    const startTier=tiers.indexOf(tier);
    const hint=result.plan?.length?result.plan:undefined;
    f.achieved??=[];
    if(!multiple)for(let j=startTier;j<tiers.length;j++) f.achieved[j]=Math.max(f.achieved[j]??-Infinity,item.score);
    if(!multiple&&item.score===f.score)f.best=startTier;
    if(item===f && hint) {
      if (!f.hint) suggestNeighbours(f, combo, hint);
      changed = true;

      f.hint = result.plan;
      if (useFast) cache(witnesses,frontKey(f),{f,combo,tier,hintPlan:hint},64);
      // 高分前排可能早已展开。新见证也要反向传给这些前排，不能只提示将来发现的邻队。
      if (useFast) for (const other of fronts.values()) {
        if (other === f || other.v !== f.v || other.supFront !== f.supFront || !threatens(other, targetRank)) continue;
        if (other.P.filter((id) => f.P.includes(id)).length < f.P.length - 1) continue;
        const c = { ...combo, ownNp50: combo.ownNp50 && other.P.includes(grandId) };
        transfers.push({ f: other, combo: c, tier, hintPlan: result.plan, fastTrial: true });
      }
      for (const t of tiers.slice(0, startTier)) {
        downgrade.push({ f, combo, tier: t, hintPlan: result.plan });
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
      supportRole: f.supFront ? 'verifiedFront' : six?'verifiedRear':'rearEquipmentOnly',
      mysticCode: combo.mc ? { id: combo.mc.id, name: combo.mc.name, level: combo.mc.level } : null,
      ownBondCeNp50: combo.ownNp50, supportBondCeNp50: !!supportBuild?.bondCeNp50,
      lowestTier: tier, lowestTierProven: tier === TIERS[0], training: changes,
      verification: { trace:result.trace, kind: result.kind, plan: result.plan ?? [], ...(hands && {strategy:result.strategy,coveragePercent:result.coveragePercent,coverageFraction:result.coverageFraction}), note: result.note, replayVerified: true, hintHit: !!result.hintHit },
    };
    if(checkpoint&&!restoring)checkpoint.win({
      f:{P:f.P,supFront:f.supFront,v:f.v,layout:f.layout,score:f.score},item:{layout:item.layout,score:item.score},
      combo,tier,result,changes,team:battleTeam
    });
    for (const b of boards.filter((b) => b.accept(f))) for (const t of tiers.slice(startTier)) {
      const a = b.lists[t];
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
    }
  }

  // 早期交错试助战、礼装和开局充能。随后按需枚举剩余笛卡尔积。
  function* combinations(f) {
    const sups = f.supFront || concrete ? layouts[f.v].order : [null];
    const mcs = mcOrder.length ? mcOrder : [null];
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
    const order = [...new Set([tiers[0], tiers.at(-1), ...tiers])];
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
  const maxStrength = Math.max(1, ...ownSeeds.map((a) => a.length ? strength(a[0]) : 0));
  const prefQueues = [false, true].map(() => new Heap((f) =>
    f.score + 1600 * strength(f) / maxStrength - 45 * f.prefSent));
  let prefTurn = 0;
  let discovering = null, exhausted = false, tick = 0, stopped = false;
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
    if(n.waveSeed)offerWave(f,n.waveSeed);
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
    return threatens(f, topN) || boards.some((b) => tiers.some((t) =>
      b.lists[t].some((e) => e.key === frontKey(f))));
  }
  // 只有己方设定随档位而变。对每个己方羁绊礼装选项，比较完整序列化的队伍输入。
  // 输入完全相同就直接按最低档派发，保留该档的培养差额。失败仍是未决。
  function claim({ f, combo, tier, hintPlan, fastTrial = false, waveActors }) {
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
    const k = (waveActors ? 'wave:'+waveActors.join(',')+':' : fastTrial ? 'fast:' : '') + comboKey(combo);
    const mask = f.claims.get(k) ?? 0;
    // 获得新打法后，允许已快筛过的较低档再用该打法验证一次。
    const bit = 1 << (i + (hintPlan ? tiers.length : 0));
    if (mask & bit) {
      if (actual !== tier) mergedTiers++;
      return null;
    }
    f.claims.set(k, mask | bit | (1 << i));
    const input=teamFor(f.layout,f.supCell,combo,actual);
    if(exactCache.size && exactCache.get(JSON.stringify(requestOf(input.team,combo)))===false)return null;
    return { f, combo, tier: actual, hintPlan, fastTrial, waveActors, ...input };
  }

  // 先横向试不同助战、礼装、充能和档位。这里只找见证，完整组合仍由 jobs 枚举。
  function* trialJobs(f) {
    const sups = f.supFront || concrete ? layouts[f.v].order : [null];
    const mcs = mcOrder.length ? mcOrder : [null];
    const own = f.P.includes(grandId);
    const variants = [[false, false], ...(own || f.supFront ? [[own, f.supFront]] : []),
      ...(own && f.supFront ? [[false, true], [true, false]] : [])];
    const order = [...new Set([tiers[0], tiers.at(-1), ...tiers])];
    if (f.suggestion) {
      const c = f.suggestion.combo;
      yield { f, combo: { ...c, ownNp50: own && c.ownNp50 }, tier: tiers[0], fastTrial: true };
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
  function takeWave(){
    while(waveJobs.length){
      const j=claim(waveJobs.shift());
      if(j)return j;
    }
    return null;
  }
  function nextJob() {
    if(multi && ++waveTurn%5!==0){
      const j=takeWave();
      if(j)return j;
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
    return takeWave() ?? (useFast ? takeTrial(leaders, 1) || takeTrial(challengers, targetRank) : null);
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
  function launch({ f, combo, tier, team, changes, item=f, hintPlan = f.hint, fastTrial = false, waveActors }) {
    if (hintPlan) hintAttempts++;
    if (fastTrial) fastTrials++;
    verifies++;
    const finish=balance.start(false);
    // 分工只是一条建议。即使全程宝具模拟成功，也要按实际手牌独立重放才可入榜。
    if(multi && (waveActors || (!hintPlan && verifies%3!==0))){
      const req=requestOf(team,combo);
      const p=(async()=>{
        waveStats.attempts++;
        const r=await o.engine.request({...req,mode:'suggestWaves',waveActors,
          budgetSeconds:Math.max(.001,Math.min(waveActors?5:2,timeLeft()/1000))});
        if(stopProof())return;
        completedVerifies++;
        waveStats.simulations+=r.simulations??0;
        waveStats.cleared=Math.max(waveStats.cleared,r.clearedWaves??0);
        if(!r.ok){counts.error++;if(engineErrors.size<5)engineErrors.add(String(r.error));return;}
        if(r.status!=='hint' || !Array.isArray(r.plan)){counts.notFound++;return;}
        waveStats.hints++;proof.certifications++;
        await submitCheck(req,r.plan,pass=>{
          waveStats.certified++;record(f,combo,tier,pass,changes,item,team);
        });
      })().finally(finish);
      running.add(p);
      p.then(()=>{running.delete(p);notify();},fail);
      return;
    }
    const p = o.engine.request({
      mode: 'verify', options:rules, quest:battleQuest, team,
      mysticCode: combo.mc ? { id: combo.mc.id, level: combo.mc.level } : null,
      screen: true, quick: true, hintPlan, fastTrial,
      budgetSeconds: Math.min(o.verifyBudgetSec ?? (multi?4:20), Math.max(0.001, timeLeft() / 1000)),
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
          record(f,combo,tier,pass,changes,item,team);
        });
      }
      if (fastTrial) fastPasses++;
      record(f, combo, tier, r, changes,item,team);
    }).finally(finish);
    running.add(p);
    p.then(() => { running.delete(p); notify(); }, fail);
  }
  // 证明与快搜共享见证。分支只有在所有更高分补全及允许的低档都已覆盖时才关闭。
  const balance = workerBalance();
  const exactCache = new Map(), hintChecks = new Map();
  const stopProof = () => stopped || o.signal?.aborted || timeLeft() <= 0;
  let proofTurn = 0, lastAdapt = -Infinity, lastProgress = t0, lastClosure = t0;
  function cache(map,key,value,limit=4096) {
    if (map.size >= limit) map.delete(map.keys().next().value);
    map.set(key,value);
  }
  function requestOf(team,combo) {
    return {quest:battleQuest,team,options:rules,
      mysticCode:combo.mc ? {id:combo.mc.id,level:combo.mc.level} : null};
  }
  function validHands(r) {
    return r?.ok===true && r.proofModel==='hands-v1' && r.status==='pass' &&
      r.replayVerified===true && r.strategy && meetsCoverage(r,rules.coverage);
  }
  // 每次只验证所选阈值。纯宝具快搜仅提供动作建议，必须另证合法三卡和发牌覆盖。
  // 一次只占一个时间片。相同输入合并复核，保留所有等待入榜的编成。
  async function submitCheck(req,plan,accept){
    const key=JSON.stringify([req,plan]);
    if(hintChecks.has(key)){
      const pass=hintChecks.get(key);
      if(pass && !stopProof())accept(pass);
      return;
    }
    if(activeChecks.has(key)){activeChecks.get(key).accept.push(accept);return;}
    const job={key,req,plan,accept:[accept],serial:++checkSerial,slices:0};
    activeChecks.set(key,job);waveStats.checking=activeChecks.size;
    await checkSlice(job);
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
  async function checkSlice(job){
    const {key,req,plan,cursor}=job;
    const seconds=multi?Math.min(16,4*2**Math.min(2,job.slices++)):4;
    const r=await o.engine.request({...req,mode:'certifyHands',hintPlan:plan,cursor,
      budgetSeconds:Math.max(.001,Math.min(seconds*2**(job.stalls??0),timeLeft()/1000))});
    if(stopProof())return;
    waveStats.checkSlices++;waveStats.checkNodes+=Number.isSafeInteger(r.nodes)?r.nodes:0;
    if(r.status==='pending' && r.cursor!=null && advancing(job,r.cursor)){
      job.cursor=r.cursor;
      pendingChecks.push(job);
      return;
    }
    activeChecks.delete(key);waveStats.checking=activeChecks.size;
    const pass=validHands(r)?{...r,kind:'byHand',plan}:null;
    cache(hintChecks,key,pass,128);
    if(pass)for(const accept of job.accept)accept(pass);
  }
  function resumeCheck(){
    const finish=balance.start(false);
    // 首条可行解出现前优先完成最早的复核，每四次仍按队列顺序服务一次。
    let i=0;
    if(multi && firstPassMs==null && ++resumeTurn%4!==0)
      for(let j=1;j<pendingChecks.length;j++)if(pendingChecks[j].serial<pendingChecks[i].serial)i=j;
    const p=checkSlice(pendingChecks.splice(i,1)[0]).finally(finish);
    running.add(p);
    p.then(()=>{running.delete(p);notify();},fail);
  }
  let checkTurn=0,priorityTurn=0,checkSerial=0,resumeTurn=0;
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
  async function* proofInputs(f,i) {
    const variant=layouts[f.v];
    const worth=score=>usefulScore(f,i,score);
    const solve=(cells,part)=>{
      const input={...s,cells,supportMlb:variant.mlb,rearExcluded:part.excluded,rearClosed:part.closedRear};
      optCalls++;
      return bondPool ? bondPool.bond(input,restr) : bondNow(data,input,restr);
    };
    async function* projections(){
      yield f;
      if (hands || o.expandLayouts===true)
        yield* projectLayouts({f,locks,variant,inp:base.inp,solve,worth,includeRear,orderRear:relevant||rankMode==="six",stop:stopProof});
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
      for(const raw of combinations(f)){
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
    if(st.done && !st.queue.length && !Number.isFinite(st.unresolved[st.index])){
      proof.closed++;
      lastClosure=Date.now();
    }
    st.index++;
    st.gen=null;st.done=false;st.ceiling=null;st.queue.length=0;changed=true;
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
    if(!active.length)return null;
    // 轮流照顾不同榜。每八次优先最久未处理的分支，避免单一困难输入占满预算。
    const seq=++proofTurn, bs=goals(), lane=bs[seq%bs.length];
    const fair=seq%8===0;
    let best;
    for(const {f,score} of active){
      const i=f.proofState?.index??0;
      const local=lane?.accept(f) && goalTiers.some(t=>tiers.indexOf(t)>=i && score>threshold(lane,t,targetRank));
      const age=f.proofState?.last??0;
      if(!best || (fair ? age<best.age : Number(local)>Number(best.local) ||
        (local===best.local && (score>best.score || score===best.score && age<best.age))))
        best={f,local,age,score};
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
    if(state.queue.length && (state.done || (proof.priority && state.queue.length>=8) ||
        (state.queue.length>=8 ? state.turn%16!==0 : state.turn%4===0))){
      job=state.queue.shift();
    } else if(!state.done){
      const next=await state.gen.next();
      if(stopProof())return;
      state.done=next.done;
      job=next.value;
      // projectLayouts 按羁绊非增顺序生成。已越过的分数只需为排队、在途和异常输入保留。
      if(job){
        if(job.item.score>(state.ceiling??f.score))throw Error('战斗布局分数逆序，不能收紧上界');
        state.ceiling=job.item.score;
      }
    }
    if(!job){
      if(state.done && !state.queue.length)finishTier(state);
      return;
    }
    state.inFlight=job.item.score;
    const {item,combo,team,tier,changes}=job;
    if(!usefulScore(f,i,item.score))return;
    const req=requestOf(team,combo), key=JSON.stringify(req);
    if(exactCache.has(key)){
      proof.reused++;
      const pass=exactCache.get(key);
      if(pass)record(f,combo,tier,pass,changes,item,team);
      return;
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
    if(valid && r.status==='exhausted'){
      cache(exactCache,key,false);proof.exhausted++;lastClosure=Date.now();return;
    }
    if(valid && (hands ? validHands(r) : r.status==='pass' && r.replayVerified===true &&
        Array.isArray(r.plan) && r.plan.length>0 && r.plan.length===r.waves &&
        r.plan.every((w,j)=>w?.wave===j+1 && Array.isArray(w.skills) && w.nps?.length))){
      const pass=hands?{...r,kind:'byHand',plan:r.plan??[]}:r;
      cache(exactCache,key,pass,128);
      proof.passes++;
      record(f,combo,tier,pass,changes,item,team);
      return;
    }
    // 损坏的续算状态可从头重建一次。重复异常必须明确报告，不能伪装成已排除或无限重试。
    const reason=job.stalls>=3?'续算状态反复不变，无法完成证明':String(r.error??r.reason??'引擎未提供完整证明');
    if(hands && job.cursor!=null && !job.restarted && /游标|cursor/i.test(reason)){
      job.restarted=true;job.cursor=undefined;proof.restarts++;state.queue.push(job);return;
    }
    if(proof.blockers.length<12)proof.blockers.push({
      tier,score:objective.primary(item.score),team:team.map(s=>s?.svtId),mc:req.mysticCode?.id,reason,
    });
    // 未知输入只保留其自身上界。较高档允许沿用此配置，也必须保留。
    for(let j=i;j<tiers.length;j++)
      state.unresolved[j]=Math.max(state.unresolved[j]??-Infinity,item.score);
    proof.unknown++;
    if(engineErrors.size<5)engineErrors.add(String(r.error??r.reason??'引擎未提供完整证明'));
  }
  function launchProof({f,state}){
    if(!proof.active)log('开始分段验证高分候选，继续并行寻找可行方案。');
    proof.active=true;state.busy=true;
    const finish=balance.start(true);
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
    proof.exactShare=proof.priority?1:proofShare({found,filled,gap,idleMs:now-lastProgress,
      small:!heap.size && count<=100,stalled:now-lastClosure>60000 && now-lastProgress<30000});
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
    while (!o.signal?.aborted && !expired && timeLeft() > 0) {
      thresholds();
      if (o.signal?.aborted) break;
      if (progressError) throw progressError;
      if (Number.isFinite(o.checkpointMs) && Date.now() - t0 >= o.checkpointMs) report(true);
      if ((o.targetRank != null || hands) && (goalProven() || npGoal())) break;
      if(proof.enabled)adapt();
      // 只要堆顶仍可能提高榜首，就继续收紧上界，不必等战斗队列消化完。
      const tighten = heap.size && boards.some((b) => tiers.some((t) => Math.min(heap.peek().ub, b.bound) > threshold(b, t, 1)));
      // 已有足够高分前排可供证明时，避免提前展开整个组合空间。
      // 未展开部分始终留在堆中，仍然计入每个名次的上界。
      let ahead=0;
      if(proof.priority)for(const f of fronts.values()){
        const i=f.proofState?.index??0;
        const score=liveScore(f);
        if(i<tiers.length && score>=(heap.peek()?.ub??-Infinity) && usefulScore(f,i,score))ahead++;
        if(ahead>=capacity*2)break;
      }
      if (!discovering && !exhausted && ahead<capacity*2 && (proof.priority || tighten || fresh.length < capacity)) {
        discovering = discover().then((n) => {
          if (!pastCutoff() && n) register(n);
          else exhausted = true;
          discovering = null;
          notify();
        }).catch(fail);
      }
      while (running.size < capacity && timeLeft() > 0) {
        if(proof.priority && pendingChecks.length && ++priorityTurn%4===0){resumeCheck();continue;}
        const turn=proof.priority || (proof.enabled && Date.now()-t0 >= (o.proofAfterMs??0) && balance.prefer(proof.exactShare,capacity));
        const deep=turn?nextProof():null;
        if (deep) {launchProof(deep); continue;}
        if(pendingChecks.length && ++checkTurn%3!==0){resumeCheck();continue;}
        const job = nextJob();
        if (job) {if(!tryEquipment(job))launch(job);continue;}
        if(pendingChecks.length){resumeCheck();continue;}
        const fallback=nextProof();
        if (!fallback) break;
        launchProof(fallback);
      }
      if (!running.size && !discovering) {
        if (exhausted) break;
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
  }
  if (progressError) throw progressError;
  changed = true;
  thresholds();
  stopReason = o.signal?.aborted ? 'cancelled' : goalProven() ? 'proven' : npGoal() ? 'npProven' : expired || timeLeft() <= 0 ? 'budget' : hands && proof.unknown ? 'blocked' : 'exhausted';
  const finalResult = snapshot();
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
        ...rankGap(e.bond,upperScores[k],b.bound),
        ...(proof.enabled && {npUpper:npScores[k],npGap:npScores[k]-e.bond}),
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
    const searchedAll = rootsReady && (!heap.size || allFull(heap.peek().ub));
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
      source:o.source,rankMode,trainingOptions:s.training??{},checkpoint:checkpoint?{...checkpoint.stats}:null,rearCatalog:rear,trainingExpanded:!!trainer?.expanded,
      eventSkills:[...eventSkills.values()].sort((a,b)=>a.svtId-b.svtId),
      battleOptions, quest: { ...battleQuest,enemyHash:rear?.enemyHash??s.enemyHash??null,name:quest.jp,activeGrandIds, actualAppearance:!!s.actualAppearance,battleForms:s.battleForms??{}, costumes:s.costumes??[], battleOptions, proveHands:hands },
      objective: objective.info, initialUpper:Number.isFinite(global.bound) ? objective.primary(global.bound) : null, milestones:[...milestones],
      tiers: boardSnapshot(global).tiers,
      ...(split ? { preferred: ranked, frontMinusBack } : {}),
      stats: { requestTiming:timing.snapshot(), budgetMs:Number.isFinite(budgetMs)?budgetMs:null, waveSearch:{...waveStats}, ms: Date.now() - t0, fronts: fronts.size, verifies, optimizerCalls: optCalls, scopedPrunes, pool: pool.length,
        supports: supports.length, searchedAll, firstPassMs, hintAttempts, hintHits, rejectedPasses, inFlight: running.size,
        ...counts, engineErrors:[...engineErrors], completedVerifies, feedbackJobs, downgradeJobs, mergedTiers, fastTrials, fastPasses, targetRank,
        targetTier, proof:{...proof,blockers:[...proof.blockers]}, targetScope, stopReason, goalProven:goalProven(), targetProven: targetProven(global), allTargetsProven: allTargetsProven(), preferredDispatches: { ...preferredDispatches } },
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
        rankMode==='six'?'按完整编成、助战和礼装排名。':rankMode==='party'?'按参战的己方身份与前排助战分组。':'按己方前排和助战礼装分支排名。',
        '同分不保证列全。证明只适用于当前编成范围与羁绊分数。',
        six?'助战前后排都按所列配置验证。': '助战前排只确认列出的配置。助战后排只要求礼装和编成符合限制，未模拟其被动。未列出的替代助战没有据此判为不可用。',
        six?'验证实际后排，禁止换人和补位。':'后排不参与战斗。',
        '快速尝试未通过、超时和未尝试均保留为未决。',
        '培养档累积开放，可沿用较低档已验证的原配置；最低已知档不保证培养最低。',
      ],
    };
  }
}

const frontKey = (n) => (n.v ? n.v + "/" : "") + `${n.supFront ? 'F' : 'B'}:${[...n.P].sort((a, b) => a - b).join(',')}`;
const comboKey = (c) => `${c.sup}|${c.mc?.id}|${c.ownNp50}|${c.supNp50}`;
