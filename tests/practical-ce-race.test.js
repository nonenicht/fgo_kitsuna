// 锁定礼装和礼装等级（SPEC 第 10 节 2026-12-11）在新实战计算的羁绊榜里：
// 实际编成复核的队伍（realTeam）用锁定礼装填的值、没锁定的按 ceUseLevel；助战格锁了没满破的礼装，羁绊按没满破算；
// 结果带 ceLocked、supportMlb；practicalEntry 把没锁定的礼装列进培养清单。
// 合成数据，引擎用假的应答（照搬核对一律通过，记下交上来的队伍）。
import { describe, it, expect } from 'vitest';
import { bondRace, SUPPORT_BASE } from '../src/solver/verifiedBond.js';
import { practicalEntry } from '../src/solver/practicalEntries.js';

const pt = (v) => ({ kind: 'pct', v, to: 'pt', cond: [[7]] });
const make = (ce42 = { base: pt(10), mlb: pt(60) }) => ({
  servants: [1, 2, 3, 4, 5, 6].map((id) => ({ id, cost: 2, r: 5, traits: [7], forms: [{ t: [7], appearances: [{ lc: 0 }] }] })),
  // 41、42 都不在礼装等级目录里，按 5 星算上限：突破 0～4 为 20/40/60/80/100
  ces: [{ id: 41, cn: '甲', cost: 1, r: 5, bond: { base: pt(50), mlb: pt(100) } }, { id: 42, cn: '乙', cost: 1, r: 5, bond: ce42 }],
  quests: [{ id: 91, bond: 1000 }],
});
const data = make();
const svt = (svtId) => ({ svtId, limitCount: 4, lv: 90, tdLv: 1, skillLvs: [10, 10, 10], appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000,
  cardStrengthens: [0, 0, 0, 0, 0], commandCodes: [null, null, null, null, null] });
// 账号：从者 1～5，礼装 41 三张（Lv60 满破），没有 42
const account = { kind: 'kitsuna-account', region: 'JP', bond: {}, classBoards: {}, grands: [], mysticCodes: {},
  servants: Object.fromEntries([1, 2, 3, 4, 5].map((id) => [id, svt(id)])),
  ces: { 41: { count: 3, lv: 60, limitCount: 4, copies: [0, 1, 2].map(() => ({ lv: 60, limitCount: 4 })) } } };
const quest = { id: 91, phase: 1 };
const route = { proof: 'cards-v2', ok: true, level: 'np', turns: [{ skills: [], attack: { target: 0, cards: [{ svt: 0, np: true }] } }], waves: [{ level: 'np', cards: [] }] };
const bench = { id: 41, lv: 100, limitBreak: true };
const six = (cells = {}) => Array.from({ length: 6 }, (_, i) => cells[i] ?? null);
const raise = { limits: { ce: true } };

async function run({ cells = six(), training, ids = [1, 2, 3], baseline, scope = 'global', supports = {}, d = data }) {
  const asks = [];
  const bond = bondRace({ data: d, account, quest, options: {}, settings: { cells, ...(training && { training }) }, scope, supports, build: () => null });
  const ask = async (req) => { asks.push(req); return { ok: true, plan: { ...route, fixedWeakHand: true } }; };
  baseline ??= ids.map((svtId) => ({ ...svt(svtId), ce: { ...bench } }));
  await bond.accept(ids, route, null, ask, () => false, baseline);
  const win = bond.report().wins[0] ?? null;
  return { bond, win, asks };
}

