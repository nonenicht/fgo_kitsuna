import {supportInputs} from './support.js';
// 羁绊配队优化器（SPEC 第 7 节）。纯函数，可以在 Web Worker 和 Node 测试里跑。
//
// 输入 inp：
//   base           关卡基础羁绊
//   grandQuest     是否冠位戴冠战（己方冠位从者多一个报酬提升位）
//   costLimit      cost 上限
//   mode           'team' | 'target'；target 模式下 targetId 是目标从者
//   topN           要几套方案
//   servants       { id: { id, cost, b15: 0普通|1绊15已到上限|2绊15仍可获得, forms:[{label, t:[特性]}], eventSelf, eventParty } }
//                  eventSelf 和 eventParty 是活动自身、全队加成（千分数，缺省为 0），每个形态还可另有 eventSelf
//   ceCost         { 礼装id: cost }
//   ceEff          { 礼装id: 己方装备时的效果 | null }（已按满破与否算好）
//   supEff         { 礼装id: 助战装备时的效果 | null }（午茶 ×3 已算好）
//   cells          长度 6（0–2 前排，3–5 后排）。每格：
//                    null                           留空，由程序填
//                    { kind:'own', id, form, ces:[c1, c2] }   指定己方从者；form 为形态下标或 null（自动）；
//                                                    c 为礼装 id、'auto'（程序选）或 null（不带）；c2 是冠位从者的报酬提升位
//                    { kind:'support', ces:[c1, c2] }         助战位，c 同上
//                    { kind:'npc' }                            关卡固定的 NPC 占着（不获得羁绊、不算 cost）
//                    { kind:'ownAny', ces:[c1] }              这一格放一骑程序选的己方从者，普通礼装位必须是 c1（礼装 id 或 null）
//                                                    （SPEC 第 10 节 2026-12-07）。穿的人从必须上场的和可选的从者里出，站这一格的那一排
//   maxOwn         己方从者最多几骑（关卡限制；缺省 5）
//   supportPick    未指定格子的助战从者和礼装，前后排共用
//   supportRow     助战必须在 'front' / 'back'（关卡限制；缺省不限）
//   supportSlots   助战礼装数（1，冠位战里助战是冠位从者时为 2）
//   ownAuto        程序可以给己方选的礼装 id（持有、是羁绊礼装、没有被锁定在格子里）
//   supAuto        程序可以给助战选的礼装 id
//   pool           程序可以选的己方从者 id（不含已锁定和必须上场的）
//   forced         必须上场、但没有指定格子的从者 id（冠位从者、目标从者）
//   grandId        己方冠位从者 id（冠位战）
//
// 算法概要（详见 README）：
//   1. 全队型礼装装在谁身上效果都一样，所以先枚举“礼装组合”（按效果和 cost 合并成类，按数量枚举），
//      包括助战礼装和助战站位；
//   2. 礼装组合确定后，把绊15状态、活动加成、命中的礼装都相同的从者合成一组，
//      在组之间做带上界剪枝的深度优先搜索选人；
//   3. 叶子上精确计算（含取整），站位穷举；
//   4. 用上界剪枝：上界 ≤ 当前第 N 名时不再展开。
import { Heap } from './heap.js';
import { bondOf, condMatches, formCost, FRONT_BONUS, SUPPORT_FRONT_BONUS, BOND15_BONUS, scoreOf } from './bond.js';

const SCORE_SCALE = 1e7;

export function optimize(inp, opts = {}) {
  const t0 = Date.now();
  const starts = supportInputs(inp).map(prepare);
  if (starts.every(p=>p.error)) return { results: [], error: starts[0].error, stats: { ms: Date.now() - t0 } };
  const top = new TopN(inp.topN ?? 5);
  const stats = { ceConfigs: 0, leaves: 0, prunedCe: 0 };
  const deadline = opts.timeLimitMs ? t0 + opts.timeLimitMs : Infinity;
  let timedOut = false;

  // 一骑在同一分支只出现一次。不同费用的形态共用排行榜、剪枝阈值和总时限。
  function visit(ctx, depth) {
    if (timedOut) return;
    if (depth < ctx.costChoices.length) {
      const [id, versions] = ctx.costChoices[depth];
      for (const version of versions) visit({ ...ctx, svt: { ...ctx.svt, [id]: version } }, depth+1);
      return;
    }
    prepareAtoms(ctx);
    for (const sup of ctx.supportOptions) {
      enumerateSupport(ctx, sup, (supPick) => {
        if (timedOut) return;
        const base = baseState(ctx, sup, supPick);
        if (!base) return;
        searchOwnCEs(ctx, base, 0, top, stats);
        if (Date.now() > deadline) timedOut = true;
      });
    }
  }
  for(const p of starts)if(!p.error)visit(p,0);
  const results = top.list().map((r) => materialize(r.ctx, r.ctx.inp, r));
  return { results, stats: { ...stats, ms: Date.now() - t0, timedOut } };
}

// 对照榜只关心各名次的分数，不需要为一千套编成逐一展开可替换列表。
// 每个待查分支都有一个可靠上界。只有不低于所有待查上界的分数，才可对外显示。
// 同分取第一名次，未处理的并列不会改变这个名次。
export function rankBondScores(inp, {timeLimitMs=10000, onFirst, onProgress, now=()=>performance.now()}={}) {
  const begin=now(), starts=supportInputs(inp).map(prepare);
  if (starts.every(p=>p.error)) return {scores:[],error:starts[0].error};
  const n=Math.max(1,Math.min(1000,Math.trunc(inp.topN)||1000));
  const top=new TopN(n,!inp.showExamples);
  const queue=new Heap(node=>node.ub);
  const stats={ceConfigs:0, leaves:0, prunedCe:0};
  function enqueue(root,st,picks,i,cost,largest,parentUB) {
    const {P,ctx}=root;
    const budget=P.inp.costLimit-ctx.fixedCost-cost+(ctx.rewardFree?largest:0);
    if (budget<0) return;
    const ub=Math.min(parentUB,upperBound(P,st,ctx,i,ctx.maxCE-picks.length,budget));
    if (ub<=top.threshold()) return;
    queue.push({root,picks,i,cost,largest,ub});
  }
  // 所有助战位置和不同费用的形态先入队，再开始认定名次。
  function visit(ctx,depth) {
    if (depth<ctx.costChoices.length) {
      const [id,versions]=ctx.costChoices[depth];
      for (const v of versions) visit({...ctx,svt:{...ctx.svt,[id]:v}},depth+1);
      return;
    }
    prepareAtoms(ctx);
    for (const sup of ctx.supportOptions) enumerateSupport(ctx,sup,supPick=>{
      const st=baseState(ctx,sup,supPick);
      const search=ceSearchContext(ctx,st);
      if (search) enqueue({P:ctx,sup,supPick,ctx:search},st,[],0,0,0,Infinity);
    });
  }
  for(const p of starts)if(!p.error)visit(p,0);
  let firstMs=null, nextReport=0, sent=0;
  while (queue.size) {
    const ub=queue.peek().ub;
    if (firstMs==null && top.items.length && top.items[0].score>=ub) {
      firstMs=now()-begin;
      onFirst?.(top.items[0].score);
      nextReport=firstMs+250;
      sent=1;
    }
    if (ub<=top.threshold()) break;
    const elapsed=now()-begin;
    if (elapsed>=timeLimitMs) break;
    // 若某个大分支恰好遇到外层时限，界面至少保留最近一次已确认的前缀。
    if (onProgress && firstMs!=null && elapsed>=nextReport) {
      nextReport=elapsed+250;
      const confirmed=top.items.filter(x=>x.score>=ub);
      if (confirmed.length>sent) {
        sent=confirmed.length;
        onProgress(confirmed.map(x=>x.score));
      }
    }
    const {root,picks,i,cost,largest}=queue.pop();
    const {P:ctxP,ctx,sup,supPick}=root, classes=ctxP.ownClasses;
    const st=baseState(ctxP,sup,supPick);
    for (const j of picks) addEff(st.acc,classes[j].eff);
    if (i===classes.length || picks.length===ctx.maxCE) {
      stats.ceConfigs++;
      const counts=new Array(classes.length).fill(0);
      for (const j of picks) counts[j]++;
      searchTeam(ctxP,st,ctx,counts,picks.length,cost,cost-(ctx.rewardFree?largest:0),top,stats);
      continue;
    }
    const c=classes[i], max=Math.min(c.ids.length,ctx.maxCE-picks.length);
    enqueue(root,st,picks,i+1,cost,largest,ub);
    for (let k=1;k<=max;k++) {
      addEff(st.acc,c.eff);
      enqueue(root,st,picks.concat(new Array(k).fill(i)),i+1,cost+k*c.cost,Math.max(largest,c.cost),ub);
    }
  }
  const pending=queue.peek()?.ub??-Infinity;
  const scores=top.items.filter(x=>x.score>=pending).map(x=>x.score);
  const ms=now()-begin;
  const examples=inp.showExamples?top.items.slice(0,Math.min(scores.length,inp.showExamples)).map(x=>materialize(x.data.ctx,x.data.ctx.inp,x.data)):null;
  return {scores,...(examples?{examples}:{}),stats:{...stats,ms,firstMs:firstMs??(scores.length?ms:null),
    timedOut:queue.size>0&&scores.length<n}};
}

