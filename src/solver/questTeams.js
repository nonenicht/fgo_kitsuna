// 按总账选人（SPEC 第 10 节 2026-12-09）：读本给出全程方案和分工以后，这里落到具体的三个人。
//   teamAssessor：给定三个人，找出最合适的方案和分工（谁在哪几面放宝具、谁的加成开在哪一面），给一个粗排分数。
//     搜索是按羁绊从高到低看队伍的，所以核心是“给定三人怎么评”，不是“最强的是哪几队”。
//   pickTeams：从分工的可选名单出发，列出靠前的候选三人组（给人核对用）。
// 出手和辅助不分两类人：补位的人可以是纯辅助，也可以是别的面的出手者。
// 这里的分数只用来排先后（粗排）。伤害和能量的真实值要把这三个人放进引擎实测，这里不下“能不能过”的结论。
import { approxBoost, view } from './questRead.js';
import {possibleCutTargets} from './cutScreen.js';
import { vector, codeEffects } from './margins.js';
import { npMultiplier, jointNpScale } from './gearRules.js';

// 候选清单最多留几队（按分数从高到低）。只影响 pickTeams 返回多少，不影响哪些队被评。
export const PICK = Object.freeze({ limit: 300 });

const CARDS = new Set(['cardsNatural', 'cardsLocked']);
// 账面的容差：估算有误差，差这么一点的仍算“说得通”，交给引擎照打法打一遍来定。
//   npTol：能量一共差多少（%）以内；dmgTol：宝具伤害差几成以内。
export const LEDGER = Object.freeze({ npTol: 5, dmgTol: 0.1 });

// 一位从者（或一件御主礼装）手里的能量、星、减冷却：从技能效果表整理。to：self 只给自己、one 给任意一人、all 全队、others 队友。
const reach = (t) => (t === 'self' ? 'self' : /^ptAll|^ptFull/.test(t ?? '') ? 'all' : /^ptOne/.test(t ?? '') ? 'one' : /^ptOther/.test(t ?? '') ? 'others' : null);
const kits = new WeakMap();
function kitOf(p) {
  let k = kits.get(p);
  if (k) return k;
  const fx = (p.effects ?? []).filter((e) => !e.np && !e.delay && reach(e.target));
  const pick = (type, f) => fx.filter((e) => e.type === type).map(f);
  let charges = pick('gainNp', (e) => ({ skill: e.skill, v: e.v / 100, to: reach(e.target) }));
  // 没有逐个技能的记录时（只有合计），按合计各算一个技能
  if (!charges.length) {
    const flex = p.flexible || 0;
    charges = [[(p.self || 0) - flex - (p.party || 0), 'self'], [p.party || 0, 'all'], [p.target || 0, 'one']]
      .filter(([v]) => v > 0).map(([v, to], i) => ({ skill: 'sum' + i, v, to }));
  }
  const starSkills = new Set(pick('gainStar', (e) => e.skill));
  const gates = p.conditionalNp ? (p.timing??[]).flatMap((s,i)=>s.zeroCost!=null?[i+1]:[]) : null;
  k = { initial: p.initial || 0, gates, charges: charges.map((c) => ({ ...c, stars: starSkills.has(c.skill) })),
    regen: pick('regainNp', (e) => ({ v: e.v / 100, turn: e.turn ?? 1, to: reach(e.target) })),
    cuts: pick('shortenSkill', (e) => e.v || 0).reduce((a, b) => a + b, 0), cd: (p.timing ?? []).map((t) => t.cd ?? 99),
    // 每个技能：冷却回合数、开场还要等几回合（梣三技能要等 5 回合）、第一次用少几回合（追加技能“技能再装填”）
    skills: (p.timing ?? []).map((t, j) => ({ cd: t.cd ?? 99, ready: t.ready ?? 0, reload: (p.reload ?? []).reduce((n, r) => n + (r.slots?.[j] ? r.value || 0 : 0), 0) })),
    // 减冷却的技能，逐个记：哪个技能、减几回合、减谁。同一个技能的几个分支只记一次
    cutList: [...new Map(pick('shortenSkill', (e) => [e.skill + '/' + reach(e.target), { skill: e.skill, v: e.v || 0, to: reach(e.target) }])).values()],
    // 自己的宝具放完给全队（或队友）充多少
    npGive: (p.effects ?? []).filter((e) => e.np && e.type === 'gainNp' && /^ptAll|^ptFull|^ptOther/.test(e.target ?? '')).reduce((n, e) => n + e.v / 100, 0) };
  // 这里仅估算可用资源上限。对互斥的切换分支取各项最大值，不在实战中发放这份资源。
  if (p.npForms?.length) {
    const all = [k, ...p.npForms.map(kitOf)];
    const merge = name => {
      const rows = new Map();
      for (const form of all) {
        const seen = new Map();
        for (const effect of form[name]) {
          const base = [effect.skill,effect.to,effect.turn].join('/');
          const count = (seen.get(base)??0)+1;
          seen.set(base,count);
          const key = base+'/'+count;
          if (!rows.has(key)||rows.get(key).v < effect.v) rows.set(key,effect);
        }
      }
      return [...rows.values()];
    };
    const skills = k.skills.map((s,i) => {
      const a=all.map(t=>t.skills[i]).filter(Boolean);
      return {cd:Math.min(...a.map(t=>t.cd)), ready:Math.min(...a.map(t=>t.ready)),reload:Math.max(...a.map(t=>t.reload))};
    });
    k={...k,skills,cd:skills.map(s=>s.cd),charges:merge('charges'),regen:merge('regen'),cutList:merge('cutList'),
      cuts:Math.max(...all.map(t=>t.cuts)),npGive:Math.max(...all.map(t=>t.npGive))};
  }
  kits.set(p, k);
  return k;
}
function codeKit(m) {
  let k = kits.get(m);
  if (k) return k;
  const fx = codeEffects(m).filter((e) => reach(e.target));
  k = { charges: fx.filter((e) => e.type === 'gainNp').map((e) => ({ skill: e.skill, v: e.v / 100, to: reach(e.target), stars: false })),
    cuts: fx.filter((e) => e.type === 'shortenSkill').reduce((a, e) => a + (e.v || 0), 0) };
  kits.set(m, k);
  return k;
}

