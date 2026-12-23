// 普通多面本的参考打法（SPEC 第 10 节 2026-12-11）：只给前排三人和可选的礼装，不验证；
// 前排就是这三人时的最大羁绊作为下限，搜索只收比它高的，上限不超过它的三人组直接跳过。
// 合成数据，引擎用假的应答。
import fs from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { h } from 'preact';
import { bondRace, referenceBond, SUPPORT_BASE } from '../src/solver/verifiedBond.js';
import { referenceCells, referenceFront, referenceProblems } from '../src/solver/referenceFront.js';
import { practicalSetup, referenceFloor, referenceSession, runPractical } from '../src/solver/practicalRun.js';
import { referenceRow } from '../src/solver/practicalEntries.js';
import { ReferenceLine, referenceLayoutText } from '../src/ui/practical-options.jsx';
import { MysticPicker, CEChoice, CEName, ceName } from '../src/ui/common.jsx';
import { ReferenceEditor } from '../src/ui/reference-view.jsx';
import { CEStatsField } from '../src/ui/team.jsx';

const pt = (v) => ({ kind: 'pct', v, to: 'pt', cond: [[7]] });
const data = {
  servants: [1, 2, 3, 4, 5, 6].map((id) => ({ id, cn: '从者' + id, cost: 2, r: 5, traits: [7], forms: [{ t: [7], appearances: [{ lc: 0 }] }] })),
  // 41、42 都不在礼装等级目录里，按 5 星算上限：突破 0～4 为 20/40/60/80/100
  ces: [{ id: 41, cn: '甲', cost: 1, r: 5, bond: { base: pt(50), mlb: pt(100) } }, { id: 42, cn: '乙', cost: 1, r: 5, bond: { base: pt(10), mlb: pt(60) } }],
  quests: [{ id: 91, bond: 1000 }],
};
const svt = (svtId) => ({ svtId, limitCount: 4, lv: 90, tdLv: 1, skillLvs: [10, 10, 10], appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000,
  cardStrengthens: [0, 0, 0, 0, 0], commandCodes: [null, null, null, null, null] });
// 账号：从者 1～5，礼装 41 三张（Lv60 满破），没有 42
const account = { kind: 'kitsuna-account', region: 'JP', bond: {}, classBoards: {}, grands: [], mysticCodes: {},
  servants: Object.fromEntries([1, 2, 3, 4, 5].map((id) => [id, svt(id)])),
  ces: { 41: { count: 3, lv: 60, limitCount: 4, copies: [0, 1, 2].map(() => ({ lv: 60, limitCount: 4 })) } } };
const quest = { id: 91, phase: 1 };
const six = (cells = {}) => Array.from({ length: 6 }, (_, i) => cells[i] ?? null);
const own = (id, ce = 'auto', stats) => ({ kind: 'own', id, ces: [ce, null], ...(stats && { ceStats: [stats, null] }) });
const sup = (id, ce = 'auto', stats) => ({ kind: 'support', id, ces: [ce, null], ...(stats && { ceStats: [stats, null] }) });
// 参考打法的存法和原来一样：六格加每面操作，这里只读前三格
const ref = (front, more = {}) => ({ enabled: true, cells: [...front, own(null), own(null), own(null)], waves: [{ skills: [], cards: [] }], ...more });
const route = { proof: 'cards-v2', ok: true, level: 'np', turns: [{ skills: [], attack: { target: 0, cards: [{ svt: 0, np: true }] } }], waves: [{ level: 'np', cards: [] }] };
const bench = { id: 41, lv: 100, limitBreak: true };
const baseline = (ids) => ids.map((id) => ({ ...svt(id), ce: { ...bench } }));
const engine = (pass = true) => {
  const asks = [];
  return { asks, ask: async (req) => { asks.push(req); return { ok: true, plan: { ...route, ok: pass, fixedWeakHand: true } }; } };
};

