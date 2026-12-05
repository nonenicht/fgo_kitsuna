// 把界面上的设置 + 数据组装成优化器的输入（见 optimizer.js 顶部说明）。
import { ceEffect } from './bond.js';

export const DEFAULT_SETTINGS = {
  questId: null,
  costLimit: 115,
  teapot: false,
  mode: 'team',          // 'team' 全队模式 | 'target' 特定从者模式
  targetId: null,
  topN: 5,
  ownedSvt: {},          // { id: false } 表示没有；缺省为拥有
  ownedCE: {},           // 同上
  ceMlb: {},             // { id: false } 表示未满破；缺省为满破
  bond15: {},            // { id: 1 已到上限 | 2 仍可获得羁绊 }
  allowB15: true,        // 是否允许程序往队里加绊15从者
  candidates: {},        // { 关卡分类键: [从者 id] }；没有键表示全部从者
  forms: {},             // { 从者 id: 形态下标 }；缺省为自动
  grands: {},            // { 冠位职阶键: 从者 id }
  supportMode: 'all',    // 'all' 选项 A：所有羁绊礼装 | 'list' 选项 B：只用勾选的
  friendCEs: [],         // 选项 B 的礼装 id
  grandSupport2: true,   // 冠位战里助战是冠位从者（两张礼装）
  cells: [null, null, null, null, null, null],
};

// 关卡分类键：候选从者按这个分别保存
export function questCategory(q) {
  if (!q) return null;
  return q.kind === 'grand' ? `grand:${q.grand.key}` : 'ordeal';
}

export function isOwnedSvt(s, id) { return s.ownedSvt[id] !== false; }
export function isOwnedCE(s, id) { return s.ownedCE[id] !== false; }

export function svtAllowed(q, sv) {
  if (!q?.allow) return true;
  return q.allow.some((t) => sv.traits.includes(t));
}

