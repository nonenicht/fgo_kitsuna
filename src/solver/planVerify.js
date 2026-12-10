// 围绕同一套打法换御主礼装（SPEC 第 10 节 2026-12-10）。
// 用户：“打法要精准……围绕这个打法、不改变这个打法的情况下，通过调换御主礼装……和一些技能上有限制的分配……找到精准的打法。”
// 这里不改打法（谁在哪一面放宝具、谁的技能开在哪一面都不动），只换御主礼装，让引擎照方案打（engine 的 planCheck）。
// 不穷举：先不带礼装打一遍，看卡在哪一类，再按缺口挑几件礼装各打一遍，通过就停。
// 挑礼装的先后用用户 2026-12-09 讲的经验（和 gearRules.js 同一套，不写礼装编号，只按能力算）：
//   缺能量：先试“能直接充能、而且本卡色宝具倍数最高”的；再试“充能分成几个技能”的（两个 10% 能用在两个时点）；
//           再试“一次充得最多”的；再试减冷却的（让充能技能再开一次）。
//   缺伤害或补刀补不完：按本卡色宝具倍数从高到低。
// 通过了是真的照着打过了；没通过只说明“这套打法配这几件礼装不行”。
import { codeEffects } from './margins.js';
import { chargeOf, cutOf, npMultiplier } from './gearRules.js';

// 最多试几件御主礼装。每件要引擎照方案打一遍（约 0.2 秒）。
export const TRY_CODES = 4;

// 一件礼装有几个能给队友充能的技能
const chargeSkills = (m) => new Set(codeEffects(m).filter((e) => e.type === 'gainNp' && /^ptOne|^ptAll|^ptFull/.test(e.target ?? '')).map((e) => e.skill)).size;

/** 按缺口给御主礼装排先后。kind：'np' 缺能量，其余按缺伤害；color：出手者的宝具卡色（1 蓝 2 红 3 绿）。 */
export function rankCodes(codes, kind, color) {
  const byPower = (a, b) => npMultiplier(b, color) - npMultiplier(a, color) || (a.id ?? 0) - (b.id ?? 0);
  if (kind !== 'np') return codes.slice().sort(byPower);
  const chargers = codes.filter((m) => chargeOf(m) > 0).sort(byPower);
  const first = [
    chargers[0],
    chargers.slice().sort((a, b) => chargeSkills(b) - chargeSkills(a) || chargeOf(b) - chargeOf(a) || byPower(a, b))[0],
    chargers.slice().sort((a, b) => chargeOf(b) - chargeOf(a) || byPower(a, b))[0],
    codes.filter((m) => cutOf(m) > 0).sort((a, b) => cutOf(b) - cutOf(a) || byPower(a, b))[0],
  ].filter(Boolean);
  return [...new Set([...first, ...chargers, ...codes.slice().sort(byPower)])];
}

/**
 * check(code 或 null) → 引擎 planCheck 的结果 plan（{ ok, level, kind, gap, actor, reason, … }）。
 * codes：御主礼装清单（mysticCodeOptions 的 kept）；colorOf(站位) → 那位出手者的宝具卡色。
 * 返回 { ok, code（用的礼装，不需要礼装时是 null）, result, tried[{ id, name, ok, kind, reason }] }。
 *   没通过时 result 是打得最远的那一次（卡在更后面的面；同一面里卡在补刀比卡在能量更远），code 是那一次用的礼装。
 */
export async function verifyAround({ check, codes, colorOf, limit = TRY_CODES }) {
  const tried = [];
  const note = (m, r) => tried.push({ id: m?.id ?? null, name: m?.name ?? '不带御主礼装', ok: !!r.ok, ...(r.ok ? { level: r.level } : { kind: r.kind, reason: r.reason }) });
  const bare = await check(null);
  note(null, bare);
  if (bare.ok) return { ok: true, code: null, result: bare, tried };
  // 打法本身不支持（只出卡的面等）或状态不对，换礼装没有意义
  if (bare.kind !== 'np' && bare.kind !== 'damage') return { ok: false, code: null, result: bare, tried };
  let last = bare, far = bare, farCode = null;
  // 打得多远：卡在第几面；同一面里，能量够了、卡在伤害或补刀的更远
  const reach = (r) => (r.failAt ?? 0) * 2 + (r.kind === 'damage' ? 1 : 0);
  const seen = new Set();
  for (let n = 0; n < limit; n++) {
    // 每次按最近一次卡住的原因重新排：补上能量以后可能变成缺伤害
    const m = rankCodes(codes, last.kind, colorOf(last.actor ?? bare.actor ?? 0)).find((x) => !seen.has(x.id));
    if (!m) break;
    seen.add(m.id);
    const r = await check(m);
    note(m, r);
    if (r.ok) return { ok: true, code: m, result: r, tried };
    if (r.kind === 'np' || r.kind === 'damage') last = r;
    if (reach(r) > reach(far)) { far = r; farCode = m; }
  }
  return { ok: false, code: farCode, result: far, tried };
}