describe('读参考打法：只看前排三格，旧存档照样能读', () => {
  it('原来的六格参考（助战默认在第 3 格、带每面操作）：读前三格', () => {
    const old = { enabled: true, mc: 210, cells: [own(1), own(2), sup(6, 41), own(4), sup(5), own(3)], waves: [{ skills: [{ svt: 0, skill: 0 }], cards: [{ any: true }] }] };
    expect(referenceFront(old)).toEqual([
      { kind: 'own', id: 1, ce: 'auto', stats: null }, { kind: 'own', id: 2, ce: 'auto', stats: null }, { kind: 'support', id: 6, ce: 41, stats: null }]);
    expect(referenceFront({ enabled: true })).toEqual([0, 1, 2].map(() => ({ kind: 'own', id: null, ce: 'auto', stats: null })));
    expect(referenceFront({ cells: [{ kind: 'own', id: 1, ces: [null, null] }] })[0].ce).toBe(null); // 不带礼装
  });
});

describe('referenceProblems：开算前查参考打法', () => {
  const ok = ref([own(1), own(2), own(3)]);
  it('没启用不查；填对了没问题', () => {
    expect(referenceProblems(data, { ...ok, enabled: false, cells: [] }, { account })).toBe(null);
    expect(referenceProblems(data, ok, { account, cells: six(), scope: 'global', supports: [] })).toBe(null);
  });
  it('前排三位都要选；不能重复；最多一位助战', () => {
    expect(referenceProblems(data, ref([own(1), own(2), own(null)]), { account })).toBe('参考打法：前排三位都要选（现在选了 2 位）');
    expect(referenceProblems(data, ref([own(1), own(1), own(2)]), { account })).toBe('参考打法：同一位从者不能选两次');
    expect(referenceProblems(data, ref([own(1), sup(1), own(2)]), { account })).toBe('参考打法：同一位从者不能选两次');
    expect(referenceProblems(data, ref([own(1), sup(5), sup(6)]), { account })).toBe('参考打法：前排最多一位助战');
    expect(referenceProblems(data, ref([own(1), own(2), own(99)]), { account })).toContain('找不到这位从者');
  });
  it('己方要在账号里（或在参与的从者里）；助战要能借，助战位置要对得上', () => {
    expect(referenceProblems(data, ref([own(1), own(2), own(6)]), { account })).toBe('参考打法：前排 3 的 从者6 账号里没有');
    expect(referenceProblems(data, ref([own(1), own(2), own(6)]), { account, participants: [1, 2, 6] })).toBe(null);
    expect(referenceProblems(data, ref([own(1), own(2), sup(6)]), { account, supports: [{ id: 5 }] })).toBe('参考打法：前排 3 的 从者6 不在可借助战里');
    expect(referenceProblems(data, ref([own(1), own(2), sup(6)]), { account, supports: [6] })).toBe(null);
    expect(referenceProblems(data, ref([own(1), own(2), sup(6)]), { account, scope: 'back' })).toBe('参考打法：助战位置是“后排”，前排里不能有助战');
    expect(referenceProblems(data, ok, { account, scope: 'front' })).toBe('参考打法：助战位置是“前排”，前排里要有一位助战');
    const deny = { deny: [7] };
    expect(referenceProblems(data, ok, { account, quest: data.quests[0], restr: deny })).toBe('参考打法：前排 1 的 从者1 不能编入这个关卡');
  });
  it('选了礼装要填突破和等级（和编队锁定一样）', () => {
    expect(referenceProblems(data, ref([own(1, 42), own(2), own(3)]), { account })).toBe('参考打法：前排 1 的礼装 乙：请填突破次数');
    expect(referenceProblems(data, ref([own(1, 42, { limitCount: 2 }), own(2), own(3)]), { account })).toBe('参考打法：前排 1 的礼装 乙：请填等级');
    expect(referenceProblems(data, ref([own(1, 42, { limitCount: 2, lv: 80 }), own(2), own(3)]), { account })).toContain('等级高于这个突破次数的上限（最高 Lv.60）');
    expect(referenceProblems(data, ref([own(1, 42, { limitCount: 2, lv: 60 }), own(2), sup(6, 41)]), { account })).toBe('参考打法：前排 3 的礼装 甲：请填突破次数');
    expect(referenceProblems(data, ref([own(1, 77, { limitCount: 4, lv: 1 }), own(2), own(3)]), { account })).toBe('参考打法：前排 1 的礼装找不到（#77）');
    // 不带（null）和自动（'auto'）不用填
    expect(referenceProblems(data, ref([own(1, null), own(2, 'auto'), own(3)]), { account })).toBe(null);
  });
  it('和编队里的锁定冲突', () => {
    const check = (cells, front = [own(1), own(2), own(3)]) => referenceProblems(data, ref(front), { account, cells: six(cells) });
    expect(check({ 0: own(4) })).toBe('参考打法：编队前排 1 锁定了 从者4，前排里要有他（己方）');
    expect(check({ 4: own(2) })).toBe('参考打法：编队后排 2 锁定了 从者2，参考打法又把他放在前排');
    expect(check({ 3: sup(null) }, [own(1), own(2), sup(6)])).toBe('参考打法：编队里助战锁在后排 1，前排里不能有助战');
    expect(check({ 1: sup(null) })).toBe('参考打法：编队前排 2 是助战位，前排里要有一位助战');
    expect(check({ 1: sup(5) }, [own(1), own(2), sup(6)])).toBe('参考打法：编队前排 2 锁定的助战是 从者5，参考打法的助战要一样');
    expect(check({ 3: own(4), 4: own(5), 5: { kind: 'ownAny', ces: [41, null] } })).toBe('参考打法：前排没有助战，编队后排三格又都锁定了，助战没有位置');
    expect(check({ 0: own(1, 42, { limitCount: 4, lv: 100 }) }, [own(1, 41, { limitCount: 4, lv: 100 }), own(2), own(3)]))
      .toBe('参考打法：从者1 的礼装和编队前排 1 锁定的不一样');
    // 编队锁的是“自动”的格子不算冲突；“程序选人 + 交给程序选礼装”和留空一样
    expect(check({ 0: own(1), 3: own(4), 4: own(5), 5: { kind: 'ownAny', ces: ['auto', null] } })).toBe(null);
  });
});

