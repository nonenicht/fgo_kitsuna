// 打法的第二层（src/solver/playbook-verify.js）：把归纳出的打法交给引擎审核。这里用假引擎检查流程；
// 真引擎的审核模式由 engine/tool/hands-regress.mjs 检查，两份真实样例的审核结果存在 tests/fixtures/*.audit.json。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classOf, conSound, describeCon, describeLiteral, fillTuples, outline, summarize } from '../src/solver/playbook.js';
import { allowedFrom, buildPolicy, canAuditPlaybook, literalPolicy, looseBranches, verifyPlaybook } from '../src/solver/playbook-verify.js';
import { oralEngine, oralTree } from './fixtures/oral-example.js';

// 卡号 0–14：前排第 ⌊id/5⌋ 格的第 id%5+1 张。颜色：每骑 2 A、2 B、1 Q。
const cardTypes = Object.fromEntries(Array.from({ length: 15 }, (_, id) => [id, [1, 1, 2, 2, 3][id % 5]]));
const root = (branches, extra = {}) => ({ wave: 1, totalWays: 1000, cardTypes, branches, ...extra });
const card = (id) => ({ svt: Math.floor(id / 5), card: id % 5, type: cardTypes[id] });
const NP0 = { np: 0 };
const ids = (b) => b.cards.filter((c) => c.np == null).map((c) => c.svt * 5 + c.card);

// 假引擎：按 judge(分支) 判定每个分支过不过，只看根节点（单面）
function fakeEngine(judge, log = []) {
  return { async request(q) {
    log.push(q);
    if (q.mode !== 'auditPolicy') return { ok: false, error: '假引擎只会审核' };
    let ok = 0;
    const failures = [], branchInfo = {};
    for (const b of q.strategy.branches) {
      if (judge(b)) { ok += b.ways; branchInfo[b.tag] = { cleared: true, reached: true, chain: null, anyFill: false }; }
      else failures.push({ tag: b.tag, hand: b.hand, ways: b.ways, reason: 'notCleared' });
    }
    const total = q.strategy.totalWays;
    return { ok: true, status: 'audit', coveragePercent: 100 * ok / total, coverageFraction: [String(ok), String(total)],
      failureCount: failures.length, failures, branchInfo };
  } };
}

describe('只给已经验证过关的结果审核打法', () => {
  const pass = { kind: 'byHand', strategy: { branches: [] }, replayVerified: true, coveragePercent: 100 };
  it('完整打法独立重放通过、覆盖率达到门槛才允许', () => {
    expect(canAuditPlaybook(pass, 100)).toBe(true);
    expect(canAuditPlaybook({ ...pass, coveragePercent: 96 }, 95)).toBe(true);
    expect(canAuditPlaybook({ ...pass, coveragePercent: 96 }, 100)).toBe(false);
    expect(canAuditPlaybook({ ...pass, replayVerified: false }, 100)).toBe(false);
    expect(canAuditPlaybook({ ...pass, kind: 'npOnly' }, 100)).toBe(false);
    expect(canAuditPlaybook({ ...pass, strategy: undefined }, 100)).toBe(false);
    expect(canAuditPlaybook(null, 100)).toBe(false);
    expect(canAuditPlaybook(undefined)).toBe(false);
  });
});