describe('没锁定的己方礼装按几级算', () => {
  it('勾了“礼装等级 · 允许升级”：按能升到的最高（Lv100）；和找打法时同一场战斗，不用再打；培养清单列出礼装', async () => {
    const { win, asks, bond } = await run({ training: raise });
    expect(win.team.map((t) => t.ce)).toEqual([bench, bench, bench]);
    expect(asks).toHaveLength(0);
    expect(bond.stats.reused).toBe(1);
    expect(win.ceLocked).toEqual([false, false, false]);
    expect(win.supportMlb).toEqual([true]);
    // 库存里留账号那张的等级
    expect(win.layout.slice(0, 3).map((c) => c.ceBuilds[0].lv)).toEqual([60, 60, 60]);
    const e = practicalEntry({ win, data, account, quest });
    expect(e.ceLocked).toEqual([false, false, false]);
    expect(e.currentTeam.slice(0, 3).map((t) => t.ce.lv)).toEqual([60, 60, 60]);
    expect(e.battleTeam.slice(0, 3).map((t) => t.ce.lv)).toEqual([100, 100, 100]);
    expect(e.training.map((x) => x.changes)).toEqual([['礼装 甲 Lv60→100'], ['礼装 甲 Lv60→100'], ['礼装 甲 Lv60→100']]);
    expect(e.lowestTier).toBe('custom');
    expect(e.verification.request.team.slice(0, 3).map((t) => t.ce)).toEqual([bench, bench, bench]);
  });
  it('没勾：按账号的等级（Lv60），和找打法时不同，要照搬再打一遍；没有礼装培养', async () => {
    const { win, asks } = await run({});
    const now = { id: 41, lv: 60, limitBreak: true };
    expect(asks).toHaveLength(1);
    expect(asks[0].team.slice(0, 3).map((t) => t.ce)).toEqual([now, now, now]);
    expect(win.team.map((t) => t.ce)).toEqual([now, now, now]);
    const e = practicalEntry({ win, data, account, quest });
    expect(e.training).toEqual([]);
    expect(e.lowestTier).toBe('current');
  });
  it('账号页给这张礼装设了等级上限：按上限', async () => {
    const acc = { ...account, training: { ceCaps: { 41: { lv: 80 } } } };
    const bond = bondRace({ data, account: acc, quest, options: {}, settings: { cells: six(), training: raise }, build: () => null });
    const asks = [];
    await bond.accept([1, 2, 3], route, null, async (req) => { asks.push(req); return { ok: true, plan: { ...route, fixedWeakHand: true } }; }, () => false,
      [1, 2, 3].map((id) => ({ ...svt(id), ce: { ...bench } })));
    expect(asks[0].team.slice(0, 3).map((t) => t.ce.lv)).toEqual([80, 80, 80]);
  });
});

describe('编队里锁定的己方礼装', () => {
  it('账号里没有的礼装也能锁；按填的突破和等级上场，只交 { id, lv, limitBreak }；不进培养清单', async () => {
    const cells = six({ 0: { kind: 'own', id: 1, ces: [42, null], ceStats: [{ limitCount: 3, lv: 70 }, null] } });
    const locked = { id: 42, lv: 70, limitBreak: false };
    // 找打法时（practicalRun 的 searchBuild）这一格就用锁定礼装
    const baseline = [{ ...svt(1), ce: { ...locked } }, { ...svt(2), ce: { ...bench } }, { ...svt(3), ce: { ...bench } }];
    const { win, asks } = await run({ cells, training: raise, baseline });
    expect(win).not.toBeNull();
    expect(win.team.map((t) => t.ce)).toEqual([locked, bench, bench]);
    expect(asks).toHaveLength(0); // 和找打法时同一场战斗
    expect(win.ceLocked).toEqual([true, false, false]);
    const e = practicalEntry({ win, data, account, quest });
    expect(e.currentTeam[0].ce).toEqual(locked);
    expect(e.training.map((x) => x.svtId)).toEqual([2, 3]);
  });
  it('“程序选人”格：找打法时按攻击力挑的那张，复核按填的等级（不升），也算锁定', async () => {
    const cells = six({ 0: { kind: 'ownAny', ces: [41, null], ceStats: [{ limitCount: 4, lv: 60 }, null] } });
    const { win, asks } = await run({ cells, training: raise });
    const pinned = { id: 41, lv: 60, limitBreak: true };
    expect(asks).toHaveLength(1);
    expect(win.ceLocked[win.team.findIndex((t) => t.ce?.lv === 60)]).toBe(true);
    expect(win.team.map((t) => t.ce).filter((ce) => ce.lv === 60)).toEqual([pinned]);
    const e = practicalEntry({ win, data, account, quest });
    expect(e.training.flatMap((x) => x.changes).every((c) => c === '礼装 甲 Lv60→100')).toBe(true);
    expect(e.training).toHaveLength(2);
  });
  it('锁了“不带”：上场不带礼装，也算锁定', async () => {
    const cells = six({ 0: { kind: 'own', id: 1, ces: [null, null] } });
    const { win } = await run({ cells, training: raise, baseline: [svt(1), { ...svt(2), ce: { ...bench } }, { ...svt(3), ce: { ...bench } }] });
    expect('ce' in win.team[0]).toBe(false);
    expect(win.ceLocked).toEqual([true, false, false]);
  });
});