describe('referenceCells：三人放进编队六格', () => {
  it('编队前排没锁：一种（前排谁站哪格不影响羁绊）；参考里选的礼装按锁定，带突破和等级', () => {
    const st = { limitCount: 3, lv: 70 };
    const r = referenceCells(ref([own(1, 42, st), sup(6), own(2, null)]), six({ 3: own(4) }));
    expect(r.problem).toBe(null);
    expect(r.variants).toHaveLength(1);
    expect(r.variants[0]).toEqual([own(1, 42, st), sup(6), own(2, null), own(4), null, null]);
  });
  it('编队前排锁了：锁定的那位放回那格，礼装一边“自动”时用另一边的', () => {
    const st = { limitCount: 4, lv: 100 };
    const r = referenceCells(ref([own(1), own(2), own(3)]), six({ 1: { kind: 'own', id: 2, form: 1, ces: [41, null], ceStats: [st, null] } }));
    expect(r.variants.map((v) => v[1])).toEqual([{ kind: 'own', id: 2, form: 1, ces: [41, null], ceStats: [st, null] }]);
    expect(new Set(r.variants.map((v) => v.slice(0, 3).map((c) => c.id).sort().join()))).toEqual(new Set(['1,2,3']));
  });
  it('“程序选人 + 指定礼装”的格子：参考里每一位己方都可能戴这张，各留一份（羁绊不同）', () => {
    const st = { limitCount: 4, lv: 100 };
    const r = referenceCells(ref([own(1), own(2), sup(6)]), six({ 0: { kind: 'ownAny', ces: [41, null], ceStats: [st, null] } }));
    expect(r.variants).toHaveLength(2);
    expect(r.variants.map((v) => v[0])).toEqual(expect.arrayContaining([own(1, 41, st), own(2, 41, st)]));
    // 己方 2 选了“不带”，和编队那格的礼装冲突，只能 1 去那格
    const only = referenceCells(ref([own(1), own(2, null), sup(6)]), six({ 0: { kind: 'ownAny', ces: [41, null], ceStats: [st, null] } }));
    expect(only.variants.map((v) => v[0])).toEqual([own(1, 41, st)]);
  });
});