/**
 * reading：readQuest 的结果；roster：同一份从者试伤资料；pairs：引擎实测的“出手者 + 一位辅助”（可选）；
 * codes：御主礼装清单（mysticCodeOptions 的 kept，可选）。
 * 返回 { assess(ids), assessAll(ids), lift }。assessAll(三个人的编号) 返回担得起的每一种安排（每套方案、每种分工各一条）；
 * assess 返回其中总分最高的一种，三个人凑不出任何一套方案时返回 null。每一种安排的格式：
 *   { ids, plan, pattern, picks[每面的打法], also[每面另外放的可选宝具的角色或 null],
 *     members[{ id, aoe 宝具是不是光炮, np[他放宝具的面], solo[这几面他单独打掉的比例], roles[不用能量的角色，如 'lock@0'], spend 他的加成开在哪一面（没有就是 null） }],
 *     raw[每面宝具粗估打掉的比例，不封顶], est[封顶到 1], margin 放宝具的面里最弱的一面,
 *     energy[每一发宝具一行 { wave, id, before 充能前有多少 %, gap 差多少 %, used[用了谁的哪个技能], recast 是否靠减冷却再开 }], gap 能量一共差多少,
 *     finish[每面指令卡要做的事或 null]（要求来自读本；够不够由引擎照打法打一遍来量：吃了加成的最弱两张卡、上回合打出的星）,
 *     mc 账面上最合适的御主礼装 { id, name } 或 null（不需要）, mcAlt 第二选择, short[每面宝具差几成],
 *     ok 说得通（至少有一件礼装或不带礼装时没有明确不可能，见 possibleWith）, mcTry 说得通的礼装（全部，按先后；null 是不带。
 *       传进来的礼装应是按能力分层后的关键几件，见 planVerify.js 的 keyCodes，所以不会多）,
 *     mcFit 说得通的礼装一共几件（含不带）,
 *     tight 细账也够（能量和宝具伤害按一条具体分配算都够）,
 *     measured 用到几对实测, score }
 * 三张账（都只为排序和筛选，不下“能过”的结论）：
 *   能量账：一发宝具一行，按先后分配。每个充能技能只能用一次：全队充能第一面就开；要放宝具的人不满时，从还没用的单体充能里
 *     挑一组——够用、多出来的最少、代价最小（自己的没有代价，御主礼装 1，队友的 2，他后面自己还要放宝具再加 1，带给星的技能不到最后一面再加 3）。
 *     放完宝具按试伤的回收量回能量（队友持续的卡色、NP 获得加成按比例算进去），每回合回复的状态逐回合加。
 *     减冷却：用过的充能技能，冷却回合数减去已经过的回合，再减去手里的减冷却，够了就能再开一次（代价 4）。
 *     这套分配规则和引擎照打法打（plan_check.dart）是同一套。
 *   伤害账：宝具 = 出手者单独的宝具伤害 × 每位队友的增伤（有引擎实测用实测）。队友的技能只开一次，开在哪一面取全队分数最高的，
 *     后面的面只剩持续够久的部分。御主礼装的增伤算在出手者单独打得最少的那一面。出手者放两次宝具时自己的技能两面都按全开算，偏乐观。
 *     要靠指令卡收尾的面（finish），宝具只要求打到读本定的比例（rules.finish）；只出卡的面只看角色配齐。
 *   御主礼装：每件都把能量账和伤害账重算一遍，取补得上缺口的；补得上的里面不带礼装优先，其次宝具增伤高的（用户 2026-12-09 的规矩）。
 *   分数 = 各面封顶后的比例之和 − 能量缺口 ÷ 100。同分时最弱的一面打得多的在前。
 */
