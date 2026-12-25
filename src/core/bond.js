import {supportMoves} from './support.js';
// 羁绊结算（SPEC 第 4 节）。全部用整数运算，百分比单位是千分之一（200 = 20%）。
//
//   单骑羁绊 = ( ⌊ ⌊ 基础羁绊 × (1 + 位置加成) ⌋ × (1 + Σ百分比加成) ⌋ + Σ固定值 ) × 茶壶倍率
//
// 茶壶倍率只影响显示（SPEC 6.8），优化时不乘，显示时再乘。

export const FRONT_BONUS = 200;      // 己方前排 +20%
export const SUPPORT_FRONT_BONUS = 40; // 助战在前排时己方全体 +4%
export const BOND15_BONUS = 250;     // 每骑己方绊15从者给全队 +25%（夢火の導き）

// form 是当前 forms 数组的下标。零费用是有效值，不能回退到从者基础费用。
export function formCost(sv, form) {
  return sv.forms?.[form]?.cost ?? sv.cost;
}

export function bondOf(base, pos, pct, flat) {
  const step1 = Math.floor((base * (1000 + pos)) / 1000);
  return Math.floor((step1 * (1000 + pct)) / 1000) + flat;
}

export function condMatches(cond, traitSet) {
  if (!cond) return true;
  return cond.some((group) => group.every((t) => traitSet.has(t)));
}

// 单张礼装在某种情况下的羁绊效果。
//   ce: data.json 里的礼装；mlb: 是否满破；asSupport: 是否在助战身上
// 返回 { kind:'pct'|'flat', v, to:'pt'|'self', cond } 或 null
export function ceEffect(ce, mlb, asSupport) {
  const b = ce?.bond;
  if (!b) return null;
  const e = mlb ? b.mlb : b.base;
  if (asSupport && e.noSupport) return null;
  const v = asSupport && b.supportMul ? e.v * b.supportMul : e.v;
  return { kind: e.kind, v, to: e.to, cond: e.cond ?? null };
}