describe('referenceBond：前排就是这三人时的最大羁绊', () => {
  it('礼装都交给程序：等于组队时这三人的羁绊上限', () => {
    const r = referenceBond({ data, account, quest, settings: { cells: six() }, variants: referenceCells(ref([own(1), own(2), own(3)]), six()).variants, ids: [1, 2, 3] });
    const race = bondRace({ data, account, quest, options: {}, settings: { cells: six() }, build: () => null });
    expect(r.score).toBe(race.upperNow([1, 2, 3]));
    expect(r.bond).toBe(r.score);
    expect(r.layout.slice(0, 3).map((c) => c.id).sort()).toEqual([1, 2, 3]);
    expect(r.layout.filter((c) => c?.kind === 'support')).toHaveLength(1); // 助战在后排
    expect(r.support).toBe(null);
  });
  it('选了礼装：按锁定算（和编队锁定一样：账号里有的占用一张，没有的只按填的值；突破不满按没满破）', () => {
    const bondOf = (front) => referenceBond({ data, account, quest, variants: referenceCells(ref(front), six()).variants, ids: [1, 2, 3] });
    const free = bondOf([own(1), own(2), own(3)]);
    const st = { limitCount: 0, lv: 20 };
    // 账号里的 41 锁成没满破：占用三张里的一张，比交给程序选（三张都满破）低
    const weak = bondOf([own(1, 41, st), own(2), own(3)]);
    expect(weak.layout.find((x) => x?.id === 1).ceBuilds[0]).toMatchObject({ id: 41, lv: 20, limitCount: 0, limitBreak: false, locked: true });
    expect(weak.score).toBeLessThan(free.score);
    // 账号里没有的 42：只按填的值，不占用账号里的礼装
    const extra = bondOf([own(1, 42, st), own(2), own(3)]);
    const c = extra.layout.find((x) => x?.id === 1);
    expect(c.ces[0]).toBe(42);
    expect(c.ceBuilds[0]).toMatchObject({ id: 42, lv: 20, limitCount: 0, limitBreak: false, locked: true });
    expect(extra.layout.filter((x) => x?.kind === 'own' && x.ces[0] === 41)).toHaveLength(3);
    // 不带礼装
    expect(bondOf([own(1, null), own(2), own(3)]).layout.find((x) => x?.id === 1).ces[0]).toBe(null);
  });
  it('助战在前排：只算借这一位坐前排的坐法', () => {
    const guest = SUPPORT_BASE + 6;
    const r = referenceBond({ data, account, quest, supports: { [guest]: { svtId: 6 } },
      variants: referenceCells(ref([own(1), own(2), sup(6)]), six()).variants, ids: [1, 2, guest], borrow: guest });
    expect(r.borrow).toBe(guest);
    expect(r.support).toBe(6);
    expect(r.layout.slice(0, 3).filter((c) => c?.kind === 'support')).toHaveLength(1);
    // 不给这位的助战配置（不在可借助战里）：凑不出来
    expect(referenceBond({ data, account, quest, variants: referenceCells(ref([own(1), own(2), sup(6)]), six()).variants, ids: [1, 2, guest], borrow: guest })).toBe(null);
  });
});

