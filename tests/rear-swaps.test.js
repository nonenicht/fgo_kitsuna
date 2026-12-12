// 后排“可换成”（src/solver/rearSwaps.js，SPEC 第 10 节 2026-12-07）。
// 用联合搜索的假引擎跑出一条结果，再拿纯羁绊优化器（和 rearSwaps 用的求值器是两套代码）把每一种列出的换法
// 整个锁定重算一遍：羁绊必须和原结果完全一样。另查单一形态、没列出的同池从者：羁绊一定不同或不合法。
// 需要本机生成的 public/data/data.json（没有就跳过）。
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, buildInput } from '../src/core/input.js';
import { optimize } from '../src/core/optimizer.js';
import { evaluateLayout } from '../src/core/bond.js';
import { applyAccount } from '../src/account/toplogin.js';
import { jointSearch } from '../src/solver/search.js';
import { rearAlternatives, rearReplayRequest } from '../src/solver/rearSwaps.js';

const DATA = new URL('../public/data/data.json', import.meta.url);
const hasData = existsSync(DATA);
const data = hasData ? JSON.parse(readFileSync(DATA, 'utf8')) : null;
const QUEST = 94145407; // 冠位研鑽戦〔セイバー〕Ⅶ
const GRAND = 105600;
const MCS = [{ id: 210, level: 10, name: 'A' }];

function makeAccount() {
  const sabers = data.servants.filter((sv) => sv.traits.includes(100) && sv.id !== GRAND).map((sv) => sv.id).slice(0, 14);
  const ces = data.ces.filter((c) => c.bond).map((c) => c.id).slice(0, 10);
  const sv = (id) => ({ svtId: id, userSvtId: id, lv: 90, limitCount: 4, tdLv: 1, skillLvs: [10, 10, 10],
    appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000, grails: 0, cardStrengthens: [0, 0, 0, 0, 0], commandCodes: [null, null, null, null, null],
    inStorage: false, copies: 1, grand: id === GRAND ? '100' : null });
  return {
    v: 1, kind: 'kitsuna-account', region: 'JP', servants: Object.fromEntries([GRAND, ...sabers].map((id) => [id, sv(id)])),
    ces: Object.fromEntries(ces.map((id, i) => [id, { count: 1, lv: 100, limitCount: i % 2 ? 4 : 0 }])),
    mysticCodes: { 210: 10 }, bond: {}, classBoards: {}, classStats: {}, classStatsEstimated: false, warnings: [],
    grands: [{ graph: 10001, key: '100', slot: 0, board: 10001, svtId: GRAND, userSvtId: GRAND, bondCeNp50: false }],
  };
}
// 只要前排有冠位从者就算能过。按六人出击（rearTeam）：后排也送进战斗，核对后排换法要走重放
const engine = { rearTeam: true, async request(req) {
  if (req.mode === 'rearCatalog') return { ok: true, allRear: true, questReadsRear: true, servants: [], ces: [], frontReaders: [], frontCeReaders: [],
    fieldReleases: [], questMechanics: {}, questDigest: 'q', fieldDigest: 'f' };
  if (req.mode === 'probe') return { ok: true, damage: req.team[0].svtId % 997 };
  return req.team.slice(0, 3).some((x) => x?.svtId === GRAND)
    ? { ok: true, status: 'pass', kind: 'npOnly', waves: 1, replayVerified: true, plan: [{ wave: 1, skills: [], nps: [0] }] }
    : { ok: true, status: 'notFound', kind: 'screenOnly' };
} };

