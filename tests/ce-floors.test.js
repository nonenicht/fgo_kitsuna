// 精细降配的前排礼装攻击力（src/solver/ceFloors.js，SPEC 第 10 节 2026-12-08）
import { describe, expect, it } from 'vitest';
import { ceAtkFrom, lowestTier, frontCeFloors } from '../src/solver/ceFloors.js';
import { evaluateLayout } from '../src/core/bond.js';
import { engineServant } from '../src/account/toplogin.js';
import { applyBattleBoards } from '../src/solver/battleOptions.js';
import { DEFAULT_SETTINGS, buildInput } from '../src/core/input.js';
import { optimize } from '../src/core/optimizer.js';

describe('礼装攻击力和下限', () => {
  it('按 Laplace 的公式算各级攻击力：基础 + (满级 − 基础) × 曲线 ÷ 1000', () => {
    const curves = { 7: { lv: [0, 1, 2, 3], curve: [0, 0, 500, 1000] } };
    const ces = new Map([[1, { id: 1, atkBase: 100, atkMax: 2000, growthCurve: 7 }], [2, { id: 2, atkBase: 0, atkMax: 0, growthCurve: 7 }]]);
    const atk = ceAtkFrom(ces, curves);
    expect(atk(1, 1)).toBe(100);
    expect(atk(1, 2)).toBe(1050);
    expect(atk(1, 3)).toBe(2000);
    expect(atk(1, 99)).toBe(2000);
    expect(atk(2, 3)).toBe(0);
    expect(atk(9, 1)).toBeNull();
  });
  it('二分找最低能过的一档；都不过时返回空', async () => {
    const tiers = [0, 500, 1000, 2000];
    let n = 0;
    expect(await lowestTier(tiers, async (v) => { n++; return v >= 1000; })).toBe(1000);
    expect(n).toBeLessThanOrEqual(3);
    expect(await lowestTier(tiers, async () => false)).toBeNull();
    expect(await lowestTier(tiers, async () => true)).toBe(0);
    expect(await lowestTier([], async () => true)).toBeNull();
  });
});

// 合成数据（和真实数据一样：全队按百分比加，“只给装备者”的只有固定值）：六骑都有特性 7。
// 羁绊最高的几张礼装攻击力都低。假引擎：第 1 位前排的礼装攻击力 ≥ 1000 才能重放通过，其余两位不要求。
const group = (t, ...appearances) => ({ t, appearances });
const pt = (v) => ({ kind: 'pct', v, to: 'pt', cond: [[7]] });
const selfFlat = (v) => ({ kind: 'flat', v, to: 'self' }); // 和真实数据（英灵肖像：大流士三世）一样没有条件
const ids = [1, 2, 3, 4, 5, 6];
const CES = { 41: [0, pt(300)], 45: [0, pt(250)], 46: [0, pt(200)], 47: [500, pt(150)], 48: [0, selfFlat(100)], 42: [2000, pt(50)], 43: [1000, pt(20)] };
const ATK = Object.fromEntries(Object.entries(CES).map(([id, [a]]) => [id, a]));
const baseData = {
  servants: ids.map((id) => ({ id, cost: 2, r: 5, forms: [group([7], { lc: 0 })] })),
  ces: Object.entries(CES).map(([id, [, e]]) => ({ id: +id, cost: 1, bond: { base: e, mlb: e } })),
  quests: [{ id: 91, bond: 1000 }],
};
const account = {
  kind: 'kitsuna-account', region: 'JP', bond: {}, classBoards: {}, grands: [], mysticCodes: {},
  servants: Object.fromEntries(ids.map((svtId) => [svtId, { svtId, limitCount: 4, lv: 90, tdLv: 1, skillLvs: [10, 10, 10],
    appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000, cardStrengthens: [0, 0, 0, 0, 0] }])),
  ces: Object.fromEntries(Object.keys(CES).map((id) => [id, { count: 1, lv: 100, limitCount: 4, copies: [{ lv: 100, limitCount: 4 }] }])),
};
const atk = (id) => ATK[id] ?? null;
const quest = { id: 91, phase: 1, proveHands: true, battleOptions: { coverage: 100 } };
// b：这一格保存的礼装副本（编队锁定的礼装是锁定副本），不给就是账号里满破 100 级的那张
const own = (id, ce, b) => ({ kind: 'own', id, form: 0, ces: [ce, null], ceBuilds: [ce == null ? null : b ?? { id: ce, lv: 100, limitBreak: true }, null] });
const build = (c) => applyBattleBoards(engineServant(account, c.id, baseData, { ce: c.ces[0] == null ? undefined : { ...c.ceBuilds[0] } }), false, quest.battleOptions);
const strategy = { model: 'simple-1', program: {} };
const pass = { ok: true, status: 'pass', kind: 'byHand', proofModel: 'hands-v1', replayVerified: true, strategy, coveragePercent: 100, coverageFraction: ['1', '1'] };

