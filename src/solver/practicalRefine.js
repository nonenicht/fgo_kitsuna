// 新实战计算的精细降配（SPEC 第 10 节 2026-12-10）。用户定的规则：
//   只降两类：ATK（礼装等级 + 等级 + ATK 芙芙）和追加技能。普通技能、单卡强化、HP 芙芙、纹章都不动。ATK 芙芙按账号现有值起算。
//   判断能不能过：技能、目标、宝具的先后照原打法；普通卡按最弱牌规则当场判断
//   （只放宝具 / 宝具 + 最弱的几张 / 最差一手里挑最强几张，都算过），不重新找打法；过不了就算过不了。
//   用户：“降了配以后……一发宝具以后，可能……哪怕是最弱的指令卡也能够清面也能够过……我需要避免……判断成过不了”。
//   等级、ATK 芙芙和礼装等级在战斗里只加 ATK（还加 HP，HP 不影响结果），所以每位只算
//   “ATK 最少要多少”（下面叫 S）：S = 礼装等级给的 + 从者等级给的 + 芙芙（不含冠位的 1000）。
//   礼装那一项只在礼装等级能调时算（没锁定的己方礼装，计算时升过级）；编队锁定的礼装、等级没得调的礼装不算进 S，一点不动
//   （用户 2026-12-11：“锁定礼装就是锁定礼装，它动不了”）。
//   S 和礼装等级、等级、芙芙之间的换算按礼装和从者数据（成长曲线，和引擎一样），在 refineAtk.js（页面也用）。
// 两个起点：先降 ATK（追加技能按计算基准，ATK 降到最低，再降追加技能）、先降追加技能（反过来）。
// 联动：把一位的 ATK 拉满，看另一位最少要的 S 变不变；变了就是联动（一位少了，另一位要多）。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { verified } from './verifiedBond.js';
import { ceAtkTable } from './ceFloors.js';
import { ceAdjustable, ceAtkAt, clampCeLv, splitS, allocate, sOf } from './refineAtk.js';
import { checkWithColors, variableIncome, gaugeSlots } from './refineCards.js';
export { realize, splitS, allocate, sOf, fouUp } from './refineAtk.js';

/** 从者 1–120 级的 ATK：atkBase + (atkMax − atkBase) × curve ÷ 1000，取整（和引擎 SvtExpData.from 一样）。返回 { 编号: [第 1 级, …] } */
export function atkCurves(dataDir, ids) {
  const want = new Set(ids), out = {};
  const exp = JSON.parse(readFileSync(join(dataDir, 'constData.json'), 'utf8')).svtExp;
  for (let i = 1; i <= 9 && Object.keys(out).length < want.size; i++) {
    let list;
    try { list = JSON.parse(readFileSync(join(dataDir, `servants.${i}.json`), 'utf8')); } catch { break; }
    for (const s of Array.isArray(list) ? list : Object.values(list)) {
      if (!want.has(s.id)) continue;
      const c = exp[s.growthCurve];
      if (!c) continue;
      const skip = c.lv[0] === 0 ? 1 : 0;
      out[s.id] = c.curve.slice(skip).map((e) => s.atkBase + Math.trunc(((s.atkMax - s.atkBase) * e) / 1000));
    }
  }
  return out;
}

/**
 * 礼装 1–100 级的 ATK（ceFloors.js 的 ceAtkTable，和引擎一样的算法）。返回 { 编号: [第 1 级, …] }，没有数据的不放。
 * table：直接给一个 (id, lv) → ATK 的函数（测试用），不给就读引擎数据。没有要的礼装时不读文件。
 */
export function ceAtkCurves(dataDir, ids, { table = null, maxLv = 100 } = {}) {
  const want = [...new Set(ids)].filter(Number.isInteger);
  if (!want.length) return {};
  const atk = table ?? ceAtkTable(dataDir);
  const out = {};
  for (const id of want) {
    const row = Array.from({ length: maxLv }, (_, k) => atk(id, k + 1));
    if (row.every(Number.isFinite)) out[id] = row;
  }
  return out;
}