export function teamAssessor({ reading, roster, pairs = null, codes = [] }) {
  const byId = new Map(roster.map((p) => [p.id, p]));
  const row = new Map(reading.sheet.map((x) => [x.id, x]));
  const waves = reading.waves, last = waves.length - 1;
  const at = waves.map((w) => new Map(w.attackers.map((a) => [a.id, a])));
  const sets = new WeakMap();
  const has = (list, id) => { let s = sets.get(list); if (!s) sets.set(list, s = new Set(list)); return s.has(id); };
  // 试伤数据在一次读本内不变。御主礼装的倍率只依赖该件礼装和宝具颜色。
  const multipliers = new WeakMap();
  const multiplier = (mc, color) => {
    let table = multipliers.get(mc);
    if (!table) multipliers.set(mc, table = new Map());
    if (!table.has(color)) table.set(color, npMultiplier(mc, color));
    return table.get(color);
  };
  // 队友 h 把加成全开时，让出手者 a 在第 w 面多打多少
  const lifts = new Map();
  const lift = (a, h, w) => {
    const key = a + '/' + h + '/' + w;
    let v = lifts.get(key);
    if (!v) {
      const top = waves[w].top, d = pairs?.[a + '/' + h]?.damage?.[w]?.[top], base = byId.get(a)?.damage?.[w]?.[top];
      v = d && base ? { x: d / base, real: 1 } : { x: approxBoost(byId.get(a), byId.get(h), w, top), real: 0 };
      const actor=byId.get(a), helper=byId.get(h);
      if (actor.npForms?.length||helper.npForms?.length) {
        for (const x of [actor,...(actor.npForms??[])]) for(const y of [helper,...(helper.npForms??[])]) {
          const m=approxBoost(x,y,w,top);
          if(m>v.x) v={x:m,real:0};
        }
      }
      lifts.set(key, v);
    }
    return v;
  };
  // 开了 level 面以后还剩多少：辅助表按宝具卡色记了 [全算上, ≥2 回合, ≥3 回合] 三个倍数
  const kept = (a, h, w, level) => {
    if (!level) return 1;
    const b = row.get(h)?.boost?.[w]?.np?.[at[w].get(a)?.color];
    return b && b[0] > 1 ? Math.max(0, Math.min(1, (b[level] - 1) / (b[0] - 1))) : 0;
  };
  const better = (a, b) => a.score > b.score || (a.score === b.score && a.margin > b.margin);
  const need = (plan, w) => (plan.finish?.[w]?.rest ? reading.rules.finish : 1);

  // 能量账。mc：御主礼装或 null。
  function energyOf(ids, refunds, firing, mc, allowCodeCut=true, alternate=false) {
    const gauge = new Map(ids.map((id) => [id, kitOf(byId.get(id)).initial]));
    const items = [];
    const times = uses(ids, mc);
    let conditional=false;
    for (const id of ids) {
      const kit=kitOf(byId.get(id));
      if (kit.gates?.length && firing.some(row=>row.includes(id))) {
        conditional=true;
        // 同一技能的两种用途分开估算。空槽发动只抵本次缺口，不能同时再给队友充能。
        if (alternate) for (const skill of kit.gates) if (times(id,skill)>0) {
          const k=kit.skills[skill-1];
          items.push({owner:id,skill,to:'self',cd:k.cd-k.reload,at:null,free:true});
        }
      }
      for (const c of kit.charges) {
      if (alternate && kit.gates?.includes(c.skill) && firing.some(row=>row.includes(id))) continue;
      // 开场要等、三回合里一次也开不了的技能不算（梣三技能要等 5 回合）
      if (typeof c.skill === 'number' && times(id, c.skill) === 0) continue;
      const k = kitOf(byId.get(id)).skills[c.skill - 1];
      items.push({ ...c, owner: id, cd: k ? k.cd - k.reload : 99, at: null });
    }
    }
    if (mc) for (const c of codeKit(mc).charges) items.push({ ...c, owner: 'mc', cd: 99, at: null });
    let cuts = ids.reduce((n, id) => n + kitOf(byId.get(id)).cuts, 0) + (mc && allowCodeCut ? codeKit(mc).cuts : 0);
    const give = (it, f) => {
      for (const id of ids) {
        if (it.to === 'all' || (it.to === 'others' && id !== it.owner) || ((it.to === 'one' || it.to === 'self') && id === f)) gauge.set(id, gauge.get(id) + it.v);
      }
    };
    // 全队充能第一面就开
    for (const it of items) if (it.to === 'all' || it.to === 'others') { give(it, null); it.at = 0; }
    const rows = [];
    for (let w = 0; w <= last; w++) {
      for (const f of firing[w]) {
        const lack = 100 - gauge.get(f), used = [];
        let recast = false;
        if (lack > 0) {
          const cands = [];
          for (const it of items) {
            if (it.to !== 'one' && !(it.to === 'self' && it.owner === f)) continue;
            if (it.free) it.v=lack;
            const again = it.at != null;
            // 用过的：冷却回合数 − 已经过的回合 − 手里的减冷却 ≤ 0 才能再开
            if (again && (it.owner === 'mc' || it.at >= w || it.cd - (w - it.at) - cuts > 0)) continue;
            let cost = it.owner === f ? 0 : it.owner === 'mc' ? 1 : 2;
            if (cost === 2 && firing.some((xs, x) => xs.includes(it.owner) && (x > w || (x === w && xs.indexOf(it.owner) > xs.indexOf(f))))) cost = 3;
            if (it.stars && w < last) cost += 3;
            if (again) cost += 4;
            cands.push({ it, cost, again });
          }
          let bestMask = 0, bestGap, bestOver, bestCost, bestCount;
          for (let mask = 0; mask < 1 << cands.length; mask++) {
            let sum = 0, cost = 0, count = 0;
            for (let i = 0; i < cands.length; i++) if (mask & (1 << i)) { sum += cands[i].it.v; cost += cands[i].cost; count++; }
            // 缺口、溢出、代价、技能数逐项比较。完全相同仍保留最先枚举的一组。
            const gap = Math.max(0, lack - sum), over = Math.max(0, sum - lack);
            if (!mask || gap < bestGap || (gap === bestGap && (over < bestOver ||
                (over === bestOver && (cost < bestCost || (cost === bestCost && count < bestCount)))))) {
              bestMask = mask; bestGap = gap; bestOver = over; bestCost = cost; bestCount = count;
            }
          }
          cands.forEach((c, i) => {
            if (!(bestMask & (1 << i))) return;
            if (c.again) { recast = true; cuts = 0; }
            give(c.it, f); c.it.at = w;
            used.push({ by: c.it.owner, skill: c.it.skill, v: c.it.v });
          });
        }
        rows.push({ wave: w, id: f, before: Math.round((100 - lack) * 10) / 10, gap: Math.max(0, Math.round((100 - gauge.get(f)) * 10) / 10), used, ...(recast && { recast: true }) });
        // 放完宝具：能量清空，按试伤的回收量回（队友持续的卡色和 NP 获得加成按比例算进去）
        const memo = refunds[w] ??= new Map();
        let back = memo.get(f);
        if (back === undefined) {
          const p = byId.get(f), m = p.matchup?.[w]?.[waves[w].top], card = m?.card ?? 1000;
          back = p.refund?.[w] ?? 0;
          for (const h of ids) {
            if (h === f) continue;
            const v = vector(view(byId.get(h), w, waves[w].top, w + 1), m?.color);
            back *= (card + v.c) / card * (1000 + v.refund) / 1000;
          }
          memo.set(f,back);
        }
        gauge.set(f, back);
      }
      // 回合结束：每回合回复能量的状态（按第一面就开算）
      for (const id of ids) for (const r of kitOf(byId.get(id)).regen) if (w < r.turn) give({ ...r, owner: id }, id);
    }
    if (conditional && !alternate && rows.some(r=>r.gap>0)) {
      const alt=energyOf(ids,refunds,firing,mc,allowCodeCut,true);
      if (alt.reduce((n,r)=>n+r.gap,0)<rows.reduce((n,r)=>n+r.gap,0)) return alt;
    }
    return rows;
  }

  function meetsExtras(ids, must) {
    if (must.some((e) => !ids.some((id) => has(e.all, id)))) return false;
    // 锁卡的面：被锁的人和锁卡的人不能是同一个，除非他能锁自己
    for (let w = 0; w < waves.length; w++) {
      const cards = must.find((e) => e.wave === w && e.role === 'cards'), lock = must.find((e) => e.wave === w && e.role === 'lock');
      if (cards && lock && !ids.some((c) => has(cards.all, c) && ids.some((l) => has(lock.all, l) && (l !== c || row.get(c)?.lockSelf)))) return false;
    }
    return true;
  }
  const equipment = [null, ...codes];
  // 仅复用粗排的充能账。技能顺序、目标、数值相同才共用。带减冷却的礼装单独算。
  const chargeClasses = new Map();
  const powerSlots = equipment.map((m,i) => {
    if (!m) return 0;
    const k = codeKit(m);
    if (k.cuts || k.charges.some(c=>!Number.isFinite(c.v))) return i;
    if (!k.charges.length) return 0;
    const key = JSON.stringify(k.charges.map(c=>[c.to,c.v]));
    if (!chargeClasses.has(key)) chargeClasses.set(key,i);
    return chargeClasses.get(key);
  });
  function evaluate(ids, tuple, npOf, plan, must, limits, viableOnly) {
    const firing = waves.map((_, w) => tuple.filter((id) => npOf.get(id).includes(w)));
    const npWaves = waves.map((_, w) => w).filter((w) => firing[w].length && !CARDS.has(plan.picks[w]));
    // 原先排完技能、充能和御主礼装才判 ok。这个条件只读分工及试伤数据，
    // 不依赖下方的细账。主搜索不消费 ok=false 的行，直接跳过这些行的细账。
    const possible = possibleCodes(ids, npOf, firing, npWaves, limits);
    if (viableOnly && !possible.size) return null;
    // 加成可以开在哪几面：要加成的宝具面。都不要加成就不用排。
    const want = npWaves.filter((w) => plan.burst.includes(w) || plan.lasting.includes(w));
    // 只有帮得上别人的人才需要排“开在哪一面”
    const gives = ids.map((h) => npWaves.some((w) => firing[w].some((a) => a !== h && lift(a, h, w).x > 1.001)));
    const rawAt = (spend) => waves.map((_, w) => {
      if (CARDS.has(plan.picks[w]) || !firing[w].length) return 1;
      return firing[w].reduce((s, a) => {
        let x = at[w].get(a)?.frac ?? 0;
        ids.forEach((h, k) => {
          if (h === a || spend[k] == null || w < spend[k]) return;
          x *= 1 + (lift(a, h, w).x - 1) * kept(a, h, w, w - spend[k]);
        });
        return s + x;
      }, 0);
    });
    const energy = energyOf(ids, limits.refunds, firing, null);
    const gap = energy.reduce((s, e) => s + e.gap, 0);
    let best = null;
    for (const spend of schedules(gives, want)) {
      const raw = rawAt(spend), est = raw.map((x) => Math.min(1, x));
      const t = { spend, raw, est, margin: npWaves.length ? Math.min(...npWaves.map((w) => raw[w])) : 1,
        score: est.reduce((a, b) => a + b, 0) - gap / 100 };
      if (!best || better(t, best)) best = t;
    }
    const measured = !pairs ? 0 : tuple.reduce((n, a) => n + ids.filter((h) => h !== a && pairs[a + '/' + h]).length, 0);
    return { ids, refunds:limits.refunds, firing, npWaves, possible,
      // solo：他放宝具的每一面，单独（不算队友）能打掉血最多那个敌人的多少
      members: ids.map((id, k) => ({ id, aoe: !!(at[0].get(id) ?? at[last].get(id))?.aoe, np: npOf.get(id) ?? [], solo: (npOf.get(id) ?? []).map((w) => +(at[w].get(id)?.frac ?? 0).toFixed(3)),
        roles: must.filter((e) => has(e.all, id)).map((e) => e.role + '@' + e.wave), spend: best.spend[k] })),
      raw: best.raw.map((x) => +x.toFixed(3)), est: best.est.map((x) => +x.toFixed(3)), margin: +best.margin.toFixed(3),
      energy, gap: Math.round(gap), finish: plan.finish ?? waves.map(() => null), measured, score: +best.score.toFixed(3) };
  }

  // 每个技能三回合里能开几次（用户 2026-12-10：给定三个人和礼装，减冷却一共有多少是算得出来的，按它算每个技能能不能再开）。
  // Laplace 的规矩（app/battle/models/skill.dart、svt_entity.dart，已对照引擎打出来的结果）：
  //   技能一按就进冷却，然后才结算效果，所以自己带的减冷却也减到自己；每个己方回合结束减 1；
  //   “技能再装填”让每个技能第一次用少 1 回合；减冷却减的是目标身上所有技能。
  // 按最大值算，一个人一个人地看（用户 2026-12-10：“把……减 CD 资源完全堆到一个人身上，那么他的技能一共能重开几次……
  // 默认按照最大来算……这样的话就绝对不会有任何遗漏”）：
  //   这个人能吃到的减冷却 = 全队的群体减冷却 + 给他的单体减冷却 + 他自己的 + 礼装的（礼装的单体减冷却也只能给一个人）。
  //   单体减冷却各给谁，由 usesOptions 逐种列出，每一种分别判断够不够，有一种够就算说得通。
  //   减冷却的技能自己能再开时，它的第二次也算上（例：小哈二技能自己减 2、领主减 2、礼装减 2，二技能转好再开又减 2）。
  //   第 1 回合用、第 3 回合再开：冷却 − 再装填 − 2 − 减冷却 ≤ 0，算能开两次；
  //   三回合各开一次：第 2 回合再开要减“冷却 − 再装填 − 1”，第 3 回合再开还要减“冷却 − 1”，吃到的减冷却够这两笔才算三次。
  //   开场要等的技能（ready）：第 2 回合能用算两次，第 3 回合才能用算一次，三回合里都用不了算零次。
  // 返回 times(从者编号, 技能序号) → 0 到 3。
  // 只跟这三个人和礼装有关，和谁在哪一面放宝具无关：同一组人的几十种安排共用一次计算
  // usesOf 和 usesOptions 中，御主礼装只影响减冷却量。充能和增伤仍按各件单独结算。
  const usesKey = (ids, mc) => ids.join() + '|' + (mc ? codeKit(mc).cuts : 0);
  const usesMemo = new Map();
  function uses(ids, mc) {
    const key = usesKey(ids, mc);
    let f = usesMemo.get(key);
    if (!f) {
      if (usesMemo.size > 4096) usesMemo.clear();
      usesMemo.set(key, f = usesOf(ids, mc));
    }
    return f;
  }
  // 单体的减冷却各给谁，逐种列出来（用户 2026-12-10：减冷却堆到小哈、堆到堤丰、堆到奥伯龙是三种堆法，要分别看够不够；
  // 三个人同时都按“全给我”算，比任何一种真实的堆法都宽）。单体减冷却的来源一般只有一两个（加上礼装），几种到几十种。
  const optionsMemo = new Map();
  function usesOptions(ids, mc) {
    const key = usesKey(ids, mc);
    let list = optionsMemo.get(key);
    if (!list) {
      const n = ids.reduce((k, id) => k + kitOf(byId.get(id)).cutList.filter((c) => c.to === 'one').length, 0) + (mc && codeKit(mc).cuts ? 1 : 0);
      list = [];
      const give = [];
      const master=mc?codeKit(mc).cuts:0;
      const mask=master?possibleCutTargets(ids.map(id=>{
        const p=byId.get(id),k=kitOf(p);
        const complete=Array.isArray(p.reload)&&Array.isArray(p.effects)&&
          p.timing?.every(t=>Number.isFinite(t.cd)&&Number.isFinite(t.ready))&&
          !p.effects.some(e=>(e.np||e.delay)&&/shorten|reload/i.test(e.type));
        return {skills:k.skills,cutList:k.cutList,complete};
      }),master,Math.max(2,last)):null;
      const mcTargets=mask?ids.filter((_,i)=>mask[i]):ids;
      // 全部目标等价时保留一个代表，不会因此去掉礼装的其他技能。
      const lastTargets=mcTargets.length?mcTargets:ids.slice(0,1);
      const walk = (i) => {
        if (i === n) { const f = usesOf(ids, mc, give.slice()); f.give = give.slice(); list.push(f); return; }
        for (const id of (i===n-1 && mc && codeKit(mc).cuts?lastTargets:ids)) { give[i] = id; walk(i + 1); }
      };
      walk(0);
      if (optionsMemo.size > 4096) optionsMemo.clear();
      optionsMemo.set(key, list);
    }
    return list;
  }
  // give：第几个单体减冷却给谁（按来源的先后）；不传就是每个人都按“全给我”算（只用来判断一个技能是不是一次也开不了）
  function usesOf(ids, mc, give = null) {
    const kit = (id) => kitOf(byId.get(id));
    const srcs = [];
    for (const id of ids) for (const c of kit(id).cutList) srcs.push({ owner: id, skill: c.skill, v: c.v, to: c.to });
    if (mc && codeKit(mc).cuts) srcs.push({ owner: 'mc', skill: 0, v: codeKit(mc).cuts, to: 'one' });
    if (give) { let i = 0; for (const x of srcs) if (x.to === 'one') x.only = give[i++]; }
    const hits = (x, o) => x.to === 'all' || (x.to === 'one' && (x.only == null || x.only === o)) || (x.to === 'self' && x.owner === o) || (x.to === 'others' && x.owner !== o);
    const cutOn = (o, j, twice) => srcs.reduce((n, x) => n + (hits(x, o) ? x.v * (twice.has(x.owner + '/' + x.skill) && !(x.owner === o && x.skill === j) ? 2 : 1) : 0), 0);
    let twice = new Set();
    for (let round = 0; round < 2; round++) {
      const next = new Set();
      for (const o of ids) kit(o).skills.forEach((k, i) => { if (!k.ready && k.cd - k.reload - 2 - cutOn(o, i + 1, twice) <= 0) next.add(o + '/' + (i + 1)); });
      twice = next;
    }
    return (o, j) => {
      const k = kit(o).skills[j - 1];
      if (!k) return 1; // 没有逐个技能的资料（只有合计）时按一次算
      const cut = cutOn(o, j, twice);
      if (k.ready > 0) return k.ready - 1 - cut <= 0 ? 2 : k.ready - 2 - cut <= 0 ? 1 : 0;
      // 三次：第 2 回合再开要减掉“冷却 − 再装填 − 1”，第 3 回合再开一次还要减掉“冷却 − 1”，两笔加起来都得有
      return cut >= Math.max(0, k.cd - k.reload - 1) + Math.max(0, k.cd - 1) ? 3 : twice.has(o + '/' + j) ? 2 : 1;
    };
  }

  // “说得通”（用户 2026-12-10：“账面可以改成说得通就行”“要确保账面不会把这种情况裁掉”，后来又指出放得太宽）：
  // 只否掉明确不可能的，但每一项都按实际能做到的上限算，而且一件礼装一件礼装分开算（减冷却的礼装和增伤的礼装不能同时带）。
  //   能量：每个充能技能按它实际能开的次数算（uses）；每回合回复算满；宝具回收按两倍；队友宝具带的全队充能算上；
  //     礼装的充能按这件礼装自己的。每个人还缺的加起来，不超过“谁都能给的单体充能”就算够。
  //   伤害：每位队友的增伤每一面都按全开算，没实测的再放宽三成；谁有技能能再开（加成也多一层），他带来的增伤再放宽三成，
  //     出手者自己有技能能再开的同样放宽三成；礼装的增伤按这件礼装自己的；
  //     这一面还能出指令卡，宝具打到读本定的比例（rules.finish）就行，否则要打到九成。
  // 返回说得通的礼装（null 表示不带礼装也说得通），一件都没有就是明确不可能。够不够由引擎在方案范围内找打法来定。
  // 同一组三人、相同减冷却量、相同分配时，技能次数和充能来源与分工无关。
  // 把固定的加法按原顺序记下来。每个分工仍按各自的宝具次数、回收及队友宝具回充算缺口。
  // 御主礼装只共享这部分计算，单件的充能与增伤始终成对判断。
  const byCut = new Map();
  for (const [index, mc] of equipment.entries()) {
    const cuts = mc ? codeKit(mc).cuts : 0;
    if (!byCut.has(cuts)) byCut.set(cuts, []);
    // 御主给全队的 NP 每人都能拿到。给单体的 NP 才是几位出手者共用一份。
    const charges = mc ? codeKit(mc).charges : [];
    const party = charges.filter(c=>c.to==='all'||c.to==='others').reduce((n,c)=>n+c.v,0);
    byCut.get(cuts).push({mc,index,charge:charges.reduce((n,c)=>n+c.v,0),party});
  }
  function limitsFor(ids) {
    const initial = ids.map(id => kitOf(byId.get(id)).initial);
    const options = [], reuse = new Map();
    for (const group of byCut.values()) {
      for (const times of usesOptions(ids, group[0].mc)) {
        const most = new Map();
        const choices = group.map(({mc,index,charge,party})=>({mc,index,shared:charge,party,single:charge-party}));
        const sources = ids.map((id, i) => {
          const kit = kitOf(byId.get(id)), adds = [];
          const add = (to, amount) => adds.push({to, amount});
          most.set(id, Math.max(1, ...kit.skills.map((_, j) => times(id, j+1))));
          // 上界取宽，避免用普通充能判掉可在空槽发动的路线。
          if(kit.gates) for(const skill of kit.gates)add(i,100*times(id,skill));
          for (const c of kit.charges) {
            const v = c.v * (typeof c.skill === 'number' ? times(id, c.skill) : 1);
            if (c.to === 'self') add(i, v);
            else if (c.to === 'one') for (const choice of choices) {
              choice.shared += v;
              choice.single += v;
            }
            else for (let j=0; j<ids.length; j++) if (c.to === 'all' || j !== i) add(j, v);
          }
          for (const r of kit.regen) for (let j=0; j<ids.length; j++) {
            if (r.to === 'all' || (r.to === 'self' && j === i) || (r.to === 'others' && j !== i)) add(j, r.v * Math.min(r.turn, last));
          }
          return {id, adds, give: kit.npGive};
        });
        // 伤害公式只看三人各自能否再开，充能仍按每种减冷却分配单算。
        const key = ids.map(id=>most.get(id)>1?'1':'0').join('');
        if (!reuse.has(key)) reuse.set(key,[]);
        options.push({most, choices, sources, memo:reuse.get(key),
          limit:Math.ceil(Math.max(...choices.map(c=>c.shared+c.party*(ids.length-1))))});
      }
    }
    return {initial, options, refunds:[]};
  }
  function possibleCodes(ids, npOf, firing, npWaves, {initial, options}) {
    const possible = new Set();
    nextOption: for (const {most, choices, sources, memo, limit} of options) {
      if (choices.every(c => possible.has(c.mc))) continue;
      const have = initial.slice();
      for (let i=0; i<sources.length; i++) {
        const {id, adds, give} = sources[i];
        for (const {to, amount} of adds) have[to] += amount;
        const ws = npOf.get(id);
        if (!ws?.length) continue;
        let refund = 0, early = 0;
        for (let j=0; j<ws.length; j++) {
          const w = ws[j];
          if (j+1 < ws.length) refund += 2 * (at[w].get(id)?.refund ?? byId.get(id).refund?.[w] ?? 0);
          if (w < last) early++;
        }
        have[i] += refund;
        if (early && give) for (let j=0; j<ids.length; j++) have[j] += give * early;
      }
      const lack = ids.reduce((n, id, i) => n + Math.max(0, 100 * (npOf.get(id)?.length ?? 0) - have[i]), 0);
      // 只跳过所有礼装都不可能补足的总量。小数边界留给下方逐件判断。
      if (lack > limit + 1e-9) continue;
      const filters = [];
      for (const w of npWaves) {
        const pass = wavePass(ids, firing, w, most, memo);
        if (!pass) continue nextOption;
        filters.push(pass);
      }
      each: for (const {mc,index,shared,party,single} of choices) {
        if (possible.has(mc)) continue;
        for (const f of filters) if (!f[index]) continue each;
        // 一份充能就够时直接沿用。仍有缺口时，群充只能补每人自己缺的部分。
        if (lack>shared && (!party || ids.reduce((s,id,i)=>
          s+Math.max(0,100*(npOf.get(id)?.length??0)-have[i]-party),0)>single)) continue;
        possible.add(mc);
      }
    }
    return possible;
  }
  // 同一面同一出手顺序下，只有礼装的宝具倍率随选择变化。
  // 变色宝具沿用原来的估算，取三色中最大的倍率。真正试打仍逐件进行。
  const dynamicColor = Symbol('变色');
  const rateTables = new Map();
  function rates(color) {
    let table = rateTables.get(color);
    if (table) return table;
    const values = equipment.map(mc => !mc ? 1 : color === dynamicColor ?
      Math.max(multiplier(mc,1), multiplier(mc,2), multiplier(mc,3)) : multiplier(mc,color));
    const steps = [...new Set(values)].sort((a,b) => a-b)
      .map(rate => ({rate, pass:values.map(v => v>=rate)}));
    table = {values, steps};
    rateTables.set(color,table);
    return table;
  }

  // 只复用当前三人组、当前减冷却分配下的一面。出手顺序也进入缓存。
  function wavePass(ids, firing, w, most, memo) {
    const actors = firing[w];
    let key = 0;
    for (const id of actors) key = key * (ids.length+1) + ids.indexOf(id)+1;
    const cache = memo[w] ??= new Map();
    let pass = cache.get(key);
    if (pass !== undefined) return pass;
    const need = actors.length < 3 ? reading.rules.finish : 0.9;
    const attacks = actors.map(a => {
      const actor = at[w].get(a);
      const table = rates(byId.get(a).npForms?.length || byId.get(a).conditionalNp ? dynamicColor : actor?.color ?? 2);
      const factors = [most.get(a)>1 ? 1.3 : 1];
      for (const h of ids) if (h !== a) {
        const l = lift(a,h,w);
        factors.push(1+(l.x-1)*(l.real ? 1 : 1.3)*(most.get(h)>1 ? 1.3 : 1));
      }
      return {base:actor?.frac ?? 0,table,factors};
    });
    // 乘法顺序必须与原式一致，避免恰好过线时出现浮点误差。
    function value(a,mul) {
      let x = a.base * mul;
      for (const f of a.factors) x *= f;
      return x;
    }
    const a = attacks[0];
    if (attacks.length===1 && a.base>=0 && a.factors.every(f=>f>=0 && Number.isFinite(f))
        && Number.isFinite(a.base) && a.table.values.every(v=>Number.isFinite(v)&&v>=0)) {
      // 单个出手者按增伤从低到高找分界。更高倍率共享过线结论。
      pass = a.table.steps.find(s=>value(a,s.rate)>=need)?.pass ?? null;
    } else {
      // 同面多宝具可能分别吃到不同颜色的加成，按原顺序逐件相加。
      pass = equipment.map((_,i) => {
        let total = 0;
        for (const a of attacks) total += value(a,a.table.values[i]);
        return total >= need;
      });
      if (!pass.some(Boolean)) pass = null;
    }
    cache.set(key, pass);
    return pass;
  }

  // 是否确实跨过这次重开的截止面。队友可重开的减 CD 按乐观上限扣除，避免把其贡献记到礼装上。
  function cutInTime(ids,use,prior,w,mc) {
    if(!Number.isInteger(use.skill) || !ids.includes(use.by))return false;
    const skill=kitOf(byId.get(use.by)).skills[use.skill-1];
    if(!skill || skill.ready>prior)return false;
    const need=skill.cd-skill.reload-(w-prior);
    let guaranteed=0, upper=0;
    for(const id of ids){
      const kit=kitOf(byId.get(id));
      for(const c of kit.cutList){
        if(c.to==='self'&&id!==use.by || c.to==='others'&&id===use.by)continue;
        const source=kit.skills[c.skill-1];
        upper+=c.v*uses(ids,null)(id,c.skill);
        if(source && source.ready<=w)guaranteed+=c.v;
      }
    }
    return need>upper && need<=guaranteed+codeKit(mc).cuts;
  }
  // 定了安排以后，分别复用等效的充能账和伤害账，再按每件礼装的实际组合评分。
  function dress(t, plan) {
    const { refunds, firing, npWaves, possible, ...out } = t;
    // 御主礼装的增伤算在出手者单独打得最少的那一面
    const soloAt = (w) => firing[w].reduce((s, a) => s + (at[w].get(a)?.frac ?? 0), 0);
    const hard = npWaves.length ? npWaves.reduce((b, w) => (soloAt(w) < soloAt(b) ? w : b)) : null;
    const color = hard == null ? 2 : at[hard].get(firing[hard][0])?.color ?? 2;
    const pair=hard!=null&&firing[hard].length>1;
    const colors=pair&&firing[hard].map(a=>at[hard].get(a)?.color??0);
    const weights=pair&&firing[hard].map(a=>{
      let x=at[hard].get(a)?.frac??0;
      for(const {id:h,spend} of t.members){
        if(h!==a&&spend!=null&&hard>=spend)x*=1+(lift(a,h,hard).x-1)*kept(a,h,hard,hard-spend);
      }
      return x;
    });
    const shortOf = (raw) => waves.map((_, w) => (npWaves.includes(w) ? Math.max(0, +(need(plan, w) - raw[w]).toFixed(3)) : 0));
    const chargeRows = [], damageRows = new Map();
    const rows = equipment.map((m,index) => {
      const slot = powerSlots[index];
      if (!chargeRows[slot]) {
        const energy = slot ? energyOf(t.ids,refunds,firing,m) : t.energy;
        chargeRows[slot] = {energy,gap:energy.reduce((s,e)=>s+e.gap,0)};
      }
      const {energy,gap} = chargeRows[slot];
      const mul = m ? pair ? jointNpScale(m,colors,weights) : multiplier(m, color) : 1;
      let dmg = damageRows.get(mul);
      if (!dmg) {
        const raw = t.raw.map((x,w)=>w===hard ? +(x*mul).toFixed(3) : x), short = shortOf(raw);
        dmg = {raw,short,ok:short.every((x,w)=>x<=LEDGER.dmgTol*need(plan,w)),miss:short.reduce((a,b)=>a+b,0)};
        damageRows.set(mul,dmg);
      }
      const ok = gap <= LEDGER.npTol && dmg.ok;
      // 只给本安排在指定面实际用到的重开计分。保留礼装的其他效果，单独扣掉减 CD 对照。
      let cdGain = 0;
      if (m && codeKit(m).cuts && energy.some(e => e.recast)) {
        const noCut = codeKit(m).charges.length ? energyOf(t.ids,refunds,firing,m,false) : t.energy;
        const lastUse = new Map();
        for (const [i,e] of energy.entries()) {
          for (const use of e.used) {
            const key = use.by + '/' + use.skill, prior = lastUse.get(key);
            if (prior != null && prior < e.wave && e.recast && noCut[i].gap > e.gap &&
                cutInTime(t.ids,use,prior,e.wave,m)) cdGain = Math.max(cdGain,noCut[i].gap-e.gap);
            lastUse.set(key,e.wave);
          }
        }
      }
      return {m,slot,energy,gap,raw:dmg.raw,short:dmg.short,mul,ok,cdGain,miss:Math.max(0,gap-LEDGER.npTol)/100+dmg.miss};
    // 补得上的在前；补得上的里面不带礼装优先，其次宝具增伤高的；都补不上按差得少的排
    }).sort((a, b) => (b.ok - a.ok) || (a.ok ? (!a.m - !b.m) * -1 || b.mul - a.mul : a.miss - b.miss || b.mul - a.mul));
    const pickOf = (x) => (x?.m ? { id: x.m.id, name: x.m.name } : null);
    const top = rows[0];
    // 输出的施技记录必须写所选礼装本身的技能编号。
    if (top.slot && equipment[top.slot] !== top.m && top.energy.some(e=>e.used.some(u=>u.by==='mc'))) {
      top.energy = energyOf(t.ids,refunds,firing,top.m);
    }
    // 说得通的礼装，按先后：细账也够的在前；其次看礼装提前重开实际补上的 NP，再看增伤
    const fits = rows.filter((r) => possible.has(r.m))
      .sort((a, b) => (b.ok - a.ok) || (b.cdGain - a.cdGain) || b.mul - a.mul);
    return { ...out, raw: top.raw, est: top.raw.map((x) => Math.min(1, x)), energy: top.energy, gap: Math.round(top.gap),
      mc: pickOf(top), mcAlt: rows[1] && rows[1].ok ? pickOf(rows[1]) : null, short: top.short,
      ok: fits.length > 0, tight: top.ok, mcTry: fits.map((r) => r.m?.id ?? null), mcFit: fits.length, mcSpend: hard };
  }

  // 这三个人担得起的每一种安排：每一套方案下、每一种分工（谁在哪几面放宝具）各一条。
  // 分数只用来排先后，不能用来挑：只留分数最高的一种，会把“账面分数低、实际打得通”的安排丢掉。
  // 用户给的解就这样丢过两次：领主 + 小哈（只留总分最高的）、月姬 + 堤丰 + 奥伯龙（同一套方案下只留一种分工，
  // 留下的是三人各打一面，“月姬打第一面、堤丰打第二、三面、奥伯龙不出手”被挤掉）。
  const patterns = reading.plans.flatMap((p, pi) => {
    const must = p.extra.filter(e => !e.optional);
    return p.patterns.map((pat, ti) => ({p, pi, pat, ti, must}));
  });
  let index, firstIndex;
  // 两批使用同一套分工和御主礼装计算。首批只缩小索引，后续按具体出手者取差集。
  function assessAll(ids, {viableOnly = false, count, stage} = {}) {
    const out = [];
    let current = -1, seen, limits;
    const matches=stage==='first' ? (firstIndex??=indexPatterns(patterns.map(o=>({...o,pat:{...o.pat,
      people:o.pat.people.map(g=>g.first?{...g,all:g.first}:g)}})))) : (index??=indexPatterns(patterns));
    for (const {p, pi, pat, ti, must} of ids.length === 3 ? matches(ids) : patterns) {
      if (pi !== current) {
        current = pi;
        seen = !must.length || meetsExtras(ids, must) ? new Set() : null;
      }
      if (!seen) continue;
      for (const tuple of assignments(pat.people, ids, has)) {
        if(stage==='later' && tuple.every((id,g)=>!pat.people[g].first||has(pat.people[g].first,id))) continue;
        const npOf = new Map(tuple.map((id, g) => [id, pat.people[g].waves]));
        const sig = ids.map((id) => (npOf.get(id) ?? []).join('')).join('|');
        if (seen.has(sig)) continue;
        seen.add(sig);
        if (count) count.rows++;
        const t = evaluate(ids, tuple, npOf, p, must, limits ??= limitsFor(ids), viableOnly);
        if (!t) continue;
        out.push(dress({ ...t, plan: pi, pattern: ti, picks: p.picks, also: p.also ?? p.picks.map(() => null) }, p));
      }
    }
    return out;
  }
  // 这三个人总分最高的那一种安排
  const assess = (ids) => assessAll(ids).reduce((b, t) => (!b || better(t, b) ? t : b), null);
  return { assess, assessAll, lift, better, usesOptions };
}