describe('bondRace 的下限（floor）', () => {
  // 加一张只给自己加固定羁绊的礼装 43（账号里一张）：实际编成的羁绊有高有低（少戴礼装的低）
  const d = { ...data, ces: [...data.ces, { id: 43, cn: '丙', cost: 1, r: 5, bond: { base: { kind: 'flat', v: 50, to: 'self' }, mlb: { kind: 'flat', v: 300, to: 'self' } } }] };
  const acc = { ...account, ces: { ...account.ces, 43: { count: 1, lv: 100, limitCount: 4 } } };
  const race = (floor, onWin) => bondRace({ data: d, account: acc, quest, options: {}, settings: { cells: six() }, build: () => null, floor, onWin });
  const upper = () => race(null).upperNow([1, 2, 3]);
  const accept = async (b, e) => b.accept([1, 2, 3], route, null, e.ask, () => false, baseline([1, 2, 3]));
  const worn = (req) => req.team.filter((t) => t.ce).length;
  it('从一开始就有榜线；上限不超过下限（等于也算）的组跳过，超过的不跳', () => {
    const u = upper();
    expect(race(null).hasLine()).toBe(false);
    expect(race(null).beaten([1, 2, 3])).toBe(false);
    expect(race(u).hasLine()).toBe(true);
    expect(race(u).beaten([1, 2, 3])).toBe(true);
    expect(race(u + 1).beaten([1, 2, 3])).toBe(true);
    expect(race(u - 1).beaten([1, 2, 3])).toBe(false);
    expect(() => race('12')).toThrow('下限必须是数');
  });
  it('实际编成只核对、只收高于下限的', async () => {
    const all = engine(false);
    await accept(race(null), all);
    // 只戴一张礼装的几份羁绊低；下限取它们的羁绊，就不再核对它们
    const low = all.asks.filter((r) => worn(r) === 1);
    expect(low.length).toBeGreaterThan(0);
    const scoreOf = async (req) => { const wins = [], b = race(null, (w) => wins.push(w.score));
      await accept(b, { ask: async (r) => ({ ok: true, plan: { ...route, ok: r === req || JSON.stringify(r) === JSON.stringify(req), fixedWeakHand: true } }) });
      return wins[0]; };
    const floor = await scoreOf(low[0]);
    expect(floor).toBeLessThan(upper());
    const some = engine(false), b = race(floor);
    await accept(b, some);
    expect(some.asks.length).toBe(all.asks.length - low.length);
    expect(some.asks.every((r) => worn(r) > 1)).toBe(true);
    expect(b.report().backup[0]).toMatchObject({ kind: 'layoutsFailed', jobs: some.asks.length, left: 0 });
    // 通过的进榜（分数高于下限）
    const wins = [], c = race(floor, (w) => wins.push(w));
    await accept(c, engine(true));
    expect(wins.map((w) => w.score)).toEqual([upper()]);
  });
  it('实际编成都不高于下限：不核对、不进备选榜，这组以后直接跳过', async () => {
    const e = engine(true), wins = [];
    const b = race(upper(), (w) => wins.push(w));
    expect(await accept(b, e)).toBe(false);
    expect(e.asks).toHaveLength(0);
    expect(wins).toHaveLength(0);
    expect(b.report().backup).toEqual([]);
    expect(b.beaten([1, 2, 3])).toBe(true);
  });
  it('手动核验也按下限：没有高于下限的实际编成时说明原因', async () => {
    const r = await race(upper()).recheck([1, 2, 3], route, null, engine(true).ask, () => false, baseline([1, 2, 3]));
    expect(r).toMatchObject({ ok: false, jobs: 0, reason: '实际编成的羁绊都不高于参考打法' });
  });
});

describe('referenceFloor：开算时算参考打法的下限', () => {
  const st = { q: data.quests[0], ids: [1, 2, 3, 4, 5], supports: {}, scope: 'global' };
  const o = (reference, cells = six()) => ({ data, account, s: { reference }, quest, bondSettings: { cells } });
  it('没启用：没有下限', () => {
    expect(referenceFloor(o({ ...ref([own(1), own(2), own(3)]), enabled: false }), st)).toBe(null);
    expect(referenceFloor(o(undefined), st)).toBe(null);
  });
  it('算出三人的编号、羁绊、编成；羁绊和组队时这三人的上限一样', () => {
    const r = referenceFloor(o(ref([own(3), own(1), own(2)])), st);
    const race = bondRace({ data, account, quest, options: {}, settings: { cells: six() }, build: () => null });
    expect(r).toMatchObject({ ids: [3, 1, 2], borrow: null, score: race.upperNow([1, 2, 3]), support: null });
    expect(r.layout).toHaveLength(6);
    expect(r.note).toContain('没有验证打法');
  });
  it('助战不在参与的从者里：单独编号', () => {
    const guest = SUPPORT_BASE + 6;
    const r = referenceFloor(o(ref([own(1), sup(6), own(2)])), { ...st, supports: { [guest]: { svtId: 6 } } });
    expect(r).toMatchObject({ ids: [1, guest, 2], borrow: guest, support: 6 });
  });
  it('填得不对、和编队锁定冲突、凑不出合法编成：报错', () => {
    expect(() => referenceFloor(o(ref([own(1), own(2), own(null)])), st)).toThrow('前排三位都要选');
    expect(() => referenceFloor(o(ref([own(1), own(2), sup(6)])), st)).toThrow('不在可借助战里');
    expect(() => referenceFloor(o(ref([own(1), own(2), own(3)]), six({ 0: own(4) })), st)).toThrow('编队前排 1 锁定了');
    const tiny = { ...data, quests: [{ id: 91, bond: 1000, r: { 1: { v: 2, maxOwn: 2 } } }] };
    expect(() => referenceFloor({ ...o(ref([own(1), own(2), own(3)])), data: tiny, restr: tiny.quests[0].r[1] }, { ...st, q: tiny.quests[0] }))
      .toThrow('凑不出合法的编成');
  });
});