// ---------------------------------------------------------------- 预处理

function prepare(inp) {
  const P = { inp, conds: [], condIndex: new Map(), remainingCE: [] };
  const condIdx = (cond) => {
    if (!cond) return -1;
    const k = JSON.stringify(cond);
    if (!P.condIndex.has(k)) { P.condIndex.set(k, P.conds.length); P.conds.push(cond); }
    return P.condIndex.get(k);
  };
  // 礼装效果标准化：{kind, v, to, ci}
  const norm = (e) => (e && e.v > 0 ? { kind: e.kind, v: e.v, to: e.to, ci: condIdx(e.cond) } : null);
  P.ownEff = {}; P.supEff = {};
  for (const [id, e] of Object.entries(inp.ceEff ?? {})) P.ownEff[id] = norm(e);
  for (const [id, e] of Object.entries(inp.supEff ?? {})) P.supEff[id] = norm(e);

  P.supPinnedEffects = {};
  for (const [k, e] of Object.entries(inp.supPinnedEffects ?? {})) P.supPinnedEffects[k] = norm(e);

  // 从者：每个形态命中哪些条件（位掩码，条件数不超过 30）
  const formMask = (traits) => {
    const s = new Set(traits); let m = 0;
    P.conds.forEach((c, i) => { if (condMatches(c, s)) m |= 1 << i; });
    return m;
  };
  // 先把所有条件登记完，再算掩码
  P.svt = {};
  P.costChoices = [];
  const svIds = new Set([...(inp.pool ?? []), ...(inp.forced ?? [])]);
  inp.cells.forEach((c) => { if (c?.kind === 'own') svIds.add(c.id); });
  if (P.conds.length > 30) return { error: '条件种类过多' };
  for (const id of svIds) {
    const sv = inp.servants[id];
    if (!sv) return { error: `未知从者 ${id}` };
    const cellForm = inp.cells.find((c) => c?.kind === 'own' && c.id === id)?.form;
    const forms = sv.forms.map((f, i) => ({ i, cost: formCost(sv,i), mask: formMask(f.t), eventSelf: (sv.eventSelf ?? 0) + (f.eventSelf ?? 0) }))
      .filter((f) => cellForm == null || f.i === cellForm);
    if (!forms.length) return { error: '从者形态不可用 ' + id };
    const member = { id, cost: forms[0].cost, b15: sv.b15, forms, eventParty: sv.eventParty ?? 0 };
    P.svt[id] = member;
    if (forms.length > 1 && forms.some(f => f.cost !== member.cost)) {
      const costs = [...new Set(forms.map(f => f.cost))].sort((a,b) => a-b);
      // 同命中、同加成的高费形态没有独立收益。保留原始下标，避免与实际出战配置错位。
      const versions = costs.map(cost => ({ ...member, cost, forms: forms.filter(f => f.cost === cost) }))
        .filter(v => v.forms.some(f => !forms.some(g => g.cost < v.cost && g.mask === f.mask && g.eventSelf === f.eventSelf)));
      if (versions.length === 1) P.svt[id] = versions[0];
      else P.costChoices.push([id, versions]);
    }
  }
  P.allSvt = P.svt;

  // 格子
  P.locked = [];
  P.any = []; // 程序选从者、礼装指定的格子：{ cell, row, ce }
  P.supportCell = null;
  let freeFront = 0, freeBack = 0;
  inp.cells.forEach((c, i) => {
    const row = i < 3 ? 'front' : 'back';
    if (!c) { if (row === 'front') freeFront++; else freeBack++; return; }
    if (c.kind === 'npc') return;
    if (c.kind === 'support') { P.supportCell = { row, id: c.id, ces: c.ces ?? [] }; return; }
    if (c.kind === 'ownAny') { P.any.push({ cell: i, row, ce: c.ces?.[0] ?? null }); return; }
    P.locked.push({ id: c.id, cell: i, row, ces: c.ces ?? ['auto', 'auto'] });
  });
  P.anyFront = P.any.filter((a) => a.row === 'front').length;
  if (inp.cells.filter((c) => c?.kind === 'support').length > 1) return { error: '只能有 1 个助战' };
  P.forced = (inp.forced ?? []).filter((id) => !P.locked.some((l) => l.id === id));
  P.isGrandQuest = !!inp.grandQuest;
  P.grandId = inp.grandId ?? null;

  // 助战站位选项
  P.supportOptions = [];
  if (P.supportCell) P.supportOptions.push({ row: P.supportCell.row, ff: freeFront, fb: freeBack });
  else {
    if (freeFront > 0) P.supportOptions.push({ row: 'front', ff: freeFront - 1, fb: freeBack });
    if (freeBack > 0) P.supportOptions.push({ row: 'back', ff: freeFront, fb: freeBack - 1 });
  }
  if (inp.supportRow) P.supportOptions = P.supportOptions.filter((o) => o.row === inp.supportRow);
  if (!P.supportOptions.length) return { error: inp.supportRow ? `助战必须在${inp.supportRow === 'front' ? '前' : '后'}排，但那里没有空位` : '没有空位放助战' };
  if (P.locked.length + P.any.length > (inp.maxOwn ?? 5)) return { error: `这个关卡己方从者最多 ${inp.maxOwn ?? 5} 骑` };
  if (P.any.some((a) => a.ce === 'auto')) return { error: '程序选从者的格子要指定礼装' };

  // 锁定的礼装（己方）
  P.lockedOwnCE = [];   // [{id, eff, wearer, cost(若在普通位)}]
  let lockedCost = 0;
  for (const l of P.locked) {
    const [c1, c2] = l.ces;
    const isGrandHere = P.isGrandQuest && l.id === P.grandId;
    if (c1 != null && c1 !== 'auto') { lockedCost += inp.ceCost[c1] ?? 0; P.lockedOwnCE.push({ id: c1, eff: P.ownEff[c1], wearer: l.id }); }
    if (isGrandHere && c2 != null && c2 !== 'auto') P.lockedOwnCE.push({ id: c2, eff: P.ownEff[c2], wearer: l.id });
    l.slot1 = c1 === 'auto';
    l.slot2 = isGrandHere && c2 === 'auto';
  }
  // 程序选从者的格子：礼装的全队效果和 cost 一定在；“只给自己”的效果算给穿的人（在叶子上）
  for (const a of P.any) {
    if (a.ce == null) continue;
    lockedCost += inp.ceCost[a.ce] ?? 0;
    P.lockedOwnCE.push({ id: a.ce, eff: P.ownEff[a.ce], wearer: null, any: a });
  }
  if (P.any.length) {
    const ids = P.lockedOwnCE.map((x) => String(x.id));
    if (new Set(ids).size !== ids.length) return { error: '同一张礼装不能锁在两格' };
  }
  P.lockedCost = lockedCost;

  // 己方可自动选择的礼装：按（cost, 效果）合并成类
  const lockedIds = new Set(P.lockedOwnCE.map((x) => String(x.id)));
  const ownClasses = new Map();
  for (const id of inp.ownAuto ?? []) {
    if (lockedIds.has(String(id))) continue;
    const e = P.ownEff[id];
    if (!e) continue;
    const key = [inp.ceCost[id], e.kind, e.v, e.to, e.ci].join('|');
    if (!ownClasses.has(key)) ownClasses.set(key, { key, cost: inp.ceCost[id], eff: e, ids: [] });
    ownClasses.get(key).ids.push(id);
  }
  // 排序：先试“可能最有用”的类，尽早得到好的下界
  P.ownClasses = [...ownClasses.values()].sort((a, b) => classPriority(b) - classPriority(a));

  // 助战礼装
  const supSlots = inp.supportSlots ?? 1;
  P.supFixed = []; let supAutoSlots = 0;
  const supCes = P.supportCell?.ces ?? inp.supportPick?.ces ?? [];
  for (let k = 0; k < supSlots; k++) {
    // 只有缺省才自动选。显式 null 要保留为空位。
    const c = supCes[k] === undefined ? 'auto' : supCes[k];
    if (c === 'auto') supAutoSlots++;
    else if (c != null) P.supFixed.push({ id: c, eff: k in P.supPinnedEffects ? P.supPinnedEffects[k] : P.supEff[c] });
  }
  P.supAutoSlots = supAutoSlots;
  // 助战礼装是好友的：可以和己方礼装相同；冠位助战的两张也可以是同一张礼装
  const supClasses = new Map();
  for (const id of inp.supAuto ?? []) {
    const e = P.supEff[id];
    if (!e || e.to === 'self') continue; // 助战本人不获得羁绊，只对自己生效的没有用
    const key = [e.kind, e.v, e.ci].join('|');
    if (!supClasses.has(key)) supClasses.set(key, { key, eff: e, ids: [] });
    supClasses.get(key).ids.push(id);
  }
  P.supClasses = [...supClasses.values()].sort((a, b) => classPriority(b) - classPriority(a));

  P.allPool = [...(inp.pool ?? [])].filter((id) => !P.locked.some((l) => l.id === id) && !P.forced.includes(id));
  P.maxTeam = Math.min(5, inp.maxOwn ?? 5);
  return P;
}