describe('把归纳的打法转成待审核的策略', () => {
  it('沿用完整打法的发牌结构，每个分支带 tag，出法来自规则；换牌和多面的结构保留', () => {
    const lockGrand = { wave: 1, totalWays: 1, resetDeck: true, forced: true, branches: [
      { hand: [5, 6, 7, 8, 9], ways: 1, skills: [{ svt: 1, skill: 0 }], enemyTarget: 1, cards: [{ np: 1 }, card(7), card(9)], nextId: 'w2' }] };
    const lockSelf = { wave: 1, totalWays: 1, resetDeck: true, forced: true, branches: [
      { hand: [0, 1, 2, 3, 4], ways: 1, skills: [{ svt: 0, skill: 1, target: 1 }], redrawId: 'g' }] };
    const wave2 = { wave: 2, totalWays: 10, resetDeck: true, branches: [
      { hand: [5, 6, 7, 8, 10], ways: 10, skills: [], cards: [{ np: 1 }, card(5), card(6)] }] };
    const s1 = [{ svt: 0, skill: 0 }];
    const t = root([
      { hand: [0, 5, 6, 10, 11], ways: 600, skills: s1, redrawId: 's' },
      { hand: [1, 2, 7, 12, 13], ways: 400, skills: s1, redrawId: 's' },
    ], { nodes: { s: lockSelf, g: lockGrand, w2: wave2 }, cardClasses: [[0, 1]] });
    const { strategy, tags, omitted } = buildPolicy(t, summarize(t));
    expect(omitted).toEqual([]);
    expect(strategy.cardTypes).toBe(cardTypes);
    expect(strategy.cardClasses).toEqual([[0, 1]]);
    expect(strategy.branches).toHaveLength(2);
    const all = [strategy, ...Object.values(strategy.nodes)];
    const branches = all.flatMap((n) => n.branches);
    expect(new Set(branches.map((b) => b.tag)).size).toBe(branches.length);
    expect(branches.every((b) => tags.has(b.tag))).toBe(true);
    // 根 → 换牌 → 换牌 → 出卡 → 第 2 面
    const a = strategy.nodes[strategy.branches[0].redrawId];
    expect(strategy.branches[0].cards).toBeUndefined();
    expect(a).toMatchObject({ wave: 1, totalWays: 1, forced: true, resetDeck: true });
    const b = strategy.nodes[a.branches[0].redrawId];
    expect(b.branches[0]).toMatchObject({ enemyTarget: 1, skills: [{ svt: 1, skill: 0 }] });
    expect(b.branches[0].cards[0]).toEqual({ np: 1 });
    expect(ids(b.branches[0]).sort()).toEqual([7, 9]);
    const c = b.branches[0].next;   // 不是“整副牌”的策略：下一面直接嵌在分支里
    expect(c).toMatchObject({ wave: 2, totalWays: 10 });
    expect(c.branches[0].next).toBeUndefined();
    expect(c.branches[0].nextId).toBeUndefined();
    // 两条根分支走同一份换牌后的结构（没有规则引用前面的情况时不重复展开）
    expect(strategy.branches[1].redrawId).toBe(strategy.branches[0].redrawId);
  });
});