// need：假引擎要求第几位前排礼装攻击力 ≥ 1000；init：原结果五位己方的礼装；capped：账号里羁绊已满（绊 15 到上限）的从者；
// atkOf：礼装攻击力；data：换一组礼装效果
async function run(cells, { need = 0, init = [42, 43, 47, 45, null], capped = [], atkOf = atk, data = baseData, builds = {} } = {}) {
  const atk = atkOf;
  // 搜索的绊 15 来自账号的羁绊数据（searchSettings），求值器用同样的设置
  const acc = { ...account, bond: Object.fromEntries(capped.map((id) => [id, { rank: 15, max: 15 }])) };
  const bond15 = Object.fromEntries(capped.map((id) => [id, 1]));
  const settings = { ...DEFAULT_SETTINGS, questId: 91, mode: 'team', supportMode: 'list', friendCEs: [], cells, bond15 };
  const layout = [...init.map((ce, i) => own(i + 1, ce, builds[i])), { kind: 'support', ces: [null] }];
  const currentTeam = [...layout.slice(0, 3).map(build), null, null, null];
  const inp = buildInput(data, { ...settings, account: acc, cells: [null, null, null, null, null, null] }, null).inp;
  const value = (l) => evaluateLayout(inp, { cells: l });
  const current = value(layout).value;
  const entry = { layout, currentTeam, battleTeam: structuredClone(currentTeam), support: 6, supFront: false, lowestTier: 'custom',
    scoreDetails: { value: current }, verification: { kind: 'byHand', strategy } };
  const seen = [];
  const engine = { async request(q) {
    expect(q.mode).toBe('replayHands');
    seen.push(q.team.slice(0, 3).map((x) => x?.ce?.id ?? null));
    return (atk(q.team[need]?.ce?.id) ?? 0) >= 1000 ? pass : { ok: true, status: 'notFound', proofModel: 'hands-v1' };
  } };
  const r = await frontCeFloors({ entry, quest, settings, account: acc, data, engine, atk });
  // 暴力穷举（不用羁绊计算器）：后排两格从剩下的从者里选或空着，礼装逐一分给每个人（可以不带），
  // 锁定的格子礼装不变，取“第 need 位礼装攻击力 ≥ 1000”里羁绊最高的
  const pool = [...Object.keys(CES).map(Number), null];
  let brute = -Infinity;
  const backs = [[null, null], ...[4, 5, 6].flatMap((a) => [[a, null], ...[4, 5, 6].filter((b) => b > a).map((b) => [a, b])])];
  for (const back of backs) {
    const members = [1, 2, 3, ...back.filter((x) => x != null)];
    (function assign(k, used, picked) {
      if (k === members.length) {
        if ((atk(picked[need]) ?? 0) < 1000) return;
        const l = [...[0, 1, 2].map((i) => own(members[i], picked[i])), ...back.map((id) => (id == null ? null : own(id, picked[members.indexOf(id)]))), { kind: 'support', ces: [null] }];
        const res = value(l);
        if (!res.problems.length) brute = Math.max(brute, res.value);
        return;
      }
      const fixed = k < 3 && cells[k]?.kind === 'own' && cells[k].ces?.[0] !== 'auto' && cells[k].ces?.[0] !== undefined ? [cells[k].ces[0]] : pool;
      for (const c of fixed) if (c == null || !used.has(c)) assign(k + 1, c == null ? used : new Set([...used, c]), [...picked, c]);
    })(0, new Set(), []);
  }
  return { r, seen, current, brute, value };
}

