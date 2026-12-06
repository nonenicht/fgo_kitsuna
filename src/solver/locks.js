// 外部位置从 1 开始。助战与己方身份独立，允许同一个从者分别出现在两边。
export function createLocks(options = {}, { pool, supports }) {
  const { supportIds, supportRow, supportSlot, ownSlots = {} } = options;
  const own = new Set(pool);
  const validSlot = (n) => Number.isInteger(n) && n >= 1 && n <= 6;
  if (supportRow != null && !['front', 'back'].includes(supportRow)) throw Error('助战行须为 front 或 back');
  if (supportSlot != null && !validSlot(supportSlot)) throw Error('助战位置须为 1 到 6 的整数');
  if (supportSlot != null && supportRow != null && (supportSlot <= 3) !== (supportRow === 'front')) {
    throw Error('助战位置与指定前后排冲突');
  }
  let allowed = supports;
  if (supportIds != null) {
    if (!Array.isArray(supportIds) || !supportIds.length) throw Error('指定助战时至少需要一个候选');
    const ids = new Set(supportIds);
    const available = new Set(supports.map(s => s.id));
    for (const id of ids) {
      if (!Number.isInteger(id) || !available.has(id)) throw Error(`助战不在可用候选内：${id}`);
    }
    allowed = supports.filter(s => ids.has(s.id));
  }
  if (!ownSlots || typeof ownSlots !== 'object' || Array.isArray(ownSlots)) throw Error('己方位置须用位置到从者 ID 的映射');
  const fixed = Array(6).fill(null);
  for (const [key, id] of Object.entries(ownSlots)) {
    if (!/^[1-6]$/.test(key)) throw Error(`己方位置须为 1 到 6 的整数：${key}`);
    if (!Number.isInteger(id) || !own.has(id)) throw Error(`己方从者不在可用候选内：${id}`);
    if (fixed.includes(id)) throw Error(`同一己方从者不能锁在多个位置：${id}`);
    if (+key === supportSlot) throw Error(`己方与助战位置冲突：${key}`);
    fixed[+key - 1] = id;
  }
  const fixedFront = fixed.slice(0, 3).filter(id => id != null);
  const fixedBack = fixed.slice(3).filter(id => id != null);
  const active = supportIds != null || supportRow != null || supportSlot != null || fixed.some(id => id != null);
  // 每一行从最后一格起找助战位，使未指定位置时沿用原来的 3 / 6 号位。
  function slot(front) {
    if (supportRow != null && front !== (supportRow === 'front')) return -1;
    if (supportSlot != null) return front === (supportSlot <= 3) ? supportSlot - 1 : -1;
    return (front ? [2, 1, 0] : [5, 4, 3]).find(i => fixed[i] == null) ?? -1;
  }
  if (slot(true) < 0 && slot(false) < 0) throw Error('锁定位置后没有符合要求的助战空位');
  function allows(front) {
    return slot(front) >= 0 && (!front || allowed.length > 0) && own.size - fixedBack.length >= (front ? 2 : 3);
  }
  function cells(P, front) {
    if (!allows(front) || new Set(P).size !== P.length || P.some(id => !own.has(id) || fixedBack.includes(id))) return null;
    const ownCell = id => ({ id, ces: ['auto', 'auto'] });
    const out = fixed.map(id => id == null ? null : ownCell(id));
    out[slot(front)] = { kind: 'support', ces: ['auto', 'auto'] };
    // P 可能只是一个分支前缀。先放所有锁，再补入 P 中尚未就位的成员。
    for (const id of P) {
      if (fixedFront.includes(id)) continue;
      const i = out.indexOf(null);
      if (i < 0 || i >= 3) return null;
      out[i] = ownCell(id);
    }
    return out;
  }
  return { active, supports: allowed, fixedFront, fixedBack, allows, cells };
}