describe('助战格锁定的礼装', () => {
  const E = SUPPORT_BASE + 6;
  const helper = { ...svt(6), support: true, ce: 'auto', ceLv: 100, ceMlb: true };
  const front = (st) => six({ 2: { kind: 'support', ces: [42, null], ceStats: [st, null] } });
  const base = (ce) => [{ ...svt(1), ce: { ...bench } }, { ...svt(2), ce: { ...bench } }, { ...helper, ce }];
  it('前排助战：按填的等级和突破上场（没满破也行），羁绊按没满破算', async () => {
    const st = { limitCount: 2, lv: 40 }, ce = { id: 42, lv: 40, limitBreak: false };
    const { ceLv, ceMlb, ...h } = helper;
    const { win } = await run({ cells: front(st), training: raise, ids: [1, 2, E], scope: 'front', supports: { [E]: helper }, baseline: base(ce) });
    expect(win).not.toBeNull();
    expect(win.team[2]).toMatchObject({ ...h, ce, support: true });
    expect(win.ceLocked).toEqual([false, false, true]);
    expect(win.supportMlb).toEqual([false]);
    // 满破的同一张羁绊更高；把 42 的满破效果换成未满破的效果，羁绊和没满破时一样
    const mlb = await run({ cells: front({ limitCount: 4, lv: 100 }), training: raise, ids: [1, 2, E], scope: 'front', supports: { [E]: helper },
      baseline: base({ id: 42, lv: 100, limitBreak: true }) });
    expect(mlb.win.score).toBeGreaterThan(win.score);
    const same = await run({ cells: front({ limitCount: 4, lv: 100 }), training: raise, ids: [1, 2, E], scope: 'front', supports: { [E]: helper },
      baseline: base({ id: 42, lv: 100, limitBreak: true }), d: make({ base: pt(10), mlb: pt(10) }) });
    expect(same.win.score).toBe(win.score);
    const e = practicalEntry({ win, data, account, quest });
    expect(e.supportMlb).toEqual([false]);
    expect(e.supportBuild.ce).toEqual(ce);
    expect(e.ceLocked).toEqual([false, false, true]);
  });
  it('后排助战：羁绊上限按没满破算，仍是真的上限（等于实际编成的羁绊）', async () => {
    const cells = six({ 3: { kind: 'support', ces: [42, null], ceStats: [{ limitCount: 2, lv: 40 }, null] } });
    const { win, bond } = await run({ cells, training: raise, scope: 'back' });
    expect(win.supportMlb).toEqual([false]);
    expect(win.layout[3].ces[0]).toBe(42);
    expect(bond.upperNow([1, 2, 3])).toBe(win.score);
    const mlb = await run({ cells: six({ 3: { kind: 'support', ces: [42, null], ceStats: [{ limitCount: 4, lv: 100 }, null] } }), training: raise, scope: 'back' });
    expect(mlb.win.score).toBeGreaterThan(win.score);
    const same = await run({ cells: six({ 3: { kind: 'support', ces: [42, null], ceStats: [{ limitCount: 4, lv: 100 }, null] } }), training: raise, scope: 'back',
      d: make({ base: pt(10), mlb: pt(10) }) });
    expect(same.win.score).toBe(win.score);
  });
});

describe('活动优先的候选交接', () => {
  const base = [1, 2, 3].map(id => ({ ...svt(id), ce: bench, ceLv: 100, ceMlb: true }));
  const props = cells => ({data, account, quest, settings: {cells}, scope: 'global',
    supports: {1: {...svt(1), lv: 80, ce: bench}, [SUPPORT_BASE + 6]: svt(6)}, options: {}});
  it('单局参考线不能排掉活动候选。保留前后排两种助战和真实等级，去掉基准礼装和证明', () => {
    const b = bondRace({...props(six()), floor: 9999999});
    const list = b.activityCandidates([1,2,3],route,null,base);
    expect(list).toHaveLength(2);
    expect(list.map(w => w.team[0].lv).sort()).toEqual([80,90]);
    expect(list.filter(w => w.team[0].support)).toHaveLength(1);
    for (const w of list) {
      expect(w.team.every(m => m.ce == null && m.ceLv == null && m.ceMlb == null)).toBe(true);
      expect(w.coverageModel).toBeUndefined();
      expect(w.fixedPlan.fixedTurns).toHaveLength(1);
    }
    expect(base[0].ce).toBe(bench);
    expect(b.report().wins).toHaveLength(0);
    expect(b.stats.skipped).toBe(0);
  });
  it('借用未持有的从者时，按指定位置重排实际宝具出手者。后排锁定同一己方则没有合法前排', () => {
    const ids = [1,2,SUPPORT_BASE+6];
    const cells = six({0:{kind:'support',id:6},1:{kind:'own',id:1}});
    const b = bondRace(props(cells));
    const input = [base[0],base[1],svt(6)];
    const [w] = b.activityCandidates(ids,route,null,input);
    expect(w.team.map(m => m.svtId)).toEqual([6,1,2]);
    expect(w.team[0].support).toBe(true);
    expect(w.fixedPlan.fixedTurns[0].cards[0].svt).toBe(1);
    const locked = bondRace(props(six({3:{kind:'own',id:1}})));
    expect(locked.activityCandidates(ids,route,null,input)).toEqual([]);
  });
});

describe('旧结果没有 ceLocked', () => {
  it('当作全部锁定：礼装不进培养清单', async () => {
    const { win } = await run({ training: raise });
    const { ceLocked, ...old } = win;
    const e = practicalEntry({ win: old, data, account, quest });
    expect(e.ceLocked).toEqual([true, true, true]);
    expect(e.training).toEqual([]);
  });
});
