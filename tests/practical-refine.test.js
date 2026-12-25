// 新实战计算的精细降配（SPEC 第 10 节 2026-12-10）：用假的“能不能过”检查算法
import { describe, it, expect } from 'vitest';
import { refineModel, realize, teamOf, needS, appendNeed, refineStart, splitS, allocate, discreteState, breakpoints, ceAtkCurves, sOf } from '../src/solver/practicalRefine.js';
import { rowCost } from '../src/solver/refineCodes.js';
import { fouUp } from '../src/solver/refineAtk.js';

// 等级 L 的 ATK = 10000 + 50 × L（假的成长曲线）
const curve = Array.from({ length: 120 }, (_, k) => 10000 + 50 * (k + 1));
const svt = (id, lv, fou, app) => ({ svtId: id, lv, atkFou: fou, appendLvs: app, skillLvs: [10, 10, 10] });
// 三位：1、2 出手，3 辅助。账号现有等级 100、芙芙 1000、追加 0，计算基准等级 120、芙芙 2000、追加 10
const entry = {
  layout: [{ kind: 'own', id: 1 }, { kind: 'own', id: 2 }, { kind: 'own', id: 3 }],
  currentTeam: [svt(1, 100, 1000, [0, 0, 0, 0, 0]), svt(2, 100, 1000, [0, 0, 0, 0, 0]), svt(3, 100, 1000, [0, 0, 0, 0, 0]), null, null, null],
  battleTeam: [svt(1, 120, 2000, [10, 10, 10, 10, 10]), svt(2, 120, 2000, [10, 10, 10, 10, 10]), svt(3, 120, 2000, [10, 10, 10, 10, 10]), null, null, null],
};
const S = (t) => curve[t.lv - 1] + t.atkFou;
function ctxWith(pass) {
  const model = refineModel({ entry, curves: { 1: curve, 2: curve, 3: curve } });
  let n = 0;
  return { entry, model, check: async (front) => { n++; return pass(front); }, count: () => n };
}

describe('范围和换算', () => {
  it('下限是账号现有，上限是计算基准', () => {
    const m = refineModel({ entry, curves: { 1: curve, 2: curve, 3: curve } })[0];
    expect(m).toMatchObject({ lvMin: 100, lvMax: 120, fouMin: 1000, fouMax: 2000, sMin: 15000 + 1000, sMax: 16000 + 2000 });
  });
  it('S 换成等级和芙芙：ATK 不超过 S 的最高等级，剩下的给芙芙', () => {
    expect(realize(curve, 16000 + 1234)).toEqual({ lv: 120, atkFou: 1234 });
    expect(realize(curve, 15025)).toEqual({ lv: 100, atkFou: 25 });
  });
});

describe('二分找最少要多少', () => {
  // 第 1 位：S ≥ 16500 就过；追加 2（第 1 个下标）至少 6
  const pass = (f) => S(f[0]) >= 16500 && f[0].appendLvs[1] >= 6;
  it('S 和追加技能各自找到刚好能过的值（精度 1）', async () => {
    const ctx = { ...ctxWith(pass), step: 1 };
    const state = [{ s: ctx.model[0].sMax, app: [10, 10, 10, 10, 10] }, { s: ctx.model[1].sMax, app: [10, 10, 10, 10, 10] }, { s: ctx.model[2].sMax, app: [10, 10, 10, 10, 10] }];
    expect(await needS(ctx, state, 0)).toBe(16500);
    expect(await appendNeed(ctx, state, 0, 1)).toBe(6);
    expect(await needS(ctx, state, 1)).toBe(ctx.model[1].sMin); // 第 2 位怎么降都过
  });
  it('页面给的等级和芙芙原样送进引擎', () => {
    const ctx = ctxWith(() => true);
    const front = teamOf(ctx, [{ lv: 110, fou: 1500, app: [0, 6, 0, 0, 0] }, { s: 17000, app: [0, 0, 0, 0, 0] }, { lv: 100, fou: 1000, app: [0, 0, 0, 0, 0] }]);
    expect(front[0]).toMatchObject({ lv: 110, atkFou: 1500, appendLvs: [0, 6, 0, 0, 0], skillLvs: [10, 10, 10] });
    expect(front[1]).toMatchObject({ lv: 120, atkFou: 1000 });
  });
});

