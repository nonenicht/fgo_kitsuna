// 把界面上的设置 + 数据组装成优化器的输入（见 optimizer.js 顶部说明）。
import { isSupport, supportOf } from './support.js';
import { ceEffect, formCost } from './bond.js';
import { restrAllows, phaseOf } from './quest.js';
import { resolveEventBond } from './campaign-bond.js';

// 两个计算器共用同一份兑换选择。不同活动各自保存，只向引擎传递当前关卡的有效名额。
export function eventChoicesFor(data, q, settings) {
  const event = data.wars?.[q?.w]?.ev;
  const rates = data.eventBond?.[event];
  const source = settings?.eventBondChoices?.[event];
  if (!rates || !Array.isArray(source)) return {};
  const seen = new Set();
  const slots = source.map((id, i) => {
    if (!Number.isSafeInteger(id) || !rates[id]?.shop || !rates[id].shopSlots?.includes(i+1) || seen.has(id)) return 0;
    seen.add(id);
    return id;
  });
  return seen.size ? { [event]: slots } : {};
}

export const DEFAULT_SETTINGS = {
  questId: null,
  questPhase: null,      // 多阶段关卡选的是第几阶段；缺省为最后一个有羁绊的阶段
  costLimit: 115,
  teapot: false,
  mode: 'team',          // 'team' 全队模式 | 'target' 特定从者模式
  targetId: null,
  topN: 5,
  ownedSvt: {},          // { id: false } 表示没有；缺省为拥有
  ownedCE: {},           // 同上
  ceMlb: {},             // { id: false } 表示未满破；缺省为满破
  bond15: {},            // { id: 1 已到上限 | 2 仍可获得羁绊 }
  eventBondChoices: {},  // 活动编号 → 已在商店解锁羁绊加成的从者编号
  allowB15: true,        // 是否允许程序往队里加绊15从者
  candidates: {},        // { 关卡分类键: [从者 id] }；没有键表示全部从者
  forms: {},             // { 从者 id: 形态下标 }；缺省为自动
  grands: {},            // { 冠位职阶键: 从者 id }
  grands2: {},           // EX Ⅰ / EX Ⅱ 的第二骑冠位从者（和第一骑不同职阶）：{ 冠位职阶键: 从者 id }
  grandUse: {},          // EX 有两骑时，这次用哪骑（有报酬提升位的那骑）：{ 冠位职阶键: 从者 id }
  supportMode: 'all',    // 'all' 选项 A：所有羁绊礼装 | 'list' 选项 B：只用勾选的
  supportLock: null,      // 只锁助战身份、礼装或前后排时不占某一格。指定格子时沿用 cells
  friendCEs: [],         // 选项 B 的礼装 id
  grandSupport2: true,   // 冠位战里助战是冠位从者（两张礼装）
  cells: [null, null, null, null, null, null],
};

// 关卡分类键：候选从者按这个分别保存
export function questCategory(q) {
  if (!q) return null;
  if (q.kind === 'grand') return `grand:${q.grand.key}`;
  return q.kind === 'ordeal' ? 'ordeal' : 'general';
}

export function isOwnedSvt(s, id) { return s.ownedSvt[id] !== false; }
export function isOwnedCE(s, id) { return s.ownedCE[id] !== false; }

// 从者能不能编入这个关卡。白纸化地球、冠位战用数据里的职阶限制；其他关卡用编成限制简表 restr（可能还没取到）
export function svtAllowed(q, sv, restr) {
  if (!q || !sv) return true;
  if (q.kind) return !q.allow || q.allow.some((t) => sv.traits.includes(t));
  return restrAllows(restr, sv.evTraits ? [...sv.traits, ...sv.evTraits] : sv.traits);
}

