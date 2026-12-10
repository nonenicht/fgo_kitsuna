// 精细降配的“前排礼装攻击力”（SPEC 第 10 节 2026-12-08）：
// 羁绊礼装对战斗的影响只有攻击力和 HP。按这条结果的打法，逐档降低每位前排礼装的攻击力并重放，
// 找出每人的攻击力下限；再锁定前排三人，让羁绊计算器按羁绊从高到低给出编成，
// 逐个重新摆礼装（攻击力高的放前排），取第一个满足下限、羁绊不变的，用最终编成重放一次，通过才算数。只改礼装和后排，不改培养、助战、魔术礼装和打法。
// 结论只在这套打法下成立：换一种打法才能用上的编成不在范围内。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildInput } from '../core/input.js';
import { optimize } from '../core/optimizer.js';
import { evaluateLayout } from '../core/bond.js';
import { phaseOf } from '../core/quest.js';
import { prepareSupport } from './supportLayouts.js';
import { searchSettings } from './search.js';
import { replayRequest, checkReplay } from './substitutes.js';
import { lockedCE } from './ceLocks.js';
import { verified } from './verifiedBond.js';
export { lockedCE, adjustableFront } from './ceLocks.js';

// 礼装攻击力：和 Laplace 相同的算法（engine/lib/models/gamedata/const_data.dart SvtExpData.from）。
// 某等级攻击力 = 基础 + (满级 − 基础) × 曲线值 ÷ 1000（整除）。曲线表在引擎数据 constData.svtExp。
export function ceAtkTable(dataDir) {
  const ces = new Map();
  for (const f of readdirSync(dataDir).filter((f) => /^craftEssences\.\d+\.json$/.test(f))) {
    const raw = JSON.parse(readFileSync(join(dataDir, f), 'utf8'));
    for (const c of Array.isArray(raw) ? raw : Object.values(raw)) ces.set(c.id, c);
  }
  const curves = JSON.parse(readFileSync(join(dataDir, 'constData.json'), 'utf8')).svtExp ?? {};
  return ceAtkFrom(ces, curves);
}
export function ceAtkFrom(ces, curves) {
  return (id, lv) => {
    const c = ces.get(id);
    if (!c) return null;
    const curve = curves[c.growthCurve];
    if (!curve?.curve?.length) return null;
    const skip = curve.lv?.[0] === 0 ? 1 : 0;
    const values = curve.curve.slice(skip);
    const e = values[Math.max(0, Math.min(values.length - 1, (lv ?? 1) - 1))];
    return c.atkBase + Math.trunc(((c.atkMax - c.atkBase) * e) / 1000);
  };
}

// 一位前排的攻击力下限：候选档（不含当前及以上）从低到高排好，二分找最低能过的一档。
// test(tier) 返回 true 表示用这一档重放通过。假设攻击力越高越不会更差；每个结论都有一次真实通过的重放作依据。
export async function lowestTier(tiers, test) {
  let lo = 0, hi = tiers.length - 1, best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (await test(tiers[mid])) { best = tiers[mid]; hi = mid - 1; }
    else lo = mid + 1;
  }
  return best;
}