describe('提速：一个芙芙档以内就停、多路二分', () => {
  const pass = (f) => S(f[0]) >= 16507;
  const state = () => [{ s: 18000, app: [10, 10, 10, 10, 10] }, { s: 18000, app: [10, 10, 10, 10, 10] }, { s: 18000, app: [10, 10, 10, 10, 10] }];
  it('默认找到 20 ATK 以内：给的值一定能过，最多多 19', async () => {
    const r = await needS(ctxWith(pass), state(), 0);
    expect(r).toBeGreaterThanOrEqual(16507);
    expect(r).toBeLessThan(16507 + 20);
  });
  it('几个引擎同时试（多路）结果一样，试的轮数更少', async () => {
    const one = ctxWith(pass), four = { ...ctxWith(pass), width: 4 };
    const a = await needS({ ...one, step: 1 }, state(), 0), b = await needS({ ...four, step: 1 }, state(), 0);
    expect(a).toBe(16507);
    expect(b).toBe(16507);
  });
});

describe('开始精细降配：起点、联动、不用培养的', () => {
  // 1、2 两位的 ATK 加起来够 33000 才过（联动）；第 1 位追加 3（下标 2）至少 4，越高越省 ATK：每级省 100
  const pass = (f) => S(f[0]) + S(f[1]) + 100 * f[0].appendLvs[2] >= 33000 + 400 && f[0].appendLvs[2] >= 4;
  it('找出影响这关的追加技能；两个起点都能过；1、2 联动；3 不用培养', async () => {
    const ctx = ctxWith(pass);
    const r = await refineStart(ctx);
    expect(r.relevant).toEqual({ 0: [2], 1: [], 2: [] });
    expect(r.roles).toEqual({ 0: 'attack', 1: 'attack', 2: 'none' });
    expect(r.links).toEqual([[0, 1]]);
    for (const st of [r.starts.atkFirst, r.starts.appendFirst]) expect(await ctx.check(teamOf(ctx, st))).toBe(true);
    // 先降 ATK：追加 3 还在 10，第 1 位 ATK 先降（第 2 位拉满时），第 2 位再按它降
    expect(r.starts.atkFirst[0].app[2]).toBe(10);
    // 先降追加技能：追加 3 降到 4，ATK 要得多
    expect(r.starts.appendFirst[0].app[2]).toBe(4);
    expect(r.starts.appendFirst[0].s + r.starts.appendFirst[1].s).toBeGreaterThan(r.starts.atkFirst[0].s + r.starts.atkFirst[1].s);
    // 不影响的追加技能都降回账号现有
    expect(r.starts.atkFirst[1].app).toEqual([0, 0, 0, 0, 0]);
  });
});

// 礼装等级和从者等级、芙芙联动（SPEC 第 10 节 2026-12-11）
// 假的礼装 ATK：Lv L = 500 + 15 × L。第 1 位礼装没锁定（账号 Lv60，计算时 Lv100）；
// 第 2 位礼装编队锁定；第 3 位没锁定但计算时没升级（账号就是 Lv100）
const ceCurve = Array.from({ length: 100 }, (_, k) => 500 + 15 * (k + 1));
const ceA = (lv) => ceCurve[lv - 1];
const ceCurves = { 900: ceCurve, 901: ceCurve, 902: ceCurve };
const ce = (id, lv) => ({ id, lv, limitBreak: true });
const app0 = () => [0, 0, 0, 0, 0], app10 = () => [10, 10, 10, 10, 10];
const entryCe = {
  layout: [{ kind: 'own', id: 1 }, { kind: 'own', id: 2 }, { kind: 'own', id: 3 }],
  ceLocked: [false, true, false],
  currentTeam: [{ ...svt(1, 100, 1000, app0()), ce: ce(900, 60) }, { ...svt(2, 100, 1000, app0()), ce: ce(901, 100) }, { ...svt(3, 100, 1000, app0()), ce: ce(902, 100) }, null, null, null],
  battleTeam: [{ ...svt(1, 120, 2000, app10()), ce: ce(900, 100) }, { ...svt(2, 120, 2000, app10()), ce: ce(901, 100) }, { ...svt(3, 120, 2000, app10()), ce: ce(902, 100) }, null, null, null],
};
const curves3 = { 1: curve, 2: curve, 3: curve };
// 第 1 位的总 ATK（礼装 + 等级 + 芙芙）
const T = (t) => curve[t.lv - 1] + t.atkFou + ceA(t.ce.lv);
function ceCtx(pass, entry = entryCe) {
  const model = refineModel({ entry, curves: curves3, ceCurves });
  return { entry, model, check: async (front) => pass(front) };
}