// 独立的编队求值器：给定一个完整编队，按规则算出每骑羁绊。
// 优化器的结果、暴力穷举都用它来校验，所以它刻意写得直白，不追求速度。
//
// inp: 计算输入（见 optimizer.js 顶部说明），用到 base / grandQuest / costLimit / mode / targetId /
//      servants / ceEff / supEff / grandId
// layout.cells: 长度 6，下标 0–2 前排、3–5 后排；每格为
//   null | { kind:'own', id, form, ces:[普通位礼装 id|null, 报酬位礼装 id|null] } | { kind:'support', ces:[id|null, id|null] }
//   | { kind:'npc' }（关卡固定的 NPC 占着这一格，不获得羁绊）
// 关卡限制：inp.maxOwn 己方从者最多几骑；inp.supportRow 助战必须在 'front' / 'back'
export function evaluateLayout(inp, layout) {
  const cells = layout.cells;
  const own = [];
  let supportRow = null;
  let helper;
  cells.forEach((c, i) => {
    if (!c) return;
    const row = i < 3 ? 'front' : 'back';
    if (c.kind === 'support') { supportRow = row; helper = c; }
    else if (c.kind === 'own') own.push({ ...c, row });
  });
  const problems = [];
  if (inp.priorityFront && Array.from({length:3},(_,i)=>cells[i]).some(c=>!(c?.kind==='support'||c?.kind==='own'&&inp.priorityFront.has(c.id)))) problems.push('提名需要满足三人参战范围');
  if (supportRow == null) problems.push('没有助战');
  if (cells.filter((c) => c?.kind === 'support').length > 1) problems.push('助战多于 1 个');
  if (own.length > (inp.maxOwn ?? 5)) problems.push(`己方从者超过 ${inp.maxOwn} 骑`);
  if (inp.supportRow && supportRow && supportRow !== inp.supportRow) problems.push(`助战必须在${inp.supportRow === 'front' ? '前' : '后'}排`);
  if (inp.supportPick && helper) {
    const lock = inp.supportPick;
    if (lock.id != null && helper.id !== lock.id) problems.push('助战从者与指定不符');
    for (let k = 0; k < (inp.supportSlots ?? 1); k++) {
      const id = lock.ces?.[k];
      if (id !== undefined && id !== 'auto' && (helper.ces?.[k] ?? null) !== id) problems.push('助战礼装与指定不符');
    }
  }
  // 程序选从者、礼装指定的格子（inp.cells 里 kind 'ownAny'）：编队这一格必须是己方从者，普通礼装位是指定的礼装
  const pos=cells.findIndex(c=>c?.kind==='support');
  const moved=inp.cells?.[pos]?.kind==='ownAny' && supportMoves(inp.cells,inp.supportPick,inp.supportRow)
    .find(v=>v.at===pos&&cells[v.to]?.kind==='own'&&
      (cells[v.to].ces?.[0]??null)===(inp.cells[pos].ces?.[0]??null));
  (moved?.cells??inp.cells??[]).forEach((want, i) => {
    if (want?.kind !== 'ownAny') return;
    const got = cells[i];
    if (got?.kind !== 'own' || (got.ces?.[0] ?? null) !== (want.ces?.[0] ?? null)) problems.push(`第 ${i + 1} 格要放己方从者并带指定礼装`);
  });

  // 所有生效的礼装效果：[{eff, wearer}]
  const effs = [];
  const usedOwn = new Set(), usedSvts = new Set();
  let cost = 0;
  for (const m of own) {
    const sv = inp.servants[m.id];
    if (usedSvts.has(m.id)) problems.push('同一骑从者不能放两格');
    usedSvts.add(m.id);
    cost += formCost(sv, m.form ?? 0);
    const [ce1, ce2] = m.ces ?? [];
    if (ce1 != null) {
      cost += inp.ceCost[ce1];
      if (usedOwn.has(ce1)) problems.push(`礼装 ${ce1} 重复`); usedOwn.add(ce1);
      const e = inp.ceEff[ce1]; if (e) effs.push({ eff: e, wearer: m.id });
    }
    if (ce2 != null) {
      if (!(inp.grandQuest && m.id === inp.grandId)) problems.push('只有冠位战里的己方冠位从者有报酬提升位');
      if (usedOwn.has(ce2)) problems.push(`礼装 ${ce2} 重复`); usedOwn.add(ce2);
      const e = inp.ceEff[ce2]; if (e) effs.push({ eff: e, wearer: m.id });
    }
  }
  for (const [k, id] of (helper?.ces ?? []).entries()) {
    if (id == null) continue;
    const e = inp.supPinnedEffects && k in inp.supPinnedEffects ? inp.supPinnedEffects[k] : inp.supEff[id];
    if (e) effs.push({ eff: e, wearer: 'support' });
  }
  if (inp.costLimit != null && cost > inp.costLimit) problems.push(`cost ${cost} 超过上限 ${inp.costLimit}`);

  const nB15 = own.filter((m) => inp.servants[m.id].b15 > 0).length;
  // 只从己方实际入队的从者收取全队加成。已封顶者可以提供加成，但自身不再获绊。
  const eventParty = own.reduce((sum, m) => sum + (inp.servants[m.id].eventParty ?? 0), 0);
  const supFront = supportRow === 'front';
  const rows = own.map((m) => {
    const sv = inp.servants[m.id];
    const traits = new Set(sv.forms[m.form ?? 0].t);
    const pos = (m.row === 'front' ? FRONT_BONUS : 0) + (supFront ? SUPPORT_FRONT_BONUS : 0);
    const eventSelf = (sv.eventSelf ?? 0) + (sv.forms[m.form ?? 0].eventSelf ?? 0);
    let pct = BOND15_BONUS * nB15 + eventSelf + eventParty, flat = 0;
    for (const { eff, wearer } of effs) {
      if (eff.to === 'self' && wearer !== m.id) continue;
      if (!condMatches(eff.cond, traits)) continue;
      if (eff.kind === 'pct') pct += eff.v; else flat += eff.v;
    }
    const earns = sv.b15 !== 1;
    const bond = earns ? bondOf(inp.base, pos, pct, flat) : 0;
    const form = sv.forms[m.form ?? 0];
    return { id: m.id, row: m.row, pos, pct, flat, bond, earns,
      ...(form?.cost != null && { cost: form.cost, formLabel: form.label }),
      ...(eventSelf && { eventSelf }), ...(eventParty && { eventParty }),
      ...(sv.eventParty && { providesParty: sv.eventParty }) };
  });
  let total = 0, target = 0, others = 0;
  for (const r of rows) { total += r.bond; if (r.id === inp.targetId) target += r.bond; else others += r.bond; }
  if (inp.mode === 'target' && !own.some((m) => m.id === inp.targetId)) problems.push('目标从者不在队里');
  return { rows, cost, total, target, others, value: scoreOf(inp.mode, total, target, others), problems };
}

// 把（目标从者羁绊，其他羁绊）的字典序比较压成一个数，方便排序。其他从者合计不会超过 1e7。
export function scoreOf(mode, total, target, others) {
  return mode === 'target' ? target * 1e7 + others : total;
}
