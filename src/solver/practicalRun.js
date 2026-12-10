// 新实战计算（普通多面本）的一次运行：试伤 → 实测 → 读本 → 组队算账 → 引擎找打法 → 换实际礼装照搬 → 羁绊榜。
// APP 的本机计算服务和实验脚本（tools/learning/from-scratch.mjs）共用这一份（SPEC 第 10 节 2026-12-10）。
// 参数都来自页面上的设置：候选从者（按关卡）、分层、培养 / 计算基准、可借助战（范围、位置、练度）、御主礼装、打法方案、停止条件和速度。
import { Worker } from 'node:worker_threads';
import { engineServant } from '../account/toplogin.js';
import { readQuest } from './questRead.js';
import { settleBranches } from './margins.js';
import { race } from './practicalRace.js';
import { bondRace, SUPPORT_BASE, realOf } from './verifiedBond.js';
import { ceAtkTable } from './ceFloors.js';
import { mysticCodeOptions } from './mystic.js';
import { keyCodes } from './planVerify.js';
import { supportServant } from './tiers.js';
import { parseBuild } from '../ui/support-options.js';
import { svtAllowed } from '../core/input.js';
import { tierLists, normalizeRules, normalizeConfig } from './servantTiers.js';
import { benchBuild, benchExtra, codeChoice, questCandidates, questParticipants, supportIds as supportIdsOf, supportRange, stopAndSpeed, memoryShort, memoryRoomy, engineLimits, moreEngines, KEEP_FREE_GB } from './practicalSettings.js';

export const PLAN_OPTION = { anyNp: '随便宝具', anyAoe: '随便光炮', strongNp: '高伤宝具', npPlusCards: '宝具加补刀', cardsNatural: '三张全暴击',
  cardsLocked: '锁卡暴击', stPlusAoe: '单体打大怪', aoePlusFinish: '高伤光炮加补刀', strongAoe: '高伤光炮', doubleNp: '两发合打' };
const ALSO = { clear: '＋光炮清小怪', finish: '＋宝具补刀' };
/** 一套方案的名字和用来记住“勾掉了”的键 */
export const planLabel = (p) => p.picks.map((k, w) => (PLAN_OPTION[k] ?? k) + (p.also?.[w] ? ALSO[p.also[w]] ?? '' : '')).join(' / ');
export const planKey = (p) => p.picks.join('/') + '|' + (p.also ?? []).map((x) => x ?? '').join('/');

/** 找打法用的礼装：攻击力最接近（不低于）want 的羁绊礼装和等级（羁绊礼装在战斗里只有攻击力起作用）。want 为 0 不带 */
export function ceForAtk(data, atk, want) {
  if (!(want > 0)) return { ce: undefined, atk: 0 };
  let best = null;
  for (const c of data.ces) {
    if (!c.bond) continue;
    for (const lv of [100, 90, 80, 70, 60, 50, 40, 30, 20, 1]) {
      const a = atk(c.id, lv);
      if (a == null || a < want) continue;
      if (!best || a - want < best.atk - want || (a === best.atk && c.id < best.id)) best = { id: c.id, lv, atk: a };
    }
  }
  if (!best) { // 没有那么高的：用最高的
    for (const c of data.ces) if (c.bond) { const a = atk(c.id, 100); if (a != null && (!best || a > best.atk)) best = { id: c.id, lv: 100, atk: a }; }
  }
  return best ? { ce: { id: best.id, lv: best.lv, limitBreak: true }, atk: best.atk } : { ce: undefined, atk: 0 };
}

// 暴击主力那一档（只为取普通卡样本）：和实验一样
const critOf = (b) => ({ ...b, lv: 100, tdLv: Math.min(b.tdLv ?? 2, 2), appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000, cardStrengthens: [0, 0, 0, 0, 0] });