/**
 * 一个三人组的验证（用户 2026-12-10）：账面合格的每一种安排都留着，但不必每种都验。
 * 按先后一种一种交给引擎找打法：找到一条就停，这组人就算有解；这一种不行才试下一种；全部否决完，才算这组人没找到。
 * entries：这组人账面合格的安排（已按先后排好）；run(entry, code) → 引擎的结果 { ok, kind, failAt, reason, … }；
 * 御主礼装：安排上带着 mcTry（账面说得通的礼装，按先后）时，这几件全部试，不截（截了就可能把能过的那件漏掉）；
 * 没有 mcTry 时，先用 entry.mc，不通过再按卡住的原因换（最多再换 swaps 件）。codes、colorOf(entry) 是换礼装用的。
 * keyOf(entry)：交给引擎的打法的标识。几种安排交给引擎的东西完全一样时（谁在哪一面放宝具、加成开在哪一面都相同，
 *   只是方案的名字不同），同一件礼装只打一次——结果必然相同，不会漏解。不传就不合并。
 * wavesOf(entry)：每一面谁放宝具（站位）。引擎会先量每一面的上限（所有技能都开给这一面还清不掉，就不用找打法）。
 *   上限只跟礼装、这一面和前面各面谁放宝具有关，所以记下来：同一组人后面的安排里再出现同样的开头，
 *   不够的直接否决（不调用引擎），够的告诉引擎不用再量。run 的第三个参数 known 是每一面“已经知道够”的标记。
 * 返回 { ok, entry, code, result, tried[每种试过的安排的结局], runs 引擎调用次数, same 因为和前面相同而没再打的次数,
 *        capped 因为上限不够、没调用引擎就否决的次数 }。
 */
export async function solveTrio({ entries, run, codes = [], colorOf = () => 2, swaps = 2, keyOf = null, wavesOf = null }) {
  const byId = new Map(codes.map((m) => [m.id, m]));
  const done = new Map();
  let same = 0, capped = 0;
  // 上限：礼装 + 到这一面为止谁放宝具 → 够（true）或不够（false）
  const cap = new Map();
  const capKeys = (entry, code) => {
    const w = wavesOf(entry);
    return w.map((_, i) => (code?.id ?? 0) + '|' + JSON.stringify(w.slice(0, i + 1)));
  };
  const reach = (r) => (r.failAt ?? 0) * 2 + (r.kind === 'damage' ? 1 : 0);
  const tried = [];
  let runs = 0;
  for (const entry of entries) {
    const seen = new Set();
    let m = entry.mc ? byId.get(entry.mc.id) ?? null : null, far = null;
    if (entry.mcTry) {
      let found = null;
      for (const id of entry.mcTry) {
        const code = id == null ? null : byId.get(id) ?? null;
        const key = keyOf ? keyOf(entry) + '|' + (code?.id ?? 0) : null;
        let r = key == null ? null : done.get(key);
        if (r) same++;
        else {
          const keys = wavesOf ? capKeys(entry, code) : [];
          const bad = keys.findIndex((k) => cap.get(k) === false);
          if (bad >= 0) {
            capped++;
            r = { ok: false, kind: 'bound', failAt: bad, reason: `第 ${bad + 1} 面把所有技能都开给这一面也清不掉` };
          } else {
            r = await run(entry, code, keys.map((k) => (cap.get(k) === true ? true : null)));
            runs++;
            (r.bounds ?? []).forEach((b, i) => { if (b === true || b === false) cap.set(keys[i], b); });
          }
          if (key != null) done.set(key, r);
        }
        if (r.ok) { found = { ok: true, entry, code, result: r, tried, runs, same, capped }; break; }
        if (!far || reach(r) > reach(far)) far = r;
        // 打法不支持或状态不对，换礼装没有意义。上限不够是这件礼装不够，别的礼装还要试
        if (r.kind === 'unsupported' || r.kind === 'state') break;
      }
      if (found) return found;
      tried.push({ entry, kind: far?.kind, reason: far?.reason });
      continue;
    }
    for (let n = 0; n <= swaps; n++) {
      seen.add(m?.id ?? null);
      const r = await run(entry, m);
      runs++;
      if (r.ok) return { ok: true, entry, code: m, result: r, tried, runs };
      if (!far || reach(r) > reach(far)) far = r;
      // 打法不支持或状态不对，换礼装没有意义
      if (r.kind !== 'np' && r.kind !== 'damage') break;
      m = rankCodes(codes, r.kind, colorOf(entry)).find((c) => !seen.has(c.id));
      if (!m) break;
    }
    tried.push({ entry, kind: far.kind, reason: far.reason });
  }
  return { ok: false, tried, runs, same, capped };
}