describe('礼装等级：范围', () => {
  it('没锁定、升过级的礼装能调，S 含礼装 ATK；锁定的、没升级的不能调，S 不含', () => {
    const [m0, m1, m2] = refineModel({ entry: entryCe, curves: curves3, ceCurves });
    expect(m0).toMatchObject({ ceLocked: false, ceFixed: false, ceLvMin: 60, ceLvMax: 100, ce: { id: 900, lv: 100, limitCount: 4 } });
    expect(m0.ceAtk).toHaveLength(100);
    expect(m0.sMin).toBe(15000 + 1000 + ceA(60));
    expect(m0.sMax).toBe(16000 + 2000 + ceA(100));
    expect(m1).toMatchObject({ ceLocked: true, ceFixed: true, sMin: 16000, sMax: 18000 });
    expect(m1.ceAtk).toBeUndefined();
    expect(m2).toMatchObject({ ceLocked: false, ceFixed: true, ceLvMin: 100, ceLvMax: 100, sMin: 16000, sMax: 18000 });
  });
  it('旧结果没有 ceLocked：礼装都当锁定，不能调', () => {
    const { ceLocked, ...old } = entryCe;
    const ms = refineModel({ entry: old, curves: curves3, ceCurves });
    expect(ms.every((m) => m.ceLocked && m.ceFixed)).toBe(true);
    expect(ms[0].sMin).toBe(16000);
  });
  it('本机服务没给礼装 ATK：不能调，S 不含礼装', () => {
    const m0 = refineModel({ entry: entryCe, curves: curves3 })[0];
    expect(m0).toMatchObject({ ceFixed: true, ceLvMin: 60, ceLvMax: 100, sMin: 16000, sMax: 18000 });
  });
  it('礼装 ATK 表：按给的函数取 1–100 级，没有数据的礼装不放；没有要的礼装时不读文件', () => {
    const table = (id, lv) => (id === 900 ? 500 + 15 * lv : null);
    const out = ceAtkCurves(null, [900, 901, 900, 'x'], { table });
    expect(Object.keys(out)).toEqual(['900']);
    expect(out[900]).toEqual(ceCurve);
    expect(ceAtkCurves(null, [])).toEqual({});
  });
});

