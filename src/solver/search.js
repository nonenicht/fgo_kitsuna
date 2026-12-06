// 联合搜索（需求 v7 第 9 节）：在“能通关”的配队里找羁绊最高的，按培养档分别出前 N 名。
//
// 思路（2026-12-06 和用户确认）：
//   - 只有前排三骑（含助战）、他们的礼装和魔术礼装参与战斗；后排只影响羁绊，交给原来的羁绊优化器补全。
//   - 羁绊上界：固定前排的一部分（其余格子留给优化器），优化器算出的最高羁绊就是“所有补全方式”的上界；
//     前排全部固定时就是这个前排的精确羁绊。按上界从高到低展开（分支定界），子节点先借用父节点的上界，
//     轮到它时才真正计算（懒计算），所以只有排在前面的分支才花时间。
//   - 已经找到能过的队伍后，上界不超过榜单第 N 名的分支不再展开、不做战斗模拟（用户的思路）。
//   - 冠位战：前排至少要有一骑冠位从者（用户的简化，SPEC 第 26 条）。冠位战的助战都按冠位从者算，助战在前排就满足。
//   - 战斗验证交给引擎（单队验证器）。同一个前排，助战是谁、用哪件魔术礼装、羁绊礼装格选哪种都不影响羁绊，
//     只要有一种组合能过，这个前排就能过。
//   - 培养档：先按最高档验证；最高档都过不去，更低的档也过不去（练度只升不降，多的强化不会让战斗更差）；
//     过了再逐档往下找最低能过的档。
//   - 组合太多（助战几十骑 × 魔术礼装几十件），按轮次加深：第 1 轮每个前排只试排在前面的几个助战和魔术礼装，
//     只用“只用宝具”的快速验证；没试完的前排记为“未验证完”，不算过不去，之后的轮次再补。
// 结果分开报告：战斗通过、培养档最低、羁绊名次是否已证明（v7 第 9 节第 7 条）。
import { DEFAULT_SETTINGS, buildInput, activeGrand, svtAllowed } from '../core/input.js';
import { bondNow } from './bondPool.js';
import { phaseOf } from '../core/quest.js';
import { applyAccount, engineServant } from '../account/toplogin.js';
import { TIERS, TIER_NAMES, applyTier, supportServant } from './tiers.js';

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
 *   budgetMs（默认 15 分钟）, topN（默认 5）, tiers（默认全部）,
 *   round1: { supports: 4, mcs: 3 }, verifyBudgetSec（每次验证的上限，默认 20）, log（进度回调）
 */
