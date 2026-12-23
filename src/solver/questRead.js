// 读本（SPEC 第 10 节 2026-12-09）：像分析者一样先看懂关卡，再决定谁打哪一面。
// 只用两样东西：关卡每一面每个敌人的血量，账号从者的单人试伤（引擎算好的伤害、克制、特攻、普通卡样本、技能效果）。
// 不读共享配队，不按关卡编号、从者编号写特例。结果只决定先试什么，不证明能不能过。
import { driverTier, driverClass, locksSelf, locksOthers } from './experience.js';
import { starSupply } from './mixed.js';
import { damage, vector, faceEstimate } from './margins.js';

// 判断用的线。都只影响“先看什么”，不是通关条件。
//   easy：这么多位能清掉这一面，就算选择很宽；few：不超过这么多位能单独清，这一面就要专门安排出手者（关键面）；
//   cardCap、critAll：不锁卡只出卡的现有规则（单怪、非末面、开场血量不超过 cardCap、全体暴击要 critAll 颗星）；
//   finish：宝具打掉这么多以上，剩下的才考虑用普通卡补刀；lockMin：锁卡五张暴击估计打得到这么多，才列为可选打法；
//   lockTry：锁卡估算只细算单人估计最高的这么多位。
export const READ = Object.freeze({ easy: 10, few: 5, cardCap: 100000, critAll: 42, finish: 0.6, lockMin: 0.8, lockTry: 24 });

const ratio = (d, hp) => Math.max(0, d ?? 0) / Math.max(1, hp);
// 能量（百分比）。我们带羁绊礼装，没有开场 NP，宝具的能量只能来自技能、队友和宝具回收。
// own：自己开场加自充；give：给一位队友最多充多少（全体 + 单体）；share：给全队每人充多少。
// 既能充自己也能充队友的单体充能（试伤里的 flexible），引擎在 self 和 target 里各记了一次，实际只能用一次。
// 所以 give 不能再加一遍 flexible（2026-12-09 发现多算，同一个 50% 被算了三次）；用的时候按 flex 去掉重复。
const own = (p) => (p.initial || 0) + (p.self || 0);
const give = (p) => (p.party || 0) + (p.target || 0);

// 队友的加成只算对这个敌人生效的那部分，并可以只留持续的。
//   带敌人特性条件的加成（例如只对〔人之力〕特攻）：引擎试伤按每一面每个敌人记了生不生效（foes），不生效的不算。
//     旧的试伤数据没有这一项，只能当作都生效，会偏高（probe 版本小于 2）。
//   turns = 0：全部加成都算；turns ≥ 1：只算持续至少这么多回合、不限次数的加成。
//     在第 w 面放了以后到最后一面都还在，就是 turns = 剩余面数。群体的三回合加成第一面放了，三面都在，
//     不和后面的面抢（用户 2026-12-09）；持续不到最后的算爆发加成，用在这一面，后面就没有了，除非减冷却再开。
//   kind：算宝具（np）还是算普通卡（card）。只对宝具生效的加成不算给普通卡，反过来也一样（试伤里的 on）。
//     只对 EX 攻击生效的加成，卡色记成 4，本来就不会算进红蓝绿三色。
const views = new WeakMap();
export function view(p, w, j, turns = 0, kind = 'np') {
  let cache = views.get(p);
  if (!cache) views.set(p, cache = new Map());
  const key = w + '/' + j + '/' + turns + '/' + kind;
  if (!cache.has(key)) {
    cache.set(key, { effects: (p.effects ?? []).filter((e) => e.foes?.[w]?.[j] !== false &&
      !(kind === 'np' ? e.on === 'face' : e.on === 'np') &&
      (!turns || (!e.np && !e.delay && (e.turn ?? 0) >= turns && !(e.count > 0)))) });
  }
  return cache.get(key);
}

// 程序自己估的增伤倍数：这位队友的全部加成，能让出手者这发宝具对第 w 面第 j 个敌人多打多少。
// 只用来粗排。真实的倍数以引擎实测为准（tools/learning/pair-check.mjs 用它和实测对拍）。
export function approxBoost(attacker, helper, w, j) {
  const m = attacker.matchup?.[w]?.[j], base = attacker.damage?.[w]?.[j] ?? 0;
  return base ? damage(base, m, vector(view(helper, w, j, 0), m?.color)) / base : 1;
}

// 给出手者挑两位最帮得上的队友（贪心：先挑一位，再在有他的前提下挑第二位）。按对血最多那个敌人的增伤挑。
// 自锁时没有额外的锁卡者，L 为 null。
const person = p => p?.person ?? p?.id;
const numberOf = rows => new Set(rows.map(person)).size;
const modes = p => p.npForms?.length ? [p, ...p.npForms.map(v => ({...v, id:p.id, person:p.person, rarity:p.rarity, tdLv:p.tdLv}))] : [p];
function helpers(a, w, top, others, turns) {
  const m = a.matchup?.[w]?.[top], base = a.damage?.[w]?.[top] ?? 0;
  const chosen = [];
  for (let k = 0; k < 2; k++) {
    let best = null, value = damage(base, m, ...chosen.map((x) => x.v));
    for (const h of others) {
      if (person(h) === person(a) || chosen.some((x) => person(x.h) === person(h))) continue;
      const v = vector(view(h, w, top, turns), m?.color), d = damage(base, m, ...chosen.map((x) => x.v), v);
      if (d > value) { value = d; best = { h, v }; }
    }
    if (!best) break;
    chosen.push(best);
  }
  return chosen.map((x) => x.h);
}
// 带上这几位队友的加成后，这发宝具对这一面每个敌人打掉的比例。每个敌人各算各的：特攻可能只对其中一个生效。
const boosted = (a, w, hps, hs, turns) => hps.map((h, j) => {
  const m = a.matchup?.[w]?.[j];
  return ratio(damage(a.damage?.[w]?.[j] ?? 0, m, ...hs.map((x) => vector(view(x, w, j, turns), m?.color))), h);
});