describe('前排礼装攻击力下限和按下限分配礼装', () => {
  it('找出第 1 位至少 1000、另两位不带也行；分配结果满足下限，且等于暴力穷举的最高羁绊', async () => {
    const { r, current, brute, value } = await run([null, null, null, null, null, null]);
    const floor = Object.fromEntries(r.floors.filter((f) => f.kind === 'own').map((f) => [f.index, f.floor]));
    expect(floor).toEqual({ 0: 1000, 1: 0, 2: 0 });
    expect(r.best).toBeTruthy();
    expect(atk(r.best.layout[0].ces[0])).toBeGreaterThanOrEqual(1000);
    expect(r.best.bond).toBe(brute);
    expect(value(r.best.layout.map((c) => c && (c.kind === 'own' ? own(c.id, c.ces[0]) : c))).value).toBe(r.best.bond);
    expect(r.best.bond).toBeGreaterThan(current);
    expect(r.best.gain).toBe(r.best.bond - current);
  });
  it('编队里锁定了礼装的前排不找下限，分配时保持锁定的那张', async () => {
    const cells = [null, { kind: 'own', id: 2, ces: [43, null] }, null, null, null, null];
    const { r, seen, brute } = await run(cells);
    expect(r.floors.find((f) => f.index === 1).kind).toBe('locked');
    expect(r.best.layout[1].ces[0]).toBe(43);
    // 锁定的第 2 位在每次重放里都保持原来的礼装
    expect(seen.every((t) => t[1] === 43)).toBe(true);
    expect(r.best.bond).toBe(brute);
  });
  it('前排锁了两张、只剩一张能调：只给这一位找下限，分配时锁定的两张不动', async () => {
    const cells = [{ kind: 'own', id: 1, ces: [42, null] }, { kind: 'own', id: 2, ces: [47, null] }, null, null, null, null];
    const { r, seen, brute, value } = await run(cells, { need: 2, init: [42, 47, 43, 45, null] });
    expect(r.floors.filter((f) => f.kind === 'locked').map((f) => f.index)).toEqual([0, 1]);
    expect(r.floors.find((f) => f.index === 2)).toMatchObject({ kind: 'own', floor: 1000 });
    expect(seen.every((t) => t[0] === 42 && t[1] === 47)).toBe(true);
    expect(r.best.layout[0].ces[0]).toBe(42);
    expect(r.best.layout[1].ces[0]).toBe(47);
    expect(atk(r.best.layout[2].ces[0])).toBeGreaterThanOrEqual(1000);
    expect(r.best.bond).toBe(brute);
    expect(value(r.best.layout.map((c) => c && (c.kind === 'own' ? own(c.id, c.ces[0]) : c))).value).toBe(r.best.bond);
  });
  it('前排两位绊 15、“只给本人加”的礼装攻击力 500：不能戴在绊 15 的人身上，仍等于暴力穷举', async () => {
    // 和真实数据一样，这张礼装攻击力 500。这里把它的固定值调到 1500，最优编成必须用它。
    // 只按攻击力摆，它排第二，会被放到前排；前排能戴它的只有第 1 位，可第 1 位要 1000 以上。要靠后补的摆法把它换到后排
    const atkOf = (id) => (id === 48 ? 500 : atk(id));
    const data = { ...baseData, ces: baseData.ces.map((c) => (c.id === 48 ? { ...c, bond: { base: selfFlat(1500), mlb: selfFlat(1500) } } : c)) };
    const { r, brute, value } = await run([null, null, null, null, null, null], { capped: [2, 3], atkOf, data });
    expect(r.floors.find((f) => f.index === 0).floor).toBe(1000);
    expect(r.best.bond).toBe(brute);
    expect(value(r.best.layout.map((c) => c && (c.kind === 'own' ? own(c.id, c.ces[0]) : c))).value).toBe(r.best.bond);
    const wearer = r.best.layout.find((c) => c?.kind === 'own' && c.ces[0] === 48);
    expect([1, 4, 5, 6]).toContain(wearer?.id);
  });
});

