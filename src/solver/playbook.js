// 把验证过的手牌策略树归纳成每面的打法（SPEC 第 10 节 2026-12-07）。
// 这是第一层：只从完整打法里归纳候选，不调用引擎。界面显示的是第二层（playbook-verify.js）
// 交给引擎审核过的版本；第二层用 boost 指定哪些发牌必须照完整打法出，再调用这里重新归纳。
//
// 策略树（引擎输出）：节点 { wave, totalWays, branches, resetDeck?, forced?, universal? }，
//   分支 { hand: 5 张代表卡号, ways, skills, enemyTarget?, cards: [{np} | {svt, card, type, critical}], next/nextId | redraw/redrawId }。
//   这手牌的概率 = ways / totalWays；不在 branches 里的手牌是没覆盖到的。根节点另有 cardClasses（等价卡）、cardTypes 等。
//
// 做法是化简决策树（对应博弈论里按信息集划分、模型最小化）：
//   1. 分段：第几面、这一面里第几次换牌后。
//   2. 划分“情况”：从最后一段往前，把同一段里的节点归并。两个节点对同一手牌的打法（技能、目标、选敌、宝具顺序）
//      相同、通向的下一个节点也已归为同一种情况，就算相容，归成一种情况；不相容的分成不同情况（每段最多 MAX_CASES 种，
//      再多就并进冲突最少的那种，由第二层的审核判断行不行）。没有分歧的打法每段只有一种情况。
//   3. 每种情况各自归纳规则：条件只用当时的手牌（玩家照规则打，就知道自己在哪种情况，所以条件都在玩家的信息集内）；
//      结论是“打法 + 接下来进入哪种情况”。贪心找最多 maxRules 条完全准确的规则，剩下的用最常见的打法。
//   4. 普通卡怎么出（宝具的位置属于打法，不变）：
//      有引擎给的“效果相同的出法”时（opts.allowed，第二层先请引擎把每手牌的所有出法各模拟一回合得到）：
//        把每手牌的这一组出法概括成约束“必须出哪些卡，其余任意”，约束相同、去向相同的手牌归成同一种打法，
//        于是规则写成“如果手里有主手红卡 → 必须打出主手红卡，其余任意 → 接下来按某种情况打”。
//      没有时，或概括不成少数几种约束时：按位置学挑卡顺序（模仿完整打法的选法）。
//   5. 覆盖率：沿策略树精确计算，只有每一步都和完整打法完全一致才算（保守）。
import { followingStep } from '../ui/hand-strategy.js';

export const MAX_RULES = 6;
export const MAX_FILL_RULES = 3;
export const MAX_CASES = 6;
export const MAX_CONS = 4;
const BOOST = 1000;

/** 卡号 → 等价卡代表（最小卡号）。等价类只来自引擎 */
export function classOf(root) {
  const groups = new Map();
  for (const ids of root.cardClasses ?? []) for (const id of ids) groups.set(id, Math.min(...ids));
  return (id) => groups.get(id) ?? id;
}

const posOf = (id) => Math.floor(id / 5);
const handKey = (classes) => [...classes].sort((a, b) => a - b).join(',');

/** 一个分支的“操作”键（技能、宝具目标、宝具在第几张、是否换牌）和补位卡（等价卡代表，按出牌顺序） */
function actionOf(b, cls, redraw) {
  const skills = (b.skills ?? []).map((x) => ({ ...x }));
  const slots = (b.cards ?? []).map((c) => (c.np != null ? { np: c.np } : { fill: true }));
  const fill = (b.cards ?? []).filter((c) => c.np == null).map((c) => cls(c.svt * 5 + c.card));
  const key = JSON.stringify([skills, b.enemyTarget ?? null, redraw ? 'redraw' : slots.map((s) => (s.np != null ? 'N' + s.np : '_'))]);
  return { key, skills, enemyTarget: b.enemyTarget ?? null, slots: redraw ? [] : slots, redraw, fill: redraw ? [] : fill };
}