function prepareAtoms(P) {
  P.lockedSvtCost = P.locked.reduce((s, l) => s + P.svt[l.id].cost, 0);
  P.forcedCost = P.forced.reduce((s, id) => s + P.svt[id].cost, 0);
  // 可选从者按（cost, 绊15状态, 活动自身和全队加成, 形态掩码集合）合成原子组
  const atoms = new Map();
  for (const id of P.allPool) {
    const s = P.svt[id];
    const eligible=P.inp.priorityFront?.has(id);
    const key = (eligible==null?"":Number(eligible)+"|") + [s.cost, s.b15, s.eventParty, s.forms.map((f) => f.mask + ':' + f.eventSelf).sort().join(',')].join('|');
    if (!atoms.has(key)) atoms.set(key, {eligible,cost: s.cost, b15: s.b15, eventParty: s.eventParty, forms: s.forms, ids: [] });
    atoms.get(key).ids.push(id);
  }
  P.atoms = reduceAtoms([...atoms.values()], 5);
}

// 去掉被严格支配的从者：如果至少有 k 骑从者（cost 不更高、每个形态命中的条件都能被覆盖、绊15状态不更差）
// 支配某骑，那么用到它的方案总能换成一骑没用上的支配者而不变差，所以它不必参与搜索。
// 同一原子组里也只保留 k 骑参与搜索（等价的其余从者在输出时作为“可替换”列出）。
function reduceAtoms(atoms, k) {
  const covers = (A, B) => B.forms.every((b) => A.forms.some((a) =>
    (a.mask & b.mask) === b.mask && a.eventSelf >= b.eventSelf));
  const statusOk = (A, B) => A.b15 === B.b15 || (A.b15 === 2 && B.b15 === 0);
  const dominates = (A, B) => {
    if ((B.eligible&&!A.eligible)||A === B || !statusOk(A, B) || A.cost > B.cost) return false;
    // 自身和全队加成不能互相抵消。即使已封顶，全队加成也必须保留。
    if (A.eventParty < B.eventParty) return false;
    // 封顶从者都提供梦火加成。同 Cost 的不同组若互相支配，可能被同时删光。
    if (B.b15 === 1) return A.cost < B.cost;
    if (!covers(A, B)) return false;
    // 排除完全相同（不同原子不会完全相同，这里保险）
    return !(A.cost === B.cost && A.b15 === B.b15 && covers(B, A));
  };
  const out = [];
  for (const B of atoms) {
    let n = 0;
    for (const A of atoms) { if (dominates(A, B)) { n += Math.min(A.ids.length, k); if (n >= k) break; } }
    if (n < k) out.push({ ...B, ids: B.ids.slice(0, k) });
  }
  return out;
}

function classPriority(c) {
  const e = c.eff;
  const w = e.kind === 'flat' ? e.v * 0.4 : e.v; // 固定 +50 约等于 1.5% 左右
  return (e.ci < 0 ? w * 1.5 : w) / Math.max(1, c.cost ?? 1) * 10 + w;
}

// ---------------------------------------------------------------- 助战礼装

function enumerateSupport(P, sup, cb) {
  const k = P.supAutoSlots;
  const cls = P.supClasses;
  const pick = [];
  const rec = (i, left) => {
    if (left === 0 || i === cls.length) { cb({ sup, classes: pick.slice() }); return; }
    const maxC = left; // 同一类可以重复取（两张同样的礼装）
    for (let c = maxC; c >= 0; c--) {
      if (c) pick.push([i, c]);
      rec(i + 1, left - c);
      if (c) pick.pop();
    }
  };
  if (k === 0 || cls.length === 0) cb({ sup, classes: [] });
  else rec(0, k);
}

// ---------------------------------------------------------------- 状态

// 效果累加器：按条件下标累计百分比和固定值
function emptyAcc(nConds) {
  return { u: 0, uf: 0, c: new Float64Array(nConds), cf: new Float64Array(nConds), selfFlat: [] };
}
function addEff(acc, e, n = 1) {
  if (!e) return;
  if (e.to === 'self') { for (let i = 0; i < n; i++) acc.selfFlat.push(e); return; }
  if (e.ci < 0) { if (e.kind === 'pct') acc.u += e.v * n; else acc.uf += e.v * n; }
  else { if (e.kind === 'pct') acc.c[e.ci] += e.v * n; else acc.cf[e.ci] += e.v * n; }
}
function removeEff(acc, e, n = 1) {
  if (!e) return;
  if (e.to === 'self') { for (let i = 0; i < n; i++) acc.selfFlat.splice(acc.selfFlat.lastIndexOf(e), 1); return; }
  if (e.ci < 0) { if (e.kind === 'pct') acc.u -= e.v * n; else acc.uf -= e.v * n; }
  else { if (e.kind === 'pct') acc.c[e.ci] -= e.v * n; else acc.cf[e.ci] -= e.v * n; }
}
// 某个形态掩码下的（百分比, 固定值）
function pctFlatFor(acc, mask) {
  let p = acc.u, f = acc.uf;
  // 形态掩码只包含已登记的条件，按原来的低位到高位累加。
  while (mask) {
    const i = 31 - Math.clz32(mask & -mask);
    p += acc.c[i]; f += acc.cf[i];
    mask &= mask - 1;
  }
  return [p, f];
}

function baseState(P, sup, supPick) {
  const nC = P.conds.length;
  const acc = emptyAcc(nC);
  for (const x of P.lockedOwnCE) {
    if (!x.eff) continue;
    if (x.eff.to === 'self') continue; // 锁定在某骑身上的“只给自己”礼装，在叶子上单独算
    addEff(acc, x.eff);
  }
  for (const x of P.supFixed) if (x.eff && x.eff.to !== 'self') addEff(acc, x.eff);
  for (const [ci, c] of supPick.classes) addEff(acc, P.supClasses[ci].eff, c);
  return { sup, supPick, acc };
}

