// 外部位置从 1 开始。助战与己方身份独立，允许同一个从者分别出现在两边。
// anyCells：程序选从者、礼装指定的格子（下标从 0 开始 → 礼装 id 或 null，SPEC 第 10 节 2026-12-07）。
// 这些格子不放助战、也不放 P 里的其他人；前排的由 P 里的一位站（谁站逐一列出，见 cellsOptions），后排的交给羁绊优化器选。
export function createLocks(options = {}, { pool, supports }) {
  const { supportIds, supportRow, supportSlot, ownSlots = {}, anyCells = {} } = options;
  const blocked = new Set(Object.keys(anyCells).map(Number));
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
    if (blocked.has(+key - 1)) throw Error(`第 ${key} 格已经设成程序选从者`);
    fixed[+key - 1] = id;
  }
  if (supportSlot != null && blocked.has(supportSlot - 1)) throw Error(`第 ${supportSlot} 格已经设成程序选从者，不能放助战`);
  const fixedFront = fixed.slice(0, 3).filter(id => id != null);
  const fixedBack = fixed.slice(3).filter(id => id != null);
  // 程序选从者的格子也算锁定（结果里要带上这些锁）。只有这种格子、没有别的锁时（anyOnly），
  // 同类身份互换的共享捷径（bondSymmetry）仍然可以用：互换同类从者不会破坏“这一格站己方从者、带这张礼装”
  const others = supportIds != null || supportRow != null || supportSlot != null || fixed.some(id => id != null);
  const active = others || blocked.size > 0;
  const anyOnly = blocked.size > 0 && !others;
  // 每一行从最后一格起找助战位，使未指定位置时沿用原来的 3 / 6 号位。
  function slot(front) {
    if (supportRow != null && front !== (supportRow === 'front')) return -1;
    if (supportSlot != null) return front === (supportSlot <= 3) ? supportSlot - 1 : -1;
    return (front ? [2, 1, 0] : [5, 4, 3]).find(i => fixed[i] == null && !blocked.has(i)) ?? -1;
  }
  if (slot(true) < 0 && slot(false) < 0) throw Error('锁定位置后没有符合要求的助战空位');
  function allows(front) {
    return slot(front) >= 0 && (!front || allowed.length > 0) && own.size - fixedBack.length >= (front ? 2 : 3);
  }
  // 一套前排可能有几种摆法：前排的“程序选从者”格由 P 里的哪一位站（P 是分支前缀时也可以先空着，交给羁绊优化器）。
  // 没有这种格子时只有一种，和原来完全一样。
  function cellsOptions(P, front) {
    if (!allows(front) || new Set(P).size !== P.length || P.some(id => !own.has(id) || fixedBack.includes(id))) return [];
    const ownCell = id => ({ id, ces: ['auto', 'auto'] });
    const base = fixed.map(id => id == null ? null : ownCell(id));
    for (const i of blocked) base[i] = { kind: 'ownAny', ces: [anyCells[i], null] };
    base[slot(front)] = { kind: 'support', ces: ['auto', 'auto'] };
    const frontAny = [...blocked].filter(i => i < 3).sort((a, b) => a - b);
    const out = [];
    // P 可能只是一个分支前缀。先放所有锁，再补入 P 中尚未就位的成员。
    const place = (k, rest, cells) => {
      if (k === frontAny.length) {
        const c = cells.slice();
        for (const id of rest) {
          const i = c.indexOf(null);
          if (i < 0 || i >= 3) return;
          c[i] = ownCell(id);
        }
        out.push(c);
        return;
      }
      const i = frontAny[k];
      place(k + 1, rest, cells);
      for (const id of rest) {
        const c = cells.slice();
        c[i] = { id, ces: [anyCells[i], 'auto'] };
        place(k + 1, rest.filter(x => x !== id), c);
      }
    };
    place(0, P.filter(id => !fixedFront.includes(id)), base);
    return out;
  }
  function cells(P, front) {
    return cellsOptions(P, front)[0] ?? null;
  }
  return { active, anyOnly, supports: allowed, fixedFront, fixedBack, allows, cells, cellsOptions, anyCells };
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
  const anyCells = {};
  const used = new Set();
  const ces = new Set(data.ces.map(c => c.id));
  const svts = new Map(data.servants.map(s => [s.id, s]));
  cells.forEach((cell, i) => {
    if (cell == null) return;
    const pos = i + 1;
    // 程序选从者、礼装指定（SPEC 第 10 节 2026-12-07）。礼装也交给程序时等于留空
    if (cell.kind === 'ownAny') {
      const id = cell.ces?.[0];
      if (id === undefined || id === 'auto') return;
      if (id !== null) {
        if (!ces.has(id)) throw Error(`未知礼装：${id}`);
        if (!(account.ces?.[id]?.count > 0)) throw Error(`账号未持有礼装：${id}`);
        if (used.has(id)) throw Error(`当前模型不支持重复锁定己方礼装：${id}`);
        used.add(id);
      }
      anyCells[i] = id;
      return;
    }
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
  const merged = { ownSlots, supportRow: requested.supportRow, supportSlot, supportIds, ...(Object.keys(anyCells).length && { anyCells }) };
  const locks = createLocks(merged, context);
  const slotLocks = supportSlot != null || Object.keys(ownSlots).length > 0 || Object.keys(anyCells).length > 0;
  const cellsOptions = (P, front) => locks.cellsOptions(P, front).map(result => {
    fixed.forEach((c, i) => { if (c) result[i] = { ...c, ces: [...c.ces] }; });
    return result;
  });
  return {
    ...locks, slotLocks, requested: { ...merged, ...(fixed.some(Boolean) && { cells: fixed }) },
    cells(P, front) {
      return cellsOptions(P, front)[0] ?? null;
    },
    cellsOptions,
    matches(layout) {
      const row = layout.findIndex(c => c?.kind === 'support');
      if (row < 0 || (supportSlot != null && row + 1 !== supportSlot) || !locks.allows(row < 3)) return false;
      for (const [pos, id] of Object.entries(ownSlots)) {
        const c = layout[+pos - 1];
        if (c?.kind !== 'own' || c.id !== id) return false;
      }
      // 程序选从者的格子：这一格必须是己方从者，普通礼装位是指定的礼装
      for (const [i, id] of Object.entries(anyCells)) {
        const c = layout[+i];
        if (c?.kind !== 'own' || (c.ces?.[0] ?? null) !== id) return false;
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