/** 手牌特征：每种等价卡、每格从者、每种颜色、每格从者每种颜色各有几张 */
function featuresOf(hand, root, cls) {
  const f = new Map();
  const add = (k) => f.set(k, (f.get(k) ?? 0) + 1);
  for (const id of hand) {
    const c = cls(id), p = posOf(c), t = root.cardTypes?.[c] ?? root.cardTypes?.[id];
    add('c' + c); add('p' + p); add('t' + t); add('q' + p + ':' + t);
  }
  return f;
}

/** 条件文字键：{ k: 特征键, op: '>=' | '==', n } */
const holds = (lit, f) => (lit.op === '==' ? (f.get(lit.k) ?? 0) === lit.n : (f.get(lit.k) ?? 0) >= lit.n);
const holdsAll = (cond, f) => cond.every((l) => holds(l, f));
const sum = (ds, w = 'lw') => ds.reduce((t, d) => t + d[w], 0);

/** 节点的面数、换牌次数和拓扑顺序。
 *  phase = 这一面里已经换过几次牌。同一面换好几次牌时各次换牌后的局面要分开归纳（用户 2026-12-07 的截图）。
 *  共享节点取到达它的最多换牌次数，这样每次换牌都跳到更靠后的段落，从上往下读就行。 */
function structure(root) {
  const info = new Map(); // node -> { wave, phase, parents }
  const edges = [];
  const stack = [root];
  info.set(root, { wave: root.wave, phase: 0, parents: 0 });
  while (stack.length) {
    const node = stack.pop();
    for (const b of node.branches ?? []) {
      const { redraw, next } = followingStep(root, b);
      if (!next) continue;
      edges.push([node, next, redraw]);
      if (!info.has(next)) { info.set(next, { wave: next.wave, phase: 0, parents: 0 }); stack.push(next); }
      info.get(next).parents++;
    }
  }
  const children = new Map();
  for (const [from, to, redraw] of edges) {
    if (!children.has(from)) children.set(from, []);
    children.get(from).push([to, redraw]);
  }
  const order = [], ready = [root];
  while (ready.length) {
    const node = ready.shift();
    order.push(node);
    const me = info.get(node);
    for (const [to, redraw] of children.get(node) ?? []) {
      const t = info.get(to);
      t.phase = Math.max(t.phase, redraw && to.wave === node.wave ? me.phase + 1 : 0);
      if (--t.parents === 0) ready.push(to);
    }
  }
  if (order.length !== info.size) throw Error('策略树有环');
  const segKey = (n) => info.get(n).wave * 100 + info.get(n).phase;
  const segs = [...new Set(order.map(segKey))].sort((a, b) => a - b);
  const segIndex = new Map(segs.map((k, i) => [k, i]));
  const ids = new Map(order.map((n, i) => [n, i]));
  return { info, order, segs, segOf: (n) => segIndex.get(segKey(n)), ids };
}

/** 候选条件：出现过的特征键各取 ≥1、≥2、≥3、==0 */
function literals(group) {
  const keys = new Set();
  for (const d of group) for (const k of d.feats.keys()) keys.add(k);
  const out = [];
  for (const k of keys) {
    out.push({ k, op: '==', n: 0 }, { k, op: '>=', n: 1 });
    if (k[0] !== 'c') out.push({ k, op: '>=', n: 2 }, { k, op: '>=', n: 3 });
  }
  return out;
}

/** 候选条件组合：单个条件，再加命中最多的前若干个两两组合（控制计算量） */
function candidates(rest, lits, singleCap = 40, pairCap = 12) {
  const total = sum(rest);
  const singles = lits.map((l) => ({ l, g: rest.reduce((s, d) => s + (holds(l, d.feats) ? d.lw : 0), 0) }))
    .filter((x) => x.g > 0 && x.g < total - 1e-12).sort((a, b) => b.g - a.g);
  const out = singles.slice(0, singleCap).map((x) => [x.l]);
  const top = singles.slice(0, pairCap).map((x) => x.l);
  for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) out.push([top[i], top[j]]);
  return out;
}