describe('审核 → 找出打不过的发牌 → 补规则 → 再审核', () => {
  // 绝大多数发牌补卡先 2 后 7；极少数（手里有 12 号）必须先 7 后 2。少数派分量太小，第一轮归纳不出规则。
  const tree = () => root([
    { hand: [2, 7, 5, 6, 10], ways: 600, skills: [], cards: [NP0, card(2), card(7)] },
    { hand: [2, 7, 0, 8, 11], ways: 398, skills: [], cards: [NP0, card(2), card(7)] },
    { hand: [2, 7, 12, 13, 14], ways: 2, skills: [], cards: [NP0, card(7), card(2)] },
  ]);
  const truth = (b) => JSON.stringify(ids(b)) === (b.hand.includes(12) ? '[7,2]' : '[2,7]');
  const request = { quest: { id: 1, phase: 1 }, team: [], mysticCode: null, options: { hands: true, coverage: 100 } };

  it('第一轮有发牌打不过，加大分量后第二轮通过；结果带着能重现这份打法的归纳参数', async () => {
    const log = [], progress = [];
    const best = await verifyPlaybook({ strategy: tree(), request, engine: fakeEngine(truth, log), onProgress: (p) => progress.push(p) });
    // 第 1 次是完整打法原样审核（取效果相同的出法），后面两次是规则
    expect(log).toHaveLength(3);
    expect(log.every((q) => q.mode === 'auditPolicy' && q.quest === request.quest && q.options === request.options)).toBe(true);
    expect(log[0].strategy.branches.every(truth)).toBe(true);
    expect(progress.map((p) => p.failureCount)).toEqual([1, 0]);
    expect(best).toMatchObject({ coveragePercent: 100, coverageFraction: ['1000', '1000'], failureCount: 0, looseCount: 0, rounds: 2, audits: 3 });
    // 结果里带着审核通过的规则，界面直接显示；最后一次审核的就是这份规则
    expect(log[2].strategy.branches.every(truth)).toBe(true);
    expect(best.waves).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(best.waves))).toEqual(best.waves);
  });

  it('怎么补规则都打不过的发牌：如实报告覆盖率，不无限重试', async () => {
    const log = [];
    const best = await verifyPlaybook({ strategy: tree(), request, engine: fakeEngine((b) => !b.hand.includes(12), log) });
    expect(best.failureCount).toBe(1);
    expect(best.coveragePercent).toBeCloseTo(99.8);
    expect(log.length).toBeLessThanOrEqual(3);
  });

  it('引擎报错或不支持审核时抛出错误，不给出打法', async () => {
    await expect(verifyPlaybook({ strategy: tree(), request, engine: { request: async () => ({ ok: false, error: '未知模式' }) } }))
      .rejects.toThrow('未知模式');
    await expect(verifyPlaybook({ strategy: tree(), request, engine: { request: async () => ({ ok: true, status: 'pass' }) } }))
      .rejects.toThrow();
  });

  it('已经中止时不发请求', async () => {
    const c = new AbortController();
    c.abort();
    const log = [];
    expect(await verifyPlaybook({ strategy: tree(), request, engine: fakeEngine(truth, log), signal: c.signal })).toBeNull();
    expect(log).toEqual([]);
  });
});