// ---------------------------------------------------------------- 己方礼装枚举

function ceSearchContext(P, st) {
  const lockedSlots1 = P.locked.filter((l) => l.slot1).length;
  // 程序选从者的格子（W 个）也要由必须上场的或选出来的从者站：多出 W 个格子，但这些人的普通礼装位已经用掉
  const W = P.any.length;
  const maxPicks = Math.min(P.maxTeam - P.locked.length - P.forced.length, st.sup.ff + st.sup.fb + W - P.forced.length);
  if (maxPicks < 0) return;
  if (P.forced.length + maxPicks < W) return;
  const hasGrandInTeam = P.isGrandQuest && P.grandId != null && (P.locked.some((l) => l.id === P.grandId) || P.forced.includes(P.grandId));
  const rewardFree = hasGrandInTeam && (P.forced.includes(P.grandId) || P.locked.find((l) => l.id === P.grandId)?.slot2);
  const maxNormalSlots = lockedSlots1 + P.forced.length + maxPicks - W;
  const maxCE = maxNormalSlots + (rewardFree ? 1 : 0);
  const fixedCost = P.lockedSvtCost + P.forcedCost + P.lockedCost;
  if (fixedCost > P.inp.costLimit) return;
  return { maxCE, rewardFree, maxPicks, fixedCost, lockedSlots1, W };
}

function searchOwnCEs(P, st, startIdx, top, stats) {
  const ctx = ceSearchContext(P,st);
  if (!ctx) return;
  const { maxCE, rewardFree, fixedCost }=ctx;
  const cls = P.ownClasses;

  const counts = new Array(cls.length).fill(0);
  const rec = (i, nCE, costSum, maxCost) => {
    // 上界剪枝
    if (top.full()) {
      // 选人可用 cost 的乐观值：已选礼装里最贵的一张可以放报酬位
      const budget = P.inp.costLimit - fixedCost - (costSum - (rewardFree && nCE > 0 ? maxCost : 0));
      const ub = upperBound(P, st, ctx, i, maxCE - nCE, budget);
      if (ub <= top.threshold()) { stats.prunedCe++; return; }
    }
    if (i === cls.length) {
      stats.ceConfigs++;
      // 乐观估计：报酬提升位放最贵的那张（不算 cost）；叶子上再精确决定报酬位放什么
      const optCost = costSum - (rewardFree && nCE > 0 ? maxCost : 0);
      if (fixedCost + optCost > P.inp.costLimit) return;
      searchTeam(P, st, ctx, counts, nCE, costSum, optCost, top, stats);
      return;
    }
    const c = cls[i];
    const maxC = Math.min(c.ids.length, maxCE - nCE);
    for (let k = maxC; k >= 0; k--) {
      const add = k * c.cost;
      // cost 粗检：至少有一张可以放报酬位
      const mc = k > 0 ? Math.max(maxCost, c.cost) : maxCost;
      const eff = costSum + add - (rewardFree && nCE + k > 0 ? mc : 0);
      if (fixedCost + eff > P.inp.costLimit) continue;
      counts[i] = k;
      if (k) addEff(st.acc, c.eff, k);
      rec(i + 1, nCE + k, costSum + add, mc);
      if (k) removeEff(st.acc, c.eff, k);
      counts[i] = 0;
    }
  };
  rec(startIdx, 0, 0, 0);
}

// 上界：剩下的 r 张礼装每张都按“对这骑最有利的剩余类别”计算，且不考虑 cost，选最好的若干骑。
function upperBound(P, st, ctx, i, r, budget) {
  const cls = P.ownClasses;
  // 每个条件掩码下，剩余类别里最好的 r 张百分比 / 固定值（粗略：把固定值折算成对应的上界）
  // 剩余礼装的上界只取决于起始类别、剩余格数和形态掩码。同一次求解的各分支可共用。
  const bySlots = P.remainingCE[i] ??= [];
  const memo = bySlots[r] ??= new Map();
  const bestRem = (mask) => {
    if (memo.has(mask)) return memo.get(mask);
    const pcts = [], flats = [];
    for (let j = i; j < cls.length; j++) {
      const e = cls[j].eff;
      if (e.ci >= 0 && !(mask & (1 << e.ci))) continue;
      for (let k = 0; k < Math.min(cls[j].ids.length, r); k++) (e.kind === 'pct' ? pcts : flats).push(e.v);
    }
    pcts.sort((a, b) => b - a); flats.sort((a, b) => b - a);
    // 每张礼装要么给百分比要么给固定值；两者都取前 r 名之和是一个合法上界
    let p = 0, f = 0;
    for (let k = 0; k < r && k < pcts.length; k++) p += pcts[k];
    for (let k = 0; k < r && k < flats.length; k++) f += flats[k];
    const res = [p, f];
    memo.set(mask, res);
    return res;
  };
  const ub1 = teamUpperBound(P, st, ctx, (mask) => {
    const [p0, f0] = pctFlatFor(st.acc, mask);
    const [p1, f1] = r > 0 ? bestRem(mask) : [0, 0];
    return [p0 + p1, f0 + f1];
  }, budget);
  if (r === 0 || budget === Infinity || P.inp.mode === 'target') return ub1;
  // 第二个上界：剩下的礼装也按 cost 计入拉格朗日松弛。
  // 一张礼装最多给每骑加 s×v/1000（s 是位置加成后的基础羁绊，不超过 ⌊基础×1.24⌋），取整最多多 1。
  const perLam = new Array(LAMBDAS.length);
  teamUpperBound(P, st, ctx, (mask) => pctFlatFor(st.acc, mask), budget, perLam);
  const T = P.locked.length + P.forced.length + ctx.maxPicks;
  const sMax = Math.floor((P.inp.base * (1000 + FRONT_BONUS + SUPPORT_FRONT_BONUS)) / 1000);
  const gs = [], cs = [];
  let maxC = 0;
  for (let j = i; j < cls.length; j++) {
    const e = cls[j].eff;
    const g = e.to === 'self' ? e.v : e.kind === 'pct' ? Math.ceil((sMax * e.v * T) / 1000) : e.v * T;
    for (let k = 0; k < cls[j].ids.length && k < r; k++) { gs.push(g); cs.push(cls[j].cost); }
    if (cls[j].cost > maxC) maxC = cls[j].cost;
  }
  let ub2 = Infinity;
  LAMBDAS.forEach((lam, li) => {
    const v = perLam[li] + topKSum(gs, cs, lam, r) + (ctx.rewardFree ? lam * maxC : 0) + T;
    if (v < ub2) ub2 = v;
  });
  return Math.min(ub1, ub2);
}

