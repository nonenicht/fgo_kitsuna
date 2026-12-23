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
import { prepareSupport, lockedSupportMlb } from './supportLayouts.js';
import { searchSettings } from './search.js';
import { locksForParty } from './lockedFront.js';
import { replayRequest, checkReplay } from './substitutes.js';
import { lockedCE } from './ceLocks.js';
import { ceUseLevel } from './ceStats.js';
import { supportFields } from '../core/support.js';
import { supportCeLocks } from './supportConfig.js';
import { verified,hintPlanOf } from './verifiedBond.js';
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
  // 助战格锁定的礼装按编队里填的突破和等级重建（supportConfig.js 的 supportCeStats）
  const grandQuest = data.quests.find((x) => x.id === quest.id)?.kind === 'grand';
  const base = replayRequest({ entry, quest, data, account, locks: { ...locks, ...supportCeLocks(supportFields(settings ?? {}), grandQuest ? 2 : 1) }, baseOnly: true });
  const strategy = entry.verification.strategy, coverage = base.options?.coverage;
  const stopped = () => signal?.aborted;
  let replays = 0,failure=null;const replayMemo=new Map(),proofs=new Map();
  async function passes(team){
    const key=JSON.stringify(weak?team.slice(0,3):team);
    if(!replayMemo.has(key))replayMemo.set(key,run(team));
    return replayMemo.get(key);
  }
  async function run(team) {
    if (stopped()) throw Error('已停止');
    replays++;
    if (weak) {
      const v = entry.verification;
      // 在精细降配里（用户 2026-12-10）：技能、宝具照原打法，普通卡按最弱牌规则当场判断（不带记录里的卡和每面级别）
      const plan = v.fixedPlan;
      const q = await engine.request({ quest: base.quest, mysticCode: base.mysticCode, options: v.request.options, team: team.slice(0, 3), mode: 'planCheck', plan });
      if(!q?.ok)throw Error(q?.error??'引擎请求失败');
      if(!q.plan?.fixedWeakHand||!verified(q.plan)){failure=q.plan?.reason??'未取得新版覆盖证明';return false;}
      proofs.set(JSON.stringify(team.slice(0,3)),hintPlanOf(q.plan,[0,1,2],[0,1,2]));
      return true;
    }
    const req = { ...base, team, mode: 'replayHands', strategy };
    const r = await engine.request({ ...req, budgetSeconds: 120 });
    return checkReplay(req, r).replayOK === true;
  }
  const pinned = locksForParty(settings.cells ?? [],entry.layout,settings.supportLock);
  if(pinned!==settings.cells)settings={...settings,cells:pinned};
  const front = base.team.slice(0, 3);
  const ceAtkOf = (ce) => (ce?.id == null ? 0 : atk(ce.id, ce.lv) ?? 0);
  // 羁绊用的库存，和这条结果算的时候同一套设置：编队锁定的礼装是单独的锁定副本，锁定占用的账号副本别人不能用
  const q = data.quests.find((x) => x.id === quest.id);
  const [phase] = phaseOf(q, quest.phase);
  const rq = q.kind ? null : q.r?.[phase] ?? restr ?? null;
  const ctx = searchSettings({ account, settings, data, questId: q.id, phase });
  // 新实战计算里没锁定的己方礼装按几级上场（SPEC 第 10 节 2026-12-11，ceStats.js 的 ceUseLevel）：
  // 这条结果算的时候培养面板勾了“礼装等级 · 允许升级”，就按账号里那张的突破能升到的最高等级；不勾、旧算法都按副本的等级。
  const ceOpts = { raise: weak && !!settings.training?.limits?.ce, training: account.training };
  const useLv = (b) => (b?.lv == null ? b?.lv : ceUseLevel(data, b, ceOpts));
  const useCe = (b) => ({ id: b.id, lv: useLv(b), limitBreak: b.limitBreak });
  // 候选：账号里还能给别人用的羁绊礼装副本（按上场的等级），以及“不带礼装”。
  const bondIds = new Set(data.ces.filter((c) => c.bond).map((c) => c.id));
  const copies = [];
  for (const [v, b] of ctx.inv.builds) {
    if (bondIds.has(b.id) && !b.locked && ctx.s.ownedCE[v] !== false) copies.push(useCe(b));
  }
  const tierOf = new Map([[0, null]]);
  for (const c of copies) { const v = ceAtkOf(c); if (!tierOf.has(v)) tierOf.set(v, c); }
  // 先确认原编成能重放通过，否则不往下做
  const team = structuredClone(base.team);
  if (!(await passes(team))) throw Error(failure??'原配置的覆盖率未通过核对');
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
    const testTier=async (v) => {
      const trial = structuredClone(team);
      const c = tierOf.get(v);
      if (c) trial[i].ce = { id: c.id, lv: c.lv, limitBreak: c.limitBreak }; else delete trial[i].ce;
      return passes(trial);
    };
    let found=null;
    for(const v of tiers)if(await testTier(v)){found=v;break;}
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
  // 结果里的真实礼装编号换回内部编号：锁定的格子用这次锁定的编号，其余按练度和突破找回同一种副本（inventory.js 的 internal）
  const internal = ctx.inv.internal(entry.layout);
  const cells = internal.map((c, i) => {
    if (i < 3) {
      if (c?.kind !== 'own') return c;
      return { kind: 'own', id: c.id, ...(c.form != null && { form: c.form }), ces: c.ces.map((v, k) => (k === 0 && !lockedCE(pinned[i]) ? 'auto' : v)) };
    }
    // 助战照原结果；后排沿用编队锁定（已换算成内部副本编号），没锁的交给羁绊计算器
    return c?.kind === 'support' ? c : ctx.s.cells?.[i] ?? null;
  });
  const real = (v) => (v == null ? null : ctx.inv.builds.get(v) ?? { id: ctx.inv.real(v) });
  // 助战礼装满不满破：结果里存的；没存时按编队助战格锁定的礼装填的突破
  const supportMlb = entry.supportMlb ?? lockedSupportMlb(supportFields(ctx.s), q.kind === 'grand' ? 2 : 1);
  const prepared = prepareSupport(ctx.data, { ...ctx.s, cells, supportMlb });
  const built = buildInput(prepared.data, prepared.settings, rq);
  if (built.error) throw Error(built.error);
  const inp = built.inp;
  const ranked = optimize({ ...inp, topN }).results;
  const valueOf = (internalCells) => { const r = evaluateLayout(inp, { cells: internalCells }); return r.problems.length ? null : r.value; };
  const decode = (internalCells) => prepared.restore(internalCells).map((c, i) => {
    // 重排礼装不改变前排出击外观。对外给出游戏数据里的原始形态下标。
    const look = i < 3 ? entry.layout[i]?.battleForm ?? base.team[i]?.battleForm : null;
    const out = look != null && c ? { ...c, battleForm: look } : c;
    if (c?.kind !== 'own') return out;
    const form = inp.servants[c.id]?.formIdxMap?.[c.form];
    return { ...out, ...(form != null && { form }), ces: c.ces.map((v) => (v == null ? null : real(v)?.id ?? v)),
      ceBuilds: c.ces.map((v) => (v == null ? null : real(v) ?? null)) };
  });
  // 羁绊礼装大多谁戴都一样（全队生效）。羁绊计算器为了快，这种互换只列一种，所以按它的列表逐个编成“重新摆”：
  // 先按攻击力从高到低，最高的几张放前排、其余放后排，前排、后排各自全排列（前排最多 6 种）；
  // 再试其余摆法（没锁礼装的格子最多 5 个，最多 120 种）：“只给本人加”的礼装（例如攻击力 500 的英灵肖像：大流士三世）
  // 戴在不拿羁绊（绊 15）的人身上羁绊会变，同攻击力里换个人戴才对。
  // 每种摆法先对前排下限，再用羁绊求值器复算，羁绊不变才算。列表按羁绊从高到低，第一个摆得成的就是这套打法下羁绊最高的编成。
  const movable = (i, c) => c?.kind === 'own' && !lockedCE(pinned[i]) && (c.ces[0] == null || bondIds.has(real(c.ces[0])?.id));
  const atkOfV = (v) => (v == null ? 0 : ceAtkOf(useCe(real(v))));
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
  let considered=0,aboveFloor=0;
  function* candidates(){
    for(const r of ranked){
      if(stopped())throw Error('已停止');
      for(const prefer of [true,false])for(const cand of arrangements(r.layout.cells??r.layout)){
        const good=[0,1,2].every(i=>floors[i]==null||!movable(i,cand[i])||atkOfV(cand[i].ces[0])>=floors[i]);
        if(good!==prefer||valueOf(cand)!==r.score)continue;
        considered++;
        if(good)aboveFloor++;
        yield {score:r.score,layout:decode(cand)};
      }
    }
  }
  const current = entry.scoreDetails?.value ?? entry.bond;
  let best = null, tried = 0;
  // 从羁绊最高的编成开始重放，第一个通过的就是答案（一般第一个就通过）
  for (const r of candidates()) {
    const layout = r.layout;
    const trial = structuredClone(base.team);
    for (const i of [0, 1, 2]) {
      const c = layout[i];
      if (c?.kind !== 'own' || lockedCE(pinned[i])) continue;
      const b = c.ceBuilds?.[0];
      if (b?.id != null) trial[i].ce = useCe(b); else delete trial[i].ce;
    }
    tried++;
    if (stopped())throw Error('已停止');
    if (await passes(trial)) {
      // 前排没锁定的礼装要先升级的（账号里那张等级低于上场等级）：交给界面列进培养
      const ceTraining = [0, 1, 2].flatMap((i) => {
        const c = layout[i], b = c?.kind === 'own' && !lockedCE(pinned[i]) ? c.ceBuilds?.[0] : null;
        const to = b && !b.locked ? useLv(b) : null;
        return to != null && b.lv != null && to > b.lv ? [{ index: i, ceId: b.id, from: b.lv, to }] : [];
      });
      best = { ...(weak&&{hint:proofs.get(JSON.stringify(trial.slice(0,3)))}),layout, team: trial, bond: r.score, gain: r.score - current, ceTraining };
      break;
    }
  }
  return { floors: rows, best, currentBond: current, candidates: considered, aboveFloor, ranked: ranked.length, tried, replays,
    note: best ? '' : considered ? '本次候选均未通过核对' : '没有满足下限的编成' };
}
