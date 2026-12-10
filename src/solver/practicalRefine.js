// 新实战计算的精细降配（SPEC 第 10 节 2026-12-10）。用户定的规则：
//   只降两类：ATK（等级 + ATK 芙芙）和追加技能。普通技能 10、单卡强化、HP 芙芙、纹章都不动；ATK 芙芙最低 1000。
//   判断能不能过：技能、目标、宝具的先后照原打法；普通卡按最弱牌规则当场判断
//   （只放宝具 / 宝具 + 最弱的几张 / 最差一手里挑最强几张，都算过），不重新找打法；过不了就算过不了。
//   用户：“降了配以后……一发宝具以后，可能……哪怕是最弱的指令卡也能够清面也能够过……我需要避免……判断成过不了”。
//   等级和 ATK 芙芙在战斗里只加 ATK（等级还加 HP，HP 不影响结果），所以每位只算
//   “从者本身 ATK（等级给的 + 芙芙）最少要多少”（下面叫 S，不含礼装和冠位的 1000）。
//   等级 ↔ 芙芙的换算按从者数据（成长曲线，和引擎一样）在页面上算。
// 两个起点：先降 ATK（追加技能按计算基准，ATK 降到最低，再降追加技能）、先降追加技能（反过来）。
// 联动：把一位的 ATK 拉满，看另一位最少要的 S 变不变；变了就是联动（一位少了，另一位要多）。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { verified } from './verifiedBond.js';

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
 * 每位前排能降的范围。entry：新实战计算的一条结果（practicalEntries.js），battleTeam 是计算基准（上限），
 * currentTeam 是账号现有（下限）。返回 [{ slot, svtId, own, atk, lvMin, lvMax, fouMin, fouMax, appMin, appMax, sMin, sMax }]
 */
export function refineModel({ entry, curves }) {
  return [0, 1, 2].map((i) => {
    const b = entry.battleTeam[i], a = entry.currentTeam[i], c = entry.layout[i];
    const atk = b && curves[b.svtId];
    if (!b || !a || c?.kind !== 'own' || !atk) return { slot: i, svtId: b?.svtId ?? null, own: false };
    const lvMin = a.lv, lvMax = Math.max(b.lv, a.lv);
    const fouMin = Math.max(1000, a.atkFou ?? 0), fouMax = Math.max(b.atkFou ?? 0, fouMin);
    const appMin = [0, 1, 2, 3, 4].map((j) => a.appendLvs?.[j] ?? 0);
    const appMax = appMin.map((v, j) => Math.max(b.appendLvs?.[j] ?? 0, v));
    return { slot: i, svtId: b.svtId, own: true, atk, lvMin, lvMax, fouMin, fouMax, appMin, appMax,
      sMin: atk[lvMin - 1] + fouMin, sMax: atk[lvMax - 1] + fouMax };
  });
}

/** S → 一种等级和芙芙（引擎只看两者之和）：取 ATK 不超过 S 的最高等级，剩下的给芙芙 */
export function realize(atk, s) {
  let lv = 1;
  for (let L = 1; L <= atk.length; L++) if (atk[L - 1] <= s) lv = L;
  return { lv, atkFou: s - atk[lv - 1] };
}

/**
 * 前排三人（交给引擎的格式）。state[i]：己方出手位 { lv, fou, app } 或 { s, app }；override 换掉第 i 位的 S 或追加技能。
 * 普通技能、单卡强化、HP 芙芙、纹章、礼装、宝具等级照计算基准（battleTeam）。
 */
export function teamOf({ entry, model }, state, i = -1, override = {}) {
  return [0, 1, 2].map((k) => {
    const b = entry.battleTeam[k], m = model[k];
    if (!m.own) return b;
    const st = { ...state[k], ...(k === i ? override : {}) };
    const own = st.s != null && (k === i && override.s != null || st.lv == null) ? realize(m.atk, st.s) : { lv: st.lv, atkFou: st.fou };
    return { ...b, lv: own.lv, atkFou: own.atkFou, appendLvs: [...st.app] };
  });
}