describe('参考打法交给页面', () => {
  const layout = [{ kind: 'own', id: 1, ces: [42], ceBuilds: [{ id: 42, lv: 70, limitCount: 3, limitBreak: false, locked: true }] },
    { kind: 'support', ces: [41] }, { kind: 'own', id: 2, ces: [null] }, { kind: 'own', id: 3, ces: [41], ceBuilds: [{ id: 41, lv: 60 }] }, null, null];
  const r = { ids: [1, SUPPORT_BASE + 6, 2], borrow: SUPPORT_BASE + 6, score: 12345, bond: 12345, layout, support: 6, note: '没有验证打法', extra: 1 };
  it('本机服务给页面的一行只留显示用的几项', () => {
    expect(referenceRow(r)).toEqual({ ids: r.ids, bond: 12345, score: 12345, layout, support: 6, note: '没有验证打法' });
    expect(referenceRow(null)).toBe(null);
  });
  it('榜上方的一行：参考打法（你给的前排，未验证）· 羁绊 · 编成', () => {
    expect(referenceLayoutText(data, r)).toBe('前排 从者1（乙 突破 3 · Lv.70）、借 从者6（甲）、从者2 ｜ 后排 从者3（甲）、空、空');
    const line = ReferenceLine({ data, reference: referenceRow(r) });
    expect(text(line)).toBe('参考打法（你给的前排，未验证）· 羁绊 12,345 · 编成 ' + referenceLayoutText(data, r));
    expect(line.props.title).toBe('没有验证打法');
    expect(ReferenceLine({ data, reference: null })).toBe(null);
  });
});

// ---- 编辑器：把 vnode 树里我们自己的小组件展开（不调有 hooks 的组件），看结构和交互 ----
const kids = (v) => (v == null || typeof v === 'boolean' ? [] : Array.isArray(v) ? v.flatMap(kids) : [v]);
// 不展开：突破和等级框（CEStatsField）、选人选礼装的框（Pick，带 set 和 placeholder），它们有 hooks
const skip = (x) => x.type === CEChoice || x.type === CEName || x.type === MysticPicker || x.type === CEStatsField || (x.props && 'set' in x.props && 'placeholder' in x.props);
function expand(v) {
  return kids(v).map((x) => {
    if (typeof x !== 'object') return x;
    if (typeof x.type === 'function' && !skip(x)) return expand(x.type(x.props));
    return { ...x, props: { ...x.props, children: expand(x.props?.children) } };
  }).flat();
}
function each(v, f) { for (const x of kids(v)) { f(x); if (typeof x === 'object') each(x.props?.children, f); } }
function text(v) { let t = ''; each(v, (x) => { if (typeof x === 'string' || typeof x === 'number') t += x; if (x?.type === CEName) t += ceName(x.props.ce); }); return t; }
const find = (v, pred) => { const out = []; each(v, (x) => { if (typeof x === 'object' && pred(x)) out.push(x); }); return out; };