// 上界的共同部分：每骑按“后排”算，再加上前排格数那么多个最大的“前排增量”。
// 羁绊对百分比单调不减，所以用乐观的百分比算出来的一定不小于真实值。
//   p 已含活动自身加成。全队加成按确定成员和剩余名额单独计算。
//   lockedList: 已锁定站位的成员 [{p,f,row,id,b15,eventParty}]
//   freeList:   一定上场、站位由程序定的成员 [{p,f,id,b15,eventParty}]
//   remList:    还能选的候选 [{p,f,b15,eventParty,count,cost}]，最多再选 left 骑
//   budget:     选人还能用的 cost；用拉格朗日松弛把 cost 约束也算进上界：
//               对任意 λ ≥ 0，Σ价值 ≤ λ·budget + Σ(前 left 个) max(0, 价值 − λ·cost)
const LAMBDAS = [0, 40, 80, 150, 250, 400, 700, 1200];
function boundScore(P, st, selfMax, lockedList, freeList, remList, left, budget = Infinity, perLamOut = null) {
  const inp = P.inp;
  const B = inp.base;
  const supPos = st.sup.row === 'front' ? SUPPORT_FRONT_BONUS : 0;
  const ff = st.sup.ff + (P.anyFront ?? 0);
  const isT = (id) => inp.mode === 'target' && id != null && id === inp.targetId;
  const lams = budget === Infinity ? [0] : LAMBDAS;
  const known = partyBonus(lockedList) + partyBonus(freeList);
  let nB = 0;
  const party15 = [], partyOther = [];
  for (const g of remList) {
    if (g.cost > budget) continue;
    if (g.b15 > 0) nB += g.count;
    if (!g.eventParty) continue;
    const rates = g.b15 > 0 ? party15 : partyOther;
    for (let k = 0; k < g.count && k < left; k++) rates.push(g.eventParty);
  }
  // 全队模式把候选提供的全队加成折算为该候选的额外价值，选人时一起计入费用约束。
  // Σ位置取整后的基础值不超过 partyBase。全部新增倍率合并计，第二次取整每骑至多多 1 点。
  const weightParty = inp.mode !== 'target' && party15.length + partyOther.length > 0;
  const teamSize = lockedList.length + freeList.length + left;
  let partyBase = 0;
  if (weightParty) {
    const front = lockedList.filter(x => x.row === 'front').length + Math.min(ff, freeList.length + left);
    partyBase = front * bondOf(B, FRONT_BONUS + supPos, 0, 0) + (teamSize - front) * bondOf(B, supPos, 0, 0);
  }
  // 指定目标时分别取两类候选中全队加成最高的几骑，允许他们与个人收益最高的人不同。
  const topParty = (rates, n) => {
    let sum = 0;
    for (let k = 0; k < n && k < rates.length; k++) sum += rates[k];
    return sum;
  };
  if (!weightParty && party15.length > 1) party15.sort((a, b) => b - a);
  if (!weightParty && partyOther.length > 1) partyOther.sort((a, b) => b - a);
  let best = -Infinity;
  if (perLamOut) for (let i = 0; i < lams.length; i++) perLamOut[i] = -Infinity;
  // 按“再加几骑绊15”分情况取最大：每种情况下 +25% 的数量是确定的，上界紧很多
  for (let mAdd = 0; mAdd <= Math.min(left, nB); mAdd++) {
    const extra = known + BOND15_BONUS * mAdd + (weightParty ? 0 : topParty(party15, mAdd) + topParty(partyOther, left - mAdd));
    const val = (p, f, front) => bondOf(B, (front ? FRONT_BONUS : 0) + supPos, p + extra, f + selfMax);
    let tgt = 0, oth = weightParty ? teamSize : 0;
    const gains = [];
    for (const x of lockedList) {
      if (x.b15 === 1) continue;
      const v = val(x.p, x.f, x.row === 'front');
      if (isT(x.id)) tgt += v; else oth += v;
    }
    for (const x of freeList) {
      if (x.b15 === 1) continue;
      const bv = val(x.p, x.f, false), fv = ff > 0 ? val(x.p, x.f, true) : bv;
      if (isT(x.id)) tgt += ff > 0 ? fv : bv;
      else { oth += bv; if (ff > 0) gains.push(fv - bv); }
    }
    const nLeft = left - mAdd;
    const nv = [], nc = [], bv15 = [], bc15 = [];
    for (const g of remList) {
      if (g.cost > budget) continue;
      const partyGain = partyBase && g.eventParty ? Math.ceil(partyBase * g.eventParty / 1000) : 0;
      if (g.b15 > 0) {
        const earn = g.b15 === 2;
        const bv = earn ? val(g.p, g.f, false) : 0;
        const gain = earn && ff > 0 ? val(g.p, g.f, true) - bv : 0;
        for (let k = 0; k < g.count && k < mAdd; k++) { bv15.push(bv + partyGain); bc15.push(g.cost); if (earn && ff > 0) gains.push(gain); }
      } else if (nLeft > 0) {
        const bv = val(g.p, g.f, false), gain = ff > 0 ? val(g.p, g.f, true) - bv : 0;
        for (let k = 0; k < g.count && k < nLeft; k++) { nv.push(bv + partyGain); nc.push(g.cost); if (ff > 0) gains.push(gain); }
      }
    }
    const gainSum = frontGainSum(gains,ff);
    let remBest = Infinity;
    lams.forEach((lam, li) => {
      const v = topKSum(nv, nc, lam, nLeft) + exactKSum(bv15, bc15, lam, mAdd) + (lam ? lam * budget : 0);
      if (v < remBest) remBest = v;
      if (perLamOut) {
        const o = oth + gainSum + v;
        const sc = inp.mode === 'target' ? tgt * SCORE_SCALE + o : tgt + o;
        if (sc > perLamOut[li]) perLamOut[li] = sc;
      }
    });
    oth += remBest + gainSum;
    const score = inp.mode === 'target' ? tgt * SCORE_SCALE + oth : tgt + oth;
    if (score > best) best = score;
  }
  return best;
}

// 前排最多三格。和全部排序后取前 k 项相同，包括并列、少于 k 项及负值。
function frontGainSum(values, k) {
  if (!k || !values.length) return 0;
  let a=-Infinity,b=-Infinity,c=-Infinity;
  for (let i=0;i<values.length;i++) {
    const x=values[i];
    if (x>a) { c=b; b=a; a=x; }
    else if (x>b) { c=b; b=x; }
    else if (x>c) c=x;
  }
  if (k===1 || values.length===1) return a;
  if (k===2 || values.length===2) return a+b;
  return a+b+c;
}

// 所有己方成员都提供全队加成，包括已封顶者。
function partyBonus(members) {
  let sum = 0;
  for (const m of members) sum += m.eventParty + (m.b15 > 0 ? BOND15_BONUS : 0);
  return sum;
}

// 恰好取 k 个：Σ 前 k 个 (v − λ·cost)（可以是负数）
// 固定前排以后常常只余一、二个空位。exact 不可丢负值，非 exact 用 0 填充。
function bestTwo(vs, cs, lam, k, exact) {
  let a = exact ? -Infinity : 0, b = a;
  for (let i = 0; i < vs.length; i++) {
    const x = vs[i] - lam * cs[i];
    if (x > a) { b = a; a = x; }
    else if (x > b) b = x;
  }
  if (vs.length === 0) return 0;
  return k === 1 || vs.length === 1 ? a : a + b;
}
function exactKSum(vs, cs, lam, k) {
  if (k <= 0) return 0;
  if (k === 1 || k === 2) return bestTwo(vs, cs, lam, k, true);
  const xs = vs.map((v, i) => v - lam * cs[i]).sort((x, y) => y - x);
  let s = 0; for (let i = 0; i < k && i < xs.length; i++) s += xs[i];
  return s;
}

// Σ 前 k 个 max(0, v − λ·cost)
function topKSum(vs, cs, lam, k) {
  if (k <= 0) return 0;
  if (k === 1 || k === 2) return bestTwo(vs, cs, lam, k, false);
  const best = new Array(k).fill(0);
  for (let i = 0; i < vs.length; i++) {
    const x = vs[i] - lam * cs[i];
    if (x <= best[k - 1]) continue;
    let j = k - 1;
    while (j > 0 && best[j - 1] < x) { best[j] = best[j - 1]; j--; }
    best[j] = x;
  }
  let s = 0; for (const x of best) s += x;
  return s;
}

function selfFlatMaxOf(P, st) {
  return st.acc.selfFlat.reduce((s, e) => s + e.v, 0) + P.lockedOwnCE.filter((x) => x.eff?.to === 'self').reduce((s, x) => s + x.eff.v, 0);
}

// 不考虑 cost 的选人上界（礼装枚举阶段用）
function teamUpperBound(P, st, ctx, pf, budget, perLamOut = null) {
  const best = (s, row, count) => {
    let bp = 0, bf = 0;
    for (const form of s.forms) {
      const [p, f] = pf(form.mask);
      bp = Math.max(bp, p + form.eventSelf);
      bf = Math.max(bf, f);
    }
    return { p: bp, f: bf, b15: s.b15, eventParty: s.eventParty, id: s.id, row, count, cost: s.cost };
  };
  const lockedList = P.locked.map((l) => best(P.svt[l.id], l.row));
  const freeList = P.forced.map((id) => best(P.svt[id]));
  const remList = P.atoms.map((a) => best(a, null, a.ids.length));
  return boundScore(P, st, selfFlatMaxOf(P, st), lockedList, freeList, remList, ctx.maxPicks, budget, perLamOut);
}