/**
 * 一位前排的礼装能调到哪：
 *   ceLocked：编队锁定（entry.ceLocked[i] 不是 false 都当锁定，旧结果没有这项也当锁定，不动）
 *   ceLvMin：账号里那张现在的等级（currentTeam；锁定的就是填的等级），ceLvMax：计算基准的等级（battleTeam）
 *   ceFixed：不能调（锁定、没有 ATK 数据、或计算时没升级）。不能调的礼装照计算基准，不算进 S
 */
function ceRange(entry, i, ceCurves) {
  const b = entry.battleTeam[i], a = entry.currentTeam[i], built = entry.layout[i]?.ceBuilds?.[0];
  const ceLocked = entry.ceLocked?.[i] !== false;
  if (!Number.isInteger(b.ce?.id)) return { ce: null, ceLocked, ceFixed: true };
  const id = b.ce.id, lv = b.ce.lv ?? 100, limitBreak = b.ce.limitBreak ?? true;
  const limitCount = b.ce.limitCount ?? (a?.ce?.id === id ? a.ce.limitCount : null) ?? (built?.id === id ? built.limitCount : null) ?? (limitBreak ? 4 : null);
  const ce = { id, lv, limitBreak, limitCount };
  if (ceLocked) return { ce, ceLocked, ceFixed: true, ceLvMin: lv, ceLvMax: lv };
  const have = a?.ce?.id === id && Number.isInteger(a.ce.lv) ? a.ce.lv : built?.id === id && Number.isInteger(built.lv) ? built.lv : lv;
  const ceLvMin = Math.min(have, lv), ceLvMax = lv;
  const curve = ceCurves?.[id];
  const ok = ceLvMax > ceLvMin && Array.isArray(curve) && curve.length >= ceLvMax && curve.slice(0, ceLvMax).every(Number.isFinite);
  return ok ? { ce, ceLocked, ceFixed: false, ceLvMin, ceLvMax, ceAtk: curve.slice(0, ceLvMax) } : { ce, ceLocked, ceFixed: true, ceLvMin, ceLvMax };
}

/**
 * 每位前排能降的范围。entry：新实战计算的一条结果（practicalEntries.js），battleTeam 是计算基准（上限），
 * currentTeam 是账号现有（下限）。ceCurves：礼装 ATK（ceAtkCurves），不给就当礼装都不能调。
 * 返回 [{ slot, svtId, own, atk, lvMin, lvMax, fouMin, fouMax, appMin, appMax, sMin, sMax,
 *         ce, ceLocked, ceFixed, ceLvMin, ceLvMax, ceAtk（能调时才有） }]。礼装能调时 sMin、sMax 含礼装 ATK
 */
export function refineModel({ entry, curves, ceCurves = {} }) {
  return [0, 1, 2].map((i) => {
    const b = entry.battleTeam[i], a = entry.currentTeam[i], c = entry.layout[i];
    const atk = b && curves[b.svtId];
    if (!b || !a || c?.kind !== 'own' || !atk) return { slot: i, svtId: b?.svtId ?? null, own: false };
    const lvMin = a.lv, lvMax = Math.max(b.lv, a.lv);
    const fouMin = Math.max(0, a.atkFou ?? 0), fouMax = Math.max(b.atkFou ?? 0, fouMin);
    const tdLv = b.tdLv ?? 1, tdMin = Math.min(tdLv, a.tdLv ?? tdLv);
    const appMin = [0, 1, 2, 3, 4].map((j) => a.appendLvs?.[j] ?? 0);
    const appMax = appMin.map((v, j) => Math.max(b.appendLvs?.[j] ?? 0, v));
    const m = { slot: i, svtId: b.svtId, own: true, atk, lvMin, lvMax, tdLv, tdMin, fouMin, fouMax, appMin, appMax, ...ceRange(entry, i, ceCurves) };
    return { ...m, sMin: atk[lvMin - 1] + fouMin + ceAtkAt(m, m.ceLvMin), sMax: atk[lvMax - 1] + fouMax + ceAtkAt(m, m.ceLvMax) };
  });
}

