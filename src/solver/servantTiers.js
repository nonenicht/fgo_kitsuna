// 从者分层（SPEC 第 10 节 2026-12-10，用户指定）。
// 默认三层：第一层＝五星宝具 3 以上，加纯辅助名单（不论宝具几）；第二层＝五星宝具 1–2；第三层＝其余（账号里有的）。
// 规则可以改（每层选星级和宝具范围，纯辅助名单可增删），也可以把某位从者手动放进某一层。
// 手动放的记在 manual 里，账号重新导入时不动；规则分的按账号里实际的宝具等级重新算。
// 账号里没有的从者只有手动加进来才在某一层，加的时候要填它的配置（configs），配置随时可改。
// 移出：手动放的取消手动——账号里有的回到规则分的那一层，账号里没有的不在任何一层（配置一并删掉）。
// 某类关卡指定了“候选从者”时，只用那些从者，分层不起作用（用户 2026-12-10）。
import { PURE_SUPPORTS } from './pureSupports.js';

export const TIER_NAMES = Object.freeze(['第一层', '第二层', '第三层']);
export const DEFAULT_TIER_RULES = Object.freeze({
  tiers: Object.freeze([
    Object.freeze({ rarities: Object.freeze([5]), np: Object.freeze([3, 5]) }),
    Object.freeze({ rarities: Object.freeze([5]), np: Object.freeze([1, 2]) }),
  ]),
  pure: Object.freeze([...PURE_SUPPORTS]),
});
// 账号里没有的从者，加入时默认填满配（用户 2026-12-10：默认满配，可改）
export const FULL_CONFIG = Object.freeze({
  lv: 120, tdLv: 5, limitCount: 4, skillLvs: Object.freeze([10, 10, 10]), appendLvs: Object.freeze([10, 10, 10, 10, 10]),
  atkFou: 2000, cardStrengthens: Object.freeze([500, 500, 500, 500, 500]), grand: false,
});

const clampNp = (v) => Math.min(5, Math.max(1, Math.round(+v) || 1));
/** 设置里存的规则补齐成完整的规则；坏的部分用默认 */
export function normalizeRules(r) {
  const tiers = [0, 1].map((i) => {
    const t = r?.tiers?.[i], d = DEFAULT_TIER_RULES.tiers[i];
    const rarities = Array.isArray(t?.rarities) ? [...new Set(t.rarities.map(Number).filter((x) => x >= 0 && x <= 5))] : [...d.rarities];
    let [lo, hi] = Array.isArray(t?.np) ? t.np.map(clampNp) : d.np;
    if (lo > hi) [lo, hi] = [hi, lo];
    return { rarities, np: [lo, hi] };
  });
  const pure = Array.isArray(r?.pure) ? [...new Set(r.pure.map(Number).filter(Number.isInteger))] : [...DEFAULT_TIER_RULES.pure];
  return { tiers, pure };
}

/** 按规则这位从者在第几层（0、1、2）。tdLv：账号里实际的宝具等级 */
export function ruleTier(sv, tdLv, rules) {
  const R = normalizeRules(rules);
  if (R.pure.includes(sv.id)) return 0;
  for (let i = 0; i < R.tiers.length; i++) {
    const t = R.tiers[i], np = tdLv ?? 1;
    if (t.rarities.includes(sv.r) && np >= t.np[0] && np <= t.np[1]) return i;
  }
  return 2;
}

/**
 * 这位从者在第几层；不在任何一层是 null。
 * owned：账号里有没有；tdLv：账号里的宝具等级；manual：{ id: { tier } }
 */
export function tierOf({ sv, owned, tdLv, rules, manual }) {
  const m = manual?.[sv.id];
  if (m && Number.isInteger(m.tier) && m.tier >= 0 && m.tier <= 2) return m.tier;
  if (!owned) return null;
  return ruleTier(sv, tdLv, rules);
}

/** 每一层有谁：[[第一层], [第二层], [第三层]]，每项 { id, manual, owned } */
export function tierLists({ servants, owned, tdLvOf, rules, manual }) {
  const out = [[], [], []];
  for (const sv of servants) {
    const has = owned(sv.id), t = tierOf({ sv, owned: has, tdLv: tdLvOf(sv.id), rules, manual });
    if (t == null) continue;
    out[t].push({ id: sv.id, manual: !!manual?.[sv.id], owned: has });
  }
  return out;
}

/** 手动放进某一层。账号里没有的要带配置 */
export function placeManual({ manual, configs }, id, tier, config = null) {
  const m = { ...manual, [id]: { tier } };
  const c = { ...configs };
  if (config) c[id] = normalizeConfig(config);
  return { manual: m, configs: c };
}

/** 移出（取消手动）。账号里没有的连配置一起删 */
export function removeManual({ manual, configs }, id, owned) {
  const m = { ...manual };
  delete m[id];
  const c = { ...configs };
  if (!owned) delete c[id];
  return { manual: m, configs: c };
}

const int = (v, lo, hi, d) => { const n = Math.round(+v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const list = (v, n, lo, hi, d) => {
  const a = Array.isArray(v) ? v : String(v ?? '').split(/[\/,，\s]+/).filter(Boolean);
  return Array.from({ length: n }, (_, i) => int(a[i] ?? a[a.length - 1], lo, hi, d[i]));
};
/** 账号里没有的从者的配置补齐、限在合法范围里 */
export function normalizeConfig(c) {
  const d = FULL_CONFIG;
  return {
    lv: int(c?.lv, 1, 120, d.lv), tdLv: int(c?.tdLv, 1, 5, d.tdLv), limitCount: int(c?.limitCount, 0, 4, d.limitCount),
    skillLvs: list(c?.skillLvs, 3, 1, 10, d.skillLvs), appendLvs: list(c?.appendLvs, 5, 0, 10, d.appendLvs),
    atkFou: int(c?.atkFou, 0, 3000, d.atkFou), cardStrengthens: list(c?.cardStrengthens, 5, 0, 500, d.cardStrengthens),
    grand: !!c?.grand, // 冠位从者：引擎按冠位身份加基础加成（+1000 ATK）
  };
}

/**
 * 参与计算的从者。candidates：这类关卡指定的候选从者（null 表示没指定）；指定了就只用它们，分层不起作用。
 * 没指定就是勾选的层（use：[true, false, false] 这样）的并集。
 */
export function participants({ servants, owned, tdLvOf, rules, manual, use, candidates }) {
  if (Array.isArray(candidates)) return [...new Set(candidates)];
  const lists = tierLists({ servants, owned, tdLvOf, rules, manual });
  return lists.flatMap((l, i) => (use?.[i] ? l.map((x) => x.id) : []));
}