// ---------------------------------------------------------------- 选人

function searchTeam(P, st, ctx, counts, nCE, ceCostSum, optCost, top, stats) {
  const inp = P.inp;
  const nC = P.conds.length;
  const budget = inp.costLimit - ctx.fixedCost - optCost;
  const nNormal = nCE - (ctx.rewardFree && nCE > 0 ? 1 : 0); // 普通礼装位至少要放这么多张
  // 本礼装组合下：所有“有可能被命中”的条件
  const bestForm = (forms) => {
    let best = null;
    for (const f of forms) {
      const [ce, fl] = pctFlatFor(st.acc, f.mask);
      const p = ce + f.eventSelf;
      if (!best || p > best.p || (p === best.p && fl > best.f)) best = { p, f: fl, mask: f.mask, form: f };
    }
    return best;
  };
  // 有效命中掩码：只保留本组合里实际有礼装的条件
  let activeMask = 0;
  for (let i = 0; i < nC; i++) if (st.acc.c[i] || st.acc.cf[i]) activeMask |= 1 << i;

  // 分组：（绊15, 命中掩码, 活动自身和全队加成）。同组从者羁绊完全相同，cost 只要放得下就无所谓（用户确认），
  // 所以组内按 cost 从低到高取，方案里列出全部可替换的从者。
  const groups = new Map();
  for (const a of P.atoms) {
    const b = bestForm(a.forms);
    const hit = b.mask & activeMask;
    const eventSelf = b.form.eventSelf, eventParty = a.eventParty;
    const key = (a.eligible==null?"":Number(a.eligible)+":") + [a.b15, hit, eventSelf, eventParty].join(':');
    if (!groups.has(key)) groups.set(key, {eligible:a.eligible,key, b15: a.b15, hit, eventSelf, eventParty, mask: b.mask, p: b.p, f: b.f, members: [] });
    const g = groups.get(key);
    for (const id of a.ids) g.members.push([a.cost, id]);
    g.mask |= b.mask; // 组内各骑命中条件的并集：只用于判断“再加一张礼装是否一定有人受益”
  }
  const G = [...groups.values()];
  for (const g of G) {
    g.members.sort((x, y) => x[0] - y[0]);
    g.members = g.members.slice(0, P.maxTeam);
    g.ids = g.members.map((m) => m[1]);
    g.costs = g.members.map((m) => m[0]);
    g.prefix = [0];
    for (const c of g.costs) g.prefix.push(g.prefix[g.prefix.length - 1] + c);
    g.cost = g.costs[0];
  }
  // 先确定绊15和活动全队加成，收紧后续上界；同档里先试单骑价值高的组。
  for (const g of G) g.priority = g.b15 === 1 ? -1 : g.p * 10 + g.f;
  G.sort((x, y) => (y.b15 > 0) - (x.b15 > 0) || y.eventParty - x.eventParty || y.priority - x.priority || x.cost - y.cost);

  // 固定成员
  const fixed = [];
  for (const l of P.locked) {
    const s = P.svt[l.id];
    const b = bestForm(s.forms);
    fixed.push({ id: l.id, b15: s.b15, eventParty: s.eventParty, p: b.p, f: b.f, formIdx: b.form.i, row: l.row, slot: l.slot1, slot2: l.slot2, fixedRow: true, hit: b.mask & activeMask, mask: b.mask });
  }
  for (const id of P.forced) {
    const s = P.svt[id];
    const b = bestForm(s.forms);
    fixed.push({ id, b15: s.b15, eventParty: s.eventParty, p: b.p, f: b.f, formIdx: b.form.i, row: null, slot: true, slot2: P.isGrandQuest && id === P.grandId, fixedRow: false, hit: b.mask & activeMask, mask: b.mask });
  }
  const fixedSlots = fixed.filter((x) => x.slot).length;

  const pickCounts = new Array(G.length).fill(0);
  const rec = (gi, left, budgetLeft) => {
    if (gi === G.length || left === 0) {
      // 礼装位够不够
      let nPicked = 0; for (const c of pickCounts) nPicked += c;
      if (nNormal > fixedSlots + nPicked - ctx.W) return;
      if (P.forced.length + nPicked < ctx.W) return; // 程序选从者的格子没人站
      stats.leaves++;
      leaf(P, st, ctx, G, pickCounts, fixed, counts, nCE, ceCostSum, budget - budgetLeft, top, left);
      return;
    }
    // 剪枝：当前组及之后的上界
    if (top.full()) {
      const ub = teamPartialUB(P, st, G, gi, pickCounts, left, fixed, budgetLeft);
      if (ub <= top.threshold()) return;
    }
    const g = G[gi];
    let maxC = Math.min(g.ids.length, left);
    while (maxC > 0 && g.prefix[maxC] > budgetLeft) maxC--;
    for (let c = maxC; c >= 0; c--) {
      pickCounts[gi] = c;
      rec(gi + 1, left - c, budgetLeft - g.prefix[c]);
    }
    pickCounts[gi] = 0;
  };
  rec(0, ctx.maxPicks, budget);
}

function teamPartialUB(P, st, G, gi, pickCounts, left, fixed, budgetLeft) {
  const lockedList = fixed.filter((x) => x.fixedRow);
  const freeList = fixed.filter((x) => !x.fixedRow);
  for (let j = 0; j < gi; j++) for (let k = 0; k < pickCounts[j]; k++) freeList.push(G[j]);
  const remList = [];
  for (let j = gi; j < G.length; j++) for (const c of G[j].costs) remList.push({ p: G[j].p, f: G[j].f, b15: G[j].b15, eventParty: G[j].eventParty, count: 1, cost: c });
  return boundScore(P, st, selfFlatMaxOf(P, st), lockedList, freeList, remList, left, budgetLeft);
}