/** 跑一次。返回 { report, stats, plans, timing }。engines：[{ ask(req) }]，几个就同时用几个 */
export async function runPractical(o) {
  const { data, account, s, quest, restr = null, engines, dataDir, options = { probability: 80 }, signal = null,
    worker = {}, log = () => {}, onProgress = () => {}, onWin = () => {}, onRoute = () => {}, onStage = () => {} } = o;
  const t0 = performance.now(), elapsed = () => (performance.now() - t0) / 1000;
  const svt = new Map(data.servants.map((x) => [x.id, x]));
  const q = data.quests.find((x) => x.id === quest.id) ?? { id: quest.id };
  const legal = (id) => svtAllowed(q, svt.get(id), restr);
  const owned = (id) => !!account.servants?.[id];
  const speed = stopAndSpeed(s), stopAfter = o.stopAfter ?? speed.stopAfter ?? 0;
  const boardSize = o.boardSize ?? (Number.isSafeInteger(s.battleTopN) ? s.battleTopN : s.topN ?? 5);
  const opts = { ...options, coverage: 100 };

  // 参与的从者（这个关卡的候选从者）和先后（分层）
  // o.waves：页面开算前知道的面数（questWaves），定候选从者的默认用
  const ids = questParticipants({ data, account, s, quest: q, waves: o.waves ?? null }).filter((id) => svt.has(id) && legal(id));
  const tooFew = () => Error('参与的从者不到 3 位，请在“参与的从者 · 候选从者”里多选几位');
  // 不知道几面、这关又没设过：默认的第一层人不够时先读面数，发现是单面本就退回原来的搜索（单面本默认三层全选）
  const unsure = o.waves == null && !s.questCandidates?.[q.id];
  // 人够不够要等助战名单出来再数（见下面 enough）
  const lists = tierLists({ servants: data.servants, owned, tdLvOf: (id) => account.servants?.[id]?.tdLv, rules: normalizeRules(s.tierRules), manual: s.tierManual });
  const layer = new Map(lists.flatMap((l, i) => l.map((x) => [x.id, i])));
  // 自己指定名单时按名单，不再按层分先后；按层时按层
  const custom = questCandidates(s, q, o.waves ?? null).mode === 'custom';
  const tierOf = (id) => (id >= SUPPORT_BASE ? 0 : custom ? 0 : layer.get(id) ?? 2);

  // 己方练度：培养 / 计算基准（取高的）、逐人调整、账号里没有的用配置；找打法时礼装按设的攻击力
  const atk = ceAtkTable(dataDir);
  const X = benchExtra(s), bench = ceForAtk(data, atk, X.ceAtk);
  const grands = new Set((account.grands ?? []).map((g) => g.svtId));
  function ownBuild(id) {
    if (owned(id)) {
      const have = engineServant(account, id, data, { activeGrandIds: [] });
      return benchBuild({ s, id, have, isGrand: grands.has(id) });
    }
    const c = benchBuild({ s, id, have: null });
    const fake = { ...account, servants: { ...account.servants, [id]: { ...c, hpFou: 0, commandCodes: [null, null, null, null, null] } } };
    return { ...engineServant(fake, id, data, { activeGrandIds: [] }), grand: !!c.grand };
  }
  const own = new Map(ids.map((id) => [id, ownBuild(id)]));

  // 可借助战：范围、位置、练度（页面上“助战”那一组）
  const roster = s.borrowRosters?.ordinary ?? (s.borrowRosters ? {} : { ids: s.battleSupports, row: s.battleRow });
  // 编队里锁了助战格时，助战位置以锁的格子为准（和页面 joint.jsx 一样；“可借助战”里存的位置可能是旧值，2026-12-11 修）
  const fixedAt = (s.cells ?? []).findIndex((c) => c?.kind === 'support');
  const row = fixedAt >= 0 ? (fixedAt < 3 ? 'front' : 'back') : roster.row ?? '';
  const scope = row === 'front' ? 'front' : row === 'back' ? 'back' : 'global';
  const profile = s.borrowProfiles?.ordinary ?? {};
  const range = supportRange(roster);
  const restricted = range.base !== 'all' || range.add.length > 0 || range.remove.length > 0;
  const borrowable = restricted ? supportIdsOf(roster, data.servants.filter((x) => legal(x.id)), owned) : data.servants.filter((x) => legal(x.id)).map((x) => x.id);
  function supportBuild(id) {
    const d = parseBuild(profile.defaults ?? {}, false), v = parseBuild(profile.overrides?.[id] ?? {}, false);
    const b = { ...supportServant(svt.get(id)), ...d, ...v };
    const ceLv = (v.ceLevels ?? d.ceLevels)?.[0] ?? 100, ceMlb = (v.ceMlb ?? d.ceMlb)?.[0] ?? true;
    delete b.ceLevels; delete b.ceMlb;
    return { ...b, support: true, ce: 'auto', ceLv, ceMlb };
  }
  const inPool = new Set(ids);
  const supports = {};
  if (scope !== 'back') for (const id of borrowable) {
    if (!svt.has(id)) continue;
    supports[inPool.has(id) ? id : SUPPORT_BASE + id] = supportBuild(id);
  }
  const entities = Object.keys(supports).map(Number).filter((k) => k >= SUPPORT_BASE);
  // 能不能组成一队（和下面 allowTrio 的规则一致）：己方 3 位，或己方 2 位加 1 位单独编号的助战（每组最多一位助战）；
  // 助战限前排时，三人里要有能借的（单独编号的，或本身在候选里、也能借的）。
  // 例：己方只选哈桑、领主，助战只借奥伯龙放前排，也能组成一队（2026-12-11 修：以前在助战名单出来前就按己方不到 3 位报错）
  const pairWithSupport = ids.length >= 2 && entities.length > 0;
  const enough = scope === 'front' ? pairWithSupport || (ids.length >= 3 && ids.some((id) => supports[id])) : ids.length >= 3 || pairWithSupport;
  const lacking = () => (scope === 'front' && !Object.keys(supports).length
    ? Error('助战位置是“前排”，但没有能借的助战，请在“助战 · 可借助战”里选几位') : tooFew());
  if (!enough && !unsure) throw lacking();
  // 找打法时用的从者：自己的按基准，单独编号的助战按助战练度；都带按攻击力挑的那张礼装
  const searchBuild = (id, crit = false) => {
    if (id >= SUPPORT_BASE) { const { ce, ceLv, ceMlb, ...b } = supports[id]; return { ...b, ...(bench.ce && { ce: bench.ce }) }; }
    const b = own.get(id);
    return { ...(crit ? critOf(b) : b), ...(bench.ce && { ce: bench.ce }) };
  };

  // 御主礼装：自动挑关键几件（按能力分层，planVerify.js 的 keyCodes），或只用勾选的；可以只用账号已有的（按账号的等级）
  const choice = codeChoice(s);
  const accountLevels = Object.fromEntries(Object.entries(account.mysticCodes ?? {}).map(([id, lv]) => [id, lv]));
  let codes;
  if (choice.mode === 'custom') {
    const want = Object.fromEntries(choice.ids.filter((id) => !choice.ownedOnly || accountLevels[id]).map((id) => [id, choice.ownedOnly ? accountLevels[id] : 10]));
    codes = mysticCodeOptions(dataDir, want).all;
  } else {
    const all = choice.ownedOnly ? accountLevels : new Proxy({}, { get: () => 10 }); // 全部御主礼装都按 10 级
    codes = keyCodes(mysticCodeOptions(dataDir, all).kept);
  }

  const stamps = [];
  const mark = (label) => { stamps.push([label, elapsed()]); onStage(label, elapsed()); };
  async function each(jobs, run) {
    let next = 0;
    await Promise.all(engines.map(async (e) => { while (next < jobs.length && !signal?.aborted && !e.retired) { const j = jobs[next++]; await run(e, j); } }));
  }

  // 算的过程中按“给电脑留的空闲内存”增减引擎（watchMemory）。memory：{ free() → 空闲字节数, keepFreeGB, max, grow, everyMs, settleMs }，
  // 不给就不看。grow()：调用方再开一个引擎，返回给这里用的 { ask, retire }。
  const startCount = engines.length, changes = { closed: 0, added: 0 };
  const hooks = {};
  const keep = o.memory?.keepFreeGB ?? KEEP_FREE_GB;
  const gb = (x) => (x / 2 ** 30).toFixed(1);
  const say = (n, m) => (o.onEngines ? o.onEngines(n, m) : log(m));
  const watch = o.memory?.free ? watchMemory({ engines, free: o.memory.free, keepFreeGB: keep, max: o.memory.max ?? engines.length,
    grow: o.memory.grow, everyMs: o.memory.everyMs, settleMs: o.memory.settleMs, onAdded: (e) => hooks.add?.(e),
    onChange: (step, n, free) => {
      if (step < 0) { changes.closed++; say(n, `空闲内存 ${gb(free)} GB，少于留的 ${keep} GB，关掉 1 个引擎，还剩 ${n} 个`); }
      else { changes.added++; say(n, `空闲内存 ${gb(free)} GB，比留的 ${keep} GB 多出一个引擎，加开 1 个，现在 ${n} 个`); }
    } }) : null;
  try {
    return await body();
  } finally { watch?.stop(); }

  async function body() {

  // ① 单人试伤（己方两档；单独编号的助战一档）
  const probes = {}; let waves = null, failed = 0;
  const probeIds = [...ids, ...entities];
  if (!enough) {
    // 组不成队（走到这里一定是面数不知道、这关又没设过；例：第一层一个能上场的都没有、助战又限后排）。
    // 不试伤，只读一下关卡有几面（引擎的 rearCatalog 不用队伍）：单面本就退回原来的搜索（单面本默认三层全选）；
    // 多面本或读不出来才报人不够。点了停止就不读（2026-12-11 修）
    if (!signal?.aborted) {
      const e = engines.find((x) => !x.retired) ?? engines[0];
      const r = await e.ask({ mode: 'rearCatalog', quest });
      if (r?.ok && r.questMechanics?.waves === 1) return { singleWave: true };
    }
    throw lacking();
  }
  await each(probeIds, async (e, id) => {
    const a = await e.ask({ mode: 'probe', quest, team: [searchBuild(id)], mysticCode: null, options: opts });
    if (!a.ok) { failed++; return; }
    const b = id >= SUPPORT_BASE ? a : await e.ask({ mode: 'probe', quest, team: [searchBuild(id, true)], mysticCode: null, options: opts });
    waves ??= a.waves;
    probes[id] = { profile: { ...a.profile, faces: b.ok ? b.profile.faces : a.profile.faces } };
  });
  if (!waves) throw Error('试伤没有成功，请检查关卡和引擎');
  if (waves.length < 2) return { singleWave: true };
  mark(`单人试伤 ${probeIds.length} 位`);

  // ② “出手者 + 辅助”实测
  const rarity = (id) => svt.get(realOf(id))?.r ?? 5;
  const rosterP = Object.entries(probes).map(([id, x]) => ({ ...settleBranches(x.profile), id: +id, rarity: rarity(+id), tdLv: searchBuild(+id).tdLv ?? 5 }));
  const first = readQuest({ waves, roster: rosterP });
  const attackers = [...new Set(first.key.flatMap((w) => first.waves[w].attackers.filter((a) => a.cls < 5).slice(0, 8).map((a) => a.id)))];
  const helpScore = (x) => Math.max(...first.key.map((w) => x.buff[w].all));
  const helpers = first.sheet.slice().sort((a, b) => helpScore(b) - helpScore(a)).slice(0, 24).map((x) => x.id);
  const pairList = attackers.flatMap((a) => helpers.filter((h) => h !== a).map((h) => [a, h]));
  const pairs = {};
  await each(pairList, async (e, [a, h]) => {
    const r = await e.ask({ mode: 'probePair', quest, team: [searchBuild(a), searchBuild(h)], mysticCode: null, options: opts });
    if (r.ok && !r.probeErrors) pairs[a + '/' + h] = { damage: r.pair.damage };
  });
  mark(`实测 ${pairList.length} 对`);

  // ③ 读本，打法方案（用户勾掉的不试）
  const reading = readQuest({ waves, roster: rosterP, pairs });
  const off = new Set(s.practicalPlansOff?.[quest.id] ?? []);
  const plans = reading.plans.map((p) => ({ key: planKey(p), label: planLabel(p), on: !off.has(planKey(p)) }));
  mark(`读本 ${plans.length} 套方案`);

  // 羁绊上限的后台线程；有可借助战时先算“助战前排”的表
  // front：参与的从者，“助战前排”的表要能把他们放进前排（verifiedBond.js 的 singleUpper）
  const pool = bondPool({ n: speed.bondThreads, worker: { ...worker, quest, settings: o.bondSettings, scope, supports, front: ids }, log });
  try {
    if (Object.keys(supports).length) {
      const table = {};
      await Promise.all(ids.map(async (id) => { table[id] = await pool.single(id); }));
      pool.table(table);
      mark(`助战前排的上限表 ${ids.length} 位`);
    }
    const bond = bondRace({ data, account, quest, options: opts, settings: o.bondSettings, scope, boardSize, supports, upperAsync: pool.upper,
      backgroundWidth: pool.n + 2, build: (id) => searchBuild(id), atk, warn: log,
      // onBoard(report)：每出一个结果把当前的羁绊榜和备选榜交出去（页面用原来的结果区显示，SPEC 第 10 节 2026-12-10）
      onWin: (...a) => { onWin(...a); o.onBoard?.(bond.report()); } });
    const out = await race({ reading, roster: rosterP, pairs, codes, rules: {
      tierOf, maxTier: Infinity, planAllowed: (i) => plans[i]?.on !== false,
      // 单独编号的助战每队最多一位；助战限定前排时，三人里要有能借的
      allowTrio: (t) => { const n = t.filter((id) => id >= SUPPORT_BASE).length; if (n > 1) return false;
        return scope !== 'front' || n === 1 || t.some((id) => supports[id]); },
    }, engines, quest, options: opts, build: (id) => searchBuild(id), bond, warn: log, signal,
      seconds: { valueOf: () => Math.max(0, (o.seconds ?? 3600) - elapsed()) }, retryBounds: false, stopAfter, progressSeconds: o.progressSeconds ?? 60, hooks,
      onProgress: (x) => onProgress({ ...x, uppers: pool.count(), seconds: elapsed(), engines: engines.filter((e) => !e.retired).length, free: o.memory?.free?.() }), onRoute, onReady: () => mark('组队算账完毕') });
    // slow：每个试过的三人组用了多少引擎时间（[秒, 三人, 安排数, 找到打法]），排查慢在哪类组上用
    return { report: bond.report(), stats: { ...out.stats, pruned: bond.stats.skipped, uppers: pool.count() }, slow: out.slow, plans, timing: stamps, seconds: elapsed(),
      bench: { ce: bench.ce, atk: bench.atk }, codes: codes.map((c) => c.id), supports: Object.keys(supports).map((k) => realOf(+k)),
      engines: engines.filter((e) => !e.retired).length, enginesAtStart: startCount, engineChanges: changes, engineNote: o.engineNote ?? null };
  } finally { pool.close(); }
  }
}