describe('参考打法编辑器（simple：普通多面本）', () => {
  const render = (value, onChange = () => {}, extra = {}) =>
    expand(h(ReferenceEditor, { data, account, value, onChange, supports: [data.servants[5]], original: six(), simple: true, ...extra }));
  it('只有启用、前排三位和一行说明；没有复制编队、每面操作', () => {
    const tree = render(ref([own(1), own(2), sup(6)]));
    const t = text(tree);
    expect(t).toContain('启用：以这套前排的羁绊为下限，只找比它高的');
    expect(t).toContain('前排 1');
    expect(t).toContain('前排 3');
    expect(t).not.toContain('前排 4');
    expect(t).not.toContain('复制主编队');
    expect(t).not.toContain('第 1 面');
    expect(t).not.toContain('魔术礼装');
    // 没启用时只有勾选框和说明
    expect(text(render({ ...ref([own(1), own(2), sup(6)]), enabled: false }))).not.toContain('前排 1');
  });
  it('选礼装：换礼装清掉突破和等级；选了礼装才出突破和等级框，改了写进 ceStats', () => {
    let value = ref([own(1), own(2), sup(6)]);
    const set = (v) => { value = v; };
    let tree = render(value, set);
    expect(find(tree, (x) => x.type === CEStatsField)).toHaveLength(0);
    const picks = find(tree, (x) => x.type === CEChoice);
    expect(picks).toHaveLength(3);
    expect(picks[0].props.data).toBe(data);
    picks[0].props.onPick(42);
    expect(value.cells[0]).toEqual({ kind: 'own', id: 1, ces: [42, null] });
    expect(value.cells.slice(3)).toEqual(ref([]).cells.slice(0, 3)); // 后排原样
    tree = render(value, set);
    const field = find(tree, (x) => x.type === CEStatsField);
    expect(field).toHaveLength(1);
    expect(field[0].props).toMatchObject({ id: 42, value: null, own: true, copies: [] });
    field[0].props.onChange({ limitCount: 3 });
    expect(value.cells[0].ceStats).toEqual([{ limitCount: 3 }, null]);
    find(render(value, set), (x) => x.type === CEStatsField)[0].props.onChange({ lv: 70 });
    expect(value.cells[0].ceStats).toEqual([{ limitCount: 3, lv: 70 }, null]);
    // 再换礼装：突破和等级清掉
    find(render(value, set), (x) => x.type === CEChoice)[0].props.onPick('auto');
    expect(value.cells[0]).toEqual({ kind: 'own', id: 1, ces: ['auto', null] });
  });
  it('换成助战：从者清空，从可借助战里选；有问题时在下面写出来', () => {
    let value = ref([own(1), own(2), own(3)]);
    const set = (v) => { value = v; };
    const tree = render(value, set);
    const kind = find(tree, (x) => x.type === 'select' && x.props['aria-label'] === '前排 2 己方或助战')[0];
    kind.props.onChange({ currentTarget: { value: 'support' } });
    expect(value.cells[1]).toMatchObject({ kind: 'support', id: null });
    const after = render(value, set);
    expect(find(after, (x) => x.props?.placeholder === '借哪位助战')[0].props.list).toEqual([data.servants[5]]);
    expect(text(after)).toContain('参考打法：前排三位都要选（现在选了 2 位）');
    // 页面给了问题（带上编队、关卡等查出来的）就用页面的
    expect(text(render(value, set, { problem: '页面查出的问题' }))).toContain('页面查出的问题');
  });
  it('没存过：三格都是己方；冠位战、单面本照旧是原来的编辑器', () => {
    let value;
    const tree = render(undefined, (v) => { value = v; });
    find(tree, (x) => x.type === 'input' && x.props.type === 'checkbox')[0].props.onChange({ currentTarget: { checked: true } });
    expect(value.cells.map((c) => c.kind)).toEqual(['own', 'own', 'own', 'own', 'own', 'own']);
    const old = expand(h(ReferenceEditor, { data, account, value: ref([own(1), own(2), sup(6)]), onChange: () => {}, supports: [], original: six() }));
    expect(find(old,x=>x.type===MysticPicker)).toHaveLength(1);
    expect(text(old)).toContain('复制主编队到参考栏');
    expect(text(old)).toContain('第 1 面');
  });
});

// ---- 下面要本机的 Chaldea 数据和网页数据 ----
const dataDir = process.env.KITSUNA_DATA || 'D:/dev/chaldea-data/dist';
const ready = fs.existsSync(dataDir + '/version.json') && fs.existsSync('public/data/data.json');
const real = ready ? JSON.parse(fs.readFileSync('public/data/data.json', 'utf8')) : null;
const QUEST = 94161108; // 南瓜本（不限职阶）
const people = [605300, 106500, 100100], GUEST = 2800100;
const realAccount = { kind: 'kitsuna-account', region: 'JP', bond: {}, classBoards: {}, grands: [], mysticCodes: {}, ces: {},
  servants: Object.fromEntries(people.map((id) => [id, svt(id)])) };
const realS = (reference, row = 'front') => ({ questCandidates: { [QUEST]: { mode: 'custom', ids: people } },
  borrowRosters: { ordinary: { base: 'custom', ids: [GUEST], row } }, cells: six(), reference });
const realRun = (s, ask) => runPractical({ data: real, account: realAccount, s, quest: { id: QUEST, phase: 1 }, engines: [{ ask }], dataDir,
  seconds: 5, waves: 3, bondSettings: s, worker: {}, log: (m) => logs.push(m) });