// 叶子：精确计算。
//   - 报酬提升位放什么（空着 / 某一类礼装）逐一尝试，按真实 cost 检查上限；
//   - “只给自己”的礼装（大流士肖像）放在能获得羁绊的从者身上（目标模式优先目标）；
//   - 前排穷举；绊15 加成按队里的绊15 数量。
function leaf(P, st, ctx, G, pickCounts, fixed, ceCounts, nCE, ceCostSum, picksCost, top, leftCells) {
  const inp = P.inp;
  const B = inp.base;
  const members = fixed.map((x) => ({ ...x }));
  for (let j = 0; j < G.length; j++) {
    for (let c = 0; c < pickCounts[j]; c++) members.push({ group: j, b15: G[j].b15, eventSelf: G[j].eventSelf, eventParty: G[j].eventParty, p: G[j].p, f: G[j].f, hit: G[j].hit, mask: G[j].mask, slot: true, slot2: false, fixedRow: false, row: null });
  }
  const eligible=inp.priorityFront && members.map(m=>m.group==null?inp.priorityFront.has(m.id):G[m.group].eligible);
  const need=st.sup.row==="front"?2:3;
  if(eligible && eligible.filter(Boolean).length<need)return;
  // 站程序选从者格子的人，普通礼装位已经放了指定的礼装
  const normalSlots = members.filter((m) => m.slot).length - ctx.W;
  const grandIdx = members.findIndex((m) => m.slot2);
  const baseCost = ctx.fixedCost + picksCost;

  // 站位：未锁定的成员先站程序选从者的格子（谁站哪格逐一枚举，人数很少），其余放进空的前排格
  const free = members.map((m, i) => i).filter((i) => !members[i].fixedRow);
  if (free.length < ctx.W) return;
  const wearings = [];
  const pickWearers = (k, used, acc) => {
    if (k === ctx.W) { wearings.push(acc.slice()); return; }
    for (const i of free) {
      if (used.has(i)) continue;
      used.add(i); acc.push(i);
      pickWearers(k + 1, used, acc);
      acc.pop(); used.delete(i);
    }
  };
  pickWearers(0, new Set(), []);

  const extra = partyBonus(members);
  const supPos = st.sup.row === 'front' ? SUPPORT_FRONT_BONUS : 0;
  const lockedSelf = new Map();
  for (const x of P.lockedOwnCE) if (x.eff?.to === 'self' && x.wearer != null) lockedSelf.set(x.wearer, (lockedSelf.get(x.wearer) ?? 0) + x.eff.v);
  const isTarget = (m) => inp.mode === 'target' && m.id != null && m.id === inp.targetId;

  // 本组合里的“只给自己”礼装（按类别展开）
  const selfCEs = [];
  ceCounts.forEach((c, i) => { if (c && P.ownClasses[i].eff.to === 'self') for (let k = 0; k < c; k++) selfCEs.push(i); });
  selfCEs.sort((a, b) => P.ownClasses[b].eff.v - P.ownClasses[a].eff.v);

  const rewardOpts = [-1];
  if (ctx.rewardFree && grandIdx >= 0) ceCounts.forEach((c, i) => { if (c) rewardOpts.push(i); });

  let best = null;
  for (const R of rewardOpts) {
    const nNormalCE = nCE - (R >= 0 ? 1 : 0);
    if (nNormalCE > normalSlots) continue;
    const cost = baseCost + ceCostSum - (R >= 0 ? P.ownClasses[R].cost : 0);
    if (cost > inp.costLimit) continue;
    for (const wear of wearings) {
    const wearer = new Map(wear.map((mi, k) => [mi, P.any[k]]));
    const rest = free.filter((i) => !wearer.has(i));
    const nFront = Math.min(st.sup.ff, rest.length);
    if (rest.length - nFront > st.sup.fb) continue; // 放不下
    // 分配“只给自己”的礼装
    const selfBonus = new Array(members.length).fill(0);
    const selfNormal = new Array(members.length).fill(-1);
    // 程序选从者格子里锁的礼装：“只给自己”的效果给站那一格的人
    for (const [mi, a] of wearer) {
      const e = a.ce == null ? null : P.ownEff[a.ce];
      if (e?.to === 'self' && members[mi].b15 !== 1) selfBonus[mi] += e.v;
    }
    const pending = selfCEs.slice();
    if (R >= 0 && P.ownClasses[R].eff.to === 'self') {
      pending.splice(pending.indexOf(R), 1);
      if (members[grandIdx].b15 !== 1) selfBonus[grandIdx] += P.ownClasses[R].eff.v;
    }
    const cands = members.map((m, i) => i).filter((i) => members[i].slot && members[i].b15 !== 1 && !wearer.has(i));
    cands.sort((a, b) => isTarget(members[b]) - isTarget(members[a]));
    for (const i of cands) {
      if (!pending.length) break;
      const ci = pending.shift();
      selfBonus[i] += P.ownClasses[ci].eff.v;
      selfNormal[i] = ci;
    }
    forEachCombo(rest, nFront, (frontSet) => {
      let tgt = 0, oth = 0;
      const detail = members.map((m, i) => {
        const front = m.fixedRow ? m.row === 'front' : wearer.has(i) ? wearer.get(i).row === 'front' : frontSet.includes(i);
        const pos = (front ? FRONT_BONUS : 0) + supPos;
        const flat = m.f + (m.id != null ? (lockedSelf.get(m.id) ?? 0) : 0) + selfBonus[i];
        const bond = m.b15 !== 1 ? bondOf(B, pos, m.p + extra, flat) : 0;
        if (isTarget(m)) tgt += bond; else oth += bond;
        return { front, bond };
      });
      if(eligible && (detail.some((d,i)=>d.front&&!eligible[i])||detail.filter(d=>d.front).length!==need))return;
      const score = inp.mode === 'target' ? tgt * SCORE_SCALE + oth : tgt + oth;
      if (!best || score > best.score) best = { score, tgt, oth, detail, R, cost, selfNormal: selfNormal.slice(), nNormalCE, wear: wear.slice() };
    });
    }
  }
  if (!best) return;
  if (top.full() && best.score <= top.threshold()) return;

  // 极大性：如果在这个方案上“再加一骑”或“再加一张有用的礼装”一定更好且放得下，
  // 那么那个更好的方案也会被枚举到，这个就不必列出。只用严格成立的条件判断，保证不会漏掉最优解。
  const budgetLeft = inp.costLimit - best.cost;
  if (leftCells > 0) {
    for (let j = 0; j < G.length; j++) if (pickCounts[j] < G[j].ids.length && G[j].costs[pickCounts[j]] <= budgetLeft) return;
  }
  const freeNormal = normalSlots - best.nNormalCE;
  const rewardUnused = ctx.rewardFree && grandIdx >= 0 && best.R < 0;
  if (freeNormal > 0 || rewardUnused) {
    for (let i = 0; i < P.ownClasses.length; i++) {
      const c = P.ownClasses[i];
      if (ceCounts[i] >= c.ids.length || c.eff.to === 'self') continue;
      const fits = rewardUnused || (freeNormal > 0 && c.cost <= budgetLeft);
      if (!fits) continue;
      const useful = members.some((m) => m.b15 !== 1 && (c.eff.ci < 0 || (m.mask & (1 << c.eff.ci))));
      if (useful) return;
    }
  }

  // 助战前、后排分别排名。相同助战排内，等价从者、等效礼装和格号变化仍合并。
  // 用实际排位，不能用六格里的编辑位置。完整榜和战斗页的纯羁绊对照榜共用此处。
  const effKeys = [];
  for (const [i, c] of st.supPick.classes) for (let k = 0; k < c; k++) effKeys.push(effKey(P.supClasses[i].eff));
  ceCounts.forEach((c, i) => { for (let k = 0; k < c; k++) effKeys.push(effKey(P.ownClasses[i].eff)); });
  const id = st.sup.row + '/' + effKeys.sort().join(',') + '/' +
    members.map((m) => (m.id != null ? 'F' + m.id : 'G' + G[m.group].key)).sort().join(',');
  top.offer(best.score, id, () => ({
    ctx: P,
    score: best.score, tgt: best.tgt, oth: best.oth, cost: best.cost,
    supRow: st.sup.row, supPick: st.supPick.classes.slice(), ceCounts: ceCounts.slice(),
    rewardClass: best.R,
    members: members.map((m, i) => ({ ...m, front: best.detail[i].front, bond: best.detail[i].bond, selfClass: best.selfNormal[i], groupIds: m.group != null ? G[m.group].ids : null,
      anyCell: best.wear.includes(i) ? P.any[best.wear.indexOf(i)].cell : null })),
    pickCounts: pickCounts.slice(),
    acc: { u: st.acc.u, uf: st.acc.uf, c: Array.from(st.acc.c), cf: Array.from(st.acc.cf) },
  }));
}

function effKey(e) { return e.kind + e.v + e.to + e.ci; }

function forEachCombo(arr, k, cb) {
  const pick = [];
  const rec = (start) => {
    if (pick.length === k) { cb(pick.slice()); return; }
    for (let i = start; i <= arr.length - (k - pick.length); i++) { pick.push(arr[i]); rec(i + 1); pick.pop(); }
  };
  rec(0);
}

// ---------------------------------------------------------------- 前 N 名

class TopN {
  constructor(n, scoresOnly=false) { this.scoresOnly=scoresOnly; this.n = Math.max(1, n); this.items = []; this.byId = new Map(); }
  full() { return this.items.length >= this.n; }
  threshold() { return this.items.length >= this.n ? this.items[this.items.length - 1].score : -Infinity; }
  offer(score, id, make) {
    const old = this.byId.get(id);
    if (old) {
      if (score <= old.score) return;
      this.items.splice(this.items.indexOf(old), 1);
    } else if (this.full() && score <= this.threshold()) return;
    const item = { score, id, data: this.scoresOnly ? null : make() };
    this.byId.set(id, item);
    // 插入并保持降序
    let i = this.items.length;
    while (i > 0 && this.items[i - 1].score < score) i--;
    this.items.splice(i, 0, item);
    while (this.items.length > this.n) { const x = this.items.pop(); this.byId.delete(x.id); }
  }
  list() { return this.items.map((x) => x.data); }
}

