// 精细降配的 ATK 换算（SPEC 第 10 节 2026-12-10、2026-12-11）。网页和本机服务共用，不依赖 Node。
// 每位己方出手位只算一个数 S = 从者本身 ATK（等级给的）+ ATK 芙芙 + 礼装 ATK。
//   礼装 ATK 只在礼装等级能调时算进 S：没锁定的己方礼装、计算时升过级（培养面板勾了“礼装等级 · 允许升级”）。
//   编队锁定的礼装、助战的礼装、等级没得调的礼装不算进 S，照计算基准一点不动。
// 引擎只看三者之和：礼装等级只改 ATK 和 HP（礼装效果只看满不满破），HP 不影响结果。
// 练的先后（用户 2026-12-11 同意）：先用礼装等级，再升从者等级，最后加芙芙。
// m：practicalRefine.js 的 refineModel 给的一位（atk、lvMin/lvMax、fouMin/fouMax、ceFixed、ceLvMin/ceLvMax、ceAtk）。

/** 芙芙往上取到能练出来的值，1000 以下按 10，1000–2000 每档 20，2000 以上每档 100。 */
export function fouUp(x, min = 1000) {
  const v = Math.max(min, Math.ceil(x));
  if (v <= min) return min;
  if (v < 1000) return Math.ceil(v / 10) * 10;
  return v <= 2000 ? Math.ceil(v / 20) * 20 : 2000 + Math.ceil((v - 2000) / 100) * 100;
}

/** 这位的礼装等级能不能调 */
export const ceAdjustable = (m) => !!m?.own && m.ceFixed === false && Array.isArray(m.ceAtk);

/** 礼装等级夹到能调的范围里（不能调返回 null） */
export function clampCeLv(m, v) {
  if (!ceAdjustable(m)) return null;
  return Math.min(m.ceLvMax, Math.max(m.ceLvMin, Math.round(v) || m.ceLvMin));
}

/** 礼装在 ceLv 级时算进 S 的 ATK（不能调的礼装不算进 S，返回 0） */
export function ceAtkAt(m, ceLv) {
  if (!ceAdjustable(m)) return 0;
  return m.ceAtk[clampCeLv(m, ceLv ?? m.ceLvMin) - 1];
}

/** 一种配置 { ceLv, lv, fou } 的 S */
export const sOf = (m, x) => m.atk[x.lv - 1] + x.fou + ceAtkAt(m, x.ceLv);

/** 当前等级和礼装提供的 ATK 之外，还差多少。芙芙档位和培养上下限只约束实际配置。 */
export function requiredFouAtk(m, need, lv, ceLv) {
  if (!Number.isFinite(need)) return null;
  return Math.max(0, Math.ceil(need - m.atk[lv - 1] - ceAtkAt(m, ceLv)));
}

/** S → 一种等级和芙芙（引擎只看两者之和）：取 ATK 不超过 S 的最高等级，剩下的给芙芙 */
export function realize(atk, s) {
  let lv = 1;
  for (let L = 1; L <= atk.length; L++) if (atk[L - 1] <= s) lv = L;
  return { lv, atkFou: s - atk[lv - 1] };
}

/**
 * S → 礼装等级、等级和芙芙，给引擎判断用（S 连续，引擎只看和）。
 * 先把礼装等级用上：取等级和芙芙都在最低时总和不超过 S 的最高礼装等级；剩下的照 realize。
 */
export function splitS(m, s) {
  if (!ceAdjustable(m)) return realize(m.atk, s);
  const rest = m.atk[m.lvMin - 1] + m.fouMin;
  let ceLv = m.ceLvMin;
  for (let c = m.ceLvMin; c <= m.ceLvMax; c++) if (m.ceAtk[c - 1] + rest <= s) ceLv = c;
  return { ceLv, ...realize(m.atk, s - m.ceAtk[ceLv - 1]) };
}

/**
 * 要 need 的 S → 能练出来的一种配置 { ceLv, lv, fou }（礼装等级不能调时没有 ceLv）。
 * 没固定的几项按“礼装等级 → 从者等级 → 芙芙”的顺序，各取刚好够的最低值。
 * pin：用户刚改的那一项（{ ceLv } / { lv } / { fou }，可以几项一起），照用户给的（夹到范围里、芙芙取到能练出来的值）。
 * 全拉满也不够时停在最高，页面显示还差多少。need 不是数（没找到门槛）时全给最高。
 */
export function allocate(m, need, pin = {}) {
  const adj = ceAdjustable(m);
  const goal = Number.isFinite(need) ? need : Infinity;
  const lvPin = pin.lv != null ? Math.min(m.lvMax, Math.max(m.lvMin, Math.round(pin.lv) || m.lvMin)) : null;
  const fouPin = pin.fou != null ? Math.min(m.fouMax, fouUp(pin.fou || m.fouMin, m.fouMin)) : null;
  // 1. 礼装等级：等级和芙芙按固定的或最低的算，取刚好够的最低礼装等级
  let ceLv = null;
  if (adj) {
    if (pin.ceLv != null) ceLv = clampCeLv(m, pin.ceLv);
    else {
      const rest = m.atk[(lvPin ?? m.lvMin) - 1] + (fouPin ?? m.fouMin);
      // 不够时也只升到攻击力不再增加的那一级（有的羁绊礼装每级攻击力一样，升了白升）
      const top = m.ceAtk[m.ceLvMax - 1];
      ceLv = m.ceLvMax;
      for (let c = m.ceLvMin; c <= m.ceLvMax; c++) if (m.ceAtk[c - 1] + rest >= goal || m.ceAtk[c - 1] >= top) { ceLv = c; break; }
    }
  }
  const ce = adj ? m.ceAtk[ceLv - 1] : 0;
  // 2. 从者等级：芙芙按固定的或最低的算
  let lv = lvPin;
  if (lv == null) {
    const f = fouPin ?? m.fouMin;
    lv = m.lvMax;
    for (let L = m.lvMin; L <= m.lvMax; L++) if (ce + m.atk[L - 1] + f >= goal) { lv = L; break; }
  }
  // 3. 芙芙：补上剩下的
  const fou = fouPin ?? Math.min(m.fouMax, fouUp(goal - ce - m.atk[lv - 1], m.fouMin));
  return adj ? { ceLv, lv, fou } : { lv, fou };
}

// 滑杆用真实芙芙值。朝下移动时往下取档，避免从 1020 向左拨一步又回到 1020。
export function fouInput(m, previous, raw) {
  const v = Math.max(m.fouMin, Math.min(m.fouMax, raw));
  const step = v < 1000 ? 10 : v < 2000 ? 20 : 100;
  return v < previous ? Math.max(m.fouMin, Math.floor(v / step) * step)
    : Math.min(m.fouMax, fouUp(v, m.fouMin));
}

// 门槛由总 ATK 档位指定。拖动分项时保留该项和已有礼装等级，取整溢出不改变原门槛。
export function swapAtkParts(m, x, goal, key, value) {
  const v = key === 'fou' ? fouInput(m, x.fou, value) : value;
  return { ...x, ...allocate(m, goal, { ceLv: x.ceLv, [key]: v }) };
}