describe('有分歧的决策树：第 1 面的手牌决定后面按哪种情况打', () => {
  // 第 1 面：手里有 3 号（0 格 B 卡）就开 A 技能并出它，之后第 2 面要先开礼装技能（情况乙）；
  // 没有 3 号就开 B 技能，之后第 2 面不开技能（情况甲）。两种第 2 面的打法不相容。
  const skillA = [{ svt: 1, skill: 0, target: 0 }], skillB = [{ svt: 2, skill: 1 }], mc = [{ mc: 0 }];
  const w2 = (skills) => ({ wave: 2, totalWays: 100, resetDeck: true, branches: [
    { hand: [0, 1, 5, 6, 10], ways: 60, skills, cards: [NP0, card(0), card(1)] },
    { hand: [2, 5, 7, 8, 11], ways: 40, skills, cards: [NP0, card(2), card(5)] },
  ] });
  const tree = () => root([
    { hand: [3, 0, 5, 6, 10], ways: 300, skills: skillA, cards: [NP0, card(3), card(0)], nextId: 'crit' },
    { hand: [3, 1, 7, 8, 12], ways: 200, skills: skillA, cards: [NP0, card(3), card(1)], nextId: 'crit' },
    { hand: [0, 1, 5, 6, 10], ways: 250, skills: skillB, cards: [NP0, card(0), card(1)], nextId: 'plain' },
    { hand: [1, 2, 7, 8, 11], ways: 250, skills: skillB, cards: [NP0, card(1), card(2)], nextId: 'plain' },
  ], { nodes: { crit: w2(mc), plain: w2([]) } });
  // 假引擎：两面都照节点自己的打法才算过（看技能和选的卡）
  function engineFor(t) {
    const want = new Map();
    const index = (node) => node.branches.forEach((b) => {
      want.set(node.wave + '|' + b.hand.join(',') + '|' + JSON.stringify(b.skills), ids(b).join(','));
      if (b.nextId) index(t.nodes[b.nextId]);
    });
    index(t);
    return { async request(q) {
      const failures = [], branchInfo = {};
      const walk = (node, path, weight) => {
        let p = 0;
        for (const b of node.branches) {
          // 第 2 面该用哪套技能，取决于第 1 面真正走的是哪条路（path），不是玩家以为的情况
          const need = node.wave === 1 ? null : JSON.stringify(path === 'crit' ? mc : []);
          const ok = want.get(node.wave + '|' + b.hand.join(',') + '|' + JSON.stringify(b.skills)) === ids(b).join(',') &&
            (need == null || JSON.stringify(b.skills) === need);
          if (!ok) { failures.push({ tag: b.tag, hand: b.hand, ways: b.ways, reason: 'notCleared' }); continue; }
          branchInfo[b.tag] = { cleared: true, reached: true, chain: null, anyFill: false };
          const next = b.next ?? (b.nextId ? q.strategy.nodes[b.nextId] : null);
          p += b.ways / node.totalWays * (next ? walk(next, b.hand.includes(3) ? 'crit' : 'plain') : 1);
        }
        return p;
      };
      const p = walk(q.strategy, null);
      return { ok: true, status: 'audit', coveragePercent: 100 * p, coverageFraction: [String(Math.round(p * 1e6)), '1000000'],
        failureCount: failures.length, failures, branchInfo };
    } };
  }

  it('第 2 面归并成两种情况；第 1 面的规则写明接下来进入哪种情况；照着打覆盖 100%', () => {
    const t = tree(), s = summarize(t);
    expect(s.waves.map((w) => [w.wave, w.case, w.cases])).toEqual([[1, 0, 1], [2, 0, 2], [2, 1, 2]]);
    const [first, a, b] = s.waves;
    expect(first.rules).toHaveLength(1);
    const nexts = Object.values(first.actions).map((x) => x.nextGid).sort();
    expect(nexts).toEqual([a.gid, b.gid]);
    // 各种情况里打法固定，概率分别是 0.5
    expect([a.fixed, b.fixed]).toEqual([true, true]);
    expect(a.weight + b.weight).toBeCloseTo(1);
    expect(a.weight).toBeCloseTo(0.5);
    const skillsOf = (w) => JSON.stringify(w.actions[w.fallback].skills);
    expect([skillsOf(a), skillsOf(b)].sort()).toEqual([JSON.stringify(mc), '[]'].sort());
    expect(s.full).toBeCloseTo(1);
    expect(s.coverage).toBeCloseTo(1);
  });

  it('转成策略后每个第 2 面节点按对应情况的规则出牌，审核一轮通过', async () => {
    const t = tree();
    const { strategy, omitted, mis } = buildPolicy(t, summarize(t));
    expect(omitted).toEqual([]);
    expect(mis.size).toBe(0);
    expect(Object.keys(strategy.nodes)).toHaveLength(2);
    const best = await verifyPlaybook({ strategy: t, request: {}, engine: engineFor(t) });
    expect(best).toMatchObject({ coveragePercent: 100, failureCount: 0, rounds: 1 });
  });

  it('上游规则把玩家带到错误的情况时：下游照错的情况打并被审核出来，回头加大上游决定的分量', async () => {
    const t = tree();
    // 不许第 1 面有规则：所有手牌都按最常见的打法，一半对局会被带到错误的情况
    const weak = summarize(t, { maxRules: 0 });
    expect(weak.coverage).toBeLessThan(0.6);
    const { strategy, tags, mis } = buildPolicy(t, weak);
    expect(mis.size).toBe(1);
    const [copyId, ups] = [...mis][0];
    expect(ups.size).toBe(2);
    const res = await engineFor(t).request({ mode: 'auditPolicy', strategy });
    expect(res.failureCount).toBeGreaterThan(0);
    // 第 1 面被错误规则管到的手牌本身就打不过（技能不对），不会走到下游；下游副本存在但走不到
    expect(strategy.nodes[copyId].wave).toBe(2);
    expect(res.failures.every((f) => tags.has(f.tag))).toBe(true);
  });

  it('牌库不同但打法相容的节点归成一种情况；超过上限的并进冲突最少的一种', () => {
    // 两个第 2 面节点手牌不同（不放回发牌），同一手牌的打法没有冲突 → 一种情况
    const n1 = { wave: 2, totalWays: 10, branches: [{ hand: [0, 1, 5, 6, 10], ways: 10, skills: [], cards: [NP0, card(0), card(1)] }] };
    const n2 = { wave: 2, totalWays: 10, branches: [{ hand: [2, 3, 7, 8, 11], ways: 10, skills: [], cards: [NP0, card(2), card(3)] }] };
    const t = root([
      { hand: [3, 0, 5, 6, 10], ways: 500, skills: skillA, cards: [NP0, card(3), card(0)], nextId: 'a' },
      { hand: [0, 1, 5, 6, 10], ways: 500, skills: skillA, cards: [NP0, card(0), card(1)], nextId: 'b' },
    ], { nodes: { a: n1, b: n2 } });
    const s = summarize(t);
    expect(s.waves.map((w) => w.cases)).toEqual([1, 1]);
    expect(s.waves[0].fixed).toBe(true);
    expect(s.coverage).toBeCloseTo(1);
    // 三个互不相容的节点、上限 2 种：不报错，覆盖率保守下降
    const node = (skills) => ({ wave: 2, totalWays: 10, branches: [{ hand: [0, 1, 5, 6, 10], ways: 10, skills, cards: [NP0, card(0), card(1)] }] });
    const t3 = root([
      { hand: [3, 0, 5, 6, 10], ways: 400, skills: skillA, cards: [NP0, card(3), card(0)], nextId: 'a' },
      { hand: [0, 1, 5, 6, 10], ways: 300, skills: skillA, cards: [NP0, card(0), card(1)], nextId: 'b' },
      { hand: [1, 2, 7, 8, 11], ways: 300, skills: skillA, cards: [NP0, card(1), card(2)], nextId: 'c' },
    ], { nodes: { a: node([]), b: node(mc), c: node(skillB) } });
    const capped = summarize(t3, { maxCases: 2 });
    expect(capped.waves.filter((w) => w.wave === 2)).toHaveLength(2);
    expect(capped.coverage).toBeLessThan(capped.full);
    expect(summarize(t3).waves.filter((w) => w.wave === 2)).toHaveLength(3);
    expect(summarize(t3).coverage).toBeCloseTo(1);
  });
});

