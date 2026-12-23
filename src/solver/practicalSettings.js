// 新实战计算（普通多面本）的设置：参与的从者、己方计算基准、助战范围、御主礼装、停止条件和速度（SPEC 第 10 节 2026-12-10）。
// 只是读写设置和换算，页面和本机计算服务共用。
import { participants, normalizeRules, normalizeConfig } from './servantTiers.js';
import { isOwnedSvt, svtAllowed, eventChoicesFor } from '../core/input.js';
import { resolveEventBond } from '../core/campaign-bond.js';

/** 开算时发现的面数记在 s.questWaves 里的键：关卡/阶段/敌方版本（和计算页的 fieldKey 一样） */
export const waveKey = (questId, phase, enemyHash) => `${questId}/${phase}/${enemyHash || 'default'}`;
/**
 * 这关这一阶段有几面，不知道就是 null。先看开算时发现的（s.questWaves）；再看编成限制简表（数据里的 quest.r，或页面现场读到的 restr），
 * 那是默认敌方版本的面数，所以选了别的敌方版本就当不知道（用户 2026-12-11 确认的样子）。
 */
export function questWaves({ s, quest, phase, enemyHash = null, restr = null }) {
  if (!quest) return null;
  const found = s?.questWaves?.[waveKey(quest.id, phase, enemyHash)];
  if (Number.isSafeInteger(found) && found > 0) return found;
  if (enemyHash) return null;
  const n = (quest.r?.[phase] ?? restr)?.waves;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
/**
 * 没设过时的默认（SPEC 第 10 节 2026-12-11，用户：“按 SPEC 改，单面本和白纸化地球默认三层全选，但是随时可改”，白纸化地球选“按面数定”）：
 * 冠位战、单面本三层全选（等于账号里全部从者，和原来不指定候选一样）；多面本和还不知道几面的只用第一层（开算发现是单面本再换）。
 * why：'grand' | 'single' | 'multi' | 'unknown'
 */
export function defaultCandidates(quest, waves = null) {
  if (quest?.kind === 'grand') return { tiers: [true, true, true], why: 'grand' };
  if (waves === 1) return { tiers: [true, true, true], why: 'single' };
  return { tiers: [true, false, false], why: waves > 1 ? 'multi' : 'unknown' };
}
/** 这个关卡的候选从者设置，没设过用默认（defaultCandidates）。waves：这关有几面（questWaves），不知道传 null。
 *  新实战计算里只管前排参与作战的从者，后排另按 rearRange（用户 2026-12-11）。 */
export function questCandidates(s, quest, waves = null) {
  const saved = s.questCandidates?.[quest?.id];
  if (saved?.mode === 'custom' && Array.isArray(saved.ids)) return { mode: 'custom', ids: [...new Set(saved.ids)] };
  if (saved?.mode === 'tiers' && Array.isArray(saved.tiers)) return { mode: 'tiers', tiers: [0, 1, 2].map((i) => !!saved.tiers[i]),
    ...(saved.event && { event:true, eventExclude:Array.isArray(saved.eventExclude) ? saved.eventExclude : [] }) };
  return { mode: 'tiers', tiers: defaultCandidates(quest, waves).tiers };
}

// 与羁绊结算共用活动、同期加成、商店解锁和再临条件。只加伤害的从者不在这里。
export function bonusCandidates(data, quest, s) {
  if (!quest) return [];
  const {rates} = resolveEventBond(data, quest, s);
  if (!rates) return [];
  const shop = new Set(eventChoicesFor(data,quest,s)[data.wars?.[quest.w]?.ev]);
  return data.servants.filter(sv => {
    const r = rates[sv.id];
    if (!r) return false;
    if (r.party > 0 || (!r.limits && r.self > 0) || (r.shop > 0 && shop.has(sv.id))) return true;
    const parts = r.limits ? [r] : r.additional ?? [];
    const fixed = s.cells?.find(c => c?.kind === 'own' && c.id === sv.id)?.form ?? s.forms?.[sv.id];
    const look = s.battleForms?.['o'+sv.id];
    return parts.some(p=>p.self>0 && (look == null || p.limits?.includes(look)) &&
      (fixed==null || sv.forms?.[fixed]?.appearances?.some(a=>p.limits?.includes(a.lc))));
  }).map(sv => sv.id);
}

/** 参与计算的从者 id（含账号里没有、手动加的） */
export function questParticipants({ data, account, s, quest, waves = null }) {
  const c = questCandidates(s, quest, waves);
  const ids = participants({
    servants: data.servants, owned: (id) => !!account?.servants?.[id], tdLvOf: (id) => account?.servants?.[id]?.tdLv,
    rules: s.tierRules, manual: s.tierManual, use: c.tiers, candidates: c.mode === 'custom' ? c.ids : null,
  });
  if (!c.event) return ids;
  const omit = new Set(c.eventExclude);
  return [...new Set([...ids, ...bonusCandidates(data,quest,s).filter(id=>!omit.has(id))])];
}

// 己方计算基准 = 培养面板（用户 2026-12-10 同意合并）：勾上的项按上限算，账号更高就用账号的，不降级；不勾就按账号。
// 培养面板之外新加的：宝具（tdLv，null = 按账号）、礼装攻击力（0–2400）；冠位按账号（账号里的冠位从者算冠位），逐人可改。
// 逐人数值覆盖全局目标，但已持有的各项培养以账号为下限。账号里没有的从者用加入时填的配置。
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

// 单面本和冠位战使用本轮独立的从者配置，只调整明确加入的未持有者及用户逐人指定的配置。
// 保留实际账号和助战，锁住逐人填写的项目，防止统一培养再次覆盖。
export function candidateBattleAccount({data,account,s,quest}) {
  const people=questParticipants({data,account,s,quest,waves:1});
  const ids=new Set(people.filter(id=>!account.servants?.[id]||s.benchOverrides?.[id]));
  if(!ids.size)return account;
  const servants={...account.servants}, locks={...account.training?.locks}, simulated=[];
  for(const sv of data.servants){
    const id=sv.id;
    if(!ids.has(id))continue;
    const have=account.servants[id];
    const b=benchBuild({s,sv,id,have,isGrand:account.grands?.some(g=>g.svtId===id)});
    servants[id]={svtId:id,hpFou:0,commandCodes:Array(5).fill(null),...have,...b};
    locks[id]=[...new Set([...(locks[id]??[]),'lv','atkFou','skillLvs','appendLvs','cardStrengthens'])];
    simulated.push(id);
  }
  return {...account,servants,training:{...account.training,locks},simulated};
}

// 游戏数据的自然等级优先。老数据包没有该字段，按原有星级表兼容。
export const naturalLevels = Object.freeze([65,60,65,70,80,90]);
export function naturalLevel(sv) {
  return +sv?.lvMax > 0 ? Math.min(120,Math.round(sv.lvMax)) : naturalLevels[sv?.r] ?? 90;
}
const capped = (v, max, d) => v != null && v!=='' && Number.isFinite(+v) ? Math.min(max, Math.max(1, Math.round(+v))) : d;
export function benchTargets(s, sv, limits=limitsOf(s)) {
  const t = s.training ?? {}, r = sv?.r;
  const lv = t.levelMode==='natural' ? naturalLevel(sv) : t.levelMode==='rarity'
    ? capped(t.levelByRarity?.[r],120,naturalLevel(sv)) : limits.lv;
  const tdLv = t.npMode==='rarity' ? capped(t.npByRarity?.[r],5,5) : benchExtra(s).tdLv;
  return {lv,tdLv};
}
// 未持有从者没有账号下限。没勾选的项目使用这里的显示值，确认为“跟随”时不落死数值。
export function candidateDefault(s,sv) {
  const l=limitsOf(s), {lv,tdLv}=benchTargets(s,sv,l);
  return normalizeConfig({lv:lv??naturalLevel(sv),tdLv:tdLv??5,limitCount:4,
    skillLvs:Array.from({length:3},(_,i)=>l.skillLvs?.[i]??10),
    appendLvs:Array.from({length:5},(_,i)=>l.appendLvs?.[i]??0),
    atkFou:l.atkFou??1000,cardStrengthens:[l.cardStrengthens??0]});
}

/**
 * 一位己方从者计算用的练度（引擎的从者格式）。have：账号里的现有值；isGrand：账号里是不是冠位从者。
 * 账号里没有的（have 为 null）用 configs 里的配置。
 */
export function benchBuild({ s, id, sv, have, isGrand = false }) {
  const over = s.benchOverrides?.[id];
  if (!have) return normalizeConfig({ ...candidateDefault(s,sv), ...s.tierConfigs?.[id], ...over });
  const L = limitsOf(s), X = benchTargets(s,sv,L);
  const slots = (key, n) => Array.from({ length: n }, (_, i) => hi(L[key]?.[i] ?? null, have[key]?.[i]));
  const out = {
    ...have,
    lv: hi(X.lv, have.lv), tdLv: hi(X.tdLv, have.tdLv), skillLvs: slots('skillLvs', 3), appendLvs: slots('appendLvs', 5),
    // ATK 芙芙最低按 1000 算（用户 2026-12-10：“ATK 芙芙最低是一千，和……技能最低是十一样”）；
    // HP 芙芙不影响结果（每面一回合打完，敌人不出手），不培养，按账号现有（用户 2026-12-10）
    atkFou: Math.max(1000, hi(L.atkFou, have.atkFou) ?? 0), hpFou: have.hpFou,
    cardStrengthens: Array.from({ length: 5 }, (_, i) => hi(L.cardStrengthens, have.cardStrengthens?.[i])),
    grand: isGrand,
  };
  if (over) {
    const c = normalizeConfig({ ...out, ...over });
    for (const key of ['lv','tdLv','limitCount','atkFou']) c[key]=hi(c[key],have[key]);
    for (const key of ['skillLvs','appendLvs','cardStrengthens']) {
      c[key]=c[key].map((value,i)=>hi(value,have[key]?.[i]));
    }
    Object.assign(out,c,over.limitCount==null?{limitCount:have.limitCount}:{});
    out.atkFou=Math.max(1000,out.atkFou);
  }
  return out;
}

// 助战范围（用户 2026-12-10）：从“账号已有角色”或“全角色”开始，可以再加、再去掉；也可以“只用我选的”。
// 旧设置只有 ids：有名单就是“只用我选的”，没有就是“全角色”（原来的“不限角色”）。
export function supportRange(roster) {
  const base = roster?.base ?? (roster?.ids?.length ? 'custom' : 'all');
  return { base, ids: roster?.ids ?? [], add: roster?.add ?? [], remove: roster?.remove ?? [] };
}
// 后排（只拿羁绊、不参与作战）的从者范围（用户 2026-12-11：“后排的从者……应该……考虑的是这个整个账户所有从者的范围。或者说是……全从者的范围”，
//   “可以让我自己选……账号里所有的从者是一种……全从者也是一种……我也能自己改”）。和“可借助战”一样：从“账号已有角色”（默认）或
//   “全角色”开始，可以再加、再去掉；也可以“只用我选的”。普通本共用一份（s.rearRange）。
//   后排不作战，练度不影响结果；礼装照旧由羁绊计算从账号的礼装里分配。“只算羁绊”六格都按这个范围（用户 2026-12-11）。
export function rearRange(s) {
  const r = s?.rearRange ?? {};
  return { base: ['own', 'all', 'custom'].includes(r.base) ? r.base : 'own', ids: r.ids ?? [], add: r.add ?? [], remove: r.remove ?? [] };
}
/** 后排能放的从者（这个关卡能上场的）。owned(id)：账号里有没有。返回 { ids, unowned（其中账号没有的）, whole（就是账号全部，不用限制） } */
export function rearPool({ s, data, quest, restr = null, owned }) {
  const r = rearRange(s);
  const legal = data.servants.filter((x) => !quest || svtAllowed(quest, x, restr));
  const ids = supportIds(r, legal, owned);
  return { range: r, ids, unowned: ids.filter((id) => !owned(id)), whole: r.base === 'own' && !r.add.length && !r.remove.length };
}
/**
 * 羁绊计算用的设置（新实战计算的羁绊、后排可换成、礼装下限、只算羁绊）：候选只放后排的范围（前排参与作战的三人由组队决定，
 * 锁在格子里，不受候选限制）；范围里账号没有的当作有（ownedSvt，羁绊计算的 searchSettings 另认 rearOwned）。
 * s：存后排范围的页面设置（默认就是 settings）。
 */
export function withRearRange(settings, { s = settings, data, quest, restr = null, questCategory }) {
  if (!quest) return { ...settings, candidates: {}, rearOwned: [] };
  const owned = (id) => isOwnedSvt(settings, id);
  const p = rearPool({ s, data, quest, restr, owned });
  return { ...settings, candidates: p.whole ? {} : { [questCategory(quest)]: p.ids },
    ownedSvt: { ...settings.ownedSvt, ...Object.fromEntries(p.unowned.map((id) => [id, true])) }, rearOwned: p.unowned };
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

// 御主礼装：自动（按能力分层挑出的关键几件）或从游戏图鉴自选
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
 * 原来的计算（冠位战、单面本）也按“这个关卡的候选从者”算：换成 buildInput 认得的 candidates（六格都受限制）。
 * 只算羁绊和新实战计算的羁绊改用后排范围（withRearRange，用户 2026-12-11）。
 * 三层全选等于不限制（和原来不指定候选一样）；按关卡分类存的旧名单不再使用（用户 2026-12-10 选“去掉分类名单”）。
 */
export function withQuestCandidates(s, { data, account, quest, questCategory, waves = null }) {
  if (!quest) return { ...s, candidates: {} };
  const c = questCandidates(s, quest, waves);
  if (c.mode === 'tiers' && !c.event && c.tiers.every(Boolean)) return { ...s, candidates: {} };
  return { ...s, candidates: { [questCategory(quest)]: questParticipants({ data, account, s, quest, waves }) } };
}