/** 引擎判断：技能、目标、宝具照原打法，普通卡按最弱牌规则当场判断。ask(req) → 引擎回复。同一支队伍只问一次 */
export function makeCheck({ entry, ask, onCheck = () => {} }) {
  const v = entry.verification;
  if (!v?.fixedPlan) throw Error('这条结果缺少照搬用的打法，请重新计算');
  const plan = { ...v.fixedPlan, fixedTurns: v.fixedPlan.fixedTurns.map(({ cards, level, ...t }) => t) };
  const base = { quest: v.request.quest, mysticCode: v.request.mysticCode, options: v.request.options };
  const memo = new Map();
  const check = async (front) => {
    const key = JSON.stringify(front);
    if (memo.has(key)) return memo.get(key);
    const t0 = performance.now();
    const q = await ask({ ...base, team: front, mode: 'planCheck', plan });
    check.ms += performance.now() - t0;
    check.sims += q?.plan?.sims ?? 0;
    if (!q?.ok) throw Error(q?.error ?? q?.reason ?? '引擎没有给出结论');
    if (!q.plan?.fixedWeakHand) throw Error('请更新本机战斗引擎，需要支持照记录核对打法');
    const ok = verified(q.plan);
    memo.set(key, ok);
    onCheck(memo.size);
    return ok;
  };
  check.ms = 0; check.sims = 0; // 引擎用时（毫秒）和试打场数，排查快慢用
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

/** 第 i 位最少要多少 S（其余照 state）。拉满也不够返回 null */
export async function needS(ctx, state, i) {
  const m = ctx.model[i];
  const at = (s) => ctx.check(teamOf(ctx, state, i, { s }));
  const [top, bottom] = await Promise.all([at(m.sMax), at(m.sMin)]);
  if (!top) return null;
  if (bottom) return m.sMin;
  return search(m.sMin, m.sMax, at, ctx.width ?? 1, ctx.step ?? S_STEP);
}

/** 第 i 位第 j 个追加技能最少几级（其余照 state；state 本身要过得了） */
export async function appendNeed(ctx, state, i, j) {
  const m = ctx.model[i], cur = state[i].app;
  const at = (v) => ctx.check(teamOf(ctx, state, i, { app: cur.map((x, k) => (k === j ? v : x)) }));
  if (await at(m.appMin[j])) return m.appMin[j];
  return search(m.appMin[j], cur[j], at, ctx.width ?? 1, 1);
}

const copy = (state) => state.map((x) => x && { ...x, app: [...x.app] });

/**
 * 开始精细降配：哪些追加技能影响这关、两个起点、谁和谁联动。
 * 返回 { relevant: { 位: [第几个追加技能] }, starts: { atkFirst, appendFirst }（每位 { s, app }），links: [[i, j]], roles: { 位: 'attack' | 'none' } }
 */
export async function refineStart(ctx, { onStage = () => {}, signal = null } = {}) {
  const own = ctx.model.filter((m) => m.own).map((m) => m.slot);
  const stop = () => { if (signal?.aborted) throw Error('已停止'); };
  const bench = ctx.model.map((m) => (m.own ? { s: m.sMax, app: [...m.appMax] } : null));
  onStage('核对起点（计算基准）');
  if (!(await ctx.check(teamOf(ctx, bench)))) throw Error('计算基准那套按“普通卡当场判断”没能过，请重新计算后再做');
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
  onStage('先降 ATK');
  const atkFirst = copy(base);
  for (const i of own) { stop(); atkFirst[i].s = await needS(ctx, atkFirst, i); }
  for (const i of own) for (const j of relevant[i]) { stop(); atkFirst[i].app[j] = await appendNeed(ctx, atkFirst, i, j); }
  onStage('先降追加技能');
  const appendFirst = copy(base);
  for (const i of own) for (const j of relevant[i]) { stop(); appendFirst[i].app[j] = await appendNeed(ctx, appendFirst, i, j); }
  for (const i of own) { stop(); appendFirst[i].s = await needS(ctx, appendFirst, i); }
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