describe('用户口述的例子：从完整的表推回几条规则（SPEC 第 10 节 2026-12-07）', () => {
  // 主手 0 号从者：0、1 号卡蓝（A），2、3 号卡红（B），4 号卡绿（Q）。完整的表见 fixtures/oral-example.js：
  // 第 1 面 2751 种发牌、第 2 面三个节点各 3003 种、第 3 面 3003 种，“任意”的卡都是随机挑的。
  const tree = oralTree(cardTypes);
  const B = 2, Q = 3, A = 1;
  let best, engine;
  it('完整的表本身：每手牌各写了一个具体出法，“任意”的卡是随机挑的', () => {
    expect(tree.branches).toHaveLength(2751);
    expect(new Set(tree.branches.map((b) => JSON.stringify(b.cards))).size).toBeGreaterThan(1000);
    // 同样是“有主手红卡”的手牌，红卡出在第几张、另外两张是什么都不固定
    const red = tree.branches.filter((b) => b.nextId === 'r');
    expect(red).toHaveLength(1716);
    expect(new Set(red.map((b) => b.cards.findIndex((c) => c.svt === 0 && cardTypes[c.card] === B))).size).toBe(3);
    expect(Object.values(tree.nodes).map((n) => n.branches.length)).toEqual([3003, 3003, 3003, 3003]);
  });
  it('引擎审核后推回口述的规则，覆盖率和完整的表相同，“其余任意”逐手核对通过', async () => {
    engine = oralEngine(cardTypes);
    best = await verifyPlaybook({ strategy: tree, request: {}, engine });
    expect(best).toMatchObject({ failureCount: 0, looseCount: 0, rounds: 1, audits: 2 });
    expect(best.coveragePercent).toBeCloseTo(100 * 2751 / 3003);
    expect(best.full).toBeCloseTo(2751 / 3003);
  }, 60000);
  it('第 1 面：如果有主手红卡 → 必须出主手红卡；否则如果有主手绿卡 → 必须出主手绿卡；否则 → 必须出主手蓝卡；其余任意', () => {
    const first = best.waves.filter((w) => w.wave === 1);
    expect(first).toHaveLength(1);
    const w = first[0];
    expect(w.rules).toHaveLength(2);
    const steps = [...w.rules.map((r) => [r.when, w.actions[r.key]]), ['else', w.actions[w.fallback]]];
    // 条件：手里有主手的某色卡
    const condColor = (when) => { expect(when).toHaveLength(1); const l = describeLiteral(when[0], tree); expect(l.pos).toBe(0); expect(l.op).toBe('>='); return l.type; };
    expect(condColor(steps[0][0])).toBe(B);
    expect(condColor(steps[1][0])).toBe(Q);
    // 结论：三张都是普通卡，约束是“出的卡里有主手的某色卡”，别的不限
    expect(steps.map(([, a]) => describeCon(a.con))).toEqual([
      [{ kind: 'has', pos: 0, type: B }], [{ kind: 'has', pos: 0, type: Q }], [{ kind: 'has', pos: 0, type: A }]]);
    for (const [, a] of steps) { expect(a.skills).toEqual([{ svt: 0, skill: 0 }]); expect(a.slots).toEqual([{ fill: true }, { fill: true }, { fill: true }]); }
    // 三条规则各通向第 2 面不同的情况
    expect(new Set(steps.map(([, a]) => a.nextGid)).size).toBe(3);
  });
  it('第 2 面：按第 1 面打的颜色分三种情况，各自开对应的技能或宝具，然后随便打；第 3 面：放宝具，然后随便打', () => {
    const w1 = best.waves.find((w) => w.wave === 1);
    const byGid = new Map(best.waves.map((w) => [w.gid, w]));
    const after = (key) => { const w = byGid.get(w1.actions[key].nextGid); expect(w).toMatchObject({ wave: 2, cases: 3, fixed: true }); expect(w.rules).toEqual([]); return w.actions[w.fallback]; };
    const [r, g] = w1.rules.map((x) => after(x.key)), a = after(w1.fallback);
    expect(r).toMatchObject({ skills: [{ mc: 1 }], con: '', slots: [{ fill: true }, { fill: true }, { fill: true }] });
    expect(g).toMatchObject({ skills: [{ mc: 0 }], con: '', slots: [{ fill: true }, { fill: true }, { fill: true }] });
    expect(a).toMatchObject({ skills: [], con: '', slots: [{ np: 0 }, { fill: true }, { fill: true }] });
    // 第 2 面三种情况都通向同一个第 3 面
    const third = best.waves.filter((w) => w.wave === 3);
    expect(third).toHaveLength(1);
    expect([r, g, a].every((x) => x.nextGid === third[0].gid)).toBe(true);
    expect(third[0].actions[third[0].fallback]).toMatchObject({ skills: [], con: '', slots: [{ np: 0 }, { fill: true }, { fill: true }] });
    // 整份打法里没有任何“挑卡顺序”
    for (const w of best.waves) for (const f of Object.values(w.fills)) { expect(f.con).toBeDefined(); expect(f.rules).toEqual([]); expect(f.fallback).toEqual([]); }
  });
  it('“其余任意”不是白写的：把约束放宽成任意，逐手核对会报出来', () => {
    const cls = classOf(tree);
    const info = {};
    const hand = tree.branches.find((b) => b.hand.some((id) => id < 5 && cardTypes[id] === B)).hand;
    const ok = fillTuples(hand, 3).filter((t) => t.some((id) => id < 5 && cardTypes[id] === B)).map((t) => t.join(','));
    expect(conSound('H0:' + B, hand, 3, ok, tree)).toBe(true);
    expect(conSound('', hand, 3, ok, tree)).toBe(false);
    const tags = new Map([['x', { con: '', handClasses: hand, redraw: false, ways: 1 }], ['y', { con: 'H0:' + B, handClasses: hand, redraw: false, ways: 1 }],
      ['z', { con: undefined, handClasses: hand, redraw: false, ways: 1 }]]);
    const asIds = ok.map((t) => t.split(',').map(Number));
    Object.assign(info, { x: { cleared: true, k: 3, ok: asIds }, y: { cleared: true, k: 3, ok: asIds }, z: { cleared: true, k: 3, ok: asIds } });
    expect(looseBranches(tags, info, [], tree, cls).map((f) => f.tag)).toEqual(['x']);
    // 引擎没报分组的，也按没核对通过算
    expect(looseBranches(tags, { x: info.x }, [], tree, cls).map((f) => f.tag)).toEqual(['x', 'y']);
  });
  it('完整打法原样转成的策略：每个节点一份、tag 带节点号，引擎的回答能对回每个决定', async () => {
    const sum = outline(tree);
    const policy = literalPolicy(tree, sum);
    expect(policy.branches).toHaveLength(2751);
    expect(Object.keys(policy.nodes)).toHaveLength(4);
    const res = await oralEngine(cardTypes).request({ mode: 'auditPolicy', strategy: policy });
    expect(res.failureCount).toBe(0);
    const allowed = allowedFrom(res.branchInfo, sum.cls);
    expect(Object.keys(allowed)).toHaveLength(2751 + 4 * 3003);
    // 第 1 面某手牌：效果相同的出法正好是“含同一种主手颜色”的那些
    const b = tree.branches[0], own = b.cards.map((c) => c.svt * 5 + c.card).join(',');
    expect(allowed['0:0']).toContain(own);
  });
});