/**
 * 算的过程中每 everyMs（默认 5 秒）看一次空闲内存，按“给电脑留的空闲内存”增减引擎（用户 2026-12-10）：
 *   少于留的：关掉一个（标 retired，组队找打法的循环看到就不再接活；retire() 等它手上那一步做完再关），至少留 1 个；
 *   比留的多出一个引擎（700 MB）：再开一个（grow()），最多到 max 个；
 *   一次只增减一个，上一次做完（关掉的退出了、新开的载入了）以后至少隔 settleMs（默认 30 秒）才做下一次。
 * engines：[{ retire() → 退出时兑现的 Promise }]，新开的会 push 进来并交给 onAdded。返回 { stop, tick }；tick 给测试直接调用。
 */
export function watchMemory({ engines, free, keepFreeGB = KEEP_FREE_GB, max = Infinity, grow = null, everyMs = 5000, settleMs = 30000,
  now = () => Date.now(), onAdded = () => {}, onChange = () => {} }) {
  let busy = null, last = now();
  const done = () => { busy = null; last = now(); };
  const tick = () => {
    if (busy || now() - last < settleMs) return;
    const live = engines.filter((e) => !e.retired);
    const f = free();
    if (memoryShort(f, keepFreeGB)) {
      if (live.length <= 1) return;
      const e = live.at(-1);
      e.retired = true;
      busy = Promise.resolve(e.retire?.()).catch(() => {}).finally(done);
      onChange(-1, live.length - 1, f);
    } else if (grow && live.length < max && memoryRoomy(f, keepFreeGB)) {
      busy = Promise.resolve(grow()).then((e) => {
        if (!e) return;
        engines.push(e);
        onAdded(e);
        onChange(1, engines.filter((x) => !x.retired).length, f);
      }).catch(() => {}).finally(done);
    }
  };
  const timer = setInterval(tick, everyMs);
  timer.unref?.();
  return { stop: () => clearInterval(timer), tick, busy: () => busy };
}

