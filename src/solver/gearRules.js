// 魔术礼装按缺口挑选（SPEC 第 10 节 2026-12-09：用户的实战经验 + Laplace 伤害公式）。
// 只决定这一套打法试不试换礼装、先试哪件。估算不证明任何打法无解，引擎复核仍决定能否入榜。
//
// 用户经验（原话见 SPEC）：
//   只缺伤害 → 极地服这类宝具伤害倍数最高的；缺 NP（10% 以内）→ 充能 10% 且本卡色宝具加成最高的；
//   缺 10–20% → 能给一人 20% 的；NP 或伤害差太多 → 换礼装没用，不要浪费时间；
//   这个判断只对“这一套打法”成立，换了打法缺口会变，要重新判断。
// 这里不写礼装编号，只按能力算，新礼装自动归类。
import {add,blank,codeEffects,groups} from './margins.js';
import {hitDelta,replacedCharge} from './marginal.js';

// 前一面宝具多打几个敌人、配上 NP 获得类礼装，极端情况下能多回收约 30%（用户举的例子）。超过就不指望回收。
export const REFUND_GAP = 30;
// 伤害够不够：预计增加的伤害达到剩余血量的这个比例就算补得上（留一点估算误差，宁可多试）。
const DAMAGE_COVER = .9;
const NEUTRAL = 400; // 没有实测加成时，假设已有攻击、卡色、威力各 40%（单位 0.1%）

const fx = (m) => codeEffects(m);
const to = (e) => /^ptOne|^ptAll|^ptFull/.test(e.target ?? ''); // 能给某一位队友（一人或全队）
// 一件礼装最多能给一位队友的直接充能（%）。分在不同技能的单体充能可以给同一人。
export const chargeOf = (m) => fx(m).filter((e) => e.type === 'gainNp' && to(e)).reduce((n, e) => n + e.v / 100, 0);
export const cutOf = (m) => fx(m).filter((e) => e.type === 'shortenSkill').reduce((n, e) => n + (e.v || 0), 0);
export const refundOf = (m) => Math.max(0, ...fx(m).filter((e) => /Dropnp|GainNp|NpGain/.test(e.type) && to(e)).map((e) => e.v / 10));
// 没有实测加成时的宝具伤害倍数（卡色 c：1 蓝 2 红 3 绿）
export function npMultiplier(m, color) {
  const z = blank();
  for (const e of fx(m)) if (to(e) && !['gainNp', 'gainStar', 'shortenSkill'].includes(e.type)) add(z, e, color);
  const b = 1000 + NEUTRAL;
  return (b + z.a) / b * (b + z.c) / b * (b + z.p + z.n) / b;
}
// 只用于排试算先后。一个技能的单体效果共用一个目标，全体效果只施放一次。
// 同一件御主礼装和同一组卡色的可选加成向量只建一次，伤害权重随三人组变化。
const jointCache=new WeakMap();
function powerVectors(m,colors) {
  let table=jointCache.get(m);
  if(!table)jointCache.set(m,table=new Map());
  const key=colors.join('/');
  if(table.has(key))return table.get(key);
  const powers=groups(fx(m).filter(e=>to(e)&&/^(upAtk|upDamage|upCommandall|upCommandatk|upNpdamage)$/.test(e.type)));
  let combos=[colors.map(()=>blank())];
  for(const skill of powers){
    const targets=skill.some(e=>e.target==='ptOne')?colors.map((_,i)=>i):[0];
    combos=combos.flatMap(vec=>targets.map(i=>vec.map((prev,j)=>{
      const z={...prev};
      for(const e of skill)if(e.target!=='ptOne'||i===j)add(z,e,colors[j]);
      return z;
    })));
  }
  const b=1000+NEUTRAL;
  const ratios=combos.map(vec=>vec.map(z=>(b+z.a)/b*(b+z.c)/b*(b+z.p+z.n)/b));
  table.set(key,ratios);
  return ratios;
}
export function jointNpScale(m,colors,weights) {
  if(colors.length<2)return npMultiplier(m,colors[0]);
  const total=weights.reduce((a,b)=>a+b,0);
  if(!total)return 1;
  let best=0;
  for(const v of powerVectors(m,colors)){
    let sum=0;
    for(let i=0;i<weights.length;i++)sum+=weights[i]*v[i];
    if(sum>best)best=sum;
  }
  return best/total;
}
const colorOf = (team, actor, row) =>
  row?.hits?.find((h) => h.actor === actor && h.np)?.color ?? team[actor]?.matchup?.[(row?.wave ?? 1) - 1]?.[0]?.color ?? 2;

// 这一面的缺口：NP 缺多少（%）、或各敌人还剩多少血
export function deficitOf(row, oldCode) {
  if (!row || typeof row !== 'object') return null;
  const actor = row.actor;
  if (row.reason === 'np' && Number.isInteger(actor)) {
    // 原礼装在这一面给他的充能先扣回来：换掉它，这部分也没了
    const gap = Math.max(0, (row.gap ?? 10000) / 100 + replacedCharge(row, oldCode, actor));
    return { kind: 'np', wave: row.wave, actor, gap };
  }
  if (row.reason === 'attack' && Number.isInteger(actor) && row.remainingHp?.some((h) => h > 0))
    return { kind: 'attack', wave: row.wave, actor, left: row.remainingHp, measured: !!row.hits?.length };
  return null;
}