/**
 * 候选清单：账号里每一个三人组都评一遍，凡是担得起某一套方案的都算候选，按粗排分数从高到低。
 * 一条候选 = 三个人 + 一套方案 + 一种分工（谁在哪几面放宝具）；同一组人有几种就有几条，都留着。
 * 以前每个出手位置只取“单人单发伤害”靠前的几位，补位也只取靠前的几位。用户 2026-12-10 给的已知解
 * （小哈打第 1、3 面、领主清第 2 面并在第 3 面补一发光炮）两个人都排在后面，这样一截就丢了，所以取消。
 * 三人组的个数是从者数的三次方量级：99 位五星约 15.7 万组。真实搜索是按羁绊从高到低逐队调用 assess，不走这里。
 * rules.tierOf(编号) 给出每位从者的档位，rules.maxTier 限定只评到哪一档；结果先按档位、再按分数排。
 * 返回的每一队格式见 teamAssessor。
 */
// 一个三人组的所有分工一起产出。分批只改变派发时机，不能截断候选。
import { fixedTriples } from './lockedFront.js';
export function teamStream({reading,roster,pairs=null,codes=[],rules={},viableOnly=false}){
  const count={rows:0};
  const {assessAll,better}=teamAssessor({reading,roster,pairs,codes});
  const tierOf=rules.tierOf??(()=>0),limit=rules.maxTier??Infinity;
  const ids=roster.map(p=>p.id).filter(id=>tierOf(id)<=limit).sort((a,b)=>tierOf(a)-tierOf(b)||a-b);
  const compare=byPriority(better);
  // allowTrio：调用方决定哪些三人组能组（例：可借助战单独编号的从者每队最多一位，SPEC 第 10 节 2026-12-10）
  const allow=rules.allowTrio??(()=>true);
  // 任何匹配方案的三人组都必须包含其最小必需名单中的一人。
  // 取各方案名单的并集作为起点，按原来的 k/i/j 顺序产出，同一组三人只评一次。
  const staged=!!(viableOnly && !rules.pins && reading.rules?.staged && reading.plans.some(p=>p.slots.some(r=>r.first)));
  const active=new Set();
  function* groups(stage){
    if (rules.pins) {
      for (const triple of fixedTriples(ids,rules.pins,rules.owner,rules.scope)){
        if(!allow(triple))continue;
        // 保持 owner 顺序，与锁卡快速路线使用同一组键和出手者索引。
        triple.sort((a,b)=>rules.owner(a)-rules.owner(b));
        yield assessAll(triple,{viableOnly,count}).map(t=>({...t,tier:0})).sort(compare);
      }
      return;
    }
    const anchors=new Set();
    reading.plans.forEach((plan,index)=>{
      if(rules.planAllowed?.(index)===false)return;
      const roles=[...plan.slots,...plan.extra.filter(role=>!role.optional)];
      const smallest=roles.reduce((best,role)=>{
        const list=stage==='first'&&role.first?role.first:role.all;
        return !best||list.length<best.length?list:best;
      },null);
      for(const id of smallest??ids)anchors.add(id);
    });
    // 只移动原本会生成的第一阶段完整组。未列入、其他形态、后续分工照旧。
    let submitted;
    if(stage!=="later"&&rules.prefer?.length){
      const pool=new Set(ids);
      submitted=new Set();
      for(const pick of rules.prefer){
        if(pick.length!==3||new Set(pick).size!==3||!pick.every(x=>pool.has(x))||!pick.some(x=>anchors.has(x)))continue;
        const triple=pick.slice().sort((a,b)=>(rules.owner?.(a)??a)-(rules.owner?.(b)??b));
        const key=triple.join("/");if(submitted.has(key)||!allow(triple))continue;
        const tier=Math.max(...triple.map(tierOf));
        const list=assessAll(triple,{viableOnly,count,stage}).map(t=>({...t,tier})).sort(compare);
        submitted.add(key);yield list;
      }
    }
    const previous=[];
    for(let k=0;k<ids.length;k++){
      if(k>0&&anchors.has(ids[k-1]))previous.push(k-1);
      for(let i=0;i+1<k;i++){
        const unrestricted=anchors.has(ids[k])||anchors.has(ids[i]);
        const finish=unrestricted?k:previous.length;
        for(let n=unrestricted?i+1:0;n<finish;n++){
          const j=unrestricted?n:previous[n];
          if(j<=i)continue;
          const triple=[ids[i],ids[j],ids[k]].sort((a,b)=>(rules.owner?.(a)??a)-(rules.owner?.(b)??b));
          if(!allow(triple))continue;
          if(submitted?.has(triple.join("/")))continue;
          const tier=tierOf(ids[k]);
          if(stage==='later'&&active.has(triple.join('/')))continue;
          yield assessAll(triple,{viableOnly,count,stage}).map(t=>({...t,tier})).sort(compare);
        }
      }
    }
  }
  return {groups:groups(staged?'first':null),compare,count,assessAll,...(staged && {
    later:groups('later'),
    remember:triple=>active.add(triple.join('/')),
    more:(triple,tier)=>assessAll(triple,{viableOnly,count,stage:'later'}).map(t=>({...t,tier})).sort(compare)
  })};
}
export function pickTeams({ reading, roster, pairs = null, codes = [], rules = {} }) {
  const R = { ...PICK, ...rules };
  const { assessAll, better } = teamAssessor({ reading, roster, pairs, codes });
  // 档位（pureSupports.js 的 candidateTier）：一队的档位是三个人里最低的那位。只评档位不超过 maxTier 的队。
  const tierOf = R.tierOf ?? (() => 0), maxTier = R.maxTier ?? Infinity;
  const ids = roster.map((p) => p.id).filter((id) => tierOf(id) <= maxTier).sort((a, b) => a - b), out = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) for (let k = j + 1; k < ids.length; k++) {
    const tier = Math.max(tierOf(ids[i]), tierOf(ids[j]), tierOf(ids[k]));
    for (const t of assessAll([ids[i], ids[j], ids[k]])) out.push({ ...t, tier });
  }
  return out.sort(byPriority(better)).slice(0, R.limit);
}
/** 先后：档位高的在前；同一档里按粗排分数（正式搜索里换成羁绊从高到低）。候选、过了账面的队、引擎验证都用这一个顺序。 */
export const byPriority = (better) => (a, b) => (a.tier ?? 0) - (b.tier ?? 0) || (better(a, b) ? -1 : better(b, a) ? 1 : a.gap - b.gap || a.plan - b.plan);