export async function frontCeFloors({ entry, quest, locks = {}, settings, restr, account, data, engine, dataDir, atk: atkFn, signal, onProgress = () => {}, topN = 400 }) {
  // 新实战计算的结果（SPEC 第 10 节 2026-12-10）：按新打法的规则，换了礼装就把原来那套打法照搬打一遍（最弱牌规则）
  const weak = entry?.verification?.kind === 'practical';
  if (weak ? !entry.verification.fixedPlan : entry?.verification?.kind !== 'byHand' || !entry.verification.strategy) throw Error('只能给已经用手牌验证过关的结果做');
  if (!entry.battleTeam || !entry.currentTeam) throw Error('请重新搜索以保存完整出击配置');
  const atk = atkFn ?? ceAtkTable(dataDir);
  const base = replayRequest({ entry, quest, data, account, locks, baseOnly: true });
  const strategy = entry.verification.strategy, coverage = base.options?.coverage;
  const stopped = () => signal?.aborted;
  let replays = 0;
  async function passes(team) {
    if (stopped()) throw Error('已停止');
    replays++;
    if (weak) {
      const v = entry.verification;
      // 在精细降配里（用户 2026-12-10）：技能、宝具照原打法，普通卡按最弱牌规则当场判断（不带记录里的卡和每面级别）
      const plan = { ...v.fixedPlan, fixedTurns: v.fixedPlan.fixedTurns.map(({ cards, level, ...t }) => t) };
      const q = await engine.request({ quest: base.quest, mysticCode: base.mysticCode, options: v.request.options, team: team.slice(0, 3), mode: 'planCheck', plan });
      return !!(q?.ok && q.plan?.fixedWeakHand && q.plan?.fixedCards && verified(q.plan));
    }
    const req = { ...base, team, mode: 'replayHands', strategy };
    const r = await engine.request({ ...req, budgetSeconds: 120 });
    return checkReplay(req, r).replayOK === true;
  }
  const pinned = settings.cells ?? [];
  const front = base.team.slice(0, 3);
  const ceAtkOf = (ce) => (ce?.id == null ? 0 : atk(ce.id, ce.lv) ?? 0);
  // 候选：账号里的羁绊礼装副本（按副本的实际等级），以及“不带礼装”。
  const bondIds = new Set(data.ces.filter((c) => c.bond).map((c) => c.id));
  const copies = [];
  for (const [id, a] of Object.entries(account.ces ?? {})) {
    if (!bondIds.has(+id) || !(a?.count > 0)) continue;
    for (const k of a.copies?.length ? a.copies : [{ lv: a.lv, limitCount: a.limitCount }])
      copies.push({ id: +id, lv: k.lv ?? 1, limitBreak: (k.limitCount ?? 0) >= 4 });
  }
  const tierOf = new Map([[0, null]]);
  for (const c of copies) { const v = ceAtkOf(c); if (!tierOf.has(v)) tierOf.set(v, c); }
  // 先确认原编成能重放通过，否则不往下做
  const team = structuredClone(base.team);
  if (!(await passes(team))) throw Error('原结果按保存的打法重放没有通过，请重新计算后再做');
  const floors = [null, null, null], rows = [];
  const order = [0, 1, 2].filter((i) => front[i] && !front[i].support && !lockedCE(pinned[i]))
    .sort((a, b) => ceAtkOf(front[b].ce) - ceAtkOf(front[a].ce));
  for (const i of [0, 1, 2]) {
    if (!front[i] || front[i].support) rows.push({ index: i, kind: 'support' });
    else if (lockedCE(pinned[i])) { floors[i] = null; rows.push({ index: i, kind: 'locked', ce: front[i].ce ?? null }); }
  }
  for (const i of order) {
    const current = ceAtkOf(team[i].ce);
    const tiers = [...tierOf.keys()].filter((v) => v < current).sort((a, b) => a - b);
    onProgress({ stage: 'floor', index: i, replays });
    const found = await lowestTier(tiers, async (v) => {
      const trial = structuredClone(team);
      const c = tierOf.get(v);
      if (c) trial[i].ce = { id: c.id, lv: c.lv, limitBreak: c.limitBreak }; else delete trial[i].ce;
      return passes(trial);
    });
    const floor = found ?? current;
    floors[i] = floor;
    // 后面几位在已降好的前排上继续试，所以最后一次通过的重放就是三人同时在下限的组合
    if (found != null) {
      const c = tierOf.get(found);
      if (c) team[i].ce = { id: c.id, lv: c.lv, limitBreak: c.limitBreak }; else delete team[i].ce;
    }
    rows.push({ index: i, kind: 'own', svtId: front[i].svtId, current: front[i].ce ?? null, currentAtk: ceAtkOf(front[i].ce), floor });
  }
  rows.sort((a, b) => a.index - b.index);

  // 羁绊：锁定前排三人（礼装改为程序选，锁了礼装的格子除外），助战照原结果，后排按编队锁定，其余交给羁绊计算器
  onProgress({ stage: 'bond', replays });
  const q = data.quests.find((x) => x.id === quest.id);
  const [phase] = phaseOf(q, quest.phase);
  const rq = q.kind ? null : q.r?.[phase] ?? restr ?? null;
  const ctx = searchSettings({ account, settings, data, questId: q.id, phase });
  const used = new Set();
  const internal = entry.layout.map((c) => {
    if (c?.kind !== 'own') return c;
    return { ...c, ces: (c.ces ?? []).map((id, k) => {
      if (id == null) return id;
      const b = c.ceBuilds?.[k];
      for (const [v, copy] of ctx.inv.builds) {
        if (copy.id !== id || used.has(v)) continue;
        if (b && (copy.lv !== b.lv || copy.limitBreak !== b.limitBreak)) continue;
        used.add(v);
        return v;
      }
      return id;
    }) };
  });
  const cells = internal.map((c, i) => {
    if (i < 3) {
      if (c?.kind !== 'own') return c;
      return { kind: 'own', id: c.id, ...(c.form != null && { form: c.form }), ces: c.ces.map((v, k) => (k === 0 && !lockedCE(pinned[i]) ? 'auto' : v)) };
    }
    // 助战照原结果；后排沿用编队锁定（已换算成内部副本编号），没锁的交给羁绊计算器
    return c?.kind === 'support' ? c : ctx.s.cells?.[i] ?? null;
  });
  const real = (v) => (v == null ? null : ctx.inv.builds.get(v) ?? { id: ctx.inv.real(v) });
  const prepared = prepareSupport(ctx.data, { ...ctx.s, cells, supportMlb: entry.supportMlb });
  const built = buildInput(prepared.data, prepared.settings, rq);
  if (built.error) throw Error(built.error);
  const inp = built.inp;
  const ranked = optimize({ ...inp, topN }).results;
  const valueOf = (internalCells) => { const r = evaluateLayout(inp, { cells: internalCells }); return r.problems.length ? null : r.value; };
  const decode = (internalCells) => prepared.restore(internalCells).map((c) => (c?.kind === 'own'
    ? { ...c, ces: c.ces.map((v) => (v == null ? null : real(v)?.id ?? v)), ceBuilds: c.ces.map((v) => (v == null ? null : real(v) ?? null)) } : c));
  // 羁绊礼装大多谁戴都一样（全队生效）。羁绊计算器为了快，这种互换只列一种，所以按它的列表逐个编成“重新摆”：
  // 先按攻击力从高到低，最高的几张放前排、其余放后排，前排、后排各自全排列（前排最多 6 种）；
  // 再试其余摆法（没锁礼装的格子最多 5 个，最多 120 种）：“只给本人加”的礼装（例如攻击力 500 的英灵肖像：大流士三世）
  // 戴在不拿羁绊（绊 15）的人身上羁绊会变，同攻击力里换个人戴才对。
  // 每种摆法先对前排下限，再用羁绊求值器复算，羁绊不变才算。列表按羁绊从高到低，第一个摆得成的就是这套打法下羁绊最高的编成。
  const movable = (i, c) => c?.kind === 'own' && !lockedCE(pinned[i]) && (c.ces[0] == null || bondIds.has(real(c.ces[0])?.id));
  const atkOfV = (v) => (v == null ? 0 : ceAtkOf(real(v)));
  const perms = (xs) => (xs.length <= 1 ? [xs] : xs.flatMap((x, n) => perms([...xs.slice(0, n), ...xs.slice(n + 1)]).map((p) => [x, ...p])));
  function* arrangements(internalCells) {
    const slots = internalCells.map((c, i) => (movable(i, c) ? i : -1)).filter((i) => i >= 0);
    const front = slots.filter((i) => i < 3).length;
    const items = slots.map((i) => internalCells[i].ces[0]);
    const sorted = [...items].sort((a, b) => atkOfV(b) - atkOfV(a));
    const seen = new Set();
    const make = (seq) => {
      const key = seq.join(',');
      if (seen.has(key)) return null;
      seen.add(key);
      const next = internalCells.map((c) => c && { ...c, ces: [...c.ces] });
      slots.forEach((i, n) => { next[i].ces[0] = seq[n]; });
      return next;
    };
    for (const f of perms(sorted.slice(0, front))) for (const b of perms(sorted.slice(front))) { const x = make([...f, ...b]); if (x) yield x; }
    for (const p of perms(items)) { const x = make(p); if (x) yield x; }
  }
  const fits = [];
  for (const r of ranked) {
    if (stopped()) throw Error('已停止');
    const base0 = r.layout.cells ?? r.layout;
    for (const cand of arrangements(base0)) {
      if (![0, 1, 2].every((i) => floors[i] == null || !movable(i, cand[i]) || atkOfV(cand[i].ces[0]) >= floors[i])) continue;
      if (valueOf(cand) !== r.score) continue;
      fits.push({ score: r.score, layout: decode(cand) });
      break;
    }
    if (fits.length >= 5) break;
  }
  const current = entry.scoreDetails?.value ?? entry.bond;
  let best = null, tried = 0;
  // 从羁绊最高的编成开始重放，第一个通过的就是答案（一般第一个就通过）
  for (const r of fits) {
    const layout = r.layout;
    const trial = structuredClone(base.team);
    for (const i of [0, 1, 2]) {
      const c = layout[i];
      if (c?.kind !== 'own' || lockedCE(pinned[i])) continue;
      const b = c.ceBuilds?.[0];
      if (b?.id != null) trial[i].ce = { id: b.id, lv: b.lv, limitBreak: b.limitBreak }; else delete trial[i].ce;
    }
    tried++;
    if (await passes(trial)) { best = { layout, team: trial, bond: r.score, gain: r.score - current }; break; }
  }
  return { floors: rows, best, currentBond: current, candidates: fits.length, ranked: ranked.length, tried, replays,
    note: best ? '' : fits.length ? '满足下限的前几个编成重放都没通过' : '没有满足下限的编成' };
}