/**
 * 开引擎（用户 2026-12-10）。pool：EnginePool（engine.js）。want：'auto' 或填的个数（最多开到这个数）。
 * 按 engineLimits 定个数；先开 1 个，等它载入以后再看一次空闲内存，其余的一起开（一个一个开要多等半分钟）。
 * 返回 { engines（给 runPractical 的 [{ ask, retire }]）, ready（各引擎的就绪信息）, note（“引擎 N 个（…）”）, max, grow }。
 * grow：算的过程中再开一个，给 runPractical 的 memory.grow。
 */
export async function startEngines(pool, { want, bondThreads, keepFreeGB = KEEP_FREE_GB, free, cpus, signal = null }) {
  const lim = engineLimits({ want, free: free(), cpus, bondThreads, keepFreeGB });
  const ready = await pool.start(1);
  const rest = Math.min(lim.count - 1, moreEngines({ free: free(), bondThreads, keepFreeGB }));
  if (rest > 0 && !signal?.aborted) ready.push(...await pool.start(rest));
  const wrap = () => ({ ask: (req) => pool.request(req), retire: () => pool.retire() });
  const n = pool.workers.length;
  const engines = Array.from({ length: n }, wrap);
  const head = want === 'auto' ? `自动，CPU 允许 ${lim.cpu} 个` : `最多 ${lim.max} 个`;
  const note = `引擎 ${n} 个（${head}；给电脑留 ${keepFreeGB} GB 空闲内存时内存允许 ${lim.mem} 个${n < lim.count ? `；开了第一个以后空闲内存只够再开 ${n - 1} 个` : ''}）`;
  const grow = async () => { if (signal?.aborted) return null; await pool.start(1); return wrap(); };
  return { engines, ready, note, max: lim.max, grow };
}