/**
 * 把一队的安排变成引擎“照方案打一遍”的输入（engine/lib/kitsuna/plan_check.dart）。
 * order：这三个人在引擎里的站位顺序（默认按 t.ids）。
 *   waves[每一面]{ np: [站位…] }：谁放宝具。只出卡的面是空的，主搜索不试（用户 2026-12-11：会成倍拖慢），这时 unsupported 为 true。
 *   spend[每个人]：他的爆发技能开在哪一面。帮得上别人的人用评估时排的那一面；只管自己出手的人，
 *     开在他要打的几面里他单独打得最少的一面（最吃力的一面）；既不出手也帮不上的人没有（null）。
 *   mcSpend：御主礼装的爆发技能开在哪一面：放宝具的面里，出手者单独打得最少的一面。
 */
export function planScript(t, order = t.ids) {
  const m = new Map(t.members.map((x) => [x.id, x]));
  return {
    // 同一面两发宝具：光炮先放（清小怪，它带的全队加成和充能后一发也吃得到），单体后放
    waves: t.picks.map((_, w) => ({ np: order.flatMap((id, k) => (m.get(id).np.includes(w) ? [k] : [])).sort((a, b) => m.get(order[b]).aoe - m.get(order[a]).aoe) })),
    spend: order.map((id) => {
      const x = m.get(id);
      if (x.spend != null) return x.spend;
      return x.np.length ? x.np[x.solo.indexOf(Math.min(...x.solo))] : null;
    }),
    mcSpend: t.mcSpend ?? t.picks.length - 1,
    unsupported: t.picks.some((x) => CARDS.has(x)),
  };
}

