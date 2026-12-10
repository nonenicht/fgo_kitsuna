// 新实战计算的精细降配（SPEC 第 10 节 2026-12-10）：用假的“能不能过”检查算法
import { describe, it, expect } from 'vitest';
import { refineModel, realize, teamOf, needS, appendNeed, refineStart } from '../src/solver/practicalRefine.js';

// 等级 L 的 ATK = 10000 + 50 × L（假的成长曲线）
const curve = Array.from({ length: 120 }, (_, k) => 10000 + 50 * (k + 1));
const svt = (id, lv, fou, app) => ({ svtId: id, lv, atkFou: fou, appendLvs: app, skillLvs: [10, 10, 10] });
// 三位：1、2 出手，3 辅助。账号现有 等级 100、芙芙 0、追加 0；计算基准 等级 120、芙芙 2000、追加 10
const entry = {
  layout: [{ kind: 'own', id: 1 }, { kind: 'own', id: 2 }, { kind: 'own', id: 3 }],
  currentTeam: [svt(1, 100, 0, [0, 0, 0, 0, 0]), svt(2, 100, 0, [0, 0, 0, 0, 0]), svt(3, 100, 0, [0, 0, 0, 0, 0]), null, null, null],
  battleTeam: [svt(1, 120, 2000, [10, 10, 10, 10, 10]), svt(2, 120, 2000, [10, 10, 10, 10, 10]), svt(3, 120, 2000, [10, 10, 10, 10, 10]), null, null, null],
};
const S = (t) => curve[t.lv - 1] + t.atkFou;
function ctxWith(pass) {
  const model = refineModel({ entry, curves: { 1: curve, 2: curve, 3: curve } });
  let n = 0;
  return { entry, model, check: async (front) => { n++; return pass(front); }, count: () => n };
}

describe('范围和换算', () => {
  it('下限是账号现有（芙芙最低 1000），上限是计算基准', () => {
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