// 条件的好懂程度：肯定的（“手里有……”）优于否定的；“某骑的某色卡”优于具体哪一张、某种颜色、某骑的卡
const LIT_RANK = { q: 0, c: 1, t: 2, p: 3 };
const positive = (cond) => cond.every((l) => l.op !== '==');
const condRank = (cond) => Math.max(...cond.map((l) => LIT_RANK[l.k[0]] ?? 9));
/** 打法的贪心决策表：每条规则必须完全准确（命中的决定全部是同一个“打法 + 下一种情况”）。
 *  按命中的分量挑；否定的条件分量打五折（能用“有某张卡”说清楚的，就不写成“没有另一张卡”）；一样多时挑好懂的说法。 */
function learnRules(group, maxRules) {
  let rest = group;
  const rules = [];
  const lits = literals(group);
  const best = (cands) => {
    let top = null;
    for (const cond of cands) {
      let key = null, gain = 0, ok = true;
      for (const d of rest) {
        if (!holdsAll(cond, d.feats)) continue;
        if (key == null) key = d.key;
        else if (key !== d.key) { ok = false; break; }
        gain += d.lw;
      }
      if (!ok || key == null || !(gain > 0)) continue;
      const score = gain * (positive(cond) ? 1 : 0.5), rank = condRank(cond);
      if (!top || score > top.score * (1 + 1e-9) || (score >= top.score * (1 - 1e-9) && rank < top.rank)) top = { cond, key, gain, score, rank };
    }
    return top;
  };
  while (rest.length && rules.length < maxRules) {
    if (new Set(rest.map((d) => d.key)).size === 1) break;
    const single = best(lits.map((l) => [l]));
    const pairs = candidates(rest, lits, 0, 20).filter((c) => c.length === 2);
    const two = best(pairs);
    const top = two && (!single || two.score > single.score * 1.2) ? two : single;
    if (!top) break;
    rules.push({ when: top.cond, key: top.key });
    rest = rest.filter((d) => !holdsAll(top.cond, d.feats));
  }
  const weight = new Map();
  for (const d of rest) weight.set(d.key, (weight.get(d.key) ?? 0) + d.lw);
  const fallback = [...weight.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? group[0]?.key ?? null;
  return { rules, fallback };
}

// ---------- 补卡：按补卡位置分别学挑卡顺序 ----------

/** 两两偏好 → 顺序：每次挑“没有被剩下任何一张直接比下去”的，都被比下去时按净胜分 */
function orderFrom(pairs, items) {
  const get = (a, b) => pairs.get(a + ',' + b) ?? 0;
  const eps = 1e-12, rest = new Set(items), out = [];
  while (rest.size) {
    const list = [...rest];
    const net = (c) => list.reduce((t, b) => t + get(c, b) - get(b, c), 0);
    const unbeaten = list.filter((c) => list.every((b) => b === c || get(b, c) <= get(c, b) + eps));
    const pool = unbeaten.length ? unbeaten : list;
    pool.sort((a, b) => net(b) - net(a) || a - b);
    out.push(pool[0]);
    rest.delete(pool[0]);
  }
  return out;
}
function fitOrders(ds, k) {
  const slots = Array.from({ length: k }, () => new Map());
  const bump = (m, a, b, w) => m.set(a + ',' + b, (m.get(a + ',' + b) ?? 0) + w);
  for (const d of ds) {
    const left = [...d.handClasses];
    d.action.fill.forEach((c, j) => {
      for (const o of new Set(left)) if (o !== c) bump(slots[j], c, o, d.lw);
      const i = left.indexOf(c);
      if (i >= 0) left.splice(i, 1);
    });
  }
  const items = [...new Set(ds.flatMap((d) => d.handClasses))];
  return slots.map((m) => orderFrom(m, items));
}
/** 按各位置的顺序从手里挑卡：第 j 张用第 j 套顺序，手里有哪张就先出哪张 */
export function pickFill(orders, handClasses, k) {
  const left = [...handClasses], out = [];
  for (let j = 0; j < k; j++) {
    const ord = orders[Math.min(j, orders.length - 1)] ?? [];
    const c = ord.find((x) => left.includes(x));
    if (c == null) return null;
    out.push(c);
    left.splice(left.indexOf(c), 1);
  }
  return out;
}
const sameFill = (a, b) => !!a && a.length === b.length && a.every((x, i) => x === b[i]);
const fillScore = (ds, orders, k) => ds.reduce((t, d) => t + (sameFill(pickFill(orders, d.handClasses, k), d.action.fill) ? d.lw : 0), 0);

/** 补卡的决策表：每条“如果……就按这套顺序补”，剩下的按最后一套顺序 */
function learnFill(ds, k, maxRules) {
  if (!k || !ds.length) return { k, rules: [], fallback: [] };
  const total = sum(ds);
  let rest = ds;
  const rules = [];
  const lits = literals(ds);
  while (rest.length && rules.length < maxRules) {
    const base = fitOrders(rest, k), baseScore = fillScore(rest, base, k);
    if (baseScore >= sum(rest) - 1e-12) break;
    let best = null;
    for (const cond of candidates(rest, lits)) {
      const inn = [], out = [];
      for (const d of rest) (holdsAll(cond, d.feats) ? inn : out).push(d);
      if (!inn.length || !out.length) continue;
      const oi = fitOrders(inn, k);
      const gain = fillScore(inn, oi, k) + fillScore(out, fitOrders(out, k), k) - baseScore;
      if (gain > (best?.gain ?? 0)) best = { cond, orders: oi, gain };
    }
    if (!best || best.gain < 0.005 * total) break;
    rules.push({ when: best.cond, orders: best.orders });
    rest = rest.filter((d) => !holdsAll(best.cond, d.feats));
  }
  return { k, rules, fallback: fitOrders(rest.length ? rest : ds, k) };
}

// ---------- 约束：把“效果相同的一组出法”概括成“必须出哪些卡，其余任意” ----------
// 出法 = 按出牌顺序的普通卡（等价卡代表）。特征：
//   H<p>:<t>     出的卡里有 p 号从者的 t 色卡        C<c>       出的卡里有等价卡 c
//   S<j>:<p>:<t> 第 j 张普通卡是 p 号从者的 t 色卡    T<j>:<c>   第 j 张普通卡是等价卡 c
// 约束 = 若干特征同时成立，写成用 & 连接的字符串；空串表示任意。
const KIND = { H: 0, C: 1, S: 2, T: 3 };
const typeOf = (root, c) => root.cardTypes?.[c];
export function holdsCon(con, tuple, root) {
  if (!con) return true;
  return con.split('&').every((f) => {
    const [a, b, c] = f.slice(1).split(':').map(Number);
    if (f[0] === 'H') return tuple.some((x) => posOf(x) === a && typeOf(root, x) === b);
    if (f[0] === 'C') return tuple.includes(a);
    if (f[0] === 'S') return tuple[a] != null && posOf(tuple[a]) === b && typeOf(root, tuple[a]) === c;
    return tuple[a] === b;
  });
}
/** 一手牌里所有的出法（普通卡 k 张，按顺序；等价卡算同一种） */
export function fillTuples(handClasses, k) {
  const out = new Map();
  const pick = (used, tuple) => {
    if (tuple.length === k) { out.set(tuple.join(','), tuple); return; }
    for (let i = 0; i < handClasses.length; i++) if (!used.includes(i)) pick([...used, i], [...tuple, handClasses[i]]);
  };
  pick([], []);
  return [...out.values()];
}
/** 对这手牌成立的约束：满足约束的每一种出法都在“效果相同”的那一组里（allowed）。从完整打法自己的出法取特征。 */
function soundCons(handClasses, fill, allowed, root) {
  const featsOf = (t) => {
    const f = new Set();
    t.forEach((c, j) => { const p = posOf(c), ty = typeOf(root, c); f.add('H' + p + ':' + ty); f.add('C' + c); f.add('S' + j + ':' + p + ':' + ty); f.add('T' + j + ':' + c); });
    return f;
  };
  // 约束成立 ⇔ 没有任何一种“不在组里的出法”满足它
  const outside = fillTuples(handClasses, fill.length).filter((t) => !allowed.has(t.join(','))).map(featsOf);
  const options = fill.map((c, j) => [null, 'H' + posOf(c) + ':' + typeOf(root, c), 'C' + c, 'S' + j + ':' + posOf(c) + ':' + typeOf(root, c), 'T' + j + ':' + c]);
  const out = new Set();
  const build = (j, feats) => {
    if (j === options.length) {
      const list = [...new Set(feats)].sort();
      if (!outside.some((f) => list.every((x) => f.has(x)))) out.add(list.join('&'));
      return;
    }
    for (const o of options[j]) build(j + 1, o ? [...feats, o] : feats);
  };
  build(0, []);
  return out;
}
const conSize = (con) => (con ? con.split('&').length : 0);
const conRank = (con) => (con ? Math.max(...con.split('&').map((f) => KIND[f[0]])) : -1);
/** 给一组决定挑约束：每次挑能管住最多分量的约束（一样多时挑条件少、说法宽的）。返回用到的约束，按分量从大到小 */
function assignCons(ds) {
  let rest = ds.filter((d) => d.V);
  const used = [];
  while (rest.length) {
    const score = new Map();
    for (const d of rest) for (const c of d.V) score.set(c, (score.get(c) ?? 0) + d.lw);
    const [best] = [...score].sort((a, b) => b[1] - a[1] || conSize(a[0]) - conSize(b[0]) || conRank(a[0]) - conRank(b[0]) || (a[0] < b[0] ? -1 : 1))[0];
    const hit = rest.filter((d) => d.V.has(best));
    for (const d of hit) d.con = best;
    used.push({ con: best, w: sum(hit) });
    rest = rest.filter((d) => !d.V.has(best));
  }
  return used;
}
/** 按约束从手里挑出法：第一种满足约束的 */
function pickByCon(con, handClasses, k, root) {
  return fillTuples(handClasses, k).find((t) => holdsCon(con, t, root)) ?? null;
}
/** 约束拆开，给界面画图标用：[{ kind: 'has' | 'slot', slot?, pos?, type?, card? }] */
export function describeCon(con) {
  if (!con) return [];
  return con.split('&').map((f) => {
    const [a, b, c] = f.slice(1).split(':').map(Number);
    if (f[0] === 'H') return { kind: 'has', pos: a, type: b };
    if (f[0] === 'C') return { kind: 'has', card: a };
    if (f[0] === 'S') return { kind: 'slot', slot: a, pos: b, type: c };
    return { kind: 'slot', slot: a, card: b };
  });
}
/** 满足约束的出法是否全部在引擎报的“效果相同”的出法里（第二层核对“其余任意”用） */
export function conSound(con, handClasses, k, okTuples, root) {
  const ok = okTuples instanceof Set ? okTuples : new Set(okTuples);
  return fillTuples(handClasses, k).every((t) => !holdsCon(con, t, root) || ok.has(t.join(',')));
}

/** 只取策略树的节点（拓扑顺序）、节点号和等价卡，不做归纳（第二层把完整打法原样转成策略时用） */
export function outline(root) {
  const st = structure(root);
  return { nodes: st.order, nodeIndex: (node) => st.ids.get(node), cls: classOf(root) };
}

/**
 * 归纳打法。opts.boost：必须照完整打法出的决定（第二层审核后打不过的发牌，键见 decisionId），归纳时加大它们的分量；
 * opts.maxRules / maxFillRules：每种情况的规则数上限；opts.maxCases：每段最多几种情况；
 * opts.allowed：引擎报的效果相同的出法，{ '节点号:分支号': ['等价卡,等价卡', …] }（节点号见 nodeIndex）。返回
 * { waves: [{ wave, phase, redraws, si, case: 段内第几种情况, cases: 这一段共几种, gid: 'si:case',
 *             rules: [{ when, key, share }], fallback, fallbackShare,
 *             actions: { key: 打法（nextGid 是接下来进入的情况，redraw 时 nextPhases 是换牌后的段；
 *                              con: 普通卡的约束，空串 = 任意；没有 con 时按 fills 里的挑卡顺序） },
 *             fills: { key: { k, con? , rules: [{ when, orders, share }], fallback, fallbackShare } },
 *             fixed, hand, cards, weight: 走到这种情况的概率 }],
 *   coverage: 照着打的覆盖率（0–1，保守）, full: 完整查表的覆盖率（0–1）,
 *   decide(gid, hand): 规则在这种情况、这手牌下怎么出；gidOf(node): 节点属于哪种情况（第二层用） }
 */
export function summarize(root, opts = {}) {
  if (!root?.branches) return null;
  const boost = opts.boost instanceof Set ? opts.boost : new Set(opts.boost ?? []);
  const maxRules = opts.maxRules ?? MAX_RULES, maxFillRules = opts.maxFillRules ?? MAX_FILL_RULES, maxCases = opts.maxCases ?? MAX_CASES;
  const cls = classOf(root);
  const st = structure(root);
  const allowedOf = (node, bi) => {
    const raw = opts.allowed?.[st.ids.get(node) + ':' + bi];
    return raw ? new Set(raw) : null;
  };
  const nodesBySeg = st.segs.map(() => []);
  for (const n of st.order) nodesBySeg[st.segOf(n)].push(n);
  // 每个分支只算一次：打法、手牌、去向
  const infos = new Map();
  const infoOf = (b) => {
    let x = infos.get(b);
    if (!x) {
      const { redraw, next, referenced } = followingStep(root, b);
      const handClasses = b.hand.map(cls);
      x = { redraw, next, referenced, handClasses, hand: handKey(handClasses), action: actionOf(b, cls, redraw) };
      infos.set(b, x);
    }
    return x;
  };
  // 走到每个节点的概率（按完整打法）
  const reach = new Map(st.order.map((n) => [n, 0]));
  reach.set(root, 1);
  for (const node of st.order) for (const b of node.branches ?? []) {
    const { next } = infoOf(b);
    if (next) reach.set(next, reach.get(next) + reach.get(node) * b.ways / node.totalWays);
  }
  // 划分情况：从最后一段往前，相容的节点归成一种（先放概率大的节点）
  const caseOf = new Map(), caseCount = st.segs.map(() => 1);
  const gidOf = (node) => st.segOf(node) + ':' + caseOf.get(node);
  const keyOf = (x) => x.action.key + '>' + (x.next ? gidOf(x.next) : '');
  for (let si = st.segs.length - 1; si >= 0; si--) {
    const clusters = [];
    for (const node of [...nodesBySeg[si]].sort((a, b) => reach.get(b) - reach.get(a))) {
      const table = new Map();
      for (const b of node.branches ?? []) { const x = infoOf(b); table.set(x.hand, keyOf(x)); }
      let best = null, least = Infinity;
      for (const c of clusters) {
        let conflicts = 0;
        for (const [h, key] of table) { const other = c.table.get(h); if (other !== undefined && other !== key) conflicts++; }
        if (conflicts < least) { best = c; least = conflicts; }
        if (!least) break;
      }
      if (!best || (least > 0 && clusters.length < maxCases)) { best = { table: new Map(), nodes: [] }; clusters.push(best); }
      for (const [h, key] of table) if (!best.table.has(h)) best.table.set(h, key);
      best.nodes.push(node);
    }
    clusters.forEach((c, k) => c.nodes.forEach((n) => caseOf.set(n, k)));
    caseCount[si] = Math.max(1, clusters.length);
  }
  // 每种情况归纳规则
  const plans = new Map(), waves = [], follows = new Map();
  for (let si = 0; si < st.segs.length; si++) for (let k = 0; k < caseCount[si]; k++) {
    const gid = si + ':' + k;
    const merged = new Map(), raw = [];
    for (const node of nodesBySeg[si]) if (caseOf.get(node) === k) (node.branches ?? []).forEach((b, bi) => {
      const x = infoOf(b);
      const base = keyOf(x), id = gid + '|' + x.hand;
      const mk = id + '|' + base + '|' + x.action.fill.join(',');
      const w = reach.get(node) * b.ways / node.totalWays;
      let d = merged.get(mk);
      if (!d) {
        d = { id, base, key: base, hand: x.hand, handClasses: x.handClasses, action: x.action, next: x.next, w: 0, lw: 0,
          feats: featuresOf(b.hand, root, cls), branch: b, node, V: undefined };
        merged.set(mk, d);
      }
      d.w += w;
      d.lw += w * (boost.has(id) ? BOOST : 1);
      // 对这手牌成立的约束；几个节点共用一个决定时取都成立的
      // 对这手牌成立的约束；几个节点共用一个决定时取都成立的。引擎没报这手牌的分组时记下来（noV）
      if (opts.allowed && !x.action.redraw && x.action.fill.length) {
        const allowed = allowedOf(node, bi);
        if (!allowed) d.noV = true;
        else {
          const v = soundCons(x.handClasses, x.action.fill, allowed, root);
          d.V = d.V ? new Set([...d.V].filter((c) => v.has(c))) : v;
        }
      }
      raw.push({ node, b, d });
    });
    const group = [...merged.values()];
    if (!group.length) continue;
    // 同一种打法（技能、宝具、去向相同）里，把各手牌概括成少数几种约束；概括不动就按挑卡顺序
    const byBase = new Map();
    for (const d of group) { if (!byBase.has(d.base)) byBase.set(d.base, []); byBase.get(d.base).push(d); }
    for (const ds of byBase.values()) {
      const first = ds[0].action;
      if (!opts.allowed || first.redraw || !first.fill.length) continue;
      // 有一手牌引擎没报分组（比如它本来就没清面），这种打法整体按挑卡顺序写
      if (ds.some((d) => d.noV || !d.V)) continue;
      const used = assignCons(ds), all = sum(ds) || 1;
      const top = used.slice(0, MAX_CONS).reduce((t, u) => t + u.w, 0);
      if (top >= 0.99 * all) for (const d of ds) d.key = d.base.replace(/>([^>]*)$/, '#' + d.con + '>$1');
      else for (const d of ds) d.con = undefined;
    }
    const { rules, fallback } = learnRules(group, maxRules);
    const actions = {};
    for (const d of group) {
      const a = actions[d.key] ??= { ...d.action, key: d.key, base: d.base, ...(d.con !== undefined && { con: d.con }),
        nextGid: d.next ? gidOf(d.next) : null, nextPhases: [] };
      const phase = d.action.redraw && d.next ? st.info.get(d.next).phase : null;
      if (phase != null && !a.nextPhases.includes(phase)) a.nextPhases.push(phase);
    }
    const fills = {};
    for (const key of Object.keys(actions)) {
      const a = actions[key];
      const n = a.redraw ? 0 : a.slots.filter((x) => x.fill).length;
      fills[key] = a.con !== undefined ? { k: n, con: a.con, rules: [], fallback: [] } : learnFill(group.filter((d) => d.key === key), n, maxFillRules);
    }
    const plan = { gid, rules, fallback, actions, fills };
    plans.set(gid, plan);
    // 规则怎么出、和完整打法是否一致、各条规则管多少发牌（显示用）
    const total = sum(group, 'w') || 1;
    const hit = rules.map(() => 0), fillHit = {};
    let restW = 0;
    for (const d of group) {
      const p = decideFeats(plan, d.feats, d.handClasses, root);
      // 和完整打法一致：打法和去向相同，并且普通卡要么照约束出（约束对这手牌成立），要么和完整打法出得一样
      const pa = actions[p.key];
      d.follows = pa.base === d.base && (pa.redraw || (pa.con !== undefined ? !!d.V?.has(pa.con) : sameFill(p.fill, d.action.fill)));
      if (p.ai < 0) restW += d.w; else hit[p.ai] += d.w;
      const fh = fillHit[p.key] ??= { rules: fills[p.key].rules.map(() => 0), rest: 0, all: 0 };
      fh.all += d.w;
      if (p.fi < 0) fh.rest += d.w; else fh.rules[p.fi] += d.w;
    }
    rules.forEach((r, i) => { r.share = hit[i] / total; });
    for (const [key, f] of Object.entries(fills)) {
      const fh = fillHit[key], all = fh?.all || 1;
      f.rules.forEach((r, i) => { r.share = (fh?.rules[i] ?? 0) / all; });
      f.fallbackShare = (fh?.rest ?? 0) / all;
    }
    for (const r of raw) follows.set(r.b, r.d.follows);
    const first = group[0], info = st.info.get(first.node);
    const fixed = Object.keys(actions).length === 1;
    const handFixed = new Set(group.map((d) => d.hand)).size === 1 && raw.every((r) => r.b.ways === r.node.totalWays);
    const sameCards = new Set(raw.map((r) => JSON.stringify(r.b.cards ?? []))).size === 1;
    waves.push({ wave: info.wave, phase: info.phase, si, case: k, cases: caseCount[si], gid, rules, fallback, fallbackShare: restW / total,
      actions, fills, fixed,
      hand: handFixed ? first.branch.hand : null,
      cards: handFixed && fixed && sameCards ? first.branch.cards ?? [] : null,
      weight: sum(group, 'w') });
  }
  for (const w of waves) w.redraws = Math.max(...waves.filter((x) => x.wave === w.wave).map((x) => x.phase));
  // 覆盖率：沿策略树逐路径计算。照着打（strict）时每一步都和完整打法一致，所以玩家以为的情况就是实际的情况。
  const memo = new Map();
  const cover = (node, strict) => {
    const key = st.ids.get(node) * 2 + (strict ? 1 : 0);
    if (memo.has(key)) return memo.get(key);
    let p = 0;
    for (const b of node.branches ?? []) {
      if (strict && !follows.get(b)) continue;
      const { next, referenced } = infoOf(b);
      p += b.ways / node.totalWays * (next ? cover(next, strict) : referenced ? 0 : 1);
    }
    memo.set(key, p);
    return p;
  };
  const decide = (gid, hand) => {
    const plan = plans.get(gid);
    return plan ? decideFeats(plan, featuresOf(hand, root, cls), hand.map(cls), root) : null;
  };
  return { waves, coverage: cover(root, true), full: cover(root, false), decide, gidOf, cls,
    nodeIndex: (node) => st.ids.get(node), nodes: st.order };
}

/** 一种情况的规则在给定手牌下怎么出：打法（第几条规则）和补卡（第几条补卡规则） */
function decideFeats(plan, feats, handClasses, root) {
  const ai = plan.rules.findIndex((r) => holdsAll(r.when, feats));
  const key = ai < 0 ? plan.fallback : plan.rules[ai].key;
  const action = plan.actions[key];
  const fm = plan.fills[key];
  const fi = fm.rules.findIndex((r) => holdsAll(r.when, feats));
  const orders = fi < 0 ? fm.fallback : fm.rules[fi].orders;
  const fill = action.redraw ? [] : fm.con !== undefined ? pickByCon(fm.con, handClasses, fm.k, root) : pickFill(orders, handClasses, fm.k);
  return { key, ai, fi, action, fill };
}

/** 决定的键：哪种情况（'段:情况'）| 这手牌（等价卡排序后）。第二层用它标记必须照完整打法出的发牌 */
export const decisionId = (gid, handClasses) => gid + '|' + handKey(handClasses);

/** 条件键拆开，给界面画图标用 */
export function describeLiteral(lit, root) {
  const k = lit.k;
  if (k[0] === 'c') { const id = +k.slice(1); return { kind: 'card', id, pos: posOf(id), type: root.cardTypes?.[id], op: lit.op, n: lit.n }; }
  if (k[0] === 'p') return { kind: 'servant', pos: +k.slice(1), op: lit.op, n: lit.n };
  if (k[0] === 't') return { kind: 'color', type: +k.slice(1), op: lit.op, n: lit.n };
  const [p, t] = k.slice(1).split(':').map(Number);
  return { kind: 'servantColor', pos: p, type: t, op: lit.op, n: lit.n };
}