// 原顺序每 32 种分工存为一个字。某人能承担第 k 个位置，就在其第 k 列置位。
// 不足三个位置的分工把空位视为任意人。三人六种排列取并集，只有没有匹配的分工才会跳过。
// 真正的出手顺序仍由 assignments 枚举，保留原来同分时的先后。索引只在本次读本内复用。
function indexPatterns(patterns) {
  const width = 3 * Math.ceil(patterns.length / 32);
  const optional = new Uint32Array(width), roles = new Map();
  patterns.forEach(({pat}, i) => {
    const bit = 1 << (i & 31), base = 3 * (i >>> 5);
    for (let k = 0; k < 3; k++) {
      if (k >= pat.people.length) { optional[base+k] |= bit; continue; }
      for (const id of pat.people[k].all) {
        let bits = roles.get(id);
        if (!bits) roles.set(id, bits = new Uint32Array(width));
        bits[base+k] |= bit;
      }
    }
  });
  for (const bits of roles.values()) for (let j = 0; j < width; j++) bits[j] |= optional[j];
  return function* matches(ids) {
    const a = roles.get(ids[0]) ?? optional, b = roles.get(ids[1]) ?? optional, c = roles.get(ids[2]) ?? optional;
    for (let j = 0; j < width; j += 3) {
      let hits = a[j] & ((b[j+1] & c[j+2]) | (c[j+1] & b[j+2])) |
                 b[j] & ((a[j+1] & c[j+2]) | (c[j+1] & a[j+2])) |
                 c[j] & ((a[j+1] & b[j+2]) | (b[j+1] & a[j+2]));
      while (hits) {
        const low = hits & -hits;
        yield patterns[j/3 * 32 + 31 - Math.clz32(low)];
        hits ^= low;
      }
    }
  };
}