// 返回 { inp } 或 { error }
export function buildInput(data, s) {
  const q = data.quests.find((x) => x.id === s.questId);
  if (!q) return { error: '请先选择关卡' };
  const svById = new Map(data.servants.map((x) => [x.id, x]));
  const ceById = new Map(data.ces.map((x) => [x.id, x]));
  const grandQuest = q.kind === 'grand';
  const grandId = grandQuest ? s.grands[q.grand.key] ?? null : null;
  if (grandQuest && !grandId) return { error: `请先在“冠位从者”页指定 ${grandLabel(q.grand.label)} 的冠位从者` };
  if (grandQuest && !svtAllowed(q, svById.get(grandId))) return { error: '冠位从者不符合这个关卡的职阶限制' };

  const cellsIn = (s.cells ?? []).slice(0, 6);
  while (cellsIn.length < 6) cellsIn.push(null);
  const errors = [];
  const cells = cellsIn.map((c, i) => {
    if (!c) return null;
    if (c.kind === 'support') return { kind: 'support', ces: [norm(c.ces?.[0]), norm(c.ces?.[1])] };
    const sv = svById.get(c.id);
    if (!sv) return null;
    if (!svtAllowed(q, sv)) errors.push(`第 ${i + 1} 格的 ${sv.mc ?? sv.jp} 不能编入这个关卡`);
    return { kind: 'own', id: c.id, form: c.form ?? s.forms[c.id] ?? null, ces: [norm(c.ces?.[0]), grandQuest && c.id === grandId ? norm(c.ces?.[1]) : null] };
  });
  if (errors.length) return { error: errors.join('；') };
  if (cells.filter((c) => c?.kind === 'support').length > 1) return { error: '只能有 1 个助战位' };
  const lockedIds = new Set(cells.filter((c) => c?.kind === 'own').map((c) => c.id));
  if (lockedIds.size !== cells.filter((c) => c?.kind === 'own').length) return { error: '同一骑从者不能放两格' };

  // 必须上场的从者
  const forced = [];
  if (grandId && !lockedIds.has(grandId)) forced.push(grandId);
  if (s.mode === 'target') {
    if (!s.targetId) return { error: '特定从者模式下请先选择目标从者' };
    const t = svById.get(s.targetId);
    if (!svtAllowed(q, t)) return { error: '目标从者不能编入这个关卡' };
    if (s.bond15[s.targetId] === 1) return { error: '目标从者已到羁绊上限' };
    if (!lockedIds.has(s.targetId) && !forced.includes(s.targetId)) forced.push(s.targetId);
  }

  // 候选从者池
  const cand = s.candidates[questCategory(q)];
  const candSet = cand ? new Set(cand) : null;
  const pool = [];
  const servants = {};
  const addSvt = (sv) => {
    if (servants[sv.id]) return;
    const fi = s.forms[sv.id];
    const forms = fi != null && sv.forms[fi] ? [sv.forms[fi]] : sv.forms;
    servants[sv.id] = { id: sv.id, cost: sv.cost, b15: s.bond15[sv.id] ?? 0, forms, formIdxMap: fi != null && sv.forms[fi] ? [fi] : sv.forms.map((_, i) => i) };
  };
  for (const sv of data.servants) {
    const isFixed = lockedIds.has(sv.id) || forced.includes(sv.id);
    if (isFixed) { addSvt(sv); continue; }
    if (!isOwnedSvt(s, sv.id)) continue;
    if (!svtAllowed(q, sv)) continue;
    if (candSet && !candSet.has(sv.id)) continue;
    if (!s.allowB15 && s.bond15[sv.id]) continue;
    addSvt(sv);
    pool.push(sv.id);
  }
  // 锁定格里的形态下标是相对原始形态列表的，换算成本地下标
  for (const c of cells) {
    if (c?.kind !== 'own' || c.form == null) continue;
    const local = servants[c.id].formIdxMap.indexOf(c.form);
    c.form = local >= 0 ? local : null;
  }

  // 礼装
  const ceCost = {}, ceEff = {}, supEff = {};
  const lockedCE = new Set();
  for (const c of cells) for (const x of c?.kind === 'own' ? c.ces : []) if (x != null && x !== 'auto') lockedCE.add(x);
  const ownAuto = [];
  for (const ce of data.ces) {
    if (!ce.bond && !lockedCE.has(ce.id)) continue;
    ceCost[ce.id] = ce.cost;
    ceEff[ce.id] = ceEffect(ce, s.ceMlb[ce.id] !== false, false);
    if (ce.bond && isOwnedCE(s, ce.id) && !lockedCE.has(ce.id) && ceEff[ce.id]) ownAuto.push(ce.id);
  }
  for (const c of cells) {
    if (c?.kind !== 'own') continue;
    for (const x of c.ces) if (x != null && x !== 'auto' && !(x in ceCost)) { ceCost[x] = ceById.get(x)?.cost ?? 0; ceEff[x] = null; }
  }
  const supCell = cells.find((c) => c?.kind === 'support');
  const supIds = s.supportMode === 'list' ? s.friendCEs : data.ces.filter((c) => c.bond).map((c) => c.id);
  const supAuto = [];
  for (const id of new Set([...supIds, ...(supCell?.ces ?? []).filter((x) => x != null && x !== 'auto')])) {
    const ce = ceById.get(id);
    if (!ce) continue;
    supEff[id] = ceEffect(ce, true, true); // 好友的礼装按满破算
    if (supIds.includes(id) && supEff[id]) supAuto.push(id);
  }

  const inp = {
    base: q.bond, grandQuest, grandId, costLimit: s.costLimit,
    mode: s.mode, targetId: s.mode === 'target' ? s.targetId : null, topN: s.topN,
    servants, ceCost, ceEff, supEff, cells,
    supportSlots: grandQuest && s.grandSupport2 ? 2 : 1,
    ownAuto, supAuto, pool, forced,
  };
  return { inp, quest: q };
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