// EX Ⅰ / EX Ⅱ 可以设两骑冠位从者（不同职阶），其他职阶只有一骑
export const isExGrand = (label) => /^エクストラ/.test(label ?? '');
export function grandCandidates(s, q) {
  if (q?.kind !== 'grand') return [];
  const k = q.grand.key;
  const list = [s.grands?.[k]];
  if (isExGrand(q.grand.label)) list.push(s.grands2?.[k]);
  return list.filter((x) => x != null);
}
// 这次用的冠位从者（有报酬提升位、必须编入）。EX 有两骑时由用户指定，没指定返回 null
export function activeGrand(s, q) {
  const c = grandCandidates(s, q);
  if (c.length <= 1) return c[0] ?? null;
  const u = s.grandUse?.[q.grand.key];
  return c.includes(u) ? u : null;
}
// 从者的职阶特性（在允许列表里的那个），用来判断两骑 EX 冠位从者是不是同职阶
export function classTraitOf(sv, allow) {
  return (allow ?? []).find((t) => sv.traits.includes(t)) ?? sv.cls;
}

// 返回 { inp, quest, bond, phase } 或 { error }。restr：非白纸化地球/冠位战关卡的编成限制简表（没有就当没有限制）
export function buildInput(data, s, restr = null) {
  const q = data.quests.find((x) => x.id === s.questId);
  if (!q) return { error: '请先选择关卡' };
  const [phase, bond] = phaseOf(q, s.questPhase);
  const svById = new Map(data.servants.map((x) => [x.id, x]));
  const ceById = new Map(data.ces.map((x) => [x.id, x]));
  const grandQuest = q.kind === 'grand';
  const grandCands = grandCandidates(s, q);
  const grandId = activeGrand(s, q);
  if (grandQuest && !grandCands.length) return { error: `请先在“冠位从者”页指定 ${grandLabel(q.grand.label)} 的冠位从者` };
  if (grandQuest && !grandId) return { error: '这个关卡有两骑冠位从者，请在关卡下面选这次用哪骑（有报酬提升位）' };
  if (grandCands.length === 2) {
    const [a, b] = grandCands.map((id) => svById.get(id));
    if (a && b && classTraitOf(a, q.allow) === classTraitOf(b, q.allow)) return { error: '两骑 EX 冠位从者不能是同一职阶，请在“冠位从者”页修改' };
  }
  if (grandQuest && !svtAllowed(q, svById.get(grandId), restr)) return { error: '冠位从者不符合这个关卡的职阶限制' };

  const cellsIn = (s.cells ?? []).slice(0, 6);
  while (cellsIn.length < 6) cellsIn.push(null);
  const errors = [];
  const friend = supportOf(s);
  const pin = s.supportLock;
  const wantRow = pin?.row;
  if (wantRow && !['front','back'].includes(wantRow)) return { error: '请重新选择助战位置' };
  if (friend?.id != null && (!svById.has(friend.id) || !svtAllowed(q, svById.get(friend.id), restr)))
    return { error: '指定的助战从者不能编入这个关卡，请重新选择' };
  const friendCell = c => ({ kind: 'support', ...(c.id != null && { id: c.id }), ces: [norm(c.ces?.[0]), norm(c.ces?.[1])] });
  const cells = cellsIn.map((c, i) => {
    if (!c) return null;
    if (isSupport(c)) return friendCell(c);
    // 己方从者由程序选、礼装指定（SPEC 第 10 节 2026-12-07）。礼装交给程序选时就和留空一样
    if (c.kind === 'ownAny') {
      const ce = norm(c.ces?.[0]);
      return ce === 'auto' ? null : { kind: 'ownAny', ces: [ce, null] };
    }
    const sv = svById.get(c.id);
    if (!sv) return null;
    if (!svtAllowed(q, sv, restr)) errors.push(`第 ${i + 1} 格的 ${sv.mc ?? sv.jp} 不能编入这个关卡`);
    return { kind: 'own', id: c.id, form: c.form ?? s.forms[c.id] ?? null, ces: [norm(c.ces?.[0]), grandQuest && c.id === grandId ? norm(c.ces?.[1]) : null] };
  });
  if (errors.length) return { error: errors.join('；') };
  if (cells.filter((c) => c?.kind === 'support').length > 1) return { error: '只能有 1 个助战位' };
  const lockedIds = new Set(cells.filter((c) => c?.kind === 'own').map((c) => c.id));
  if (lockedIds.size !== cells.filter((c) => c?.kind === 'own').length) return { error: '同一骑从者不能放两格' };

  // 关卡编成限制（白纸化地球、冠位战以外的关卡）：先满足这些规矩，再在剩下的空间里算羁绊
  const R = q.kind ? null : restr;
  // 助战身份已确定时，禁重复关卡的己方池、必选和锁格统一排除该身份。
  const reserved = R?.uniqueSvtOnly ? friend?.id : null;
  const notes = []; // 程序按规矩替用户做的安排，显示在结果上方
  const nameOf = (sv) => sv.mc ?? sv.cn ?? sv.jp;
  if (R?.supportOnly) return { error: '这个关卡只能由助战出击，己方从者不能编入，没有可以配队的地方' };
  for (const f of R?.front ?? []) {
    const match = (sv) => sv && (sv.id === f.t || sv.traits.includes(f.t));
    const anyMatch = data.servants.find(match);
    const label = anyMatch ? nameOf(anyMatch) : (f.text || `特性 ${f.t} 的从者`);
    const at = cells.findIndex((c) => c?.kind === 'own' && match(svById.get(c.id)));
    if (at >= 3) return { error: `这个关卡要求 ${label} 首发（前排），请把它放到前排` };
    if (at >= 0) continue;
    const mine = data.servants.find((sv) => match(sv) && sv.id !== reserved && isOwnedSvt(s, sv.id) && svtAllowed(q, sv, restr));
    const slot = [0, 1, 2].find((i) => !cells[i]);
    if (slot == null) return { error: `这个关卡要求 ${label} 首发，但前排没有空位` };
    if (mine) {
      cells[slot] = { kind: 'own', id: mine.id, form: s.forms[mine.id] ?? null, ces: ['auto', null] };
      lockedIds.add(mine.id);
      notes.push(`按关卡要求，${nameOf(mine)} 放在前排`);
    } else if (f.npcOk) {
      cells[slot] = { kind: 'npc', label };
      notes.push(`你没有 ${label}，按关卡规定由 NPC 版本占一个前排位`);
    } else {
      return { error: `这个关卡要求 ${label} 首发，但你没有持有这骑从者` };
    }
  }
  if (wantRow && R?.supportRow && wantRow !== R.supportRow)
    return { error: '这个关卡要求助战在' + (R.supportRow === 'front' ? '前' : '后') + '排，与助战位置设置冲突' };
  if (R?.supportRow === 'front' && cells.some((c, i) => c?.kind === 'support' && i >= 3)) return { error: '这个关卡要求助战在前排，请把助战位移到前排' };
  if (R?.supportRow === 'back' && cells.some((c, i) => c?.kind === 'support' && i < 3)) return { error: '这个关卡要求助战在后排，请把助战位移到后排' };
  if (R?.npcSupport) {
    for (const c of cells) if (c?.kind === 'support') c.ces = [null, null];
    notes.push('这个关卡助战只能选 NPC，NPC 不带羁绊礼装');
  }
  if (R?.maxOwn != null) notes.push(`这个关卡己方从者最多 ${R.maxOwn} 骑`);

  // 必须上场的从者
  const forced = [];
  if (grandId && !lockedIds.has(grandId)) forced.push(grandId);
  if (R?.grand) {
    // 不是冠位戴冠战，但要求编入己方冠位从者（没有报酬提升位）
    const mine = [...Object.values(s.grands ?? {}), ...Object.values(s.grands2 ?? {})]
      .map((id) => svById.get(id)).filter((sv) => sv && R.grand.some((t) => sv.traits.includes(t)) && svtAllowed(q, sv, restr));
    if (!mine.length) return { error: '这个关卡要求编入己方冠位从者，请先在“冠位从者”页设置相应职阶的冠位从者' };
    if (!mine.some((sv) => lockedIds.has(sv.id))) { forced.push(mine[0].id); notes.push(`按关卡要求编入冠位从者 ${nameOf(mine[0])}`); }
  }
  if (s.mode === 'target') {
    if (!s.targetId) return { error: '特定从者模式下请先选择目标从者' };
    const t = svById.get(s.targetId);
    if (!svtAllowed(q, t, restr)) return { error: '目标从者不能编入这个关卡' };
    if (s.bond15[s.targetId] === 1) return { error: '目标从者已到羁绊上限' };
    if (!lockedIds.has(s.targetId) && !forced.includes(s.targetId)) forced.push(s.targetId);
  }

  // 候选从者池
  const cand = s.candidates[questCategory(q)];
  const candSet = cand ? new Set(cand) : null;
  const pool = [];
  const servants = {};
  const eventId = data.wars?.[q.w]?.ev;
  const { rates } = resolveEventBond(data, q, s);
  const unlocked = new Set(eventChoicesFor(data, q, s)[eventId]);
  const fixedForms = new Map(cells.filter(c => c?.kind === 'own' && c.form != null)
    .map(c => [c.id, c.form]));
  const addSvt = (sv) => {
    if (servants[sv.id]) return;
    // 锁格优先。只在账号指定形态时缩短 forms，以保留锁格原有的下标语义。
    const fixed = fixedForms.get(sv.id);
    const fi = fixed != null && fixed !== s.forms[sv.id] ? null : s.forms[sv.id];
    let forms = fi != null && sv.forms[fi] ? [sv.forms[fi]] : sv.forms;
    const rate = rates?.[sv.id];
    const eventSelf = (rate?.limits ? 0 : rate?.self ?? 0) + (unlocked.has(sv.id) ? rate?.shop ?? 0 : 0);
    if (rate?.limits || rate?.additional) {
      // 生成数据时已经按活动限定灵基拆组。未注明适用阶段的外观不推定有加成。
      const parts = rate.limits ? [rate] : rate.additional;
      forms = forms.map(f => {
        const part = f.appearances?.length && parts.find(p => f.appearances.every(a => p.limits.includes(a.lc)));
        return part ? { ...f, eventSelf: part.self } : f;
      });
    }
    // 自动选形态时这里只给费用下界，实际费用由优化器与求值器按形态取。
    const cost = fixed != null && sv.forms[fixed] ? formCost(sv, fixed)
      : forms.reduce((lo, f) => Math.min(lo, f.cost ?? sv.cost), Infinity);
    if (cost !== sv.cost) forms = forms.map(f => f.cost == null ? { ...f, cost: sv.cost } : f);
    servants[sv.id] = { id: sv.id, cost, b15: s.bond15[sv.id] ?? 0, forms,
      ...(eventSelf && {eventSelf}), ...(rate?.party && {eventParty: rate.party}),
      formIdxMap: fi != null && sv.forms[fi] ? [fi] : sv.forms.map((_, i) => i) };
  };
  if (reserved != null && (lockedIds.has(reserved) || forced.includes(reserved)))
    return { error: '关卡不允许己方和助战重复编入同一位从者' };
  for (const sv of data.servants) {
    if (sv.id === reserved) continue;
    const isFixed = lockedIds.has(sv.id) || forced.includes(sv.id);
    if (isFixed) { addSvt(sv); continue; }
    if (!isOwnedSvt(s, sv.id)) continue;
    if (!svtAllowed(q, sv, restr)) continue;
    if (candSet && !candSet.has(sv.id)) continue;
    if (!s.allowB15 && s.bond15[sv.id]) continue;
    addSvt(sv);
    pool.push(sv.id);
  }
  if (!pool.length && !lockedIds.size && !forced.length) return { error: '没有能编入这个关卡的从者（请检查持有从者、候选从者和编成限制）' };
  // 锁定格里的形态下标是相对原始形态列表的，换算成本地下标
  for (const c of cells) {
    if (c?.kind !== 'own' || c.form == null) continue;
    const local = servants[c.id].formIdxMap.indexOf(c.form);
    c.form = local >= 0 ? local : null;
  }

  // 礼装
  const ceCost = {}, ceEff = {}, supEff = {};
  const lockedCE = new Set();
  const withCE = (c) => c?.kind === 'own' || c?.kind === 'ownAny';
  for (const c of cells) for (const x of withCE(c) ? c.ces : []) if (x != null && x !== 'auto') lockedCE.add(x);
  const ownAuto = [];
  for (const ce of data.ces) {
    if (!ce.bond && !lockedCE.has(ce.id)) continue;
    ceCost[ce.id] = ce.cost;
    ceEff[ce.id] = ceEffect(ce, s.ceMlb[ce.id] !== false, false);
    if (ce.bond && isOwnedCE(s, ce.id) && !lockedCE.has(ce.id) && ceEff[ce.id]) ownAuto.push(ce.id);
  }
  for (const c of cells) {
    if (!withCE(c)) continue;
    for (const x of c.ces) if (x != null && x !== 'auto' && !(x in ceCost)) { ceCost[x] = ceById.get(x)?.cost ?? 0; ceEff[x] = null; }
  }
  const supportSlots = grandQuest && s.grandSupport2 ? 2 : 1;
  const supportPick = pin && !cells.some(isSupport) && !R?.npcSupport ? friendCell(pin) : null;
  const supCell = cells.find(isSupport) ?? supportPick;
  const supPinnedEffects = {};
  for (let k = 0; k < supportSlots; k++) {
    const id = supCell?.ces[k];
    if (id == null || id === 'auto') continue;
    const ce = ceById.get(id);
    if (!ce) return { error: '指定的助战礼装已不在数据中，请重新选择' };
    // 同名礼装在另一个冠位格仍能满破，不能改整张效果表。
    if (friend?.ceStats?.[k]?.limitCount < 4) supPinnedEffects[k] = ceEffect(ce, false, true);
  }
  const supIds = s.supportMode === 'list' ? s.friendCEs : data.ces.filter((c) => c.bond).map((c) => c.id);
  const supAuto = [];
  for (const id of new Set([...supIds, ...(supCell?.ces ?? []).filter((x) => x != null && x !== 'auto')])) {
    const ce = ceById.get(id);
    if (!ce) continue;
    supEff[id] = ceEffect(ce, true, true); // 好友的礼装按满破算
    if (supIds.includes(id) && supEff[id] && !R?.npcSupport) supAuto.push(id);
  }

  const inp = {
    base: bond, grandQuest, grandId, costLimit: s.costLimit,
    mode: s.mode, targetId: s.mode === 'target' ? s.targetId : null, topN: s.topN,
    servants, ceCost, ceEff, supEff, cells,
    supportSlots, ...(supportPick && { supportPick }),
    ...(Object.keys(supPinnedEffects).length && {supPinnedEffects}),
    ownAuto, supAuto, pool, forced,
    maxOwn: R?.maxOwn, supportRow: R?.supportRow || wantRow || undefined,
  };
  return { inp, quest: q, bond, phase, notes };
}

function norm(x) {
  if (x === undefined || x === 'auto') return 'auto';
  return x; // null = 不带；数字 = 指定礼装
}

// 冠位研鑽戦的职阶名（数据里是日文）
const GRAND_CN = {
  セイバー: 'Saber', アーチャー: 'Archer', ランサー: 'Lancer', ライダー: 'Rider', キャスター: 'Caster',
  アサシン: 'Assassin', バーサーカー: 'Berserker', エクストラⅠ: 'EX Ⅰ', エクストラⅡ: 'EX Ⅱ',
};
export const grandLabel = (g) => GRAND_CN[g] ?? g;