// 把分工里的每个出手位置分给三个人中的一位（要在这个位置的可选名单里，一人一个位置）
function* assignments(people, ids, has, k = 0, cur = []) {
  if (k === people.length) { yield cur.slice(); return; }
  for (const id of ids) if (!cur.includes(id) && has(people[k].all, id)) { cur.push(id); yield* assignments(people, ids, has, k + 1, cur); cur.pop(); }
}
// 每个帮得上别人的人，加成开在哪一面（want 里挑一面）。帮不上的人、不需要加成的方案记 null。
function* schedules(gives, want, cur = []) {
  if (cur.length === gives.length) { yield cur.slice(); return; }
  if (!gives[cur.length] || !want.length) { cur.push(null); yield* schedules(gives, want, cur); cur.pop(); return; }
  for (const w of want) { cur.push(w); yield* schedules(gives, want, cur); cur.pop(); }
}
const OPTION = { anyNp: '随便宝具', anyAoe: '随便光炮', strongNp: '高伤宝具', npPlusCards: '宝具加补刀', cardsNatural: '三张全暴击',
  cardsLocked: '锁卡暴击', stPlusAoe: '单体打大怪', aoePlusFinish: '高伤光炮加补刀', strongAoe: '高伤光炮', doubleNp: '两发合打' };