// 锁定礼装（SPEC 第 10 节 2026-12-11）：锁定的礼装按格子里填的突破和等级，和账号无关；账号里有同名的就占用一张
describe('前排礼装攻击力：锁定礼装按填的值', () => {
  it('账号里没有的礼装也能锁：锁定的那位不动，分配结果和暴力穷举一样', async () => {
    const data = { ...baseData, ces: [...baseData.ces, { id: 49, cost: 1, bond: { base: pt(120), mlb: pt(120) } }] };
    const lockedBuild = { id: 49, lv: 100, limitCount: 4, limitBreak: true, locked: true };
    const cells = [null, { kind: 'own', id: 2, ces: [49, null], ceStats: [{ limitCount: 4, lv: 100 }, null] }, null, null, null, null];
    const { r, seen, brute, value } = await run(cells, { data, init: [42, 49, 47, 45, null], builds: { 1: lockedBuild } });
    expect(r.floors.find((f) => f.index === 1).kind).toBe('locked');
    expect(seen.every((t) => t[1] === 49)).toBe(true);
    expect(r.best.layout[1].ces[0]).toBe(49);
    expect(r.best.layout[1].ceBuilds[0]).toEqual(lockedBuild);
    expect(r.best.bond).toBe(brute);
    expect(value(r.best.layout.map((c) => c && (c.kind === 'own' ? own(c.id, c.ces[0]) : c))).value).toBe(r.best.bond);
    expect(r.best.ceTraining).toEqual([]);
  });
  it('锁定占用了账号里唯一的那张：别人不能再戴，下限和分配都只用剩下的', async () => {
    const lockedBuild = { id: 42, lv: 100, limitCount: 4, limitBreak: true, locked: true };
    const cells = [null, { kind: 'own', id: 2, ces: [42, null], ceStats: [{ limitCount: 4, lv: 100 }, null] }, null, null, null, null];
    const { r, seen, brute } = await run(cells, { init: [43, 42, 47, 45, null], builds: { 1: lockedBuild } });
    // 第 1 位要 1000 以上，42 被锁定占用了，只剩 43
    expect(r.floors.find((f) => f.index === 0).floor).toBe(1000);
    expect(seen.every((t) => t[1] === 42 && t[0] !== 42)).toBe(true);
    expect(r.best.layout.filter((c) => c?.kind === 'own' && c.ces[0] === 42).map((c) => c.id)).toEqual([2]);
    expect(r.best.layout[0].ces[0]).toBe(43);
    expect(r.best.bond).toBe(brute);
  });
});