export async function jointSearch(o) {
  const t0 = Date.now();
  const log = o.log ?? (() => {});
  const budgetMs = o.budgetMs ?? 15 * 60 * 1000;
  const topN = o.topN ?? 5;
  const tiers = o.tiers ?? TIERS;
  const { data, account } = o;
  const round1 = { supports: 4, mcs: 3, ...(o.round1 ?? {}) };
  // 第二个队列（很可能能过的前排）试得宽一些：它们负责尽早找到能过的队伍
  const likelyLimits = { supports: 3, mcs: 8, ...(o.likely ?? {}) };
  let mcOrder = o.mysticCodes; // 下面用引擎估过伤害后重新排序
  const timeLeft = () => budgetMs - (Date.now() - t0);

  // ---------- 关卡和设置 ----------
  let s = o.settings ? { ...o.settings } : applyAccount({ ...structuredClone(DEFAULT_SETTINGS) }, account, data).settings;
  s = { ...s, questId: o.questId, questPhase: o.phase ?? null, mode: 'team', topN: 1 };
  const quest = data.quests.find((q) => q.id === o.questId);
  if (!quest) throw new Error(`没有这个关卡：${o.questId}`);
  const [phase] = phaseOf(quest, s.questPhase);
  const restr = quest.kind ? null : quest.r?.[phase] ?? null;
  const grandQuest = quest.kind === 'grand';
  const base = buildInput(data, { ...s, cells: [null, null, null, null, null, null] }, restr);
  if (base.error) throw new Error(base.error);
  const grandId = grandQuest ? activeGrand(s, quest) : null;
  const svById = new Map(data.servants.map((x) => [x.id, x]));
  // 己方候选：能编入的己方从者（含必须上场的冠位从者）
  const pool = [...new Set([...base.inp.forced, ...base.inp.pool])].filter((id) => account.servants[id]);
  const missing = [...base.inp.forced].filter((id) => !account.servants[id]);
  if (missing.length) throw new Error(`账号里没有必须上场的从者：${missing.join('、')}`);
  // 助战候选：日服全部能编入这个关卡的从者（v7：初始候选可设全图鉴）
  // 关卡规定助战只能选 NPC 时没有玩家助战（第一版不处理 NPC 助战）
  const supports = restr?.npcSupport ? [] : data.servants.filter((sv) => svtAllowed(quest, sv, restr));

  // ---------- 羁绊：固定前排一部分，其余交给优化器 ----------
  // o.bonds：BondPool（后台线程算）；没有就在主线程里算。结果按前排缓存（存的是 Promise，同一个前排只算一次）
  const bondPool = o.bonds ?? null;
  let optCalls = 0;
  const optCache = new Map();
  const bondOf = (front, supFront) => {
    const key = `${supFront ? 'F' : 'B'}:${[...front].sort((a, b) => a - b).join(',')}`;
    if (optCache.has(key)) return optCache.get(key);
    const cells = [null, null, null, null, null, null];
    front.forEach((id, i) => (cells[i] = { id, ces: ['auto', 'auto'] }));
    cells[supFront ? 2 : 5] = { kind: 'support', ces: ['auto', 'auto'] };
    optCalls++;
    const p = bondPool ? bondPool.bond({ ...s, cells }, restr) : Promise.resolve(bondNow(data, { ...s, cells }, restr));
    optCache.set(key, p);
    return p;
  };

  // ---------- 引擎上用的队伍 ----------
  const ceJson = (id, own) => {
    if (id == null) return undefined;
    if (own) {
      const c = account.ces[id];
      return { id, lv: c?.lv ?? 1, limitBreak: (c?.limitCount ?? 0) >= 4 };
    }
    return { id, limitBreak: true };
  };
  const ownBattle = (cell, tier, bondCeNp50) => {
    const sv = engineServant(account, cell.id, data, { grandQuest, ce: ceJson(cell.ces[0], true) });
    if (grandQuest && cell.id === grandId && cell.ces[1] != null) sv.equip3 = ceJson(cell.ces[1], true);
    if (sv.grand && grandQuest) {
      delete sv.bondCe;
      delete sv.bondCeNp50;
      if (bondCeNp50) sv.bondCeNp50 = true;
      else sv.bondCe = true;
    }
    return applyTier(sv, tier);
  };
  const supportBattle = (svtId, supCell, bondCeNp50) => {
    const sv = supportServant(svById.get(svtId), { grand: grandQuest, bondCeNp50 });
    const c1 = supCell?.ces?.[0];
    const c2 = supCell?.ces?.[1];
    if (c1 != null) sv.ce = ceJson(c1, false);
    if (grandQuest && c2 != null) sv.equip3 = ceJson(c2, false);
    return sv;
  };

  // ---------- 助战排序：每骑单独估一下伤害（不判断能不能过） ----------
  const probeMc = o.mysticCodes[0] ? { id: o.mysticCodes[0].id, level: o.mysticCodes[0].level } : null;
  log(`估算助战伤害（${supports.length} 骑）…`);
  const probes = await Promise.all(
    supports.map((sv) =>
      o.engine
        .request({ mode: 'probe', quest: { id: quest.id, phase }, team: [supportBattle(sv.id, null, false)], mysticCode: probeMc })
        .then((r) => ({ id: sv.id, damage: r.ok ? r.damage : -1 })),
    ),
  );
  const supportOrder = probes.sort((a, b) => b.damage - a.damage).map((p) => p.id);

  // ---------- 结果 ----------
  const lists = Object.fromEntries(tiers.map((t) => [t, []])); // 每档：{ bond, ... }
  const unresolved = []; // 没验证完的前排
  let verifies = 0;
  const nth = (t) => (lists[t].length >= topN ? lists[t][topN - 1].bond : -Infinity);
  const allFull = (ub) => tiers.every((t) => ub <= nth(t));

  // ---------- 一个完整前排的战斗验证 ----------
  // combos：(助战, 魔术礼装, 己方冠位的羁绊礼装格, 助战的羁绊礼装格)，排在前面的先试
  const combosFor = (frontCells, supFront, limits) => {
    const sups = supFront ? supportOrder.slice(0, limits.supports) : [null];
    const mcs = mcOrder.slice(0, limits.mcs);
    const ownNp = grandQuest && frontCells.some((c) => c.id === grandId) ? (limits.variants ? [false, true] : [false]) : [false];
    const supNp = grandQuest && supFront ? (limits.variants ? [false, true] : [false]) : [false];
    const out = [];
    for (const sup of sups) for (const mc of mcs) for (const a of ownNp) for (const b of supNp) out.push({ sup, mc, ownNp50: a, supNp50: b });
    return out;
  };
  const teamFor = (frontCells, supCell, combo, tier) => {
    const changes = [];
    const team = frontCells.map((c) => {
      const r = ownBattle(c, tier, combo.ownNp50);
      if (r.changes.length) changes.push({ svtId: c.id, changes: r.changes });
      return r.sv;
    });
    if (combo.sup != null) team.push(supportBattle(combo.sup, supCell, combo.supNp50));
    while (team.length < 6) team.push(null);
    return { team, changes };
  };
  const verify = async (team, mc, screen) => {
    verifies++;
    return o.engine.request({
      mode: 'verify', quest: { id: quest.id, phase }, team, mysticCode: mc ? { id: mc.id, level: mc.level } : null,
      screen, budgetSeconds: o.verifyBudgetSec ?? 20,
    });
  };

  /** 试这个前排的组合；返回每档最好的结果（能过的组合），以及有没有试完 */
  const checkFront = async (node, limits, tried = new Set()) => {
    const frontCells = node.layout.slice(0, 3).filter((c) => c?.kind === 'own');
    const supCell = node.layout.find((c) => c?.kind === 'support');
    const combos = combosFor(frontCells, node.supFront, limits).filter((c) => !tried.has(comboKey(c)));
    let best = null; // { tier, combo, result, changes }
    const top = tiers[tiers.length - 1];
    // 先按最高档同时验证一批组合（引擎有几个就一批几个），能过的再逐档往下找最低档
    const batch = Math.max(1, o.engine.workers?.length ?? 1);
    for (let i = 0; i < combos.length; i += batch) {
      if (timeLeft() <= 0) return { best, done: false, tried };
      const part = combos.slice(i, i + batch);
      part.forEach((c) => tried.add(comboKey(c)));
      const his = part.map((combo) => teamFor(frontCells, supCell, combo, top));
      const rs = await Promise.all(his.map((h, k) => verify(h.team, part[k].mc, limits.screen)));
      for (let k = 0; k < part.length; k++) {
        const combo = part[k];
        const hi = his[k];
        const r = rs[k];
        if (r.status !== 'pass') continue;
      // 找这个组合最低能过的档
      let low = { tier: top, result: r, changes: hi.changes };
      for (const t of tiers.slice(0, -1)) {
        if (best && TIERS.indexOf(t) >= TIERS.indexOf(best.tier)) break;
        const tt = teamFor(frontCells, supCell, combo, t);
        const rr = await verify(tt.team, combo.mc, limits.screen);
        if (rr.status === 'pass') {
          low = { tier: t, result: rr, changes: tt.changes };
          break;
        }
      }
      if (!best || TIERS.indexOf(low.tier) < TIERS.indexOf(best.tier)) best = { ...low, combo };
      if (best.tier === tiers[0]) return { best, done: true, tried };
      }
    }
    const all = combosFor(frontCells, node.supFront, { supports: Infinity, mcs: Infinity, variants: true });
    return { best, done: all.every((c) => tried.has(comboKey(c))) && !limits.screen, tried };
  };

  const record = (node, best) => {
    const key = frontKey(node);
    const entry = {
      key,
      bond: node.score,
      supFront: node.supFront,
      layout: node.layout,
      support: best.combo.sup,
      mysticCode: best.combo.mc ? { id: best.combo.mc.id, name: best.combo.mc.name, level: best.combo.mc.level } : null,
      ownBondCeNp50: best.combo.ownNp50,
      supportBondCeNp50: best.combo.supNp50,
      lowestTier: best.tier,
      training: best.changes,
      verification: { kind: best.result.kind, plan: best.result.plan ?? best.result.strategies, note: best.result.note },
    };
    for (const t of tiers) {
      if (TIERS.indexOf(t) < TIERS.indexOf(best.tier)) continue;
      // 同一个前排已经在榜上：新结果的最低档更低时换成新的（第 2 轮可能找到更低档能过的组合）
      const old = lists[t].findIndex((e) => e.key === key);
      if (old >= 0) {
        if (TIERS.indexOf(best.tier) < TIERS.indexOf(lists[t][old].lowestTier)) lists[t][old] = entry;
        continue;
      }
      lists[t].push(entry);
      lists[t].sort((a, b) => b.bond - a.bond);
      if (lists[t].length > topN) lists[t].length = topN;
    }
  };

  // ---------- 分支定界 ----------
  const frontSize = (supFront) => (supFront ? 2 : 3);
  const heap = new Heap((n) => n.ub);
  const rootFor = async (supFront) => {
    const P = !supFront && grandQuest && grandId ? [grandId] : [];
    const r = await bondOf(P, supFront);
    if (r) heap.push({ supFront, P, ub: r.score, exact: true });
  };
  await rootFor(true);
  await rootFor(false);
  let fronts = 0;
  const checked = new Set(); // 已经验证过的完整前排

  /** 验证一个完整前排（两个队列共用） */
  const processFront = async (full, limits = round1) => {
    const key = frontKey(full);
    if (checked.has(key)) return;
    checked.add(key);
    fronts++;
    const res = await checkFront(full, { ...limits, screen: true });
    if (res.best) record(full, res.best);
    if (!res.best || res.best.tier !== tiers[0]) {
      unresolved.push({ node: full, tried: res.tried, found: res.best?.tier ?? null });
    }
    if (fronts % 10 === 0) {
      log(`已看 ${fronts} 个前排，羁绊上界 ${heap.size ? heap.peek().ub : '-'}，各档已找到 ${tiers.map((t) => `${TIER_NAMES[t]} ${lists[t].length}`).join('、')}，用时 ${((Date.now() - t0) / 1000).toFixed(0)} 秒`);
    }
  };

  // ---------- 第二个队列：先找“很可能能过”的前排，尽早有一个下界（v7 11.2） ----------
  // 每骑己方从者单独估伤害；前排按“伤害最高的那骑 + 第二骑的四分之一”排序。只影响先后，不影响结果对不对：
  // 一个前排只有在羁绊上界超不过榜单第 N 名时才会被跳过。
  log(`估算己方从者伤害（${pool.length} 骑）…`);
  const ownProbe = new Map(
    await Promise.all(
      pool.map((id) =>
        o.engine
          .request({ mode: 'probe', quest: { id: quest.id, phase }, team: [engineServant(account, id, data, { grandQuest })], mysticCode: probeMc })
          .then((r) => [id, r.ok ? r.damage : 0]),
      ),
    ),
  );
  // 魔术礼装排序：用“伤害最高的己方从者 + 伤害最高的助战”试每件魔术礼装，按伤害排（充能的按充能量加权，
  // 因为单独估伤害时 NP 是直接设满的，看不出充能的作用）。只影响先后。
  const topOwn = [...pool].sort((x, y) => ownProbe.get(y) - ownProbe.get(x))[0];
  const refTeam = [engineServant(account, topOwn, data, { grandQuest }), ...(supportOrder.length ? [supportBattle(supportOrder[0], null, false)] : [])];
  const mcDamage = new Map(
    await Promise.all(
      o.mysticCodes.map((m) =>
        o.engine
          .request({ mode: 'probe', quest: { id: quest.id, phase }, team: refTeam, mysticCode: { id: m.id, level: m.level } })
          .then((r) => [m.id, r.ok ? r.damage : 0]),
      ),
    ),
  );
  const npCharge = (m) => (m.effects ?? []).filter((e) => e.key.startsWith('gainNp|')).reduce((a, e) => a + e.value, 0) / 100;
  mcOrder = [...o.mysticCodes].sort((x, y) => mcDamage.get(y.id) * (1 + npCharge(y) / 100) - mcDamage.get(x.id) * (1 + npCharge(x) / 100));
  log(`魔术礼装排序：${mcOrder.slice(0, 8).map((m) => m.name).join('、')}…`);

  const likely = [];
  // 只用伤害最高的 40 骑组合（不限职阶的关卡候选可能有几百骑，三骑的组合太多）；冠位从者总在里面
  const strong = [...pool].sort((x, y) => ownProbe.get(y) - ownProbe.get(x)).slice(0, 40);
  if (grandId && !strong.includes(grandId)) strong.push(grandId);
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
  likely.sort((x, y) => y.h - x.h);
  let li = 0;
  let turn = 0;

  log(`开始搜索：己方候选 ${pool.length} 骑，助战候选 ${supports.length} 骑，魔术礼装 ${o.mysticCodes.length} 件`);
  while (heap.size && timeLeft() > 0) {
    // 两个队列轮流：还没找到任何能过的队伍时，四次里三次从“很可能能过”的队列取（尽快有下界）；找到以后一半一半
    const noneFound = tiers.every((t) => lists[t].length === 0);
    const useLikely = li < likely.length && (noneFound ? turn % 4 !== 0 : turn % 2 === 1);
    turn++;
    if (useLikely) {
      const f = likely[li++];
      if (checked.has(frontKey(f))) continue;
      const ex = await bondOf(f.P, f.supFront);
      if (!ex || allFull(ex.score)) continue; // 羁绊超不过榜单，不用验证
      await processFront({ supFront: f.supFront, P: f.P, ub: ex.score, score: ex.score, layout: ex.layout }, likelyLimits);
      continue;
    }
    const node = heap.peek();
    if (allFull(node.ub)) break;
    heap.pop();
    if (!node.exact) {
      const r = await bondOf(node.P, node.supFront);
      if (r) heap.push({ ...node, ub: r.score, exact: true, layout: r.layout });
      continue;
    }
    if (node.P.length < frontSize(node.supFront)) {
      // 展开：再固定一骑（按候选池顺序只往后取，避免重复）
      const forced = !node.supFront && grandQuest && grandId ? grandId : null;
      const free = node.P.filter((id) => id !== forced).map((id) => pool.indexOf(id));
      const from = free.length ? Math.max(...free) + 1 : 0;
      for (let k = from; k < pool.length; k++) {
        const id = pool[k];
        if (node.P.includes(id)) continue;
        const P = [...node.P, id];
        heap.push({ supFront: node.supFront, P, ub: node.ub, exact: false });
        if (bondPool) bondOf(P, node.supFront); // 有后台线程时先开始算，轮到它时多半已经算好
      }
      continue;
    }
    // 完整前排
    if (grandQuest && !node.supFront && !node.P.includes(grandId)) continue; // 前排没有冠位从者
    const exact = await bondOf(node.P, node.supFront);
    await processFront({ ...node, score: exact.score, layout: exact.layout });
  }
  const searchedAll = heap.size === 0 || allFull(heap.peek().ub);

  // ---------- 第 2 轮：没验证完的前排，按羁绊从高到低补试其余组合（仍只用宝具） ----------
  unresolved.sort((a, b) => b.node.score - a.node.score);
  for (const u of unresolved) {
    if (timeLeft() <= 0) break;
    const worth = tiers.some((t) => (u.found == null || TIERS.indexOf(u.found) > TIERS.indexOf(t)) && u.node.score > nth(t));
    // 已经上榜、但最低档不是“当前配置”的前排也要试完：第 1 轮只试了部分组合，别的组合可能在更低的档就能过，
    // 不试完的话榜上写的“最低档”会偏高
    const key = frontKey(u.node);
    const listed = tiers.some((t) => lists[t].some((e) => e.key === key));
    if (!worth && !listed) continue;
    const res = await checkFront(u.node, { supports: Infinity, mcs: Infinity, variants: true, screen: true }, u.tried);
    if (res.best) record(u.node, res.best);
    u.found = res.best?.tier ?? u.found;
    u.round2 = res.done || res.tried.size;
  }

  // ---------- 报告 ----------
  const openUb = heap.size ? heap.peek().ub : null; // 没展开的分支里最高的羁绊上界
  const pending = unresolved.filter((u) => u.found !== tiers[0]);
  const proof = Object.fromEntries(
    tiers.map((t) => {
      const better = pending.filter((u) => (u.found == null || TIERS.indexOf(u.found) > TIERS.indexOf(t)) && u.node.score > nth(t));
      return [t, {
        proven: searchedAll && better.length === 0 && lists[t].length > 0,
        // 还可能有更高羁绊的地方：没展开的分支、只用宝具没找到打法的前排（可能要补刀，或没试完的助战/魔术礼装）
        openBound: openUb,
        unverifiedAbove: better.slice(0, 10).map((u) => ({ bond: u.node.score, front: u.node.P })),
      }];
    }),
  );
  return {
    quest: { id: quest.id, name: quest.jp, phase },
    tiers: Object.fromEntries(tiers.map((t) => [t, { name: TIER_NAMES[t], results: lists[t], ...proof[t] }])),
    stats: { ms: Date.now() - t0, fronts, verifies, optimizerCalls: optCalls, pool: pool.length, supports: supports.length, searchedAll },
    assumptions: [
      '后排不参与战斗（第一版不换人；后排被动没有算进战斗）',
      '多开技能、多一些强化不会让战斗更差（剪枝和培养档用到）',
      '只用宝具的打法清不掉的前排，第一版没有逐手牌验证，记为“未验证”',
      '培养档按各档常规值验证（基础预设通过），没有逐项降配',
      '同一前排的羁绊礼装放在谁身上由羁绊优化器决定，没有为了战斗换礼装位置',
    ],
  };
}

const frontKey = (n) => `${n.supFront ? 'F' : 'B'}:${[...n.P].sort((a, b) => a - b).join(',')}`;
const comboKey = (c) => `${c.sup}|${c.mc?.id}|${c.ownNp50}|${c.supNp50}`;