/** 后台线程池：三人组上限、单人表值 */
function bondPool({ n, worker, log }) {
  const idle = [], queue = [], waiting = new Map(); let seq = 0, done = 0;
  const pump = () => { while (idle.length && queue.length) { const w = idle.pop(), job = queue.shift(); w.job = job.id; w.postMessage(job); } };
  const workers = Array.from({ length: Math.max(1, n) }, () => {
    const w = new Worker(new URL('./practicalBondWorker.js', import.meta.url), { workerData: worker });
    w.on('message', (m) => { if (!m.ready) { done++; waiting.get(m.id)?.(m.upper); waiting.delete(m.id); } idle.push(w); pump(); });
    w.on('error', (e) => { log('羁绊线程出错：' + e.message); waiting.get(w.job)?.(Infinity); waiting.delete(w.job); });
    return w;
  });
  return {
    n: workers.length,
    upper: (ids) => new Promise((r) => { const id = ++seq; waiting.set(id, r); queue.push({ id, ids }); pump(); }),
    single: (one) => new Promise((r) => { const id = ++seq; waiting.set(id, r); queue.push({ id, single: one }); pump(); }),
    table: (t) => workers.forEach((w) => w.postMessage({ table: t })),
    count: () => done, close: () => workers.forEach((w) => w.terminate()),
  };
}