/**
 * 关键的御主礼装（SPEC 第 10 节 2026-12-09“魔术礼装按缺口挑选”、2026-12-10）：不逐件考虑全部礼装，按能力分层，每层取最好的一件。
 * 不写礼装编号，只按数据里的能力算，新礼装自动归类：
 *   只缺伤害 → 每种卡色宝具增伤最高的（通常是极地服）；
 *   缺能量 → 能充能、而且本卡色增伤最高的（每种卡色一件）；充能分成几个技能的（两个 10% 能用在两个时点，也能都给一个人）；
 *     一次充得最多的那件只有比前一件给同一个人充得还多时才要；
 *   靠技能再开 → 减冷却最多的；
 *   全队充能的那一件（用户：“这张唯一的特殊礼装，有的时候会有用”）。
 * 换人、换牌的不考虑（用户：换人“根本就用不到”，换牌“完全没有收益”）。
 * 返回去重后的礼装，每件带 why（属于哪一层）。账面和引擎都只用这几件；说得通的要全部交给引擎，不能再截。
 */
export function keyCodes(codes) {
  const fx = (m) => codeEffects(m);
  const to = (e) => /^ptOne|^ptAll|^ptFull/.test(e.target ?? '');
  const partyCharge = (m) => fx(m).filter((e) => e.type === 'gainNp' && /^ptAll|^ptFull/.test(e.target ?? '')).reduce((n, e) => n + e.v / 100, 0);
  const out = new Map();
  const add = (m, why) => { if (!m) return; const x = out.get(m.id) ?? { ...m, why: [] }; x.why.push(why); out.set(m.id, x); };
  const best = (list, key) => list.slice().sort((a, b) => key(b) - key(a) || (a.id ?? 0) - (b.id ?? 0))[0];
  const COLOR = { 1: '蓝卡', 2: '红卡', 3: '绿卡' };
  for (const c of [1, 2, 3]) {
    add(best(codes, (m) => npMultiplier(m, c)), COLOR[c] + '增伤最高');
    add(best(codes.filter((m) => chargeOf(m) > 0), (m) => npMultiplier(m, c)), COLOR[c] + '能充能且增伤最高');
  }
  const chargers = codes.filter((m) => chargeOf(m) > 0);
  const split = best(chargers, (m) => chargeSkills(m) * 1000 + chargeOf(m));
  add(split, '充能分成几个技能');
  // “一次充得最多”的那件：分成几个技能的那件给同一个人能充到一样多时，就不用它了
  // （用户 2026-12-10：魔术协会制服“完全可以被夏日街头平替”，两个 10% 可以都给一个人）
  const single = (m) => Math.max(0, ...fx(m).filter((e) => e.type === 'gainNp' && to(e)).map((e) => e.v / 100));
  const big = best(chargers, single);
  if (big && (!split || single(big) > chargeOf(split))) add(big, '一次充得最多');
  add(best(codes.filter((m) => cutOf(m) > 0), cutOf), '减冷却最多');
  add(best(codes.filter((m) => partyCharge(m) > 0), partyCharge), '全队充能');
  return [...out.values()];
}