// ---------------------------------------------------------------- 结果展开成具体编队

function materialize(P, inp, r) {
  // 1. 从各组里取具体从者（组内都等价，第一位作代表，其余作“可替换”）
  const members = r.members.map((m) => ({ ...m }));
  const groupOffset = {};
  for (const m of members) {
    if (m.id != null) continue;
    const ids = m.groupIds;
    const k = (groupOffset[m.group] = (groupOffset[m.group] ?? -1) + 1);
    const n = r.pickCounts[m.group];
    m.id = ids[k];
    m.alts = null; // 下面按完整候选池重新计算
  }
  // 可替换的从者要能用同一形态同时匹配本方案的礼装命中和活动自身加成。
  {
    const nC = P.conds.length;
    let active = 0;
    for (let i = 0; i < nC; i++) if (r.acc.c[i] || r.acc.cf[i]) active |= 1 << i;
    const matchingForm = (s, m) => {
      let match;
      for (const f of s.forms) {
        if ((f.mask & active) === m.hit && f.eventSelf === m.eventSelf) {
          if (!match || f.cost < match.cost) match = f;
        }
      }
      if (!match) return null;
      for (const f of s.forms) {
        if (f.cost > match.cost || f === match) continue;
        // 允许并列最优形态，即使两骑的形态顺序不同。不能靠主动换成较差的形态凑等价。
        const [ce, flat] = pctFlatFor(r.acc, f.mask);
        const p = ce + f.eventSelf;
        if (p > m.p || (p === m.p && flat > m.f)) return null;
      }
      return match;
    };
    const inTeam = new Set(members.map((m) => m.id));
    for (const m of members) {
      if (m.group == null) continue;
      m.formIdx = matchingForm(P.svt[m.id], m).i;
      m.alts = [];
      m.altForms = {};
      for (const id of P.allPool) {
        const s = P.allSvt[id];
        if (inTeam.has(id) || s.b15 !== m.b15 || s.eventParty !== m.eventParty) continue;
        const f = matchingForm(s, m);
        if (!f) continue;
        m.alts.push(id);
        m.altForms[id] = f.i;
      }
      m.alts.sort((a, b) => formCost(inp.servants[a], m.altForms[a]) - formCost(inp.servants[b], m.altForms[b]));
    }
  }
  // 2. 助战礼装：各类取具体 id
  const supCEs = [];
  for (const [ci, c] of r.supPick) {
    const cls = P.supClasses[ci];
    for (let k = 0; k < c; k++) {
      const id = cls.ids[k % cls.ids.length];
      supCEs.push({ id, alts: cls.ids.filter((x) => x !== id) });
    }
  }
  // 3. 分配礼装到格子：只给自己的给 selfBonus 对应的人；报酬位放最贵的
  const cells = Array(6).fill(null);
  const altInfo = Array(6).fill(null);
  inp.cells.forEach((c, i) => { if (c?.kind === 'npc') cells[i] = c; }); // 关卡固定的 NPC
  // 先放锁定的
  for (const l of P.locked) {
    const m = members.find((x) => x.id === l.id);
    const hasReward = P.isGrandQuest && l.id === P.grandId;
    cells[l.cell] = { kind: 'own', id: l.id, form: m.formIdx, ces: [l.ces[0] ?? null, hasReward ? (l.ces[1] ?? null) : null] };
  }
  // 助战格
  let supCell = P.supportCell ? inp.cells.findIndex((c) => c?.kind === 'support') : -1;
  const emptyFront = [], emptyBack = [];
  inp.cells.forEach((c, i) => { if (!c) (i < 3 ? emptyFront : emptyBack).push(i); });
  if (supCell < 0) supCell = r.supRow === 'front' ? emptyFront.shift() : emptyBack.shift();
  {
    const friend = P.supportCell ?? inp.supportPick;
    const fixedSup = friend?.ces ?? [];
    const slots = inp.supportSlots ?? 1;
    const ces = [];
    const auto = supCEs.slice(), ceAlts = [];
    for (let k = 0; k < slots; k++) {
      const c = fixedSup[k] === undefined ? 'auto' : fixedSup[k];
      const x = c === 'auto' ? auto.shift() : null;
      ces.push(c === 'auto' ? x?.id ?? null : c);
      ceAlts.push(x?.alts ?? []);
    }
    cells[supCell] = { kind: 'support', ...(friend?.id != null && {id: friend.id}), ces };
    altInfo[supCell] = { ceAlts };
  }
  // 未锁定成员放空格；站程序选从者格子的放进那一格，普通礼装位是指定的礼装
  for (const m of members) {
    if (m.fixedRow) continue;
    if (m.anyCell != null) {
      const a = P.any.find((x) => x.cell === m.anyCell);
      cells[m.anyCell] = { kind: 'own', id: m.id, form: m.formIdx, ces: [a.ce, P.isGrandQuest && m.id === P.grandId ? 'auto' : null] };
      altInfo[m.anyCell] = { svtAlts: m.alts ?? [], altForms: m.altForms ?? {} };
      continue;
    }
    const cell = m.front ? emptyFront.shift() : (emptyBack.length ? emptyBack.shift() : emptyFront.shift());
    cells[cell] = { kind: 'own', id: m.id, form: m.formIdx, ces: ['auto', P.isGrandQuest && m.id === P.grandId ? 'auto' : null] };
    altInfo[cell] = { svtAlts: m.alts ?? [], altForms: m.altForms ?? {} };
  }
  // 自动礼装分配：按叶子里的决定放报酬位和“只给自己”的礼装，其余全队型礼装放在哪里都一样
  const classPool = r.ceCounts.map((c, i) => {
    const cls = P.ownClasses[i];
    return cls.ids.slice(0, c).map((id) => ({ id, alts: cls.ids.slice(c), cost: cls.cost, eff: cls.eff }));
  });
  const cellOf = (id) => cells.findIndex((c) => c?.kind === 'own' && c.id === id);
  if (r.rewardClass >= 0) {
    const ci = cellOf(P.grandId);
    cells[ci].ces[1] = { auto: classPool[r.rewardClass].shift() };
  }
  for (const m of members) {
    if (m.selfClass >= 0) cells[cellOf(m.id)].ces[0] = { auto: classPool[m.selfClass].shift() };
  }
  const rest = classPool.flat();
  const restSelf = rest.filter((x) => x.eff.to === 'self');
  const restPt = rest.filter((x) => x.eff.to !== 'self');
  // 剩下的“只给自己”礼装没有合适的佩戴者，放在不获得羁绊的从者身上（不产生羁绊）
  const earns = (id) => P.svt[id].b15 !== 1;
  const order = [...Array(6).keys()].filter((i) => cells[i]?.kind === 'own').sort((a, b) => earns(cells[a].id) - earns(cells[b].id));
  for (const i of order) if (cells[i].ces[0] === 'auto' && restSelf.length) cells[i].ces[0] = { auto: restSelf.shift() };
  const queue = [...restPt, ...restSelf];
  for (let i = 0; i < 6; i++) {
    const c = cells[i];
    if (c?.kind !== 'own') continue;
    if (c.ces[0] === 'auto') c.ces[0] = queue.length ? { auto: queue.shift() } : null;
  }
  for (let i = 0; i < 6; i++) {
    const c = cells[i];
    if (c?.kind === 'own' && c.ces[1] === 'auto') c.ces[1] = null; // 报酬位没用上
  }
  // 把 {auto:x} 展开成 id，记录可替换礼装
  for (let i = 0; i < 6; i++) {
    const c = cells[i];
    if (c?.kind !== 'own') continue;
    altInfo[i] = altInfo[i] ?? {};
    altInfo[i].ceAlts = c.ces.map((x) => (x && typeof x === 'object' ? x.auto.alts : []));
    altInfo[i].autoCE = c.ces.map((x) => !!(x && typeof x === 'object'));
    c.ces = c.ces.map((x) => (x && typeof x === 'object' ? x.auto.id : x));
  }
  return { score: r.score, tgt: r.tgt, oth: r.oth, cost: r.cost, layout: { cells }, alts: altInfo, unplaced: queue.length };
}