// 把几发宝具分给 1–3 个人的全部分法（同一个人的放在一组）。n 发宝具最多几十种。
function* splits(n, groups = []) {
  const i = groups.reduce((k, g) => k + g.length, 0);
  if (i === n) { yield groups.map((g) => g.slice()); return; }
  for (const g of groups) { g.push(i); yield* splits(n, groups); g.pop(); }
  if (groups.length < 3) { groups.push([i]); yield* splits(n, groups); groups.pop(); }
}
// 每组各挑一个不同的人，挑不挑得出来（组数最多 3，直接试）
function distinct(lists, used = new Set(), k = 0) {
  if (k === lists.length) return true;
  for (const id of lists[k]) {
    if (used.has(id)) continue;
    used.add(id);
    if (distinct(lists, used, k + 1)) return true;
    used.delete(id);
  }
  return false;
}
/**
 * 全程方案（SPEC 第 10 节 2026-12-09）：每一面选一种打法，把三面的要求单合成一张按人记的总账。只列要求，不选人。
 *   picks：每一面选的打法；also：这一面另外放的那发可选宝具的角色（clear 清小怪的光炮、finish 补刀的宝具），不放是 null；
 *   nps：要放几发宝具；slots：每发宝具是哪一面、什么角色、有哪些人可选；
 *   extra：不用能量的角色（给星、锁卡、被锁卡）和可以换成普通卡的那发宝具；
 *   burst：哪几面要爆发加成（两面以上都要，就得抢，或者靠减冷却再开）；stars、lock：哪几面要星、要锁卡；
 *   patterns：分工方式。把要放的宝具分给 1–3 个人，同一面的两发不能是同一个人。每种分工记：
 *     people[每个人]{ waves 他要在哪几面放宝具, nps 放几次（每次这个人要 100% 能量，不是一次要几百）, count 有几位可选, who 靠前的, all 完整名单 }
 *     attackers 出手的人数；seats 剩下几个位置（可以给纯辅助）。队里有纯辅助时，出手的人不够一人一面，自然就有人要打两面。
 */
function plansOf(read) {
  // 可选的第二发宝具（“也可以用普通卡”的那一发）：放和不放各算一套方案。
  // 用户 2026-12-10 的例子：第三面领主的光炮和小哈的单体一起放。以前可选的宝具从来不放，这种打法排不出来。
  const variants = (o) => [{ o, also: null }, ...o.needs.roles.filter((r) => r.np && r.optional).map((r) => ({ o, also: r.role }))];
  const combos = read.reduce((acc, w) => acc.flatMap((c) => w.options.flatMap((o) => variants(o).map((v) => [...c, v]))), [[]]);
  const plans = combos.map((chosen) => {
    const opts = chosen.map((v) => v.o), also = chosen.map((v) => v.also);
    const slots = [], extra = [];
    opts.forEach((o, w) => o.needs.roles.forEach((r) => (r.np && (!r.optional || r.role === also[w]) ? slots : extra).push(
      { wave: w, role: r.role, label: r.label, np: r.np, count: r.count, all: r.all, ...(r.first && {first:r.first}), ...(r.optional && { optional: r.optional }) })));
    const waves = (f) => opts.flatMap((o, w) => (f(o.needs) ? [w] : []));
    const patterns = [];
    for (const groups of splits(slots.length)) {
      // 同一面的两发宝具不能是同一个人
      if (groups.some((g) => new Set(g.map((i) => slots[i].wave)).size < g.length)) continue;
      const people = groups.map((g) => {
        const all = g.map((i) => slots[i].all).reduce((a, b) => a.filter((x) => b.includes(x)));
        const first = g.some(i=>slots[i].first) ? all.filter(id=>g.every(i=>!slots[i].first||slots[i].first.includes(id))) : all;
        return { waves: g.map((i) => slots[i].wave), nps: g.length, count: all.length, who: all.slice(0, 8), all,
          ...(first.length<all.length && {first}) };
      });
      if (people.some((x) => !x.count) || !distinct(people.map((x) => x.all))) continue;
      patterns.push({ people, attackers: people.length, seats: 3 - people.length });
    }
    // 出手的人少的分工排前面：位置留给辅助的多
    patterns.sort((a, b) => a.attackers - b.attackers);
    // 放了第二发宝具的面，剩下的由这发宝具收，不再留给指令卡
    return { picks: opts.map((o) => o.kind), also, nps: slots.length, slots, extra, finish: opts.map((o, w) => (also[w] ? null : o.needs.finish ?? null)),
      burst: waves((n) => n.buff === 'burst'), lasting: waves((n) => n.buff === 'lasting'), stars: waves((n) => n.stars > 0), lock: waves((n) => n.lock), patterns };
  });
  // 要放的宝具少、抢爆发加成的面少的方案排前面。只是先后，不删方案。
  return plans.sort((a, b) => a.nps - b.nps || a.burst.length - b.burst.length);
}