// 让某个充能技能多开一次能给出手者多少 NP。实测剩余冷却 ≤ 能减的回合数才算；没有实测时不判断（返回 null）。
function recastNp(team, actor, cut, row) {
  if (!row?.cooldowns) return null;
  let best = 0;
  for (const [owner, p] of team.entries()) {
    let n = 0;
    for (const es of groups(p?.effects ?? [])) {
      const j = es[0].skill - 1, left = row.cooldowns?.[owner]?.[j];
      if (!(left > 0 && left <= cut)) continue;
      for (const e of es) if (e.type === 'gainNp' && !e.np && (e.target === 'self' ? owner === actor : to(e))) n += e.v / 100;
    }
    best = Math.max(best, n);
  }
  return best;
}
// 伤害：用这一面实测的每一下攻击，扣掉原礼装、加上这些效果，看能补上剩余血量的几成（取最难补的那个敌人）
function cover(row, oldCode, casts) {
  const d = hitDelta(row, oldCode, casts);
  let worst = Infinity;
  for (const [j, left] of (row.remainingHp ?? []).entries()) if (left > 0) worst = Math.min(worst, (d[j] || 0) / left);
  return worst === Infinity ? 0 : worst;
}
const damageFx = (es) => es.filter((e) => !e.np && !['gainNp', 'gainStar', 'shortenSkill', 'gainHp'].includes(e.type));
const damageCover = (m, row, oldCode) => cover(row, oldCode, [{ wave: row.wave, target: row.actor, effects: damageFx(fx(m)) }]);
// 减冷却让某位队友的增伤技能多开一次，伤害能补上几成。没有实测冷却时不判断（返回 null）。
function recastCover(team, cut, row, oldCode) {
  if (!row?.cooldowns) return null;
  let best = 0;
  for (const [owner, p] of team.entries()) {
    const es = [];
    for (const g of groups(p?.effects ?? [])) {
      const left = row.cooldowns?.[owner]?.[g[0].skill - 1];
      if (left > 0 && left <= cut) es.push(...damageFx(g));
    }
    if (es.length) best = Math.max(best, cover(row, oldCode, [{ wave: row.wave, owner, target: row.actor, effects: es }]));
  }
  return best;
}

/**
 * 这一套打法的缺口能不能靠换礼装补上，以及补得上的先后。
 * 返回 { kind, ranked, feasible:Set(id), blocked }：blocked 为真表示缺口明确、而且哪件礼装都补不上。
 * kind 为 null（没有可用的缺口信息）时不判断，ranked 为 null，调用方沿用原来的排序。
 */
export function gearPlan(codes, team, row, oldCode = null) {
  const def = deficitOf(row, oldCode);
  if (!def) return { kind: null, ranked: null, feasible: null, blocked: false };
  const color = colorOf(team, def.actor, row), rows = [];
  for (const m of codes) {
    if (!m) continue;
    if (oldCode && m.id === oldCode.id) continue;
    let score = -Infinity, how = '';
    if (def.kind === 'np') {
      const direct = chargeOf(m), cut = cutOf(m), refund = refundOf(m);
      if (direct >= def.gap - 1e-9) { score = 3 + npMultiplier(m, color); how = '直接充能'; }
      else if (cut > 0) {
        const n = recastNp(team, def.actor, cut, row);
        if (n == null || n + direct >= def.gap - 1e-9) { score = 2 + (n == null ? 0 : n / 100); how = '技能多开一次'; }
      }
      if (score === -Infinity && refund > 0 && def.gap <= REFUND_GAP) { score = 1 + refund / 100; how = '回收'; }
    } else {
      if (def.measured) {
        const c = damageCover(m, row, oldCode);
        // 按能补上剩余血量的倍数排，越多越好（补得越多，换手牌后越可能还够）
        if (c >= DAMAGE_COVER) { score = 3 + Math.min(100, c); how = '伤害'; }
      } else {
        // 没有逐击数据（旧引擎）：不判断够不够，只按倍数排
        const mul = npMultiplier(m, color);
        if (mul > 1 + 1e-9) { score = 2 + mul; how = '伤害（估计）'; }
      }
      if (score === -Infinity && cutOf(m) > 0) {
        const c = def.measured ? recastCover(team, cutOf(m), row, oldCode) : null;
        if (c == null || c >= DAMAGE_COVER) { score = 1 + (c ?? 0); how = '技能多开一次'; }
      }
    }
    if (score > -Infinity) rows.push({ m, score, how });
  }
  rows.sort((a, b) => b.score - a.score || (a.m.id ?? 0) - (b.m.id ?? 0));
  const feasible = new Set(rows.map((x) => x.m.id ?? null));
  const ranked = [...rows.map((x) => x.m), ...codes.filter((m) => m && !feasible.has(m.id ?? null) && m.id !== oldCode?.id)];
  return { kind: def.kind, def, ranked, feasible, blocked: rows.length === 0, how: new Map(rows.map((x) => [x.m.id ?? null, x.how])) };
}

// 按打法记录：同一组三人、同一套分工，最近一次反馈决定这套打法还要不要试换礼装。
export const planKey = (actors,mask) => JSON.stringify(mask?.length?[actors,mask]:actors??null);
export function gearGate(family, actors, plan, mask) {
  if (!plan?.kind) return;
  family.gearPlans ??= new Map();
  family.gearPlans.set(planKey(actors,mask), { feasible: plan.feasible, blocked: plan.blocked, kind: plan.kind, def: plan.def });
}
// 这个换礼装的尝试现在还值不值得做：这套分工没有记录时照常；有记录时只做补得上的
export function gearAllowed(family, x) {
  const rec = family?.gearPlans?.get(planKey(x.job?.waveActors,x.job?.cardWaves));
  if (!rec) return true;
  return !rec.blocked && rec.feasible.has(x.job.combo.mc?.id ?? null);
}