let logs = [];

describe.skipIf(!ready)('参考打法（真实数据）', () => {
  it('和正式计算一样准备：借的助战单独编号；选了的礼装按锁定（突破、等级照填的）', () => {
    const st = { limitCount: 2, lv: 50 };
    const s = realS(ref([own(605300, 9308100, st), own(106500), sup(GUEST)]));
    const o = { data: real, account: realAccount, s, quest: { id: QUEST, phase: 1 }, dataDir, waves: 3, bondSettings: s };
    const r = referenceFloor(o, practicalSetup(o));
    expect(r).toMatchObject({ ids: [605300, 106500, SUPPORT_BASE + GUEST], borrow: SUPPORT_BASE + GUEST, support: GUEST });
    expect(r.bond).toBeGreaterThan(0);
    const front = r.layout.slice(0, 3);
    expect(front.filter((c) => c?.kind === 'support')).toHaveLength(1);
    expect(front.find((c) => c?.id === 605300).ceBuilds[0]).toMatchObject({ id: 9308100, lv: 50, limitCount: 2, limitBreak: false, locked: true });
    expect(front.some((c) => c?.id === 106500)).toBe(true);
  });
  it('在引擎就绪前应用三人参考，非法修改不清除下限，主计算沿用原值',async()=>{
    const s=realS(null);
    const o={data:real,account:realAccount,s,quest:{id:QUEST,phase:1},dataDir,waves:3,bondSettings:s};
    const prepared=referenceSession(o);
    expect(prepared.current).toBeNull();
    const first=prepared.update(ref([own(605300),own(106500),sup(GUEST)]));
    expect(first.bond).toBeGreaterThan(0);
    expect(()=>prepared.update(ref([own(106500),own(106500),sup(GUEST)]))).toThrow();
    expect(prepared.current).toBe(first);
    const ask=vi.fn(),controller=new AbortController(),boards=[];
    controller.abort();
    const out=await runPractical({...o,seconds:5,signal:controller.signal,engines:[{ask}],onBoard:r=>boards.push(r)},prepared);
    expect(boards[0].reference).toBe(first);
    expect(out.report.reference).toBe(first);
    expect(ask).not.toHaveBeenCalled();
  });
  it('参考前排能选未加入试伤的己方，羁绊与全部加入时一致，不改变试伤池', () => {
    const s = realS(ref([own(605300), own(106500), sup(GUEST)]));
    const o = { data: real, account: realAccount, s, quest: { id: QUEST, phase: 1 }, dataDir, waves: 3, bondSettings: s };
    const expected = referenceFloor(o, practicalSetup(o));
    s.questCandidates[QUEST].ids = [106500, 100100];
    const st = practicalSetup(o);
    const actual = referenceFloor(o, st);
    expect(actual).toMatchObject({ ids: expected.ids, score: expected.score, borrow: expected.borrow });
    expect(st.ids).not.toContain(605300);
    expect(st.shapes.get(605300)).toBeFalsy();
  });
  it('开算时先查参考打法：不对就在用引擎之前报错', async () => {
    let asked = 0;
    const ask = async () => { asked++; return { ok: false, error: '假引擎' }; };
    // 助战位置是“后排”，参考打法前排里又有助战
    await expect(realRun(realS(ref([own(605300), own(106500), sup(GUEST)]), 'back'), ask)).rejects.toThrow('助战位置是“后排”');
    // 借的不在可借助战里
    await expect(realRun(realS(ref([own(605300), own(106500), sup(100200)])), ask)).rejects.toThrow('不在可借助战里');
    expect(asked).toBe(0);
  });
  it('填对了：算出羁绊写进日志，再照常试伤', async () => {
    logs = [];
    const asks = [];
    const ask = async (req) => { asks.push(req.mode); return req.mode === 'probe' ? { ok: true, waves: [{}], profile: { faces: [] } } : { ok: false, error: '假引擎' }; };
    const r = await realRun(realS(ref([own(605300), own(106500), sup(GUEST)])), ask);
    expect(r).toEqual({ singleWave: true }); // 假引擎说是单面本，就停在这里
    expect(asks[0]).toBe('probe');
    expect(logs.some((m) => /^参考打法：前排就是这三人时羁绊最高 \d+，只找比它高的$/.test(m))).toBe(true);
  });
});