describe('礼装等级：换算', () => {
  const [m0, m1] = refineModel({ entry: entryCe, curves: curves3, ceCurves });
  it('S → 先用礼装等级，剩下的给等级和芙芙（判断用）', () => {
    expect(splitS(m0, ceA(80) + 15000 + 1000)).toEqual({ ceLv: 80, lv: 120, atkFou: 15000 + 1000 - 16000 });
    expect(splitS(m0, m0.sMax)).toMatchObject({ ceLv: 100 });
    expect(splitS(m0, 100)).toMatchObject({ ceLv: 60 }); // 比最低还低：礼装按账号现有
    for (const s of [m0.sMin, ceA(73) + 16000, m0.sMax - 7]) {
      const r = splitS(m0, s);
      expect(curve[r.lv - 1] + r.atkFou + ceA(r.ceLv)).toBe(s);
    }
    expect(splitS(m1, 17000)).toEqual(realize(curve, 17000)); // 不能调：和原来一样
  });
  it('能练出来的配置：先礼装等级，再从者等级，最后芙芙', () => {
    expect(allocate(m0, m0.sMin)).toEqual({ ceLv: 60, lv: 100, fou: 1000 });
    expect(allocate(m0, ceA(80) + 15000 + 1000)).toEqual({ ceLv: 80, lv: 100, fou: 1000 });
    expect(allocate(m0, ceA(80) + 15000 + 1001)).toEqual({ ceLv: 81, lv: 100, fou: 1000 });
    expect(allocate(m0, ceA(100) + 15500 + 1000)).toEqual({ ceLv: 100, lv: 110, fou: 1000 });
    expect(allocate(m0, ceA(100) + 16000 + 1510)).toEqual({ ceLv: 100, lv: 120, fou: 1520 });
    expect(allocate(m0, 99999)).toEqual({ ceLv: 100, lv: 120, fou: 2000 }); // 拉满也不够：停在最高
    expect(allocate(m0, null)).toEqual({ ceLv: 100, lv: 120, fou: 2000 });
  });
  it('每级攻击力一样的礼装不白升：不够时礼装停在现有等级，直接升从者等级', () => {
    const flat = { ...m0, ceAtk: m0.ceAtk.map(() => 100), sMin: m0.sMin - ceA(60) + 100, sMax: m0.sMax - ceA(100) + 100 };
    expect(allocate(flat, 100 + 15500 + 1000)).toEqual({ ceLv: 60, lv: 110, fou: 1000 });
    expect(allocate(flat, 99999)).toMatchObject({ ceLv: 60, lv: 120, fou: 2000 });
  });
  it('改一项，另外两项按先后取刚好够的；超出范围的夹回去', () => {
    const need = ceA(100) + 15500 + 1000; // 18500
    expect(allocate(m0, need, { lv: 120 })).toEqual({ ceLv: 67, lv: 120, fou: 1000 });
    expect(allocate(m0, need, { fou: 2000 })).toEqual({ ceLv: 67, lv: 100, fou: 2000 });
    expect(allocate(m0, need, { ceLv: 60 })).toEqual({ ceLv: 60, lv: 120, fou: 1100 });
    expect(allocate(m0, need, { ceLv: 200, lv: 50 })).toMatchObject({ ceLv: 100, lv: 100 });
    expect(allocate(m0, need, { fou: 2500 }).fou).toBe(2000);
    for (const pin of [{}, { lv: 120 }, { fou: 2000 }, { ceLv: 60 }]) expect(sOf(m0, allocate(m0, need, pin))).toBeGreaterThanOrEqual(need);
  });
  it('礼装不能调时没有礼装等级，从者等级比芙芙先升', () => {
    expect(allocate(m1, 15500 + 1000)).toEqual({ lv: 110, fou: 1000 });
    expect(allocate(m1, 16000 + 1234)).toEqual({ lv: 120, fou: 1240 });
  });
  it('芙芙取能练出来的值；账号现有的芙芙本身也算能练出来', () => {
    expect(fouUp(1001)).toBe(1020);
    expect(fouUp(2001)).toBe(2100);
    expect(fouUp(500, 1234)).toBe(1234);
  });
  it('discreteState 按同样的先后换算每位', () => {
    const ms = refineModel({ entry: entryCe, curves: curves3, ceCurves });
    const st = discreteState(ms, [{ s: ceA(90) + 16000, app: [1, 2, 3, 4, 5] }, { s: 15500 + 1000, app: app0() }, null]);
    expect(st[0]).toEqual({ ceLv: 90, lv: 100, fou: 1000, app: [1, 2, 3, 4, 5] });
    expect(st[1]).toEqual({ lv: 110, fou: 1000, app: app0() });
    expect(st[2]).toBe(null);
  });
});