/**
 * 前排三人（交给引擎的格式）。state[i]：己方出手位 { lv, fou, ceLv, app } 或 { s, app }；override 换掉第 i 位的 S 或追加技能。
 * 给 S 时按 splitS 先用礼装等级、剩下的给等级和芙芙。
 * 礼装只在等级能调时改等级（夹到范围里，没给按账号现有）；锁定的、不能调的礼装照计算基准，一点不动。
 * 普通技能、单卡强化、HP 芙芙、纹章、宝具等级照计算基准（battleTeam）。
 */
export function teamOf({ entry, model }, state, i = -1, override = {}) {
  const actualTiers=!!entry.activityStages||variableIncome(entry);
  return [0, 1, 2].map((k) => {
    const b = entry.battleTeam[k], m = model[k];
    if (!m.own) return b;
    const st = { ...state[k], ...(k === i ? override : {}) };
    let own={lv:st.lv,atkFou:st.fou,ceLv:st.ceLv};
    if(st.s!=null && (k===i&&override.s!=null || st.lv==null)){
      // 全程降配及锁卡回收都按实际档位核验，避免连续 ATK 在分段比较时映射到另一档。
      if(actualTiers){
        const a=allocate(m,st.s);
        own={lv:a.lv,atkFou:a.fou,ceLv:a.ceLv};
      }else own=splitS(m,st.s);
    }
    const out = { ...b, lv: own.lv, atkFou: own.atkFou, appendLvs: st.app.map((v, j) => Math.max(v, m.appMin[j])) };
    if (m.tdLv != null) out.tdLv = m.tdLv;
    if (ceAdjustable(m) && b.ce) out.ce = { ...b.ce, lv: clampCeLv(m, own.ceLv ?? m.ceLvMin) };
    return out;
  });
}

/** 每位的 S 换成能练出来的配置（allocate：先礼装等级，再从者等级，最后芙芙），交给引擎再核对一次、给页面显示 */
export function discreteState(model, state) {
  return state.map((x, i) => x && { ...allocate(model[i], x.s), app: [...x.app] });
}

/** 技能、目标、宝具照原打法。自动锁卡可换颜色。相同配置合并在途请求。 */
export function makeCheck({ entry, ask, onCheck = () => {} }) {
  const v = entry.verification;
  if (!v?.fixedPlan) throw Error('这条结果缺少照搬用的打法，请重新计算');
  const plan = v.fixedPlan;
  const base = { quest: v.request.quest, mysticCode: v.request.mysticCode, options: v.request.options };
  const memo = new Map();
  const replay = async (front,plan) => {
    const t0 = performance.now();
    const q = await ask({ ...base, team: front, mode: 'planCheck', plan });
    check.ms += performance.now() - t0;
    check.sims += q?.plan?.sims ?? 0;
    if (!q?.ok) throw Error(q?.error ?? q?.reason ?? '引擎没有给出结论');
    if (!q.plan?.fixedWeakHand) throw Error('请更新本机战斗引擎，需要支持照记录核对打法');
    onCheck(++check.requests);
    return q.plan;
  };
  const detail = async (front) => {
    const key = JSON.stringify(front);
    if (!memo.has(key)) {
      const pending=checkWithColors(plan,p=>replay(front,p));
      memo.set(key,pending);
      // 相同配置在途时合并。试算遇到预算上限不能当作已证伪，允许后续重试。
      pending.then(r=>{if(r?.budget)memo.delete(key)},()=>memo.delete(key));
    }
    return memo.get(key);
  };
  const check=async front=>verified(await detail(front));
  check.detail=detail;
  check.ms = 0; check.sims = 0; check.requests=0;
  return check;
}

// 提速（用户 2026-12-10 同意）：
//   S 找到一个芙芙档（20 ATK）以内就停（ctx.step，默认 20；返回的是能过的那一头，最多多 19）；
//   有几个引擎（ctx.width）就同时试几个值（多路二分）；互不相干的判断一起发。
export const S_STEP = 20, LINK_STEP = 40;