// 将界面的六格和本次搜索指定的锁合并。冲突必须显式报错，不能让后来的设置覆盖已有锁。
export function bindCells(cells, requested, context) {
  const { account, data, grandId, supportSlots = 1, forms = {} } = context;
  cells ??= [];
  requested ??= {};
  if (!Array.isArray(cells) || cells.length > 6) throw Error('编队最多六格');
  if (requested.ownSlots != null && (typeof requested.ownSlots !== 'object' || Array.isArray(requested.ownSlots))) {
    throw Error('己方位置须用位置到从者 ID 的映射');
  }
  const ownSlots = { ...requested.ownSlots };
  let { supportSlot, supportIds } = requested;
  const fixed = Array(6).fill(null);
  const used = new Set();
  const ces = new Set(data.ces.map(c => c.id));
  const svts = new Map(data.servants.map(s => [s.id, s]));
  cells.forEach((cell, i) => {
    if (cell == null) return;
    const pos = i + 1;
    const support = cell.kind === 'support';
    if (support) {
      if (supportSlot != null && supportSlot !== pos) throw Error('助战位置冲突');
      supportSlot = pos;
      if (cell.id != null) {
        if (supportIds != null && (!Array.isArray(supportIds) || !supportIds.includes(cell.id))) throw Error('助战身份冲突');
        supportIds = [cell.id];
      }
      if (cell.form != null) throw Error('暂不支持指定助战形态');
    } else {
      if (cell.kind != null && cell.kind !== 'own') throw Error(`第 ${pos} 格不是可锁定的己方从者或助战`);
      if (ownSlots[pos] != null && ownSlots[pos] !== cell.id) throw Error(`第 ${pos} 格己方身份冲突`);
      ownSlots[pos] = cell.id;
      const form = cell.form ?? forms[cell.id];
      if (form != null && (!Number.isInteger(form) || !svts.get(cell.id)?.forms?.[form])) throw Error(`第 ${pos} 格形态无效`);
      if (form != null && forms[cell.id] != null && forms[cell.id] !== form) throw Error(`第 ${pos} 格形态与从者设置冲突`);
    }
    if (cell.ces != null && (!Array.isArray(cell.ces) || cell.ces.length > 2)) throw Error(`第 ${pos} 格礼装设置无效`);
    const slots = support ? supportSlots : grandId != null && cell.id === grandId ? 2 : 1;
    const equipment = [0, 1].map(k => {
      const id = cell.ces?.[k];
      if (id === undefined || id === 'auto') return k < slots ? 'auto' : null;
      if (id === null) return null;
      if (k >= slots) throw Error(`第 ${pos} 格没有第二个礼装位`);
      if (!ces.has(id)) throw Error(`未知礼装：${id}`);
      if (!support) {
        if (!(account.ces?.[id]?.count > 0)) throw Error(`账号未持有礼装：${id}`);
        if (used.has(id)) throw Error(`当前模型不支持重复锁定己方礼装：${id}`);
        used.add(id);
      }
      return id;
    });
    fixed[i] = support ? { kind: 'support', ces: equipment }
      : { kind: 'own', id: cell.id, form: cell.form ?? forms[cell.id] ?? null, ces: equipment };
  });
  const merged = { ownSlots, supportRow: requested.supportRow, supportSlot, supportIds };
  const locks = createLocks(merged, context);
  const slotLocks = supportSlot != null || Object.keys(ownSlots).length > 0;
  return {
    ...locks, slotLocks, requested: { ...merged, ...(fixed.some(Boolean) && { cells: fixed }) },
    cells(P, front) {
      const result = locks.cells(P, front);
      if (!result) return null;
      fixed.forEach((c, i) => { if (c) result[i] = { ...c, ces: [...c.ces] }; });
      return result;
    },
    matches(layout) {
      const row = layout.findIndex(c => c?.kind === 'support');
      if (row < 0 || (supportSlot != null && row + 1 !== supportSlot) || !locks.allows(row < 3)) return false;
      for (const [pos, id] of Object.entries(ownSlots)) {
        const c = layout[+pos - 1];
        if (c?.kind !== 'own' || c.id !== id) return false;
      }
      return fixed.every((lock, i) => {
        if (!lock) return true;
        const c = layout[i];
        // buildInput 将全局只允许一种形态的从者映射到本地形态 0。
        if (lock.form != null && (c.form ?? 0) !== (forms[lock.id] != null ? 0 : lock.form)) return false;
        return lock.ces.every((id, k) => id === 'auto' || (c.ces?.[k] ?? null) === id);
      });
    },
  };
}