// 新实战计算（SPEC 第 10 节 2026-12-11）：培养面板勾了“礼装等级 · 允许升级”，没锁定的礼装按账号那张的突破能升到的最高等级上场，
// 前排礼装攻击力的候选、试的队伍、最后的队伍都按这个等级；要升的列进 ceTraining。旧算法、不勾都按账号的等级。
describe('前排礼装攻击力：新实战计算按上场等级', () => {
  // 礼装攻击力和等级成正比（满级是表里的值）
  const atkLv = (id, lv) => (ATK[id] == null ? null : Math.floor((ATK[id] * (lv ?? 1)) / 100));
  const data = { ...baseData, ces: baseData.ces.map((c) => ({ ...c, r: 5 })) };
  const acc = { ...account, ces: Object.fromEntries(Object.keys(CES).map((id) => [id, { count: 1, lv: 60, limitCount: 4, copies: [{ lv: 60, limitCount: 4 }] }])) };
  const route = { proof: 'cards-v2', ok: true, level: 'np', fixedWeakHand: true,
    turns: [{ skills: [], attack: { target: 0, cards: [{ svt: 0, np: true }] } }], waves: [{ level: 'np' }] };
  async function practical(raise) {
    const settings = { ...DEFAULT_SETTINGS, questId: 91, mode: 'team', supportMode: 'list', friendCEs: [], cells: [null, null, null, null, null, null],
      training: raise ? { limits: { ce: true } } : {} };
    const copy = (ce) => ({ id: ce, lv: 60, limitCount: 4, limitBreak: true });
    const layout = [...[42, 43, 47, 45, null].map((ce, i) => own(i + 1, ce, ce == null ? null : copy(ce))), { kind: 'support', ces: [null] }];
    const battleTeam = [...layout.slice(0, 3).map((c) => applyBattleBoards(engineServant(acc, c.id, data,
      { ce: { id: c.ces[0], lv: raise ? 100 : 60, limitBreak: true } }), false, quest.battleOptions)), null, null, null];
    const currentTeam = battleTeam.map((t) => t && { ...t, ce: { ...t.ce, lv: 60 } });
    const inp = buildInput(data, { ...settings, cells: [null, null, null, null, null, null] }, null).inp;
    const entry = { layout, currentTeam, battleTeam, support: null, supFront: false, lowestTier: raise ? 'custom' : 'current',
      scoreDetails: { value: evaluateLayout(inp, { cells: layout }).value },
      verification: { kind: 'practical', fixedPlan: { critAll: 42, waves: [], fixedTurns: [] },
        request: { quest: { id: 91, phase: 1 }, team: battleTeam, mysticCode: null, options: {} } } };
    const seen = [];
    const engine = { async request(q) {
      expect(q.mode).toBe('planCheck');
      seen.push(q.team.map((x) => x?.ce ?? null));
      return { ok: true, plan: (atkLv(q.team[0]?.ce?.id, q.team[0]?.ce?.lv) ?? 0) >= 1000 ? route : { fixedWeakHand: true, ok: false, reason: '不够' } };
    } };
    const r = await frontCeFloors({ entry, quest: { id: 91, phase: 1 }, settings, account: acc, data, engine, atk: atkLv });
    return { r, seen };
  }
  it('勾了允许升级：按满级 100 试，最后的队伍也是 100 级，列出要从 60 升到 100 的礼装', async () => {
    const { r, seen } = await practical(true);
    expect(r.floors.find((f) => f.index === 0).floor).toBe(1000);
    expect(seen.flat().filter(Boolean).every((ce) => ce.lv === 100)).toBe(true);
    expect(r.best).toBeTruthy();
    expect(r.best.team.slice(0, 3).filter((t) => t.ce).every((t) => t.ce.lv === 100)).toBe(true);
    const worn = [0, 1, 2].filter((i) => r.best.layout[i].ces[0] != null);
    expect(r.best.ceTraining).toEqual(worn.map((i) => ({ index: i, ceId: r.best.layout[i].ces[0], from: 60, to: 100 })));
    expect(r.best.hint).toBeTruthy();
  });
  it('不勾：按账号的 60 级试，没有要升的礼装', async () => {
    const { r, seen } = await practical(false);
    // 60 级时 42 是 1200、43 是 600：第 1 位的下限就是现在的 1200
    expect(r.floors.find((f) => f.index === 0).floor).toBe(1200);
    expect(seen.flat().filter(Boolean).every((ce) => ce.lv === 60)).toBe(true);
    expect(r.best.ceTraining).toEqual([]);
  });
});