/** 在 [lo, hi] 里找最小的能过的值：pass(lo) 不过、pass(hi) 过；每轮同时试 width 个点，范围缩到 step 以内就停 */
async function search(lo, hi, pass, width, step) {
  while (hi - lo > step) {
    const n = Math.max(1, width);
    const pts = [...new Set(Array.from({ length: n }, (_, k) => Math.round(lo + ((hi - lo) * (k + 1)) / (n + 1))))].filter((p) => p > lo && p < hi);
    if (!pts.length) break;
    const ok = await Promise.all(pts.map(pass));
    let nlo = lo, nhi = hi;
    for (let k = 0; k < pts.length; k++) { if (ok[k]) { nhi = pts[k]; break; } nlo = pts[k]; }
    lo = nlo; hi = nhi;
  }
  return hi;
}

// 击杀过早可能少回 NP。补查沿“礼装、等级、芙芙”路线分布的代表档，
// 再在已通过的较低区间里细分。避免为每一面枚举所有等级和卡序。
function lockPoints(m){
  const raw=breakpoints(m),points=new Set();
  for(const ratio of [0.25,0.5,0.75,1]){
    if(raw.length)points.add(raw[Math.round((raw.length-1)*ratio)]);
    points.add(sOf(m,allocate(m,m.sMin+Math.round((m.sMax-m.sMin)*ratio))));
  }
  return [...points].filter(s=>s>m.sMin&&s<m.sMax).sort((a,b)=>a-b);
}

// 同一组的每个候选仍用整队实打。按原顺序取首个成功项，不把先返回的当成最优。
// 某项之后才会遇到的错误，不能让已经成功的较低档消失。
async function firstPassing(points, at, slots=1) {
  const width=Math.max(1,Math.min(4,slots||1));
  for(let i=0;i<points.length;i+=width){
    if(width===1){if(await at(points[i]))return points[i];continue;}
    const rs=await Promise.allSettled(points.slice(i,i+width).map(async p=>at(p)));
    for(const [k,r] of rs.entries()){
      if(r.status==='rejected')throw r.reason;
      if(r.value)return points[i+k];
    }
  }
}
/** 第 i 位最少要多少 S（其余照 state）。只返回已通过的档位，未找到返回 null。 */
export async function needS(ctx, state, i) {
  const m = ctx.model[i];
  const at = (s) => ctx.check(teamOf(ctx, state, i, { s }));
  const [top, bottom] = await Promise.all([at(m.sMax), at(m.sMin)]);
  if (bottom) return m.sMin;
  const step=ctx.step??S_STEP;
  const locked=variableIncome(ctx.entry);
  let upper=top?m.sMax:null;
  if(locked){
    const prev=state[i];
    const current=prev.lv==null?prev.s:sOf(m,prev);
    // 已经通过的起点也许位于一段很窄的区间，必须保留。
    const pts=[...new Set([...lockPoints(m),current])].sort((a,b)=>a-b);
    upper=await firstPassing(pts.filter(s=>Number.isFinite(s)&&s>m.sMin&&s<m.sMax),at,ctx.width)??upper;
  }
  if(upper==null)return null;
  let best=await search(m.sMin,upper,at,ctx.width??1,step);
  // 多目标时检查更低的培养断点，不能把一次二分失败当作所有低档都不可行。
  if(ctx.entry.verification?.fixedPlan?.fixedTurns?.some(t=>t.pattern?.[0]===0&&t.pattern.some(x=>x<0))){
    best=await firstPassing(breakpoints(m).filter(s=>s<best),at,ctx.width)??best;
  }
  return locked||ctx.entry.activityStages?sOf(m,allocate(m,best)):best;
}

/**
 * 培养断点（芙芙停在最低时的 S，从小到大）：先升礼装等级，每 10 级试一次（用户 2026-12-11 选），最后一档是计算基准的等级；
 * 礼装到顶后再一级一级升从者等级。礼装不能调时只有从者等级。
 */
