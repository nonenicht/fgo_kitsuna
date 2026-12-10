// 用户 2026-12-07 口述的例子（SPEC 第 10 节）：不是真实队伍，用来检验“从完整的表推回几条规则”。
//
// 用户说的是算法应该产出的规则：
//   第 1 面：开完技能后，手里有主手的红卡就打出主手红卡，另外两张任意；否则有主手绿卡就要打出一张主手绿卡，其余任意；
//           否则（只有主手蓝卡）同理。
//   第 2 面：第 1 面打的是红卡 → 开礼装二技能，然后随便打；打的是绿卡 → 开礼装一技能，然后随便打；
//           打的是蓝卡 → 放主手宝具，然后随便打。
//   第 3 面：放主手宝具，然后随便打。
//
// 这里反过来造“完整的表”（引擎会给出的完整打法）：每一面、每一种发牌各写一个具体出法，
// “任意”的那些卡用随机数随便挑、随便排，就像引擎随手选的一样。再配一个按同样规则运作的假引擎，
// 负责回答“这手牌里哪些出法效果相同”。算法只看得到这张表和假引擎的回答。
// 主手 = 0 号从者（卡号 0–4）。手里没有主手的卡的发牌（252 种）不在表里。
const TYPE = { A: 1, B: 2, Q: 3 };
const S1 = [{ svt: 0, skill: 0 }];
const SKILLS = { r: [{ mc: 1 }], g: [{ mc: 0 }], a: [] };

function rng(seed) {
  let x = seed >>> 0;
  return () => { x = (x + 0x6D2B79F5) >>> 0; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function combos(n, k) {
  const out = [];
  const go = (start, pick) => {
    if (pick.length === k) { out.push(pick); return; }
    for (let i = start; i < n; i++) go(i + 1, [...pick, i]);
  };
  go(0, []);
  return out;
}

/** 完整的表。cardTypes：15 张卡的颜色（1 蓝 A、2 红 B、3 绿 Q） */
export function oralTree(cardTypes, seed = 7) {
  const rnd = rng(seed);
  const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  const card = (id) => ({ svt: Math.floor(id / 5), card: id % 5, type: cardTypes[id] });
  const hands = combos(15, 5);
  const first = [];
  for (const hand of hands) {
    const color = [TYPE.B, TYPE.Q, TYPE.A].find((t) => hand.some((id) => id < 5 && cardTypes[id] === t));
    if (!color) continue;
    const must = shuffle(hand.filter((id) => id < 5 && cardTypes[id] === color))[0];
    const others = shuffle(hand.filter((id) => id !== must)).slice(0, 2);
    first.push({ hand, ways: 1, skills: S1, cards: shuffle([must, ...others]).map(card), nextId: color === TYPE.B ? 'r' : color === TYPE.Q ? 'g' : 'a' });
  }
  const second = (state) => ({ wave: 2, totalWays: hands.length, resetDeck: true, universal: true, branches: hands.map((hand) => ({
    hand, ways: 1, skills: SKILLS[state],
    cards: state === 'a' ? [{ np: 0 }, ...shuffle(hand).slice(0, 2).map(card)] : shuffle(hand).slice(0, 3).map(card), nextId: 'w3' })) });
  const third = { wave: 3, totalWays: hands.length, resetDeck: true, universal: true, branches: hands.map((hand) => ({
    hand, ways: 1, skills: [], cards: [{ np: 0 }, ...shuffle(hand).slice(0, 2).map(card)] })) };
  return { cardTypes, wave: 1, totalWays: hands.length, resetDeck: true, universal: true, branches: first,
    nodes: { r: second('r'), g: second('g'), a: second('a'), w3: third } };
}

/** 假引擎：只会“审核打法”。一回合的结果只取决于上面写的规则 */
export function oralEngine(cardTypes) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // 返回打完后的状态；null = 这一面没清掉
  function play(wave, state, skills, cards) {
    const fills = cards.filter((c) => c.np == null).map((c) => c.svt * 5 + c.card);
    const np = cards.some((c) => c.np === 0), otherNp = cards.some((c) => c.np != null && c.np !== 0);
    if (otherNp) return null;
    if (wave === 1) {
      if (!same(skills, S1) || np) return null;
      const has = (t) => fills.some((id) => id < 5 && cardTypes[id] === t);
      return has(TYPE.B) ? 'r' : has(TYPE.Q) ? 'g' : has(TYPE.A) ? 'a' : null;
    }
    if (wave === 2) return same(skills, SKILLS[state]) && np === (state === 'a') ? 'ok' : null;
    return np && !skills.length ? 'win' : null;
  }
  function tuples(hand, k) {
    const out = [];
    const go = (pick) => { if (pick.length === k) { out.push(pick); return; } for (const id of hand) if (!pick.includes(id)) go([...pick, id]); };
    go([]);
    return out;
  }
  return { calls: 0, async request(q) {
    this.calls++;
    if (q.mode !== 'auditPolicy') return { ok: false, error: '假引擎只会审核' };
    const nodes = q.strategy.nodes ?? {};
    const failures = new Map(), branchInfo = {}, memo = new Map();
    const walk = (node, state) => {
      const key = (node.branches[0]?.tag ?? '') + '|' + state;
      if (memo.has(key)) return memo.get(key);
      let p = 0;
      for (const b of node.branches) {
        if (!b.cards) { failures.set(b.tag, { tag: b.tag, hand: b.hand, ways: b.ways, reason: 'redraw' }); continue; }
        const result = play(node.wave, state, b.skills, b.cards);
        const k = b.cards.filter((c) => c.np == null).length;
        const info = { cleared: result != null, win: result === 'win', k };
        if (result != null) {
          info.ok = [];
          for (const t of tuples(b.hand, k)) {
            let i = 0;
            const alt = b.cards.map((c) => (c.np != null ? c : { svt: Math.floor(t[i] / 5), card: t[i++] % 5 }));
            if (play(node.wave, state, b.skills, alt) === result) info.ok.push(t);
          }
          info.n = tuples(b.hand, k).length;
        }
        branchInfo[b.tag] ??= info;
        if (result == null) { failures.set(b.tag, { tag: b.tag, hand: b.hand, ways: b.ways, reason: 'notCleared' }); continue; }
        const next = b.next ?? (b.nextId != null ? nodes[b.nextId] : null);
        p += b.ways / node.totalWays * (next ? walk(next, result) : 1);
      }
      memo.set(key, p);
      return p;
    };
    const p = walk(q.strategy, null);
    const total = 3003 ** 3;
    return { ok: true, status: 'audit', coveragePercent: 100 * p, coverageFraction: [String(Math.round(p * total)), String(total)],
      failureCount: failures.size, failures: [...failures.values()], branchInfo };
  } };
}
