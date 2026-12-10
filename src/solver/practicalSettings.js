// 新实战计算（普通多面本）的设置：参与的从者、己方计算基准、助战范围、御主礼装、停止条件和速度（SPEC 第 10 节 2026-12-10）。
// 只是读写设置和换算，页面和本机计算服务共用。
import { participants, normalizeRules, normalizeConfig } from './servantTiers.js';

/** 这个关卡的候选从者设置。没设过：冠位战和其他关卡三层全选（等于账号里全部从者，和原来不指定候选一样）；普通本默认只用第一层 */
export function questCandidates(s, quest) {
  const saved = s.questCandidates?.[quest?.id];
  if (saved?.mode === 'custom' && Array.isArray(saved.ids)) return { mode: 'custom', ids: [...new Set(saved.ids)] };
  if (saved?.mode === 'tiers' && Array.isArray(saved.tiers)) return { mode: 'tiers', tiers: [0, 1, 2].map((i) => !!saved.tiers[i]) };
  return { mode: 'tiers', tiers: quest?.kind === 'grand' ? [true, true, true] : [true, false, false] };
}

/** 参与计算的从者 id（含账号里没有、手动加的） */
export function questParticipants({ data, account, s, quest }) {
  const c = questCandidates(s, quest);
  return participants({
    servants: data.servants, owned: (id) => !!account?.servants?.[id], tdLvOf: (id) => account?.servants?.[id]?.tdLv,
    rules: s.tierRules, manual: s.tierManual, use: c.tiers, candidates: c.mode === 'custom' ? c.ids : null,
  });
}

// 己方计算基准 = 培养面板（用户 2026-12-10 同意合并）：勾上的项按上限算，账号更高就用账号的，不降级；不勾就按账号。
// 培养面板之外新加的：宝具（tdLv，null = 按账号）、礼装攻击力（0–2400）；冠位按账号（账号里的冠位从者算冠位），逐人可改。
// 逐人调整的值直接用，不和账号比。账号里没有的从者用加入时填的配置。
import { normalizeLimits, DEFAULT_LIMITS } from './training.js';
export const DEFAULT_BENCH_EXTRA = Object.freeze({ tdLv: 5, ceAtk: 2000 });
export function benchExtra(s) {
  const b = { ...DEFAULT_BENCH_EXTRA, ...(s.training?.bench ?? {}) };
  const tdLv = b.tdLv == null ? null : Math.min(5, Math.max(1, Math.round(+b.tdLv) || 1));
  const ceAtk = Math.min(2400, Math.max(0, Math.round(+b.ceAtk) || 0));
  return { tdLv, ceAtk };
}
function limitsOf(s) {
  try { return normalizeLimits(s.training?.limits ?? DEFAULT_LIMITS); } catch { return normalizeLimits(DEFAULT_LIMITS); }
}
const hi = (limit, have) => (limit == null ? have : Number.isFinite(have) ? Math.max(limit, have) : limit);

/**
 * 一位己方从者计算用的练度（引擎的从者格式）。have：账号里的现有值；isGrand：账号里是不是冠位从者。
 * 账号里没有的（have 为 null）用 configs 里的配置。
 */
export function benchBuild({ s, id, have, isGrand = false }) {
  const over = s.benchOverrides?.[id];
  if (!have) return normalizeConfig({ ...s.tierConfigs?.[id], ...over });
  const L = limitsOf(s), X = benchExtra(s);
  const slots = (key, n) => Array.from({ length: n }, (_, i) => hi(L[key]?.[i] ?? null, have[key]?.[i]));
  const out = {
    ...have,
    lv: hi(L.lv, have.lv), tdLv: hi(X.tdLv, have.tdLv), skillLvs: slots('skillLvs', 3), appendLvs: slots('appendLvs', 5),
    // ATK 芙芙最低按 1000 算（用户 2026-12-10：“ATK 芙芙最低是一千，和……技能最低是十一样”）；
    // HP 芙芙不影响结果（每面一回合打完，敌人不出手），不培养，按账号现有（用户 2026-12-10）
    atkFou: Math.max(1000, hi(L.atkFou, have.atkFou) ?? 0), hpFou: have.hpFou,
    cardStrengthens: Array.from({ length: 5 }, (_, i) => hi(L.cardStrengthens, have.cardStrengthens?.[i])),
    grand: isGrand,
  };
  if (over) {
    const c = normalizeConfig({ ...out, ...over });
    Object.assign(out, c, over.limitCount == null ? { limitCount: have.limitCount } : {});
  }
  return out;
}

// 助战范围（用户 2026-12-10）：从“账号已有角色”或“全角色”开始，可以再加、再去掉；也可以“只用我选的”。
// 旧设置只有 ids：有名单就是“只用我选的”，没有就是“全角色”（原来的“不限角色”）。
export function supportRange(roster) {
  const base = roster?.base ?? (roster?.ids?.length ? 'custom' : 'all');
  return { base, ids: roster?.ids ?? [], add: roster?.add ?? [], remove: roster?.remove ?? [] };
}
/** 能借的助战 id。legal：这个关卡能上场的全部从者；owned(id)：账号里有没有 */
export function supportIds(roster, legal, owned) {
  const r = supportRange(roster);
  const ok = new Set(legal.map((x) => x.id));
  let set;
  if (r.base === 'custom') set = new Set(r.ids);
  else {
    set = new Set(legal.filter((x) => r.base === 'all' || owned(x.id)).map((x) => x.id));
    for (const id of r.add) set.add(id);
    for (const id of r.remove) set.delete(id);
  }
  return [...set].filter((id) => ok.has(id));
}