export function breakpoints(m) {
  const pts = [];
  if (ceAdjustable(m)) {
    const rest = m.atk[m.lvMin - 1] + m.fouMin;
    for (let c = Math.floor(m.ceLvMin / 10) * 10 + 10; c < m.ceLvMax; c += 10) pts.push(m.ceAtk[c - 1] + rest);
    pts.push(m.ceAtk[m.ceLvMax - 1] + rest);
  }
  const ce = ceAtkAt(m, m.ceLvMax);
  for (let lv = m.lvMin; lv <= m.lvMax; lv++) pts.push(ce + m.atk[lv - 1] + m.fouMin);
  return [...new Set(pts)].sort((a, b) => a - b);
}

/** 第 i 位第 j 个追加技能最少几级（其余照 state；state 本身要过得了） */
export async function appendNeed(ctx, state, i, j) {
  const m = ctx.model[i], cur = state[i].app;
  const at = (v) => ctx.check(teamOf(ctx, state, i, { app: cur.map((x, k) => (k === j ? v : x)) }));
  if (await at(m.appMin[j])) return m.appMin[j];
  // 减 CD 次数、击杀时点都可能跨档变化。至多十档，逐档核对。
  const next=[];
  for(let n=m.appMin[j]+1;n<cur[j];n++)next.push(n);
  return await firstPassing(next,at,ctx.width)??cur[j];
}

const copy = (state) => state.map((x) => x && { ...x, app: [...x.app] });

// 满配未过时，锁卡回收、条件扣费都要寻找可行的较低起点。先用已知通过的队伍，
// 再试单人、全队的少量档位。多次调用的相同配置由 makeCheck 合并。
async function lowerLockSeed(ctx,bench,own,stop,initial) {
  const pass=trial=>{stop();return ctx.check(teamOf(ctx,trial));};
  if(initial&&await pass(initial))return copy(initial);
  // 较高的初始 NP 可能关闭空槽分支。先试账号原追加二，再逐档重放，不能把更高档当上界。
  for(const i of gaugeSlots(ctx.entry)){
    const m=ctx.model[i];
    if(!m?.own||m.appMin[1]>=m.appMax[1])continue;
    const trial=copy(bench);
    for(let lv=m.appMin[1];lv<m.appMax[1];lv++){
      trial[i].app[1]=lv;
      if(await pass(trial))return trial;
    }
  }
  const slots=own.filter(i=>ctx.model[i].sMax>ctx.model[i].sMin);
  for(const i of slots){
    const m=ctx.model[i],trial=copy(bench);
    for(const s of [m.sMin,...lockPoints(m)]){
      trial[i].s=s;
      if(await pass(trial))return trial;
    }
  }
  if(slots.length>1)for(const ratio of [0,0.25,0.5,0.75]){
    const trial=copy(bench);
    for(const i of slots){
      const m=ctx.model[i];
      trial[i].s=sOf(m,allocate(m,m.sMin+Math.round((m.sMax-m.sMin)*ratio)));
    }
    if(await pass(trial))return trial;
  }
  return null;
}

/**
 * 开始精细降配：哪些追加技能影响这关、两个起点、谁和谁联动。
 * 返回 { relevant: { 位: [第几个追加技能] }, starts: { atkFirst, appendFirst }（每位 { s, app }），links: [[i, j]], roles: { 位: 'attack' | 'none' } }
 */