/**
 * 读本的结果是给程序用的数据（version 1），describeReading 只是给人核对的文字。
 *   waves[w]：{ index, n, hp[], top, H1, H2, shape, pressure, clear, clearKeep, clearOne, clearFull, best, ready, lock,
 *              attackers[{ id, tier, cls, aoe, own, refund, frac, keep, one, full, smalls, clear[4] }],
 *              options[{ kind, cost, text, lock?, needs }] }
 *   needs（要求单）：{ roles[{ role, label, np, rule, who[], all[], count, ready?, optional? }], nps, buff, stars, lock }
 *     role：attack 出手者、clear 清场、finish 补刀、stars 给星、cards 被锁卡、lock 锁卡；np 是这个人要的能量（放宝具 100，否则 0）
 *     buff：none 不用、lasting 持续的就够、burst 要爆发、cards 只出卡
 *   sheet[]（辅助表，每位从者一行）：{ id, tier, energy{ own, give, share, flex, np }（flex：own 和 give 里重复算的那部分，只能用一次）, buff[每一面]{ lasting, all }（排序用的代表值）,
 *              boost[每一面]{ np{卡色:[全算上, ≥2 回合, ≥3 回合]}, crit{同} }（程序估算的增伤倍数，只用来粗排；卡色 1 蓝 2 红 3 绿）,
 *              real[每一面]{ x, n, byColor } 或 null（引擎实测的宝具增伤倍数：中位数、实测了几位出手者、按卡色）, stars, lockSelf, lockOther, cd,
 *              fills[每面能担任的角色], npWaves[能放宝具担任角色的面] }
 *   plans[]（全程方案）：{ picks[每面的打法], also[每面另外放的可选宝具或 null], nps, slots[], extra[], finish[每面指令卡要做的事或 null], burst[], lasting[], stars[], lock[],
 *              patterns[{ people[{ waves, nps, count, who, all }], attackers, seats }] }，见 plansOf
 *   key[]、kind、skeletons[]、energy、rules、probe（试伤数据版本，小于 2 时带敌人特性条件的加成偏高）
 *
 * 读一个关卡。
 * waves：[[第一面各敌人血量], …]；roster：从者试伤资料（id、rarity、tdLv、aoe、damage、matchup、faces、effects…）。
 * pairs（可选）：引擎实测的“出手者 + 一位辅助”，{ '出手者编号/辅助编号': { damage[每面][每个敌人] } }（引擎的 probePair）。
 *   有实测的地方一律用实测：队友的生效条件由引擎判断，程序不再自己重算（用户 2026-12-09）。没有实测的才用估算，并标出来。
 * 返回每一面的形状、压力、合格出手者、可选打法，以及关键面和“谁打哪一面”的骨架。
 */
