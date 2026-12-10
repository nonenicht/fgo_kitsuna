// 围绕同一套打法换御主礼装（SPEC 第 10 节 2026-12-10）。用编造的礼装和编造的引擎结果，不用真实礼装编号。
import { it, expect } from 'vitest';
import { rankCodes, verifyAround } from '../src/solver/planVerify.js';

// 一件礼装：effects 用 mystic.js 的格式（key = 函数|目标|状态|条件）
const fx = (skill, fn, target, buff, value) => ({ key: `${fn}|${target}|${buff}|[]`, skill, value, turn: 1, offense: true });
const code = (id, name, effects) => ({ id, name, level: 10, effects });
const codes = [
  // 1：一次充 20%
  code(1, '单充二十', [fx(11, 'gainNp', 'ptOne', '', 2000), fx(12, 'addState', 'ptOne', 'upAtk:[]:[]', 300)]),
  // 2：两个技能各充 10%
  code(2, '双充十', [fx(21, 'gainNp', 'ptOne', '', 1000), fx(22, 'gainNp', 'ptOne', '', 1000)]),
  // 3：充 10%，红卡宝具加成最高
  code(3, '红卡充十', [fx(31, 'gainNp', 'ptOne', '', 1000), fx(32, 'addState', 'ptOne', 'upCommandall:[{"id":4002}]:[]', 500)]),
  // 4：只加伤害，倍数最高
  code(4, '纯伤害', [fx(41, 'addState', 'ptOne', 'upAtk:[]:[]', 500), fx(42, 'addState', 'ptOne', 'upNpdamage:[]:[]', 300)]),
  // 5：减冷却
  code(5, '减冷却', [fx(51, 'shortenSkill', 'ptAll', '', 2)]),
];
const ids = (xs) => xs.map((m) => m.id);

it('缺能量：先试本卡色倍数最高的充能礼装，再试分两次充的、一次充得最多的、减冷却的', () => {
  // 红卡出手者：3 号（充 10% 加红卡 50%）在前；然后 2 号（两个充能技能）；1 号（一次 20%）；5 号（减冷却）；最后是不充能的 4 号
  expect(ids(rankCodes(codes, 'np', 2))).toEqual([3, 2, 1, 5, 4]);
  // 蓝卡出手者吃不到红卡加成：充能礼装里 1 号的加攻倍数最高，排最前
  expect(ids(rankCodes(codes, 'np', 1)).slice(0, 2)).toEqual([1, 2]);
});

it('缺伤害：按本卡色宝具倍数从高到低', () => {
  expect(ids(rankCodes(codes, 'damage', 2)).slice(0, 2)).toEqual([4, 3]);
});

it('不带礼装就过：不换；过不了：按缺口一件一件试，通过就停，打法不变', async () => {
  const calls = [];
  // 编造的引擎：不带礼装缺能量；2 号礼装（两个 10%）才过
  const check = async (m) => { calls.push(m?.id ?? null); return m?.id === 2 ? { ok: true, level: 'any' } : { ok: false, kind: 'np', gap: 10, actor: 0, reason: '能量不够' }; };
  const r = await verifyAround({ check, codes, colorOf: () => 2 });
  expect(r).toMatchObject({ ok: true, code: { id: 2 } });
  expect(calls).toEqual([null, 3, 2]);
  expect(r.tried.map((x) => x.ok)).toEqual([false, false, true]);
  // 不带礼装就过
  const free = await verifyAround({ check: async () => ({ ok: true, level: 'np' }), codes, colorOf: () => 2 });
  expect(free).toMatchObject({ ok: true, code: null });
  expect(free.tried).toHaveLength(1);
});

it('补上能量以后变成缺伤害，就改按伤害挑；最多试限定的件数；打法不支持时不试', async () => {
  const calls = [];
  // 充能礼装补上能量后缺伤害，只有 4 号（纯伤害）不解决能量问题——所以这队怎么换都不过
  const check = async (m) => { calls.push(m?.id ?? null); return !m ? { ok: false, kind: 'np', actor: 0, failAt: 2 } : { ok: false, kind: m.id === 4 ? 'np' : 'damage', actor: 0, failAt: 2 }; };
  const r = await verifyAround({ check, codes, colorOf: () => 2, limit: 3 });
  expect(r.ok).toBe(false);
  // 没通过时报告打得最远的那一次：3 号礼装补上了能量、卡在补刀，比卡在能量的几次都远
  expect(r).toMatchObject({ code: { id: 3 }, result: { kind: 'damage' } });
  // 先按缺能量试 3 号；它反馈缺伤害，于是改试伤害最高的 4 号；4 号反馈缺能量，再回到充能的 2 号。一共试 3 件
  expect(calls).toEqual([null, 3, 4, 2]);
  const un = await verifyAround({ check: async () => ({ ok: false, kind: 'unsupported', reason: '只出卡的面' }), codes, colorOf: () => 2 });
  expect(un.tried).toHaveLength(1);
});

