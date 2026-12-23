// 关卡编成限制：把 Atlas 的 nice 关卡阶段数据整理成程序用的简表。
// 生成数据的脚本和界面（选了没有预先取到限制的关卡时，现场向 Atlas 取）都用这一份。
// 规则的含义按游戏里的提示文字确认过（2026-12-06 抽查约 1400 个阶段）。
//
// 结果：{
//   v: 2,                  简表格式版本（界面缓存用）
//   npcSupport?: 1,        isNpcOnly：助战只能选关卡提供的 NPC（NPC 不带羁绊礼装）
//   supportOnly?: 1,       只能由助战出击，己方从者不能编入
//   supportRow?: 'front'|'back'  助战必须在前排/后排（fixedSupportPosition；“冠位从者必须首发”也按助战前排处理）
//   allow?: [[特性…]…],    每组至少要有一个（individuality / equal），组与组之间都要满足
//   allowText?: [文字…],   和 allow 一一对应的游戏里的说明（特性没有名字时显示这个）
//   deny?: [特性…],        有任何一个就不能编入（individuality / notEqual）
//   denyText?: [文字…]
//   maxOwn?: 数,           己方从者最多几骑（svtNum / mySvtNum；equal N 为 N 骑，below N 为不到 N 骑）
//   front?: [{ t, npcOk, text }]  这个特性（一般是从者本身的编号）的己方从者必须放在前排；npcOk：没有时可以用 NPC 版本代替
//   uniqueSvtOnly?: 1  关卡不允许同时编入同一位己方从者和助战
//   grand?: [职阶特性…],   必须编入这些职阶的己方冠位从者（myGrandSvt）
//   notes?: [文字…],       程序没有处理的限制，原样显示给用户
//   waves?: 数,            有几面（默认敌方版本的 stages）。每一面都有敌人才记，和引擎读关卡时的检查一样；记不了就不写（当作不知道）。
//                          用来定候选从者的默认（用户 2026-12-11：单面本三层全选）
// }
const NO_EFFECT = new Set(['uniqueIndividuality', 'activeGrandBoard']); // 对羁绊计算没有影响

export function summarizeRestrictions(phase) {
  const r = { v: 2 };
  const stages = phase?.stages;
  if (Array.isArray(stages) && stages.length && stages.every((x) => x?.enemies?.length)) r.waves = stages.length;
  if (phase?.isNpcOnly) r.npcSupport = 1;
  const notes = [];
  const cap = (n) => { r.maxOwn = Math.min(r.maxOwn ?? 5, n); };
  for (const x of phase?.restrictions ?? []) {
    const { type, rangeType, targetVals = [], targetVals2 = [] } = x.restriction ?? {};
    const msg = (x.noticeMessage || x.dialogMessage || x.restriction?.name || '').replace(/\s+/g, ' ').trim();
    if (type === 'uniqueSvtOnly') { r.uniqueSvtOnly=1; continue; }
    if (NO_EFFECT.has(type)) continue;
    if (type === 'individuality' && rangeType === 'equal') {
      const key = JSON.stringify(targetVals);
      if (!(r.allow ??= []).some((g) => JSON.stringify(g) === key)) { r.allow.push(targetVals); (r.allowText ??= []).push(msg); }
    } else if (type === 'individuality' && rangeType === 'notEqual') {
      r.deny = [...new Set([...(r.deny ?? []), ...targetVals])];
      if (msg) r.denyText = [...new Set([...(r.denyText ?? []), msg])];
    } else if (type === 'myGrandSvt') {
      r.grand = targetVals;
    } else if ((type === 'svtNum' || type === 'mySvtNum') && targetVals.length) {
      if (rangeType === 'equal') cap(targetVals[0]);
      else if (rangeType === 'below') cap(targetVals[0] - 1);
      else notes.push(msg || `限制类型 ${type}`);
    } else if (type === 'fixedMySvtIndividualityPositionMain' || type === 'mySvtOrNpc') {
      for (const t of targetVals) (r.front ??= []).push({ t, npcOk: type === 'mySvtOrNpc' || targetVals2.includes(1) ? 1 : 0, text: msg });
    } else if (type === 'fixedSupportPosition') {
      if (targetVals.length && targetVals.every((p) => p <= 3)) r.supportRow = 'front';
      else if (targetVals.length && targetVals.every((p) => p >= 4)) r.supportRow = 'back';
      else notes.push(msg || `限制类型 ${type}`);
    } else if (type === 'myGrandSvtOrSupportGrandSvt') {
      r.supportRow = 'front';
      notes.push(`${msg}（按助战是冠位从者、放在前排计算）`);
    } else if (type === 'supportOnly') {
      r.supportOnly = 1;
    } else {
      notes.push(msg || `限制类型 ${type}`);
    }
  }
  if (r.maxOwn != null && r.maxOwn >= 5) delete r.maxOwn;
  if (notes.length) r.notes = [...new Set(notes)];
  return r;
}

// 从者能不能编入（只看特性类限制）
export function restrAllows(r, traits) {
  if (!r) return true;
  if (r.deny?.some((t) => traits.includes(t))) return false;
  return (r.allow ?? []).every((g) => g.some((t) => traits.includes(t)));
}

// 关卡的“阶段”：[[阶段, 基础羁绊], …]（只有羁绊大于 0 的）
export function questPhases(q) {
  return q.ph ?? [[q.phase ?? 1, q.bond]];
}
export function phaseOf(q, phase) {
  const ph = questPhases(q);
  return ph.find(([p]) => p === phase) ?? ph.at(-1);
}