// 编队锁定的礼装（SPEC 第 10 节 2026-12-11）：锁定的格子按这次锁定的副本（填的突破）算回羁绊，不按练度去找账号里的那张。
// 合成数据，不需要 data.json。
describe('后排可换成：锁定礼装按填的突破', () => {
  const pt = (v) => ({ kind: 'pct', v, to: 'pt' });
  const ids = [1, 2, 3, 4, 5, 6];
  const sdata = {
    servants: ids.map((id) => ({ id, cost: 2, r: 5, forms: [{ t: [7], appearances: [{ lc: 0 }] }] })),
    ces: [{ id: 41, cost: 1, bond: { base: pt(300), mlb: pt(300) } }, { id: 42, cost: 1, bond: { base: pt(100), mlb: pt(200) } },
      { id: 43, cost: 1, bond: { base: pt(20), mlb: pt(20) } }],
    quests: [{ id: 91, bond: 1000 }],
  };
  const account = {
    kind: 'kitsuna-account', region: 'JP', bond: {}, classBoards: {}, grands: [], mysticCodes: {},
    servants: Object.fromEntries(ids.map((svtId) => [svtId, { svtId, limitCount: 4, lv: 90, tdLv: 1, skillLvs: [10, 10, 10],
      appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000, cardStrengthens: [0, 0, 0, 0, 0] }])),
    ces: Object.fromEntries([41, 42, 43].map((id) => [id, { count: 1, lv: 100, limitCount: 4, copies: [{ lv: 100, limitCount: 4 }] }])),
  };
  const quest = { id: 91, phase: 1 };
  const own = (id, ce, b) => ({ kind: 'own', id, form: 0, ces: [ce, null], ceBuilds: [ce == null ? null : b ?? { id: ce, lv: 100, limitCount: 4, limitBreak: true }, null] });
  it('锁了突破 2 的礼装：按未满破的效果算回这条结果的羁绊，锁定的格子不列可换成', () => {
    const locked = { id: 42, lv: 60, limitCount: 2, limitBreak: false, locked: true };
    const settings = { ...DEFAULT_SETTINGS, questId: 91, mode: 'team', supportMode: 'list', friendCEs: [],
      cells: [null, null, null, { kind: 'own', id: 4, ces: [42, null], ceStats: [{ limitCount: 2, lv: 60 }, null] }, null, null] };
    const layout = [own(1, 41), own(2, 43), own(3, null), own(4, 42, locked), own(5, null), { kind: 'support', ces: [null] }];
    // 对照：原礼装编号，42 按未满破
    const s0 = { ...applyAccount(structuredClone(DEFAULT_SETTINGS), account, sdata).settings, questId: 91, mode: 'team', supportMode: 'list', friendCEs: [] };
    const value = (mlb) => evaluateLayout(buildInput(sdata, { ...s0, ceMlb: { ...s0.ceMlb, 42: mlb }, cells: [null, null, null, null, null, null] }).inp, { cells: layout }).value;
    expect(value(false)).toBeLessThan(value(true));
    const entry = { layout, support: null, supFront: false, scoreDetails: { value: value(false) } };
    const rear = rearAlternatives({ entry, quest, account, settings, data: sdata, locks: {} });
    expect(rear.bond).toBe(value(false));
    const slot = rear.slots.find((x) => x.index === 3);
    expect(slot.svtAlts).toEqual([]);
    expect(slot.ces[0]).toMatchObject({ id: 42, alts: [] });
    // 按满破的羁绊对不上，要报错
    expect(() => rearAlternatives({ entry: { ...entry, scoreDetails: { value: value(true) } }, quest, account, settings, data: sdata, locks: {} })).toThrow(/算不回/);
  });
});

describe.skipIf(!hasData)('后排可换成', () => {
  it('列出的换法羁绊和原结果完全一样；单一形态、没列出的同池从者换上去羁绊不同或不合法', async () => {
    const account = makeAccount();
    const res = await jointSearch({ data, account, questId: QUEST, engine, mysticCodes: MCS, topN: 1, budgetMs: 120000, round1: { supports: 2, mcs: 1 } });
    const entry = Object.values(res.tiers).flatMap((t) => t.results)[0];
    expect(entry).toBeTruthy();
    const s = { ...applyAccount(structuredClone(DEFAULT_SETTINGS), account, data).settings, questId: QUEST, mode: 'team', topN: 1 };
    // 整个编队锁定后用纯羁绊优化器重算（和 rearSwaps 用的 evaluateLayout 是两套代码）
    const lockAll = (layout) => layout.map((c) => c && (c.kind === 'support' ? { kind: 'support', ces: [...c.ces] } :
      { kind: 'own', id: c.id, form: c.form ?? null, ces: [...c.ces] }));
    const score = (layout) => {
      const b = buildInput(data, { ...s, cells: lockAll(layout) }, null);
      if (b.error) return null;
      return optimize(b.inp).results[0]?.score ?? null;
    };
    expect(score(entry.layout)).toBe(entry.scoreDetails.value);
    const rear = rearAlternatives({ entry, quest: res.quest, account, settings: undefined, data, locks: {} });
    expect(rear.slots.length).toBeGreaterThan(0);
    let listed = 0;
    const base = buildInput(data, { ...s, cells: [null, null, null, null, null, null] }, null).inp;
    for (const slot of rear.slots) {
      const swap = (f) => entry.layout.map((c, j) => (j === slot.index ? f(c) : c));
      if (slot.kind === 'own') {
        for (const id of slot.svtAlts) {
          listed++;
          expect(score(swap((c) => ({ ...c, id, form: null })))).toBe(entry.scoreDetails.value);
        }
        // 完整性：只有一种形态、没在队里、没列出的，羁绊一定不同（或放不进去）
        const team = new Set(entry.layout.filter((c) => c?.kind === 'own').map((c) => c.id));
        for (const id of base.pool) {
          if (team.has(id) || slot.svtAlts.includes(id) || base.servants[id].forms.length !== 1) continue;
          expect(score(swap((c) => ({ ...c, id, form: null })))).not.toBe(entry.scoreDetails.value);
        }
      }
      for (const c of slot.ces) for (const a of c.alts) {
        listed++;
        expect(score(swap((x) => ({ ...x, ces: x.ces.map((y, k) => (k === c.k ? a.id : y)) })))).toBe(entry.scoreDetails.value);
      }
    }
    expect(listed).toBeGreaterThan(0);
    // 核对用的重放请求：换过的格按账号现有练度组队，其余格和原结果一样
    const slot = rear.slots.find((x) => x.kind === 'own' && x.svtAlts.length);
    expect(slot).toBeTruthy();
    {
      const req = rearReplayRequest({ entry, quest: res.quest, account, data, locks: {}, swap: { index: slot.index, svt: slot.svtAlts[0] } });
      expect(req.team[slot.index].svtId).toBe(slot.svtAlts[0]);
      req.team.forEach((x, j) => { if (j !== slot.index && entry.battleTeam?.[j]) expect(x).toEqual(entry.battleTeam[j]); });
    }
  }, 120000);
});