it('一个三人组：一种安排一种安排地试，找到一条就停；全部否决完才算没找到', async () => {
  const { solveTrio } = await import('../src/solver/planVerify.js');
  const entries = [{ name: '甲', mc: null }, { name: '乙', mc: { id: 3 } }, { name: '丙', mc: null }];
  const calls = [];
  // 编造的引擎：安排甲怎么换礼装都缺伤害；安排乙带 3 号礼装就过
  const run = async (e, m) => { calls.push(e.name + (m?.id ?? '-')); return e.name === '乙' && m?.id === 3 ? { ok: true, level: 'np' } : { ok: false, kind: 'damage', failAt: 2, reason: '不够' }; };
  const r = await solveTrio({ entries, run, codes, colorOf: () => 2, swaps: 1 });
  expect(r.ok).toBe(true);
  expect(r.entry.name).toBe('乙');
  // 甲先不带礼装、再换一件增伤最高的（4 号），都不行；然后试乙，过了就停，丙没有试
  expect(calls).toEqual(['甲-', '甲4', '乙3']);
  expect(r.tried.map((x) => x.entry.name)).toEqual(['甲']);
  // 全部否决
  const none = await solveTrio({ entries, run: async () => ({ ok: false, kind: 'unsupported', reason: '只出卡的面' }), codes });
  expect(none.ok).toBe(false);
  expect(none.tried).toHaveLength(3);
  expect(none.runs).toBe(3);
});

it('关键的御主礼装：按能力分层，每层取最好的一件；安排上带着说得通的礼装时全部试、不截', async () => {
  const { keyCodes, solveTrio } = await import('../src/solver/planVerify.js');
  const more = [...codes,
    { id: 6, name: '弱增伤', effects: [fx(61, 'addState', 'ptOne', 'upAtk:[]:[]', 100)] },
    { id: 7, name: '全队充十', effects: [fx(71, 'gainNp', 'ptAll', '', 1000)] }];
  const keys = keyCodes(more);
  // 增伤最高的 4 号、能充能且红卡增伤最高的 3 号、两个充能技能的 2 号、减冷却的 5 号、全队充能的 7 号；
  // 能充能且蓝卡、绿卡增伤最高的是带加攻的 1 号；弱增伤的 6 号哪一层都不是最好
  expect(keys.map((m) => m.id).sort()).toEqual([1, 2, 3, 4, 5, 7]);
  // “一次充 20%”不单独算一层：两个 10% 的 2 号给同一个人也是 20%，1 号不是因为这一层入选的
  expect(keys.find((m) => m.id === 1).why.some((w) => w === '一次充得最多')).toBe(false);
  // 一次能充 30% 的才单独算一层
  const big = { id: 8, name: '单充三十', effects: [fx(81, 'gainNp', 'ptOne', '', 3000)] };
  expect(keyCodes([...more, big]).find((m) => m.id === 8).why).toContain('一次充得最多');
  expect(keys.find((m) => m.id === 5).why).toEqual(['减冷却最多']);
  // 说得通的礼装有 5 件，能过的是排在最后的那件：全部试，不会因为只试前几件而漏掉
  const calls = [];
  const r = await solveTrio({ entries: [{ name: '甲', mcTry: [null, 3, 2, 1, 5] }], codes: more,
    run: async (e, m) => { calls.push(m?.id ?? null); return m?.id === 5 ? { ok: true, level: 'np' } : { ok: false, kind: 'np', failAt: 2 }; } });
  expect(r.ok).toBe(true);
  expect(r.code.id).toBe(5);
  expect(calls).toEqual([null, 3, 2, 1, 5]);
});

it('交给引擎的打法完全相同的安排，同一件礼装只打一次', async () => {
  const { solveTrio } = await import('../src/solver/planVerify.js');
  const calls = [];
  const entries = [{ name: '甲', script: 'a', mcTry: [null, 3] }, { name: '乙', script: 'a', mcTry: [null, 3, 5] }, { name: '丙', script: 'b', mcTry: [null] }];
  const r = await solveTrio({ entries, codes, keyOf: (e) => e.script,
    run: async (e, m) => { calls.push(e.name + (m?.id ?? 0)); return e.script === 'b' ? { ok: true, level: 'np' } : { ok: false, kind: 'np', failAt: 1 }; } });
  // 乙和甲的打法一样：不带礼装、3 号都不再打，只打甲没试过的 5 号
  expect(calls).toEqual(['甲0', '甲3', '乙5', '丙0']);
  expect(r.ok).toBe(true);
  expect(r.entry.name).toBe('丙');
  expect(r.same).toBe(2);
  expect(r.tried.length).toBe(2);
});

it('上限不够的开头记下来：同一件礼装、同样的开头，后面的安排不再调用引擎', async () => {
  const { solveTrio } = await import('../src/solver/planVerify.js');
  const calls = [];
  // 甲、乙第一面都是 0 号位出手；丙第一面换成 1 号位
  const entries = [
    { name: '甲', waves: [[0], [1], [1]], mcTry: [null, 3] },
    { name: '乙', waves: [[0], [2], [2]], mcTry: [null, 3] },
    { name: '丙', waves: [[1], [0], [0]], mcTry: [null] },
  ];
  const r = await solveTrio({ entries, codes, wavesOf: (e) => e.waves,
    run: async (e, m, known) => {
      calls.push(e.name + (m?.id ?? 0) + (known.some((x) => x) ? '+' : ''));
      // 不带礼装时 0 号位第一面的上限不够；带 3 号礼装够，但找不到打法
      if (e.waves[0][0] === 0 && !m) return { ok: false, kind: 'bound', failAt: 0, bounds: [false] };
      if (e.name === '丙') return { ok: true, level: 'np', bounds: [true, true, true] };
      return { ok: false, kind: 'damage', failAt: 2, bounds: [true, true, true] };
    } });
  // 乙不带礼装：第一面和甲一样，不调用引擎；乙带 3 号：第一面已经知道够（带 + 号），后两面还要量
  expect(calls).toEqual(['甲0', '甲3', '乙3+', '丙0']);
  expect(r.ok).toBe(true);
  expect(r.capped).toBe(1);
});