// 御主礼装：自动（按能力分层挑出的关键几件）或自己选；可以只用账号已有的
export function codeChoice(s) {
  const c = s.practicalCodes ?? {};
  return { mode: c.mode === 'custom' ? 'custom' : 'auto', ids: Array.isArray(c.ids) ? c.ids : [], ownedOnly: !!c.ownedOnly };
}

// 停止条件和速度。引擎个数默认“自动”（engines: 'auto'），填了数字就是最多开到这个数。
// keepFreeGB：给电脑留的空闲内存（GB），默认 2，按它增减引擎（见下面 engineLimits）。
export function stopAndSpeed(s) {
  const n = (v, lo, hi, d) => (Number.isFinite(+v) && v !== '' && v != null ? Math.min(hi, Math.max(lo, Math.round(+v))) : d);
  const e = s.practicalEngines, k = +s.keepFreeGB;
  return {
    stopAfter: s.stopAfter == null || s.stopAfter === '' ? null : n(s.stopAfter, 1, 1000, null),
    engines: e == null || e === '' || e === 'auto' ? 'auto' : n(e, 1, MAX_ENGINES, 'auto'), bondThreads: n(s.bondThreads, 1, 16, 6),
    keepFreeGB: s.keepFreeGB != null && s.keepFreeGB !== '' && Number.isFinite(k) ? Math.min(64, Math.max(0.5, Math.round(k * 10) / 10)) : KEEP_FREE_GB,
  };
}

// 引擎个数按“给电脑留多少空闲内存”定（用户 2026-12-10：“我可以在干别的事情的时候，同时干这件事情……我会时不时的开程序，
// 时不时的关程序”“就简单的去把程序做成类似于这个电脑留多少的空闲内存这种方式……根据此来选择你开的引擎数量”，默认 2 GB）。
//   开算时：（空闲内存 − 留的 − 算羁绊的后台线程占的）÷ 每个引擎 700 MB，不超过上限，至少 1 个。
//   上限：引擎“自动”时是 CPU 允许的个数（线程数 − 2 − 后台线程数：一个给主程序，一个留给系统和别的程序），最多 16；
//         填了数字就是这个数。
//   算的过程中（practicalRun 的 watchMemory）：空闲内存少于留的就关掉一个；比留的多出一个引擎（700 MB）就再开一个；
//         一次只增减一个，两次之间至少隔 30 秒。
// 实测（2026-12-10，南瓜本，组队找打法时）：新实战计算的一个引擎 646–714 MB（原来多面搜索的引擎只有 270–310 MB，
// 新流程每个引擎模拟得多）；主进程连 6 个后台线程约 830–870 MB，摊下来一个线程约 130 MB。
export const ENGINE_MB = 700, BOND_MB = 130, KEEP_FREE_GB = 2, MAX_ENGINES = 16;
const MB = 2 ** 20;
/** 留多少空闲内存（字节） */
export const keepBytes = (keepFreeGB = KEEP_FREE_GB) => keepFreeGB * 1024 * MB;
/** 内存还够开几个引擎：已经开着的引擎占的内存不在 free 里 */
export function moreEngines({ free, bondThreads, keepFreeGB = KEEP_FREE_GB }) {
  return Math.max(0, Math.floor(((free - keepBytes(keepFreeGB)) / MB - bondThreads * BOND_MB) / ENGINE_MB));
}
/**
 * 开算时开几个。want：'auto' 或填的个数。返回 { count, max, cpu, mem }：开几个、最多开到几个、CPU 允许几个、内存允许几个
 */
export function engineLimits({ want = 'auto', free, cpus, bondThreads, keepFreeGB = KEEP_FREE_GB }) {
  const cpu = Math.max(1, cpus - 2 - bondThreads);
  const max = want === 'auto' ? Math.min(cpu, MAX_ENGINES) : want;
  const mem = moreEngines({ free, bondThreads, keepFreeGB });
  return { count: Math.max(1, Math.min(max, mem)), max, cpu, mem };
}
/** 空闲内存少于留的：要关掉一个 */
export const memoryShort = (free, keepFreeGB = KEEP_FREE_GB) => free < keepBytes(keepFreeGB);
/** 空闲内存比留的多出一个引擎：可以再开一个 */
export const memoryRoomy = (free, keepFreeGB = KEEP_FREE_GB) => free >= keepBytes(keepFreeGB) + ENGINE_MB * MB;
export { normalizeRules };

/**
 * 原来的计算（纯羁绊、冠位战、单面本）也按“这个关卡的候选从者”算：换成 buildInput 认得的 candidates。
 * 三层全选等于不限制（和原来不指定候选一样）；按关卡分类存的旧名单不再使用（用户 2026-12-10 选“去掉分类名单”）。
 */
export function withQuestCandidates(s, { data, account, quest, questCategory }) {
  if (!quest) return { ...s, candidates: {} };
  const c = questCandidates(s, quest);
  if (c.mode === 'tiers' && c.tiers.every(Boolean)) return { ...s, candidates: {} };
  return { ...s, candidates: { [questCategory(quest)]: questParticipants({ data, account, s, quest }) } };
}