const ROLE = { stars: '给星', cards: '被锁卡', lock: '锁卡', clear: '清场', finish: '补刀', attack: '出手' };
/** 给人看的一行：一队的安排。name(id) 返回从者名字。 */
export function describeTeam(t, name = (id) => String(id)) {
  const face = (w) => '第 ' + (w + 1) + ' 面';
  return t.members.map((m) => {
    const parts = [m.np.length ? '第 ' + m.np.map((w) => w + 1).join('、') + ' 面放宝具' : '',
      ...m.roles.map((r) => face(+r.split('@')[1]) + ROLE[r.split('@')[0]]), m.spend == null ? '' : '加成开在' + face(m.spend)].filter(Boolean);
    return name(m.id) + '（' + (parts.join('，') || '不出手') + '）';
  }).join(' + ') + `｜${t.picks.map((x, w) => OPTION[x] + (t.also?.[w] ? { clear: '＋光炮清小怪', finish: '＋宝具补刀' }[t.also[w]] : '')).join(' / ')}｜各面粗估 ${t.raw.map((x) => Math.round(100 * x) + '%').join(' / ')}` +
    `｜能量缺口 ${t.gap}%｜御主礼装 ${t.mc ? t.mc.name : '不需要'}｜${t.ok ? (t.tight ? '账面说得通，细账也够' : '账面说得通') : '账面明确不够'}｜用到 ${t.measured} 对实测`;
}
export function describeTeams(teams, name, n = 12) {
  return teams.slice(0, n).map((t, i) => `${i + 1}. ` + describeTeam(t, name));
}
