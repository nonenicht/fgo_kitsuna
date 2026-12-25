// 助战从者、礼装和站位独立。只有指定某一格时才在六格里占位。
// 旧存档在界面层按新规则读取。求解时已经落位的助战以实际格子为准。
export const isSupport = c => c?.kind === 'support';
export const supportOf = s => s?.cells?.find(isSupport) ?? s?.supportLock ?? null;
export const rowOfSlot = i => i < 3 ? 'front' : 'back';
export function supportRow(s, fallback = '') {
  const at = s?.cells?.findIndex(isSupport) ?? -1;
  return at >= 0 ? rowOfSlot(at) : s?.supportLock?.row ?? fallback;
}

export function oldSupportRow(s, q) {
  const key = q?.kind === 'grand' ? 'grand:' + q.grand.key : 'ordinary';
  return s.borrowRosters?.[key]?.row ?? (s.borrowRosters ? '' : s.battleRow ?? '');
}

// 仅供表单校验和读取锁定练度。绝不能把末尾的条件当作第七个位置。
export function supportFields(s) {
  const cells = s.cells ?? [];
  return s.supportLock && !cells.some(isSupport) ? [...cells, s.supportLock] : cells;
}

// 六格里的助战只是一处编辑入口。选择“固定在本格”才锁定绝对位置。
// UI 草稿在交给任何求解器前都走这里。内部已落位的布局不再第二次转换。
export function supportDraftPosition(s, fallback = '') {
  const pos = s.supportPosition ?? s.supportLock?.row ?? fallback;
  if (pos === 'fixed' && s.cells?.some(isSupport)) return pos;
  return ['front', 'back'].includes(pos) ? pos : '';
}
export function supportSettings(s, fallback = '') {
  const { supportPosition, ...settings } = s;
  const row = supportDraftPosition(s, fallback);
  const c = supportOf(s);
  if (row === 'fixed') return { ...settings, supportLock: null };
  const cells = s.cells?.some(isSupport) ? s.cells.map(c => isSupport(c) ? null : c) : s.cells;
  // 空字符串是明确选择了两排。它必须能覆盖旧存档里的单排偏好。
  const supportLock = c || row || supportPosition != null
    ? { kind: 'support', ces: ['auto', 'auto'], ...c, row } : null;
  return { ...settings, cells, supportLock };
}

export function editSupport(s, patch) {
  const at = s.cells?.findIndex(isSupport) ?? -1;
  const cell = { kind: 'support', ces: ['auto', 'auto'], ...supportOf(s), ...patch };
  return at < 0 ? { supportLock: cell } :
    { cells: s.cells.map((c, i) => i === at ? cell : c), supportLock: null };
}

export function setDraftCell(s, i, c) {
  const cells = Array.from({length:6}, (_, k) => s.cells?.[k] ?? null);
  const old = cells[i];
  cells[i] = c;
  if (isSupport(c)) {
    if (!isSupport(old)) cells[i] = { ...c, ...supportOf(s) };
    return { cells, supportLock: null };
  }
  if (isSupport(old)) return { cells, supportLock: old,
    ...(s.supportPosition === 'fixed' && { supportPosition: '' }) };
  return { cells };
}

// 从 UI 草稿取锁定内容时保留明确的“不带”。不能用 ?? 把 null 换成自动选择。
export function setSupportCE(cell, slot, id) {
  const ces = [...(cell?.ces ?? ['auto', 'auto'])];
  const ceStats = [...(cell?.ceStats ?? [null, null])];
  if (ces[slot] !== id) ceStats[slot] = null;
  ces[slot] = id;
  return { ces, ceStats };
}

// 未固定助战格时，指定的己方礼装属于一个己方名额。助战可以让这个名额
// 连同礼装副本、突破和等级移到空格，不能覆盖锁到具体人的格子或关卡 NPC。
// 原布局继续由调用方处理，新增布局明确标出助战，不能再移动第二次。
export function supportMoves(cells, friend, row = '', crossOnly = false) {
  const moves=[];
  if (!friend || !cells?.length || cells.some(isSupport)) return moves;
  const openings=[];
  for (let i=0; i<cells.length; i++) if(!cells[i]) openings.push(i);
  if (!openings.length) return moves;
  for (let at=0; at<cells.length; at++) {
    if (cells[at]?.kind!=='ownAny' || (row && row!=='global' && row!==rowOfSlot(at)) ||
        (friend.row && friend.row!==rowOfSlot(at))) continue;
    const used=new Set();
    for (const to of openings) {
      if (crossOnly && rowOfSlot(to)===rowOfSlot(at)) continue;
      // 搜索只需一份同行代表，手填与独立求值要能识别任意一个实际空格。
      if (crossOnly && used.has(rowOfSlot(to))) continue;
      used.add(rowOfSlot(to));
      const next=cells.slice();
      next[to]=cells[at];
      next[at]={ces:['auto',null],...friend,kind:'support'};
      moves.push({at,to,cells:next});
    }
  }
  return moves;
}

export function supportInputs(inp){
  if(!inp.supportPick || inp.cells.some(isSupport))return [inp];
  return [inp,...supportMoves(inp.cells,inp.supportPick,inp.supportRow,true)
    .map(({cells})=>({...inp,cells}))];
}