describe('真实样例的审核结果（引擎实测，见 fixtures 里的 note）', () => {
  const load = (name) => JSON.parse(readFileSync(new URL('./fixtures/' + name, import.meta.url), 'utf8'));
  for (const [name, waves] of [['strategy-3wave-94139009', 3], ['strategy-grand-saber-medusa', 1]]) {
    it(name + '：引擎验证 100%、零失败；每一面一条规则，普通卡写成约束，没有任何挑卡顺序', () => {
      const strategy = load(name + '.json'), audit = load(name + '.audit.json');
      expect(audit).toMatchObject({ coveragePercent: 100, coverageFraction: ['1', '1'], failureCount: 0, looseCount: 0 });
      expect(audit.waves).toHaveLength(waves);
      for (const w of audit.waves) {
        expect(w.cases, '第 ' + w.wave + ' 面').toBe(1);
        expect(w.rules).toEqual([]);
        const a = w.actions[w.fallback], f = w.fills[w.fallback];
        expect(a.con, '第 ' + w.wave + ' 面的约束').toBe('');
        expect(f.rules).toEqual([]);
        expect(f.fallback).toEqual([]);
      }
      // 没有引擎的回答时只能照抄完整打法（界面不显示这一份）；转成的待审核策略每个分支都有唯一的 tag
      const sum = summarize(strategy);
      const { strategy: policy, tags, omitted } = buildPolicy(strategy, sum);
      expect(omitted).toEqual([]);
      const branches = [policy, ...Object.values(policy.nodes)].flatMap((n) => n.branches);
      expect(new Set(branches.map((b) => b.tag)).size).toBe(branches.length);
      expect(tags.size).toBe(branches.length);
    });
  }
});