export function readQuest({ waves, roster: given, pairs = null, rules = {} }) {
  const R = { ...READ, ...rules };
  const last = waves.length - 1;
  // 光炮还是单体，以试伤实际放出来的宝具为准。有的人开了技能宝具会变（托勒密：蓝卡光炮变红卡单体），
  // 资料里标的是原来的宝具，试伤量到的是变了以后的（用户 2026-12-10 指出）。
  // 判断：敌人不止一个的面上，只打到一个敌人就是单体，打到两个以上就是光炮；没有这种面就照资料。
  // 只认和这个本的敌人数对得上的试伤（每个敌人一个数）。
  const roster = given.map((p) => {
    if (p.npForms?.length || p.td != null) return p;
    const multi = (p.damage ?? []).filter((w, i) => w.length === waves[i]?.length && w.length >= 2 && w.some((x) => x > 0));
    const hitMany = multi.some((w) => w.filter((x) => x > 0).length >= 2);
    return !multi.length || hitMany === !!p.aoe ? p : { ...p, aoe: hitMany, aoeListed: !!p.aoe };
  });
  // 压力只看主手第一档（五星高宝）。账号里这一档没人时退到全部从者。
  const core = roster.filter((p) => driverTier(p) === 0);
  const pool = core.length ? core : roster;
  const stars = numberOf(roster.filter((p) => starSupply(p) >= R.critAll));
  const lockers = roster.filter((p) => locksOthers(p)), lockSelf = numberOf(roster.filter((p) => locksSelf(p)));

  const read = waves.map((hps, w) => {
    const order = hps.map((_, j) => j).sort((a, b) => hps[b] - hps[a]);
    const top = order[0], H1 = hps[top], H2 = hps.length > 1 ? hps[order[1]] : 0;
    const final = w === last;
    // 小怪：很多光炮单独一发就能打死的敌人
    const small = hps.map((h, j) => numberOf(pool.filter(p => modes(p).some(v => (w>0||!v.change?.np) && v.aoe && ratio(v.damage?.[w]?.[j], h) >= 1))) >= R.easy);
    const big = hps.filter((_, j) => !small[j]).length;
    const shape = hps.length === 1 ? 'single' : big === 0 ? 'small' : big === 1 ? 'bigSmall' : 'multiBig';

    // 每位出手者三种情况下打掉的比例：单独（只开自己的技能）；带上两位队友的持续加成（放了以后到最后一面都在）；
    // 两位队友把爆发加成也压在这一面。后两种用最帮得上的两位队友，是偏乐观的估计。最后一面没有“后面”，两种相同。
    const measure = (p, paired) => {
      const solo = hps.map((h, j) => ratio(p.damage?.[w]?.[j], h));
      if (!(solo[top] > 0)) return null;
      const left = last - w + 1;
      const keep = boosted(p, w, hps, helpers(p, w, top, roster, left), left);
      const two = helpers(p, w, top, roster, 0);
      const full = boosted(p, w, hps, two, 0), one = boosted(p, w, hps, two.slice(0, 1), 0);
      const all = (x) => Math.min(...x);
      // 只带一位队友：有引擎实测就用实测（取实测过的队友里最好的一位），没有才用估算
      const tested = !paired || !pairs ? [] : roster.flatMap((h) => {
        if (person(h) === person(p)) return [];
        const d = pairs[p.id + '/' + h.id]?.damage?.[w];
        return d ? [{ h: h.id, frac: hps.map((hp, j) => ratio(d[j], hp)) }] : [];
      });
      const bestTested = tested.reduce((b, x) => (!b || x.frac[top] > b.frac[top] ? x : b), null);
      return { id: p.id, ...(p.person!=null && {person:p.person}), tier: driverTier(p), cls: driverClass(p.matchup?.[w]?.[top]), aoe: !!p.aoe, color: p.matchup?.[w]?.[top]?.color ?? 0, own: own(p), refund: p.refund?.[w] ?? 0,
        frac: solo[top], keep: keep[top], one: bestTested ? bestTested.frac[top] : one[top], full: full[top], smalls: solo.every((x, j) => j === top || x >= 1),
        // tested：实测过几位队友；oneBy：实测里最好的那位
        tested: tested.length, oneBy: bestTested?.h ?? null,
        clear: [all(solo) >= 1, all(keep) >= 1, all(full) >= 1, tested.length ? tested.some((x) => all(x.frac) >= 1) : all(one) >= 1] };
    };
    // 宝具切换属于同一个人。逐面取可用分工的并集，不能凭两种宝具在同面占两个出手位。
    // 切换时机和代价交给实际战斗验证；搭档实测只对应原形态。
    const attackers = roster.map(p => {
      if (!p.npForms?.length) return measure(p,true);
      const xs = modes(p).map((v,i) => (w===0 && v.change?.np) ? null : measure(v,i===0)).filter(Boolean);
      if (!xs.length) return null;
      const best = xs.reduce((a,b) => b.full > a.full ? b : a);
      const max = key => Math.max(...xs.map(v=>v[key]));
      return {...best, cls:Math.min(...xs.map(v=>v.cls)), aoe:xs.some(v=>v.aoe),
        singleForm:xs.some(v=>!v.aoe), areaForm:xs.some(v=>v.aoe),
        smalls:xs.some(v=>v.aoe && v.smalls), own:max('own'), refund:max('refund'),
        frac:max('frac'), one:max('one'), keep:max('keep'), tested:max('tested'),
        clear:best.clear.map((_,k) => xs.some(v=>v.clear[k])) };
    }).filter(Boolean).sort((a, b) => a.tier - b.tier || a.cls - b.cls || b.full - a.full);
    const inPool = new Set(pool.map((p) => p.id));
    const count = (k) => numberOf(attackers.filter((a) => inPool.has(a.id) && a.clear[k]));
    const clear = count(0), clearKeep = count(1), clearFull = count(2), clearOne = count(3);
    // 这一面有几位出手者的“带一位队友”是引擎实测的
    const testedAttackers = numberOf(attackers.filter((a) => a.tested));
    // 易：很多人单独就能清。中：挂上持续加成后很多人能清，不和后面的面抢。
    // 难：要把爆发加成压在这一面（后面的面就用不上了），或只有少数人能清。
    // 极难：加成全压上，一发宝具也清不掉，要第二发宝具或普通卡补刀。
    const pressure = clear >= R.easy ? 'easy' : clearKeep >= R.easy ? 'medium' : clearFull >= 1 ? 'hard' : 'beyond';
    const band = pressure === 'easy' || pressure === 'medium' ? 'regular' : 'high';
    // 克制、特攻用于优先挑人，不能否决实测清场、队友增伤或可补刀的宝具。
    // 锁定三人的小范围搜索直接交给三人组判定，不再用候选池做第二次筛选。
    const preferred = attackers.filter((a) => a.cls < 5);
    const qualified = R.fixedFront ? attackers : attackers.filter(a => a.cls < 5 ||
      a.clear.some(Boolean) || Math.max(a.frac,a.keep,a.one,a.full)>=R.finish);
    // 合格出手者里，自己的技能就能把宝具充满的有几位
    const ready = numberOf(preferred.filter((a) => a.own >= 100));
    const best = Math.max(0, ...(qualified.length ? qualified : attackers).map((a) => a.full));
    const cheapAoe = numberOf(roster.filter(p => modes(p).some(v => (w>0||!v.change?.np) && v.aoe && hps.every((h,j) => (j===top && shape==='bigSmall') || ratio(v.damage?.[w]?.[j],h)>=1))));

    // 锁卡五张全暴击（最高三张加 EX）：出手者自己能锁卡，或带一位能锁队友卡的人；再带一位最帮得上的队友。
    // 只细算单人估计最高的几位。星够不够、卡位和连锁由引擎核对。
    let lock = null;
    const lockList = [];
    if (shape === 'single' && (lockers.length || lockSelf)) {
      const solo = roster.map((p) => ({ p, v: faceEstimate([p], w, 0) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v).slice(0, R.lockTry);
      for (const { p, v } of solo) {
        for (const L of locksSelf(p) ? [null] : lockers) {
          if (person(L) === person(p)) continue;
          const base = L ? [p, view(L, w, top, 0, 'card')] : [p];
          let bestTeam = { v: faceEstimate(base, w, 0), by: L, with: null };
          for (const h of roster) {
            if (person(h) === person(p) || person(h) === person(L)) continue;
            const t = faceEstimate([...base, view(h, w, top, 0, 'card')], w, 0);
            if (t > bestTeam.v) bestTeam = { v: t, by: L, with: h };
          }
          const row = { id: p.id, solo: v / H1, v: bestTeam.v, team: bestTeam.v / H1, by: bestTeam.by?.id ?? null, with: bestTeam.with?.id ?? null };
          lockList.push(row);
          if (!lock || row.v > lock.v) lock = row;
        }
      }
    }

    const options = [];
    const need = { easy: '', medium: '带上持续的群体加成就能打死，不和后面抢', hard: final ? '要把爆发加成留到这一面' : '要把爆发加成压在这一面，后面的面就用不上了', beyond: '一发宝具打不死，要第二发宝具或普通卡补刀' }[pressure];
    if (shape === 'single') {
      if (attackers.some(a => a.clear[0])) options.push({ kind: 'anyNp', cost: 'low', text: '随便一发宝具，不用克制和特攻' });
      options.push({ kind: 'strongNp', cost: band === 'regular' ? 'medium' : 'high', text: `高伤宝具：优先考虑克制或特攻，也按试伤补入（${need}）` });
      if (stars && best >= R.finish && qualified.some(a => !a.clear[0])) options.push({ kind: 'npPlusCards', cost: 'medium', text: '宝具打大半，剩下靠普通卡暴击补刀（要给星的人）' });
      // 单怪面也可以两个人各放一发宝具合打（用户 2026-12-10）
      options.push({ kind: 'doubleNp', cost: 'high', text: '两发宝具合打' });
      if (!final && H1 <= R.cardCap && stars) options.push({ kind: 'cardsNatural', cost: 'medium', text: '不放宝具，任意三张全暴击（要一次给够全体暴击星的人）' });
      if (lock && lock.team >= R.lockMin) options.push({ kind: 'cardsLocked', cost: 'medium', lock,
        text: (final ? '也可以不放宝具，锁卡五张暴击' : '锁卡五张暴击，省一发宝具') });
      // 两档只调整先后。队外从者跨线不应使另一组失去原有的宝具或补刀安排。
      const later = band === 'regular' ? 'npPlusCards' : 'anyNp';
      options.sort((a,b)=>Number(a.kind===later)-Number(b.kind===later));
    } else if (shape === 'small') {
      options.push({ kind: 'anyAoe', cost: 'low', text: '随便一个光炮，不用克制和特攻' });
    } else if (shape === 'bigSmall') {
      options.push({ kind: 'stPlusAoe', cost: 'high', text: '单体宝具打大怪，小怪交给一个便宜的光炮或普通卡' });
      options.push({ kind: 'aoePlusFinish', cost: 'high', text: '高伤光炮清小怪并打掉大怪大半，剩下靠第二发宝具或普通卡补' });
    } else {
      options.push({ kind: 'strongAoe', cost: 'high', text: `高伤光炮：优先考虑克制或特攻，也按试伤补入${need ? '（' + need + '）' : ''}` });
      options.push({ kind: 'doubleNp', cost: 'high', text: '两发宝具合打' });
    }
    // 要求单：每种打法要哪几个角色。能量按人记：谁放宝具，谁要 100%；两发宝具是两个人各要 100%，不是一个人 200%
    // （用户 2026-12-09）。这里只列每个角色有哪些人可选，不选人。
    // who 是靠前的几位（给人看），all 是完整名单（给程序用）
    // 只把“单人已清”或“实测搭档已清”与原优先项一起排在首批。估算项保留在完整列表。
    const observed = a=>a.clear[0] || a.tested>0 && a.clear[3];
    const list = (xs, fast = a=>a.cls<5 || observed(a)) => {
      const all=xs.map(a=>a.id), first=R.staged?xs.filter(fast).map(a=>a.id):all;
      return {who:all.slice(0,8),all,count:all.length,ready:xs.filter(a=>a.own>=100).length,
        ...(first.length<all.length && {first})};
    };
    const ids = (xs) => ({ who: xs.slice(0, 8), all: xs.slice(), count: xs.length });
    const soloOk = attackers.filter((a) => a.clear[0]);
    const starIds = roster.filter((p) => starSupply(p) >= R.critAll).map((p) => p.id);
    const lockOk = lockList.filter((x) => x.team >= R.lockMin).sort((a, b) => b.team - a.team);
    const role = (role, label, np, rule, pick, optional) => ({ role, label, np, rule, ...pick, ...(optional && { optional }) });
    const sheet = {
      anyNp: () => [role('clear', '清场的人', 100, false, list(soloOk))],
      anyAoe: () => [role('clear', '清场的光炮', 100, false, list(qualified.filter(a=>a.aoe && (R.fixedFront||a.clear.some(Boolean)||Math.max(a.frac,a.keep,a.one,a.full)>=R.finish)),observed))],
      strongNp: () => [role('attack', '出手者', 100, true, list(qualified.filter(a=>a.cls<5||!a.clear[0])))],
      npPlusCards: () => [role('attack', '出手者', 100, true, list(qualified)), role('stars', '给星的人', 0, false, ids(starIds))],
      cardsNatural: () => [role('stars', '给星的人', 0, false, ids(starIds))],
      cardsLocked: () => [role('cards', '被锁卡的人', 0, false, ids([...new Set(lockOk.map((x) => x.id))])),
        role('lock', '锁卡的人', 0, false, ids([...new Set(lockOk.map((x) => x.by ?? x.id))]))],
      stPlusAoe: () => [role('attack', '打大怪的单体', 100, true, list(qualified.filter(a => a.singleForm ?? !a.aoe))),
        role('clear', '清小怪的光炮', 100, false, list(attackers.filter((a) => a.aoe && (a.smalls||R.fixedFront||a.clear.some(Boolean))),a=>a.smalls||observed(a)), '也可以用普通卡')],
      aoePlusFinish: () => [role('attack', '高伤光炮', 100, true, list(qualified.filter(a => a.areaForm ?? a.aoe))),
        role('finish', '补刀的第二发宝具', 100, true, list(qualified), '也可以用普通卡')],
      strongAoe: () => [role('attack', '高伤光炮', 100, true, list(qualified.filter(a => a.areaForm ?? a.aoe)))],
      doubleNp: () => [role('attack', '出手者甲', 100, true, list(qualified)), role('attack', '出手者乙（另一个人）', 100, true, list(qualified))],
    };
    const cards = new Set(['cardsNatural', 'cardsLocked']);
    // 宝具之后指令卡要做的事（用户 2026-12-10：打法里写了“单体打大怪”“光炮加补刀”，后面指令卡要完成的工作就要写出来）。
    //   left：按设计宝具打完还剩哪些敌人的血量；rest：大怪还剩一部分（剩多少看出手者）；
    //   cards：还能出几张指令卡（一回合三张，减去一定要放的宝具）；crit：出卡时星数到这个数就全体暴击。
    const smalls = hps.filter((_, j) => j !== top);
    const finishOf = (kind, nps) => {
      // 小怪比能出的卡多时由光炮清，不留给指令卡
      const left = kind === 'stPlusAoe' && smalls.length <= 2 ? smalls : [], rest = kind === 'aoePlusFinish' || kind === 'npPlusCards';
      return left.length || rest ? { left, rest, cards: Math.max(0, 3 - nps), crit: R.critAll } : null;
    };
    for (const o of options) {
      const roles = sheet[o.kind]();
      // 单体打大怪：小怪比能出的指令卡还多，就一定要带清小怪的光炮，不能只靠普通卡
      if (o.kind === 'stPlusAoe' && smalls.length > 2) for (const r of roles) if (r.role === 'clear') delete r.optional;
      o.needs = { roles,
        // 一定要放的宝具发数（每发是一个人的 100%）；“也可以用普通卡”的那发不算
        nps: roles.filter((r) => r.np && !r.optional).length,
        // 加成：不用；持续的就够；要爆发；只出卡的面是攻击和暴击威力有帮助
        buff: cards.has(o.kind) ? 'cards' : o.kind === 'anyNp' || o.kind === 'anyAoe' ? 'none' : band === 'regular' ? 'lasting' : 'burst',
        stars: cards.has(o.kind) || o.kind === 'npPlusCards' ? R.critAll : 0, lock: o.kind === 'cardsLocked' };
      o.needs.finish = finishOf(o.kind, o.needs.nps);
    }
    return { index: w, n: hps.length, hp: hps, top, H1, H2, shape, clear, clearKeep, clearOne, clearFull, testedAttackers, pressure, band, best, cheapAoe, lock, ready,
      attackers, qualified: preferred.length, options };
  });

  // 关键面：末面一定算；前面的面里，没几个人能单独清的也算，要专门安排出手者（至于要哪种加成，看这一面的压力）。
  // 选择余地小的排前面。
  const tight = (a, b) => a.clearFull - b.clearFull || a.clearKeep - b.clearKeep || a.clear - b.clear || a.best - b.best;
  const front = read.slice(0, last).filter((x) => x.clear <= R.few).sort(tight);
  const key = [...front.map((x) => x.index), last];
  const kind = front.length === 0 ? 'A' : front.length >= 2 ? 'D' : front[0].index === 0 ? 'B' : 'C';

  // 骨架：谁打关键面。只列人数和排在前面的几位，真正的组合交给后面的搜索。
  const skeletons = [];
  const F = read[last];
  const head = (list, n = 6) => list.slice(0, n).map((a) => a.id);
  const okF = F.attackers.filter((a) => a.cls < 5);
  if (!front.length) {
    skeletons.push({ kind: 'finalFocus', waves: [last], count: okF.length, top: head(okF), text: '难点只在最后一面：先定末面主手，前面的面随便清' });
  } else {
    for (const K of front) {
      const okK = K.attackers.filter((a) => a.cls < 5);
      const inF = new Map(okF.map((a) => [a.id, a]));
      // 同一人打两面：两面都合格，按较弱的那一面排
      const same = okK.filter((a) => inF.has(a.id)).map((a) => ({ ...a, weak: Math.min(a.full, inF.get(a.id).full) }))
        .sort((x, y) => x.tier - y.tier || y.weak - x.weak);
      skeletons.push({ kind: 'same', waves: [K.index, last], count: same.length, top: head(same),
        text: `同一人打第 ${K.index + 1} 面和最后一面：要放两次宝具，缺第二次的能量；一回合的加成只能用在一面，另一面靠持续加成或减冷却再开` });
      skeletons.push({ kind: 'two', waves: [K.index, last], count: okK.length * okF.length - same.length, top: [head(okK, 4), head(okF, 4)],
        text: `两个人各打一面：第 ${K.index + 1} 面一位、最后一面一位，第三个人照顾两位输出或清剩下那一面` });
      const lock = K.options.find((o) => o.kind === 'cardsLocked')?.lock;
      if (lock) skeletons.push({ kind: 'lockFront', waves: [K.index, last], count: 1, top: [lock.id, lock.by, lock.with].filter((x) => x != null),
        text: `第 ${K.index + 1} 面锁卡五张暴击，不放宝具，宝具和加成留给最后一面` });
    }
  }
  if (F.pressure === 'beyond') skeletons.push({ kind: 'joint', waves: [last], count: okF.length, top: head(okF),
    text: F.shape === 'bigSmall' ? '最后一面合打：光炮清小怪，单体或普通卡补大怪' : '最后一面合打：两发宝具，或宝具加普通卡补刀' });

  // 能量：能给一位队友充 50% 以上的人、能给全队每人充 20% 以上的人各有几位
  const energy = { giveHalf: roster.filter((p) => give(p) >= 50).length, shareFifth: roster.filter((p) => (p.party || 0) >= 20).length };

  // 辅助表：每个人能给队友什么，和他自己能担任哪几面的哪些角色。
  // 出手和辅助不是两类人，同一个人两样都记；纯辅助只是“哪一面都不出手”的特例（用户 2026-12-09）。
  const byId = new Map(roster.map((p) => [p.id, p]));
  // 这个人的加成能让某一面靠前的合格出手者多打多少（取中位数）。每一面各量一次：
  // 加成不只给最后一面，前面的面也可以给，只是要省着用（用户 2026-12-09）。
  // lasting 只算在这一面放了以后到最后一面都还在的加成，all 是全压在这一面。
  const refs = read.map((w) => w.attackers.filter((a) => a.cls < 5).slice(0, 10));
  const lift = (h, w, turns) => {
    const xs = refs[w].filter((a) => a.id !== h.id).map((a) => {
      const p = byId.get(a.id), m = p.matchup?.[w]?.[read[w].top], base = p.damage?.[w]?.[read[w].top] ?? 0;
      return base ? damage(base, m, vector(view(h, w, read[w].top, turns), m?.color)) / base : 1;
    }).sort((x, y) => x - y);
    return xs.length ? +xs[Math.floor(xs.length / 2)].toFixed(3) : 1;
  };
  // 加成分两类记，各按卡色分开（用户 2026-12-09）：有的辅助主要加宝具伤害，有的主要加指定卡暴击的伤害。
  //   boost[每一面].np[卡色]、.crit[卡色] 各是一组倍数，按“持续至少几回合的加成才算”排：[全算上, ≥2 回合, ≥3 回合…]。
  //   第 w 面的“持续到最后”就是取“≥ 剩余面数”的那一格。每一面各算：带敌人特性条件的加成只在对那一面血最多的敌人生效时才算。
  //   倍数用那一面靠前的合格出手者当参照，取中位数；没有这种卡色的参照时，用没有任何自带加成的出手者算。
  //   这些数只用来排先后，具体配谁要定了人再算。
  const COLORS = [1, 2, 3]; // 蓝、红、绿
  const median = (xs) => (xs.length ? +xs.sort((x, y) => x - y)[Math.floor(xs.length / 2)].toFixed(3) : null);
  const plain = { atk: 1000, card: 1000, power: 1000, specialPower: 1000 };
  const asCard = (v) => ({ ...v, n: 0, g: 0, p: (v.p || 0) + (v.critDamage || 0) });
  const npRefs = read.map((w) => Object.fromEntries(COLORS.map((c) => [c, w.attackers.filter((a) => a.cls < 5 && a.color === c).slice(0, 10).map((a) => {
    const q = byId.get(a.id); return { id: a.id, base: q.damage?.[w.index]?.[w.top] ?? 0, m: q.matchup?.[w.index]?.[w.top] };
  }).filter((x) => x.base > 0)])));
  const critRefs = Object.fromEntries(COLORS.map((c) => [c, read[last].attackers.filter((a) => a.cls < 5).slice(0, 30).flatMap((a) => {
    const m = (byId.get(a.id).faces ?? []).flat().find((x) => x?.critical && x.color === c);
    return m ? [{ id: a.id, base: m.damage, m }] : [];
  }).slice(0, 10)]));
  const levels = waves.map((_, i) => i + 1);
  const boostOf = (h, w) => {
    const one = (refs, c, t, shape, kind) => {
      const v = shape(vector(view(h, w, read[w].top, t === 1 ? 0 : t, kind), c));
      const xs = refs[c].filter((x) => x.id !== h.id).map((x) => damage(x.base, x.m, v) / x.base);
      return median(xs) ?? damage(1000, plain, v) / 1000;
    };
    const table = (refs, shape, kind) => Object.fromEntries(COLORS.map((c) => [c, levels.map((t) => +one(refs, c, t, shape, kind).toFixed(3))]));
    return { np: table(npRefs[w], (v) => v, 'np'), crit: table(critRefs, asCard, 'card') };
  };
  // 引擎实测的增伤：这位辅助让实测过的出手者在第 w 面对血最多的敌人多打多少（有他 ÷ 没有他），取中位数；另按宝具卡色分开。
  const realOf = (h) => read.map((W) => {
    if (!pairs) return null;
    const xs = [], byColor = {};
    for (const a of W.attackers) {
      const d = pairs[a.id + '/' + h.id]?.damage?.[W.index]?.[W.top], base = byId.get(a.id).damage?.[W.index]?.[W.top];
      if (!d || !base) continue;
      xs.push(d / base); (byColor[a.color] ??= []).push(d / base);
    }
    return xs.length ? { x: median(xs), n: xs.length, byColor: Object.fromEntries(Object.entries(byColor).map(([c, v]) => [c, median(v)])) } : null;
  });
  const sheet = roster.map((h) => {
    // 这个人在每一面能担任的角色（来自各打法的要求单）；np 是其中要他自己放宝具的角色
    const fills = read.map((w) => [...new Set(w.options.flatMap((o) => o.needs.roles.filter((r) => r.all.includes(h.id)).map((r) => r.role)))]);
    const npWaves = read.filter((w) => w.options.some((o) => o.needs.roles.some((r) => r.np && r.all.includes(h.id)))).map((w) => w.index);
    return { id: h.id, tier: driverTier(h),
      energy: { own: own(h), give: give(h), share: h.party || 0, flex: h.flexible || 0, np: h.npParty || 0 },
      buff: read.map((_, w) => ({ lasting: lift(h, w, last - w + 1), all: lift(h, w, 0) })),
      boost: read.map((_, w) => boostOf(h, w)),
      real: realOf(h),
      stars: starSupply(h), lockSelf: locksSelf(h), lockOther: locksOthers(h), cd: h.cd || 0,
      fills, npWaves };
  });
  // 试伤数据版本：2 起技能效果带敌人特性条件。旧数据里这类加成会被当成无条件的，读出来偏高。
  const probe = Math.min(...roster.map((p) => p.probe ?? 1));
  return { version: 1, probe, waves: read, key, kind, skeletons, plans: plansOf(read), energy, sheet, support: { stars, lockSelf, lockOther: numberOf(lockers) }, rules: R };
}

const SHAPE = { single: '单怪', small: '小怪群', bigSmall: '大怪带小怪', multiBig: '多个大怪' };
const PRESSURE = { easy: '易', medium: '中', hard: '难', beyond: '极难' };
const wan = (h) => (h >= 10000 ? (h / 10000).toFixed(1).replace(/\.0$/, '') + ' 万' : String(h));
const pct = (x) => Math.round(100 * x) + '%';
/** 把读本结果写成几行中文，给进度区和核对报告用。name(id) 返回从者名字。 */
export function describeReading(r, name = (id) => String(id)) {
  const lines = [];
  for (const w of r.waves) {
    lines.push(`第 ${w.index + 1} 面：${SHAPE[w.shape]}（${w.hp.map(wan).join(' / ')}），${w.band === 'regular' ? '常规档' : '高压档'}（试伤：${PRESSURE[w.pressure]}）。` +
      `能一发宝具清掉的五星高宝：单独 ${w.clear} 位，带两位队友的持续加成 ${w.clearKeep} 位，只带一位队友（加成全压上）${w.clearOne} 位，两位队友加成全压上 ${w.clearFull} 位；` +
      `有克制或特攻的出手者 ${w.qualified} 位（其中 ${w.ready} 位靠自己的技能就能充满宝具），加成全压上最多打掉最大敌人的 ${pct(w.best)}` +
      (w.shape === 'bigSmall' ? `；能清小怪的光炮 ${w.cheapAoe} 位` : ''));
    for (const o of w.options) {
      const l = o.lock;
      lines.push(`　　· ${o.text}` + (l ? `（${name(l.id)}单人粗估 ${pct(l.solo)}${l.by != null ? '，' + name(l.by) + '锁卡' : '，自己锁卡'}${l.with != null ? '、带' + name(l.with) : ''}后 ${pct(l.team)}）` : ''));
      const BUFF = { none: '不用', lasting: '持续的就够', burst: '要爆发加成', cards: '攻击和暴击威力有帮助' };
      const n = o.needs;
      for (const r of n.roles) lines.push(`　　　　要 ${r.label}：${r.np ? '这个人要 ' + r.np + '% 能量' : '不用能量'}${r.optional ? '（' + r.optional + '）' : ''}，` +
        `${r.rule ? '按主手规则，' : ''}${r.count} 位可选${r.ready != null && r.np ? '（' + r.ready + ' 位自己充得满）' : ''}${r.who.length ? '，靠前：' + r.who.slice(0, 5).map(name).join('、') : ''}`);
      lines.push(`　　　　加成：${BUFF[n.buff]}${n.stars ? '；星：这一面要 ' + n.stars + ' 颗' : ''}；一定要放的宝具 ${n.nps} 发`);
    }
  }
  lines.push(`关键面：${r.key.map((w) => '第 ' + (w + 1) + ' 面').join('、')}`);
  lines.push(`能量：每发宝具要 100%，没有开场 NP。账号里能给一位队友充 50% 以上的有 ${r.energy.giveHalf} 位，能给全队每人充 20% 以上的有 ${r.energy.shareFifth} 位`);
  const top = (f, n = 6) => r.sheet.filter((x) => f(x) > 0).sort((a, b) => f(b) - f(a)).slice(0, n);
  const also = (x) => (x.npWaves.length ? `，也能打第 ${x.npWaves.map((w) => w + 1).join('、')} 面` : '，不出手');
  lines.push('辅助表（每个人能给队友什么；同一个人可以又打又辅助）：');
  // 加成分“对宝具”和“对暴击卡”，各按卡色；每格两个数：全算上 / 只算持续三回合以上的
  const COLOR = { 1: '蓝', 2: '红', 3: '绿' };
  if (r.probe < 2) lines.push('　　（这份试伤是旧版数据，带敌人特性条件的特攻会被当成无条件加成，下面的倍数可能偏高）');
  // 引擎实测的增伤排在前面。估算的只用来粗排，并排列出来方便看差多少。
  for (const w of r.key) {
    const rows = r.sheet.filter((x) => x.real?.[w]).sort((a, b) => b.real[w].x - a.real[w].x);
    if (!rows.length) { lines.push(`　　第 ${w + 1} 面 · 还没有引擎实测，下面是程序估算`); continue; }
    lines.push(`　　第 ${w + 1} 面 · 引擎实测的宝具增伤（把加成全压在这一面；括号里是程序估算）：` +
      rows.slice(0, 8).map((x) => `${name(x.id)} ×${x.real[w].x}（估 ×${x.buff[w].all}）${also(x)}`).join('；'));
  }
  for (const w of r.key) for (const [kind, label] of [['np', '宝具'], ['crit', '暴击卡']]) for (const c of [2, 1, 3]) {
    const left = r.waves.length - w; // 剩余面数：持续这么多回合才算“持续到底”
    const all = (x) => x.boost[w][kind][c][0], keep = (x) => x.boost[w][kind][c][left - 1];
    lines.push(`　　第 ${w + 1} 面 · 对${COLOR[c]}卡${label}的增伤（全算上 / 只算持续到底的）：` +
      (top((x) => all(x) - 1, 4).map((x) => `${name(x.id)} ×${all(x)} / ×${keep(x)}${also(x)}`).join('；') || '无'));
  }
  lines.push('　　给一位队友充能最多：' + top((x) => x.energy.give).map((x) => `${name(x.id)} ${x.energy.give}%${also(x)}`).join('；'));
  lines.push('　　给星：' + top((x) => x.stars).map((x) => `${name(x.id)} ${x.stars} 颗`).join('；') + '。锁卡：' +
    (r.sheet.filter((x) => x.lockOther || x.lockSelf).map((x) => name(x.id) + (x.lockOther ? '（锁队友）' : '（锁自己）')).join('、') || '无') +
    '。减冷却：' + (top((x) => x.cd).map((x) => `${name(x.id)} ${x.cd} 回合`).join('；') || '无'));
  const pure = r.sheet.filter((x) => !x.npWaves.length).length;
  lines.push(`　　哪一面都不出手的有 ${pure} 位，其余 ${r.sheet.length - pure} 位至少能在一面放宝具担任角色`);
  const OPTION = { anyNp: '随便一发宝具', anyAoe: '随便一个光炮', strongNp: '高伤宝具', npPlusCards: '宝具加暴击补刀', cardsNatural: '任意三张全暴击',
    cardsLocked: '锁卡五张暴击', stPlusAoe: '单体打大怪加清小怪', aoePlusFinish: '高伤光炮加补刀', strongAoe: '高伤光炮', doubleNp: '两发宝具合打' };
  const faces = (ws) => ws.map((w) => '第 ' + (w + 1) + ' 面').join('、');
  lines.push(`全程方案 ${r.plans.length} 套（每面选一种打法；要放的宝具少、抢爆发加成少的排前面）：`);
  r.plans.forEach((p, k) => {
    lines.push(`　　方案 ${k + 1}：${p.picks.map((x, w) => '第 ' + (w + 1) + ' 面' + OPTION[x] + (p.also[w] ? '（' + { clear: '清小怪的光炮也放', finish: '补刀的宝具也放' }[p.also[w]] + '）' : '')).join('｜')}。要放 ${p.nps} 发宝具` +
      (p.burst.length > 1 ? `；${faces(p.burst)}都要爆发加成（要抢，或靠减冷却再开）` : p.burst.length ? `；${faces(p.burst)}要爆发加成` : '') +
      (p.stars.length ? `；${faces(p.stars)}要星` : '') + (p.lock.length ? `；${faces(p.lock)}要锁卡的人` : ''));
    if (!p.patterns.length) lines.push('　　　　没有合适的分工（要放宝具的角色找不出不同的人）');
    for (const t of p.patterns) {
      lines.push('　　　　分工：' + t.people.map((x) => `一人在${faces(x.waves)}放宝具（${x.nps} 次，每次要 100% 能量；${x.count} 位可选${x.who.length ? '，如' + x.who.slice(0, 3).map(name).join('、') : ''}）`).join(' + ') +
        `；剩 ${t.seats} 个位置给不出手的辅助`);
    }
  });
  for (const s of r.skeletons) {
    const top = s.kind === 'two' ? `${s.top[0].map(name).join('、')} ／ ${s.top[1].map(name).join('、')}` : s.top.map(name).join('、');
    lines.push(`骨架 · ${s.text}（${s.kind === 'lockFront' ? '人选：' : s.count + ' 种，靠前的：'}${top || '无'}）`);
  }
  return lines;
}