describe('礼装等级：交给引擎的队伍', () => {
  it('能调的礼装改等级（夹到范围里，没给按账号现有）；锁定的礼装照计算基准，给了等级也不动', () => {
    const ctx = ceCtx(() => true);
    const front = teamOf(ctx, [{ lv: 110, fou: 1500, ceLv: 150, app: app0() }, { lv: 100, fou: 1000, ceLv: 1, app: app0() }, { lv: 100, fou: 1000, ceLv: 1, app: app0() }]);
    expect(front[0].ce).toEqual({ id: 900, lv: 100, limitBreak: true });
    expect(front[1].ce).toBe(entryCe.battleTeam[1].ce);
    expect(front[2].ce).toBe(entryCe.battleTeam[2].ce);
    const rest = [{ lv: 100, fou: 1000, app: app0() }, { lv: 100, fou: 1000, app: app0() }];
    expect(teamOf(ctx, [{ lv: 110, fou: 1500, ceLv: 10, app: app0() }, ...rest])[0].ce.lv).toBe(60);
    expect(teamOf(ctx, [{ lv: 110, fou: 1500, app: app0() }, ...rest])[0].ce.lv).toBe(60);
  });
  it('给 S 时礼装先升：总 ATK 等于 S', () => {
    const ctx = ceCtx(() => true);
    const st = [{ s: 0, app: app10() }, { s: 16000, app: app10() }, { s: 16000, app: app10() }];
    const front = teamOf(ctx, st, 0, { s: ceA(85) + 15000 + 1000 });
    expect(front[0].ce.lv).toBe(85);
    expect(T(front[0])).toBe(ceA(85) + 16000);
    expect(front[1].ce.lv).toBe(100);
  });
  it('二分找最少要的 S（含礼装），起点能过，换成能练出来的配置先用礼装', async () => {
    const goal = ceA(80) + 16000; // 第 1 位总 ATK 够这么多才过
    const ctx = { ...ceCtx((f) => T(f[0]) >= goal), step: 1 };
    const state = ctx.model.map((m) => ({ s: m.sMax, app: app10() }));
    expect(await needS(ctx, state, 0)).toBe(goal);
    const r = await refineStart(ceCtx((f) => T(f[0]) >= goal));
    const a = discreteState(ctx.model, r.starts.atkFirst)[0];
    expect(a).toMatchObject({ lv: 100, fou: 1000 });
    expect(a.ceLv).toBeGreaterThanOrEqual(80);
    expect(a.ceLv).toBeLessThanOrEqual(82); // S 最多多 19，礼装每级 15
  });
  it('多目标的培养断点：礼装每 10 级一档，礼装到顶后再一级一级升从者等级', async () => {
    const m0 = refineModel({ entry: entryCe, curves: curves3, ceCurves })[0];
    const pts = breakpoints(m0);
    // 等级 100、芙芙 1000 时 15000 + 1000 = 16000；礼装 Lv70/80/90/100，然后从者 101 级起（100 级那档和礼装 Lv100 重合）
    expect(pts.slice(0, 5)).toEqual([ceA(70) + 16000, ceA(80) + 16000, ceA(90) + 16000, ceA(100) + 16000, ceA(100) + 16050]);
    expect(pts).toHaveLength(4 + 20);
    expect(pts.some((s) => s === ceA(75) + 16000)).toBe(false);
    // 过不过不单调：二分只找到接近拉满的值，礼装 Lv70 那一档也能过
    const multi = { ...entryCe, verification: { fixedPlan: { fixedTurns: [{ pattern: [0, -1, -1] }] } } };
    const pass = (f) => T(f[0]) === ceA(70) + 16000 || T(f[0]) >= m0.sMax - 30;
    const ctx = { ...ceCtx(pass, multi), step: 1 };
    const state = ctx.model.map((m) => ({ s: m.sMax, app: app10() }));
    expect(await needS(ctx, state, 0)).toBe(ceA(70) + 16000);
  });
});

describe('比较御主礼装：代价含礼装 ATK', () => {
  it('每位的 ATK 是礼装等级 + 等级 + 芙芙，额外 ATK 从账号现有（含礼装）算起', () => {
    const model = refineModel({ entry: entryCe, curves: curves3, ceCurves });
    const state = [{ s: ceA(90) + 16000, app: [0, 3, 0, 0, 0] }, { s: 16500, app: app0() }, { s: 16000, app: app0() }];
    const actual = discreteState(model, state);
    const r = rowCost(model, state, actual);
    expect(r.cost.slice(0, 6)).toEqual([ceA(90) + 16000, 0, 3, 0, 0, 0]);
    expect(r.cost[6]).toBe(16500);
    expect(r.extra).toBe(3);
    expect(r.attack).toBe((ceA(90) + 16000 - model[0].sMin) + (16500 - 16000) + 0);
  });
});