export async function refineStart(ctx, { onStage = () => {}, signal = null, initial=null } = {}) {
  const own = ctx.model.filter((m) => m.own).map((m) => m.slot);
  const stop = () => { if (signal?.aborted) throw Error('已停止'); };
  let bench = ctx.model.map((m) => (m.own ? { s: m.sMax, app: [...m.appMax] } : null));
  onStage('核对起点（计算基准）');
  if (!(await ctx.check(teamOf(ctx, bench)))) {
    const why=await ctx.check.detail?.(teamOf(ctx,bench));
    if(variableIncome(ctx.entry)){
      onStage(gaugeSlots(ctx.entry).length?'检查初始 NP、回收与空槽发动条件':'检查锁卡回收，尝试较低 ATK');
      bench=await lowerLockSeed(ctx,bench,own,stop,initial);
      if(!bench)throw Error((why?.reason??'基准配置未通过全手牌核对')+'。补试较低练度仍未找到可行起点。');
    }else throw Error(why?.reason??'基准配置未通过全手牌核对');
  }
  // 1. 哪些追加技能影响这关：ATK 拉满，把它降回账号现有，照样能过就不影响。
  //    先把这一位能降的追加技能一起降回去试一次，能过就都不影响（一次顶五次）；不能过再一个一个试（同时发）
  onStage('找影响这关的追加技能');
  const relevant = {};
  await Promise.all(own.map(async (i) => {
    const m = ctx.model[i], cand = [0, 1, 2, 3, 4].filter((j) => m.appMax[j] > m.appMin[j]);
    relevant[i] = [];
    if (!cand.length) return;
    const low = (js) => bench[i].app.map((x, k) => (js.includes(k) ? m.appMin[k] : x));
    stop();
    if (await ctx.check(teamOf(ctx, bench, i, { app: low(cand) }))) return;
    const ok = await Promise.all(cand.map((j) => ctx.check(teamOf(ctx, bench, i, { app: low([j]) }))));
    relevant[i] = cand.filter((_, k) => !ok[k]);
  }));
  // 一个一个降都能过、一起降却不行的（几个追加技能互相顶替）：这一位能降的追加技能都算影响
  let base = copy(bench);
  for (const i of own) for (let j = 0; j < 5; j++) if (!relevant[i].includes(j)) base[i].app[j] = ctx.model[i].appMin[j];
  if (!(await ctx.check(teamOf(ctx, base)))) {
    for (const i of own) relevant[i] = [0, 1, 2, 3, 4].filter((j) => ctx.model[i].appMax[j] > ctx.model[i].appMin[j]);
    base = copy(bench);
  }
  // 2. 两个起点（一位一位降：后一位按前一位降好的值算，所以整套一定能过）
  const atkFirst=copy(base),appendFirst=copy(base);
  const lowerAttack=async state=>{
    for(const i of own){stop();state[i].s=await needS(ctx,state,i)??state[i].s;}
  };
  const lowerAppend=async state=>{
    for(const i of own)for(const j of relevant[i]){
      stop();state[i].app[j]=await appendNeed(ctx,state,i,j);
    }
  };
  if(ctx.width>1){
    onStage('比较先降 ATK 和先降追加技能');
    // 两份起点各自按原顺序走，只有完整输入相同才共用核验。
    const results=await Promise.allSettled([
      lowerAttack(atkFirst).then(()=>lowerAppend(atkFirst)),
      lowerAppend(appendFirst).then(()=>lowerAttack(appendFirst)),
    ]);
    for(const r of results)if(r.status==='rejected')throw r.reason;
  }else{
    onStage('先降 ATK');
    await lowerAttack(atkFirst);await lowerAppend(atkFirst);
    onStage('先降追加技能');
    await lowerAppend(appendFirst);await lowerAttack(appendFirst);
  }
  // 3. 谁和谁联动（在“先降 ATK”的起点上试）：把一位的 ATK 拉满，看另一位比现在少 LINK_STEP 还能不能过。
  //    能过就是联动（一位多了，另一位就能少）。两个方向都试，一对两次，同时发。
  //    LINK_STEP 是 S 精度的两倍：S 最多多算 19，少 40 还能过只能是因为另一位拉满了。
  onStage('判断三位是否联动');
  const roles = {};
  for (const i of own) roles[i] = relevant[i].length || atkFirst[i].s > ctx.model[i].sMin ? 'attack' : 'none';
  const active = own.filter((i) => roles[i] === 'attack');
  const pairs = [];
  for (const i of active) for (const j of active) if (j > i) pairs.push([i, j]);
  const helps = (i, j) => {
    const sj = atkFirst[j].s - LINK_STEP;
    if (sj < ctx.model[j].sMin) return Promise.resolve(false);
    const high = copy(atkFirst);
    high[i].s = ctx.model[i].sMax;
    return ctx.check(teamOf(ctx, high, j, { s: sj }));
  };
  stop();
  const linked = await Promise.all(pairs.map(async ([i, j]) => (await Promise.all([helps(i, j), helps(j, i)])).some(Boolean)));
  const links = pairs.filter((_, k) => linked[k]);
  return { relevant, roles, links, starts: { atkFirst, appendFirst } };
}
