import {buildRankingPolicy} from './rankNominees.js';
import { lockedFront, benchSlot, matchesFixedTrio } from './lockedFront.js';
import { formRoster } from './formRoster.js';
import {codeLevels} from './refineSelection.js';
// 新实战计算（普通多面本）的一次运行：试伤 → 实测 → 读本 → 组队算账 → 引擎找打法 → 换实际礼装照搬 → 羁绊榜。
// APP 的本机计算服务和实验脚本（tools/learning/from-scratch.mjs）共用这一份（SPEC 第 10 节 2026-12-10）。
// 参数都来自页面上的设置：候选从者（按关卡）、分层、培养 / 计算基准、可借助战（范围、位置、练度）、御主礼装、打法方案、停止条件和速度。
import { Worker } from 'node:worker_threads';
import { engineServant } from '../account/toplogin.js';
import { readQuest } from './questRead.js';
import { settleBranches } from './margins.js';
import { race } from './practicalRace.js';
import { bondRace, referenceBond, SUPPORT_BASE, realOf, isSupportEntity, verified, isCandidate } from './verifiedBond.js';
import { referenceCells, referenceFront, referenceProblems } from './referenceFront.js';
import { ceAtkTable } from './ceFloors.js';
import { combatTables, mysticCodeOptions } from './mystic.js';
import { readTeamEffects } from './manualTables.js';
import { supportServant } from './tiers.js';
import { parseBuild } from '../ui/support-options.js';
import { svtAllowed, activeGrand } from '../core/input.js';
import { supportOf, supportFields, supportRow, supportMoves } from '../core/support.js';
import { cellsCEProblems, lockedCeBuild } from './ceStats.js';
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

// 不调用引擎即可排除身份上不可能的三人组。只看硬约束，不按伤害预估删人。
export function allowedSeats(settings,scope,shapes) {
  const cells=Array.from({length:6},(_,i)=>settings?.cells?.[i]??null);
  const rear=new Set(cells.slice(3).filter(c=>c?.kind==='own').map(c=>c.id));
  const fixed=cells.slice(0,3).filter(c=>c?.kind==='own').map(c=>c.id);
  const openings=[cells,...supportMoves(cells,settings?.supportLock,scope,true).map(v=>v.cells)];
  const fits=front=>openings.some(row=>{
    const i=row.findIndex(c=>c?.kind==='support');
    if(i>=0)return (i<3)===front;
    return row.some((c,k)=>!c&&(k<3)===front);
  });
  const front=scope!=='back'&&fits(true), back=scope!=='front'&&fits(false);
  if(!fixed.length&&!rear.size&&front&&back)return null;
  return tokens=>{
    let forced=0, canBorrow=false, present=0;
    for(const token of tokens){
      const p=shapes.get(token),id=shapes.identity(token);
      const mine=p.mine&&!rear.has(id),locked=fixed.includes(id);
      if(locked){if(!mine)return false;present++;continue}
      if(p.friend&&front)canBorrow=true;
      if(!mine&&(!front||!p.friend||++forced>1))return false;
    }
    return present===fixed.length && (forced===0&&back||canBorrow);
  };
}

// 暴击主力那一档（只为取普通卡样本）：和实验一样
const critOf = (b) => ({ ...b, lv: 100, tdLv: Math.min(b.tdLv ?? 2, 2), appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000, cardStrengthens: [0, 0, 0, 0, 0] });

/**
 * 一次运行的准备：参与的从者、可借助战、找打法用的队伍（searchBuild）、御主礼装。
 * runPractical 和备选榜的手动核验（recheckBackup）共用这一份，找打法的基准队伍才不会两边不一样。
 * o：data、account、s（页面设置）、quest、restr、dataDir、options（发牌设置）、waves、boardSize、stopAfter。不碰引擎。
 */
export function practicalSetup(o, tables) {
  const { data, account, s, quest, restr = null, dataDir, options = { probability: 80 } } = o;
  const svt = new Map(data.servants.map((x) => [x.id, x]));
  const q = data.quests.find((x) => x.id === quest.id) ?? { id: quest.id };
  // 编队里锁定的礼装要填好突破次数和等级才能开始（用户 2026-12-11）。页面开算前也查，这里防旧页面
  const grandQuest = q.kind === 'grand';
  const ceProblems = cellsCEProblems(data, supportFields(s), { grandQuest, grandId: grandQuest ? activeGrand(s, q) : null,
    supportSlots: grandQuest && s.grandSupport2 ? 2 : 1, npcSupport: !q.kind && !!restr?.npcSupport });
  if (ceProblems.length) throw Error(ceProblems[0]);
  const legal = (id) => svtAllowed(q, svt.get(id), restr);
  const owned = (id) => !!account.servants?.[id];
  const speed = stopAndSpeed(s), stopAfter = o.stopAfter ?? speed.stopAfter ?? 0;
  const boardSize = o.boardSize ?? (Number.isSafeInteger(s.battleTopN) ? s.battleTopN : s.topN ?? 5);
  const opts = { ...options, coverage: 100 };

  // 参与的从者（这个关卡的候选从者）和先后（分层）
  // o.waves：页面开算前知道的面数（questWaves），定候选从者的默认用
  const pins = !grandQuest && (o.waves ?? restr?.waves) !== 1 ? lockedFront(s.cells) : null;
  if (pins && (new Set(pins).size !== 3 || pins.some(id=>!svt.has(id)||!legal(id))))
    throw Error('锁定的三名己方前排有重复或不能参加这个关卡，请检查编队。');
  const ids = (pins ?? questParticipants({ data, account, s, quest: q, waves: o.waves ?? null })).filter((id) => svt.has(id) && legal(id));
  const tooFew = () => Error('参与的从者不到 3 位，请在“参与的从者 · 候选从者”里多选几位');
  // 不知道几面、这关又没设过：默认的第一层人不够时先读面数，发现是单面本就退回原来的搜索（单面本默认三层全选）
  const unsure = o.waves == null && !s.questCandidates?.[q.id];
  // 人够不够要等助战名单出来再数（见下面 enough）
  const lists = tierLists({ servants: data.servants, owned, tdLvOf: (id) => account.servants?.[id]?.tdLv, rules: normalizeRules(s.tierRules), manual: s.tierManual });
  const layer = new Map(lists.flatMap((l, i) => l.map((x) => [x.id, i])));
  // 自己指定名单时按名单，不再按层分先后；按层时按层
  const custom = questCandidates(s, q, o.waves ?? null).mode === 'custom';
  const tierOf = (id) => (pins || id >= SUPPORT_BASE ? 0 : custom ? 0 : layer.get(id) ?? 2);

  // 己方练度：培养 / 计算基准（取高的）、逐人调整、账号里没有的用配置。
  const atk = ceAtkTable(dataDir);
  // 指定“不带”也属于锁定。任意格有要求时，不再引入虚拟基准礼装。
  const directEquipment = !!(s.battleCEs?.length || o.bondSettings?.battleCEs?.length) ||
    supportFields(s).some(c => {
      const ce = c?.ces?.[0];
      return ce === null || Number.isInteger(ce);
    });
  const bench = directEquipment ? { direct: true } : ceForAtk(data, atk, benchExtra(s).ceAtk);
  const grands = new Set((account.grands ?? []).map((g) => g.svtId));
  function ownBuild(id) {
    if (owned(id)) {
      const have = engineServant(account, id, data, { activeGrandIds: [] });
      return benchBuild({ s, id, sv: svt.get(id), have, isGrand: grands.has(id) });
    }
    const c = benchBuild({ s, id, sv: svt.get(id), have: null });
    const fake = { ...account, servants: { ...account.servants, [id]: { ...c, hpFou: 0, commandCodes: [null, null, null, null, null] } } };
    return { ...engineServant(fake, id, data, { activeGrandIds: [] }), grand: !!c.grand };
  }
  const own = new Map(ids.map((id) => [id, ownBuild(id)]));

  // 可借助战：范围、位置、练度（页面上“助战”那一组）
  const roster = s.borrowRosters?.ordinary ?? (s.borrowRosters ? {} : { ids: s.battleSupports, row: s.battleRow });
  const friend = supportOf(s);
  const selectedRow = supportRow(s, roster.row);
  if (selectedRow && restr?.supportRow && selectedRow !== restr.supportRow) throw Error('所选助战位置与关卡限制冲突。');
  if (friend?.id != null && (!svt.has(friend.id) || !legal(friend.id))) throw Error('指定的助战从者不能编入这个关卡。');
  const row = selectedRow || restr?.supportRow;
  const scope = row === 'front' ? 'front' : row === 'back' ? 'back' : 'global';
  const profile = s.borrowProfiles?.ordinary ?? {};
  const range = supportRange(roster);
  const restricted = range.base !== 'all' || range.add.length > 0 || range.remove.length > 0;
  const borrowable = friend?.id != null ? [friend.id] : restricted ? supportIdsOf(roster, data.servants.filter((x) => legal(x.id)), owned) : data.servants.filter((x) => legal(x.id)).map((x) => x.id);
  function supportBuild(id) {
    const d = parseBuild(profile.defaults ?? {}, false), v = parseBuild(profile.overrides?.[id] ?? {}, false);
    const b = { ...supportServant(svt.get(id)), ...d, ...v };
    const ceLv = (v.ceLevels ?? d.ceLevels)?.[0] ?? 100, ceMlb = (v.ceMlb ?? d.ceMlb)?.[0] ?? true;
    delete b.ceLevels; delete b.ceMlb;
    return { ...b, support: true, ce: 'auto', ceLv, ceMlb };
  }
  const inPool = new Set(ids);
  const supports = {};
  const unique = restr?.uniqueSvtOnly || q.r?.[quest.phase]?.uniqueSvtOnly;
  const noRepeat = unique ? new Set((s.cells??[]).filter(c=>c?.kind==='own').map(c=>c.id)) : null;
  if (friend?.id!=null && noRepeat?.has(friend.id)) throw Error('关卡不允许己方和助战重复编入同一位从者。');
  if (scope !== 'back' && (!pins || benchSlot(s.cells)>=0)) for (const id of borrowable) {
    if (!svt.has(id) || noRepeat?.has(id)) continue;
    supports[!pins && inPool.has(id) ? id : SUPPORT_BASE + id] = supportBuild(id);
  }
  const shapes = formRoster({dataDir,data,s,ids,own,supports,splitGuests:!!pins});
  const entities = Object.keys(supports).map(Number).filter((k) => k >= SUPPORT_BASE);
  // 能不能组成一队（和下面 allowTrio 的规则一致）：己方 3 位，或己方 2 位加 1 位单独编号的助战（每组最多一位助战）；
  // 助战限前排时，三人里要有能借的（单独编号的，或本身在候选里、也能借的）。
  // 例：己方只选哈桑、领主，助战只借奥伯龙放前排，也能组成一队（2026-12-11 修：以前在助战名单出来前就按己方不到 3 位报错）
  const pairWithSupport = ids.length >= 2 && entities.length > 0;
  const enough = scope === 'front' ? pairWithSupport || (ids.length >= 3 && ids.some((id) => supports[id])) : ids.length >= 3 || pairWithSupport;
  const lacking = () => (scope === 'front' && !Object.keys(supports).length
    ? Error('助战位置是“前排”，但没有能借的助战，请在“助战 · 可借助战”里选几位') : tooFew());
  if (!enough && !unsure && !o.draft) throw lacking();
  // 读本先按可落位的真实单格采样。混合锁的样本只用于选分工，不能当作三人的实装。
  const pickCe = (cell) => {
    const x = cell?.ces?.[0];
    if (x === null) return null;
    const b = Number.isInteger(x) ? lockedCeBuild(cell, 0) : null;
    return b ? { id: b.id, lv: b.lv, limitBreak: b.limitBreak } : undefined;
  };
  const ownCe = new Map(), freeCe = [];
  for (let i = 0; i < 3; i++) {
    const c = s.cells?.[i];
    if (c?.kind === 'own' && c.id != null) ownCe.set(c.id, pickCe(c));
    else if (c?.kind !== 'support') freeCe.push(pickCe(c));
  }
  if (directEquipment && !freeCe.length && !pins) {
    for (const {cells} of supportMoves(s.cells,friend,scope,true)) {
      const c = cells.slice(0,3).find(v=>v?.kind==='ownAny');
      if (c) freeCe.push(pickCe(c));
    }
  }
  const priority = ce => ce ? (ce.limitBreak ? 1e5 : 0) + (atk(ce.id,ce.lv)??0) : -1;
  freeCe.sort((a,b)=>priority(b)-priority(a));
  const supportCe = scope === 'back' ? undefined : pickCe(friend);
  const withCe = (build, ce) => {
    const { ce:drop, ...b }=build;
    const chosen = ce === undefined ? bench.ce : ce;
    return chosen ? { ...b, ce:chosen } : b;
  };
  const searchBuild = (token, crit = false, seat = 0) => {
    const shape=shapes.get(token);
    if (!shape) throw Error('没有可用的战斗外观，请检查再临与灵衣设置。');
    if (!shape.mine) { const { ce, ceLv, ceMlb, ...b } = shape.friend; return withCe(b, supportCe); }
    return withCe(crit ? critOf(shape.mine) : shape.mine, ownCe.has(shape.id) ? ownCe.get(shape.id) : freeCe[seat]);
  };
  const samplePair = (a,h) => {
    const first=shapes.get(a);
    return [searchBuild(a),searchBuild(h,false,first.mine&&!ownCe.has(first.id)?1:0)];
  };

  // 参考前排可以用账号里未参加本轮试伤的从者。只为这三人另算可用形态，
  // 不扩充主搜索名单，也不让 formRoster 改动主搜索的助战配置。
  function referenceRoster(frontIds, borrow) {
    const mine = frontIds.filter(id => id !== borrow);
    if (mine.every(id => own.has(id))) return null;
    const builds = new Map(mine.map(id => [id, own.get(id) ?? ownBuild(id)]));
    const guests = borrow == null ? {} : { [borrow]: supportBuild(realOf(borrow)) };
    const forms = formRoster({ dataDir, data, s, ids: mine, own: builds, supports: guests });
    return { shapes: forms, supports: guests, searchBuild: id => forms.get(id)?.mine };
  }

  // 御主礼装按默认或自选名单，统一按 10 级参加搜索和后续比较。
  const choice = codeChoice(s);
  const wanted=codeLevels(data.mysticCodes,choice);
  // 保持编队输入校验在读取游戏数据之前。预案复用御主礼装这次读取的技能表。
  tables ??= combatTables(dataDir);
  const costOfSkill=id=>tables.BS.get(id)?.script?.NP_HIGHER?.at(-1)??0;
  const codes=mysticCodeOptions(dataDir,wanted,tables).all;
  const refineCodes=codes.map(({id,level})=>({id,level}));
  // 试算从者只参与明确指定的前排。不能把未持有者加入后排自动补位的池子。
  const simulatedFront=ids.filter(id=>!owned(id));
  const bondSettings=simulatedFront.length?{...o.bondSettings,simulatedFront}:o.bondSettings;
  return { svt, q, pins, bondSettings, speed, stopAfter, boardSize, opts, ids, tierOf, atk, bench, supports, entities, scope, enough, lacking,
    searchBuild, samplePair, directEquipment, referenceRoster, ownBuild, supportBuild, borrowable, codes, refineCodes, shapes, costOfSkill };
}

/**
 * 参考打法（普通多面本，SPEC 第 10 节 2026-12-11）：用户只给前排三人（可以有一位助战）和可选的礼装。
 * 前排就是这三人，礼装按给的（选了的等同编队锁定），后排和没选的礼装交给羁绊计算，求最高的排名分数。
 * 不验证打法，当作已知解：搜索只收严格高于它的，上限不超过它的三人组直接跳过（verifiedBond.js 的 floor）。
 * o：runPractical 的参数（s.reference 是参考打法，bondSettings 是羁绊计算的设置）；st：practicalSetup 的结果。
 * 没启用返回 null；填得不对直接报错（页面开算前也查，这里防旧页面和页面查不到的地方，例如参与的从者）。
 * 返回 { ids（组队里的编号）, borrow, score, bond, layout（和羁绊榜一样的六格）, support, note }。
 */
export function referenceFloor(o, st) {
  const { data, account, s, restr = null } = o;
  const ref = s?.reference;
  if (!ref?.enabled) return null;
  // 编队锁定以羁绊计算用的设置为准（和 bondRace 一样）
  const cells = o.bondSettings?.cells ?? [];
  const supportLock = o.bondSettings?.supportLock ?? s.supportLock;
  const problem = referenceProblems(data, ref, { quest: st.q, restr, account, cells, supportLock, scope: st.scope,
    supports: Object.keys(st.supports).map((k) => realOf(+k)), participants: st.ids });
  if (problem) throw Error(problem);
  // 三人在组队里的编号：助战在参与的从者里就用原编号，否则单独编号（和组队一样）
  const front = referenceFront(ref), inPool = new Set(st.ids);
  const ids = front.map((m) => (m.kind === 'support' && (st.pins || !inPool.has(m.id)) ? SUPPORT_BASE + m.id : m.id));
  const at = front.findIndex((m) => m.kind === 'support');
  const borrow = at >= 0 ? ids[at] : null;
  const { variants } = referenceCells(ref, cells, undefined, supportLock);
  const roster = st.referenceRoster?.(ids, borrow) ?? st;
  const best = referenceBond({ data, account, quest: o.quest, settings: st.bondSettings ?? o.bondSettings, scope: st.scope, supports: roster.supports, variants, ids, borrow, build: roster.searchBuild,
    formChoices: roster.shapes?.combinations(ids,front).map(tokens=>roster.shapes.choice(tokens)) });
  if (!best) throw Error('参考打法：这三人在前排时凑不出合法的编成，请看 cost 上限、关卡编成限制和编队里的锁定');
  return { ids, borrow, score: best.score, bond: best.bond, layout: best.layout, support: best.support,
    note: '没有验证打法；后排和没选的礼装由羁绊计算挑。榜上只列羁绊比它高、验证过的结果' };
}

// 参考下限不需要试伤。已确定是普通多面本时，在引擎启动期间也能接收三人。
// 只在本轮工作进程内传递，不能从请求传入已算好的分数或编成。
export function referenceSession(o) {
  const st=practicalSetup(o);
  let current=typeof o.onActivity==='function'?null:referenceFloor(o,st);
  return {st,get current(){return current;},update(ref){
    const next=referenceFloor({...o,s:{...o.s,reference:ref}},st);
    if(!next||!Number.isSafeInteger(next.score))throw Error('请先启用并填好参考打法。');
    if(current&&next.score<current.score)throw Error('本轮已有更高的参考打法。要降低参考下限，请重新计算。');
    current=next;
    return current;
  }};
}

/** 跑一次。返回 { report, stats, plans, timing }。engines：[{ ask(req) }]，几个就同时用几个 */
export async function runPractical(o, prepared=null) {
  const { data, account, s, quest, engines, signal = null, worker = {}, log = () => {}, onProgress = () => {}, onWin = () => {}, onRoute = () => {}, onStage = () => {} } = o;
  const { pause = null } = o;
  const paused = () => pause?.paused && !signal?.aborted;
  // 暂停可能早于引擎就绪。使用同一时钟的差值，避免把启动前的暂停再扣一次。
  const now = () => performance.now() - (pause?.elapsedMs() ?? 0);
  const t0 = now(), elapsed = () => (now() - t0) / 1000;
  const refs = prepared ?? referenceSession(o);
  const { st } = refs;
  const { svt, pins, bondSettings, speed, stopAfter, boardSize, opts, ids, tierOf, atk, bench, supports, entities, scope, enough, lacking,
    searchBuild, codes, refineCodes, shapes } = st;
  // 参考打法的羁绊（不用引擎）。填得不对在试伤之前就报错
  // 活动以全程累计羁绊为目标，单局参考值、普通榜首和手动入榜成绩均不能用作下限。
  const activityOnly = typeof o.onActivity === 'function';
  let reference = activityOnly ? null : refs.current;
  if (reference) log(`参考打法：前排就是这三人时羁绊最高 ${reference.bond}，只找比它高的`);
  const stamps = [];
  const mark = (label) => { stamps.push([label, elapsed()]); onStage(label, elapsed()); };
  async function each(jobs, run) {
    let next = 0;
    await Promise.all(engines.map(async (e) => {
      while (true) {
        while (paused()) await pause.wait();
        if (next >= jobs.length || signal?.aborted || e.retired) return;
        await run(e, jobs[next++]);
      }
    }));
    while (paused()) await pause.wait();
  }

  // 算的过程中按“给电脑留的空闲内存”增减引擎（watchMemory）。memory：{ free() → 空闲字节数, keepFreeGB, max, grow, everyMs, settleMs }，
  // 不给就不看。grow()：调用方再开一个引擎，返回给这里用的 { ask, retire }。
  const startCount = engines.length, changes = { closed: 0, added: 0 };
  const hooks = {};
  const keep = o.memory?.keepFreeGB ?? KEEP_FREE_GB;
  const gb = (x) => (x / 2 ** 30).toFixed(1);
  const say = (n, m) => (o.onEngines ? o.onEngines(n, m) : log(m));
  const watch = o.memory?.free ? watchMemory({ engines, pause, free: o.memory.free, keepFreeGB: keep, max: o.memory.max ?? engines.length,
    grow: o.memory.grow, everyMs: o.memory.everyMs, settleMs: o.memory.settleMs, onAdded: (e) => hooks.add?.(e),
    onChange: (step, n, free) => {
      if (step < 0) { changes.closed++; say(n, `空闲内存 ${gb(free)} GB，少于留的 ${keep} GB，关掉 1 个引擎，还剩 ${n} 个`); }
      else { changes.added++; say(n, `空闲内存 ${gb(free)} GB，比留的 ${keep} GB 多出一个引擎，加开 1 个，现在 ${n} 个`); }
    } }) : null;
  // 点了停止（SPEC 第 10 节 2026-12-11）：组队之前的每一步做完都看一次，停了就安静地返回空榜，不报“试伤没有成功”之类的错
  const stopped = () => signal?.aborted === true;
  const stopResult = (plans = []) => ({ report: { board: [], backup: [], boardSize, ...(reference && { reference }) },
    stats: { tried: 0, found: 0, pruned: 0, stoppedBy: 'user' }, slow: [], plans, timing: stamps, seconds: elapsed(),
    bench: { ...bench }, codes: codes.map((c) => c.id), supports: Object.keys(supports).map((k) => realOf(+k)),
    engines: engines.filter((e) => !e.retired).length, enginesAtStart: startCount, engineChanges: changes, engineNote: o.engineNote ?? null });
  // 参考打法只更换三个前排和它们的礼装。账号、参与范围、关卡和配队设置一律取开算时的快照。
  // 直接走羁绊计算，不等引擎空闲。若还在试伤，先发出参考编成，稍后建榜时沿用新下限。
  let live=true,activeBond=null;
  function applyReference(ref){
    if(!live||stopped())throw Error('本轮计算已经停止，不能再应用参考打法。');
    const next=refs.update(ref);
    activeBond?.raiseFloor(next.score);
    reference=next;
    if(activeBond)hooks.referenceUpdated?.();
    o.onBoard?.({...(activeBond?.report()??{board:[],backup:[],boardSize}),reference});
    return reference;
  }
  try {
    if(reference)o.onBoard?.({board:[],backup:[],boardSize,reference});
    if(!activityOnly)o.bindReference?.(applyReference);
    return await body();
  } finally {
    live=false;
    watch?.stop();
    o.bindReference?.(null);
  }

  async function body() {

  // ① 单人试伤（己方两档；单独编号的助战一档）
  while (paused()) await pause.wait();
  const probes = {}; let waves = null, failed = 0;
  const probeIds = shapes.tokens;
  if (!enough) {
    // 组不成队（走到这里一定是面数不知道、这关又没设过；例：第一层一个能上场的都没有、助战又限后排）。
    // 不试伤，只读一下关卡有几面（引擎的 rearCatalog 不用队伍）：单面本就退回原来的搜索（单面本默认三层全选）；
    // 多面本或读不出来才报人不够。点了停止就不读（2026-12-11 修）
    if (!signal?.aborted) {
      const e = engines.find((x) => !x.retired) ?? engines[0];
      const r = await e.ask({ mode: 'rearCatalog', quest });
      while (paused()) await pause.wait();
      if (stopped()) return stopResult();
      if (r?.ok && r.questMechanics?.waves === 1) return { singleWave: true };
    }
    throw lacking();
  }
  if (stopped()) return stopResult();
  const cache=await o.openProbes?.(engines.find(e=>!e.retired));
  if(stopped())return stopResult();
  const askProbe=(e,req)=>cache?cache.request(e,req):e.ask(req);
  await each(probeIds, async (e, id) => {
    const a = await askProbe(e,{ mode: 'probe', quest, team: [searchBuild(id)], mysticCode: null, options: opts });
    while (paused()) await pause.wait();
    if (stopped()) return;
    const identity=shapes.identity(id);
    const name=svt.get(identity)?.cn??identity;
    const bld=searchBuild(id),look=bld.battleForm??bld.limitCount??4;
    if (!a.ok || !a.profile) { failed++; log(`${name} 形态 ${look} 试伤失败，未参与本轮提名。原因为 ${a.error??'缺少试伤数据'}`); return; }
    if (a.probeErrors?.length) log(`${name} 形态 ${look} 部分试伤未完成。原因为 ${a.probeErrors[0]}`);
    // 第二份只取当前形态的普通卡。完整出击配置相同就直接用第一份。
    const faceBuild = shapes.get(id).mine ? searchBuild(id, true) : null;
    const b = !faceBuild || JSON.stringify(faceBuild) === JSON.stringify(bld) ? a :
      await askProbe(e,{ mode: 'probe', facesOnly: true, quest, team: [faceBuild], mysticCode: null, options: opts });
    if (stopped()) return;
    waves ??= a.waves;
    probes[id] = { profile: { ...a.profile, faces: b.ok ? b.profile.faces : a.profile.faces } };
  });
  if (stopped()) return stopResult();
  if (!waves) throw Error('试伤没有成功，请检查关卡和引擎');
  if (waves.length < 2) return { singleWave: true };
  o.onMultiWave?.();
  mark(`单人试伤 ${new Set(probeIds.map(shapes.identity)).size} 位${probeIds.length>ids.length+entities.length?'（含 '+probeIds.length+' 种出击配置）':''}${failed?' · '+failed+' 种试伤失败':''}`);

  // ② “出手者 + 辅助”实测
  const rarity = (id) => svt.get(shapes.identity(id))?.r ?? 5;
  const rosterP = Object.entries(probes).map(([id, x]) => {
    const p=settleBranches(x.profile);
    return {...p,id:+id,person:pins?shapes.owner(+id):shapes.identity(+id),rarity:rarity(+id),tdLv:searchBuild(+id).tdLv??5,
      ...(p.npForms?.length && {npForms:p.npForms.map(v=>settleBranches(v))})};
  });
  const readRules = { fixedFront: !!pins, staged: !pins && rosterP.length>12 };
  const first = readQuest({ waves, roster: rosterP, rules:readRules });
  const distinct=(rows,n)=>{
    const seen=new Set(), out=[];
    for(const r of rows){
      const person=pins?shapes.owner(r.id):shapes.identity(r.id);
      if(!seen.has(person)){seen.add(person);out.push(r.id);}
      if(out.length===n)break;
    }
    return out;
  };
  const attackers = [...new Set(first.key.flatMap((w) => {
    const all = first.waves[w].attackers;
    return distinct(pins ? all : all.filter(a=>a.cls<5).concat(all.filter(a=>a.cls>=5&&a.clear[0])),8);
  }))];
  const helpScore = (x) => Math.max(...first.key.map((w) => x.buff[w].all));
  const helpers = distinct(first.sheet.slice().sort((a, b) => helpScore(b) - helpScore(a)),24);
  const person=pins?shapes.owner:shapes.identity;
  const pairList = attackers.flatMap((a) => helpers.filter((h) => person(h)!==person(a) &&
    !(pins && isSupportEntity(person(a)) && isSupportEntity(person(h)))).map((h) => [a, h]));
  const pairs = {};
  await each(pairList, async (e, [a, h]) => {
    const r = await askProbe(e,{ mode: 'probePair', npOnly: true, quest, team: st.samplePair(a,h), mysticCode: null, options: opts });
    if (r.ok && !r.probeErrors) pairs[a + '/' + h] = { damage: r.pair.damage };
  });
  if (stopped()) return stopResult();
  const reused=cache?.finish();
  mark(`实测 ${pairList.length} 对`+(reused?'（单人和搭档共复用 '+reused+' 次试伤）':''));

  // ③ 读本，打法方案（用户勾掉的不试）
  const preference=!activityOnly && waves.length===3 && o.searchPolicy==='balanced'
    ? buildRankingPolicy(o,st,o.schedulingStats) : null;
  const reading = readQuest({ waves, roster: rosterP, pairs, rules:readRules });
  const off = new Set(s.practicalPlansOff?.[quest.id] ?? []);
  const plans = reading.plans.map((p) => ({ key: planKey(p), label: planLabel(p), on: !off.has(planKey(p)) }));
  mark(`读本 ${plans.length} 套方案`);

  // 后台剪枝和实际编成必须按相同的再临或灵衣计算，含逐人调整后的再临。
  const frontForms = Object.fromEntries(ids.map(id => {
    const { battleForm, limitCount } = searchBuild(id);
    return [id, { battleForm, limitCount }];
  }));
  while (paused()) await pause.wait();
  if (stopped()) return stopResult(plans);
  const pool = activityOnly ? { n:0, count:()=>0, close(){} } : bondPool({ n: speed.bondThreads, worker: { ...worker, quest, settings: bondSettings, scope, supports, frontForms }, log, pause, signal });
  try {
    let backupsDirty=false, sentBackup=false;
    const settings = activityOnly && o.activityCells ? {...bondSettings,cells:o.activityCells} : bondSettings;
    const required=activityOnly?settings.cells?.slice(0,3).map(c=>c?.id).filter(Boolean):null;
    // 只有用户锁死的前排身份可以在生成前过滤。助战单独编号时仍按真实从者匹配。
    const scopeAllows = pins || activityOnly ? null : allowedSeats(settings,scope,shapes);
    const allowTrio=pins ? t=>matchesFixedTrio(t.map(shapes.owner),pins)&&shapes.allowed(t,scope) :
      required?.length ?
      t=>required.every(id=>t.some(token=>shapes.identity(token)===id))&&shapes.allowed(t,scope) :
      t=>shapes.allowed(t,scope)&&(!scopeAllows||scopeAllows(t));
    const bond = bondRace({ balance:preference?{...preference,stats:preference.stats??{}}:null, data, account, quest, options: opts, settings, scope, boardSize, supports, refineCodes, codeProfiles:codes, upperAsync: pool.upper,
      backgroundWidth: pool.n + 2, build: (id) => searchBuild(id), atk, warn: log, floor: reference?.score ?? null, manualBest:activityOnly?null:o.manualBest,
      onBackup:()=>{backupsDirty=true;if(!sentBackup)sendBoard();},
      // onBoard(report)：每出一个结果把当前的羁绊榜和备选榜交出去（页面用原来的结果区显示，SPEC 第 10 节 2026-12-10）
      onWin: (...a) => { onWin(...a); sendBoard(); } });
    // 榜单带上参考打法（页面在榜上方单独一行显示）；有参考打法时开始就交一次，页面马上能显示那一行
    const report = () => ({ ...bond.report(), ...(reference && { reference }) });
    function sendBoard(){
      if(backupsDirty)sentBackup=true;
      backupsDirty=false;
      o.onBoard?.(report());
    }
    activeBond=bond;
    const out = await race({ reading, roster: rosterP, pairs, codes, rules: {
      tierOf: token=>tierOf(shapes.owner(token)), maxTier: Infinity, planAllowed: (i) => plans[i]?.on !== false,
      // 外观可参与读本，但同一人不能同时占两个位置。送到羁绊计算前还原原始编号和身份。
      pins, scope, owner:shapes.owner, formChoice:shapes.choice,
      costOfSkill:st.costOfSkill, directEquipment:st.directEquipment,
      allowTrio,
    }, engines, quest, options: opts, build: (id) => searchBuild(id), bond, warn: log, signal, pause,
      seconds: { valueOf: () => Math.max(0, (o.seconds ?? 3600) - elapsed()) }, retryBounds: true, onActivity:o.onActivity, stopAfter:activityOnly?0:stopAfter, progressSeconds: o.progressSeconds ?? 60, hooks,
      onProgress: (x) => {if(backupsDirty)sendBoard();onProgress({ ...x, uppers: pool.count(), seconds: elapsed(), engines: engines.filter((e) => !e.retired).length, free: o.memory?.free?.() });}, onRoute, onReady: () => mark('组队算账完毕') });
    // slow：每个试过的三人组用了多少引擎时间（[秒, 三人, 安排数, 找到打法]），排查慢在哪类组上用
    return { report: report(), stats: { ...out.stats, pruned: bond.stats.skipped, uppers: pool.count(), ...(reused&&{reusedProbes:reused}) }, slow: out.slow, plans, timing: stamps, seconds: elapsed(),
      bench: { ...bench }, codes: codes.map((c) => c.id), supports: Object.keys(supports).map((k) => realOf(+k)),
      engines: engines.filter((e) => !e.retired).length, enginesAtStart: startCount, engineChanges: changes, engineNote: o.engineNote ?? null };
  } finally { pool.close(); }
  }
}

/**
 * 备选榜的手动核验（SPEC 第 10 节 2026-12-11）：只给“2000 攻击力的基准队伍找到打法、实际编成没过”的那一条，用户点了才跑。
 * 先把没核完的实际编成照搬原打法核完；都不过，按羁绊从高到低用每份实际编成的真实礼装重新找打法（verifiedBond.js 的 recheck）。
 * 不限时，signal 停止（停止时手上那一步不等引擎做完）。
 * o：和 runPractical 一样的设置（data、account、s、quest、restr、dataDir、options、bondSettings、waves），
 *   另有 entry（backupRow 给页面的那一条，原样送回）、ask（一个引擎）、onProgress({ stage, checks, layout, of })、log。
 * 返回 { ok: true, win }（win 和羁绊榜的一样，交给 practicalEntry）或 { ok: false, reason, tried, jobs, left, stopped }。
 */
export async function recheckBackup(o) {
  const { data, account, quest, entry, ask, signal = null, onProgress = () => {}, log = () => {} } = o;
  if (entry?.kind !== 'layoutsFailed' || !(entry.jobs > 0)) throw Error('这一条不用手动核验：只核验找到打法、实际编成没过的条目');
  const ids = entry.ids, route = entry.route;
  if (!Array.isArray(ids) || ids.length !== 3 || new Set(ids).size !== 3 || !ids.every(Number.isSafeInteger)) throw Error('手动核验的三人组不对');
  if (!verified(route) && !isCandidate(route)) throw Error('这一条没有带上找到的打法，请重新计算');
  const tables = combatTables(o.dataDir);
  const st = practicalSetup(o, tables);
  // 设置要和那次计算一样：三人都在参与的从者或可借助战里，助战位置、御主礼装也一样
  const inPool = new Set(st.ids);
  if (ids.filter(isSupportEntity).length > 1 || !ids.every((id) => (isSupportEntity(id) ? st.supports[id] : inPool.has(id))))
    throw Error('这三人和这次计算的参与从者、可借助战对不上，请重新计算');
  if (entry.scope !== st.scope) throw Error('助战位置和这次计算不同，请重新计算');
  const m = entry.mysticCode == null ? null : st.codes.find((c) => c.id === entry.mysticCode.id);
  if (entry.mysticCode != null && (!m || (m.level ?? 10) !== (entry.mysticCode.level ?? 10))) throw Error('御主礼装和这次计算不同，请重新计算');
  const mc = m ? { id: m.id, level: m.level ?? 10 } : null;
  const codes=Array.isArray(o.codeIds)
    ? mysticCodeOptions(o.dataDir,codeLevels(data.mysticCodes,{mode:'custom',ids:o.codeIds}),tables).all
    : st.codes;
  const includeOriginal=mc?codes.some(c=>c.id===mc.id):o.tryBare!==false;
  const selected=codes.map(({id,level})=>({id,level}));
  if(!includeOriginal&&!selected.length)throw Error('请至少选择一件手动核验用的御主礼装');
  // 点了停止：手上这一步不等引擎做完，直接当没结果（结果里写停止，不算核对过）
  const stop = signal && new Promise((r) => (signal.aborted ? r() : signal.addEventListener('abort', () => r(), { once: true })));
  const askNow = stop ? (req) => Promise.race([ask(req), stop.then(() => ({ ok: false, error: '已停止' }))]) : ask;
  // 那次计算有参考打法时，下限照样用：只核对、只收比它高的（和那次计算的实际编成一样多）
  const reference = referenceFloor(o, st);
  const bond = bondRace({ data, account, quest, options: st.opts, settings: st.bondSettings, scope: st.scope, boardSize: st.boardSize,
    supports: st.supports, refineCodes:selected, codeProfiles:codes, build: (id) => st.searchBuild(id), atk: st.atk, floor: reference?.score ?? null,
    warn: (msg) => { if (!signal?.aborted) log(msg); } });
  // 找打法时的队伍（和 race 一样按三人的顺序），实际编成只换礼装
  const tokens=st.shapes.restore(ids,entry.formChoice??entry.route.formChoice);
  const formChoice=st.shapes.choice(tokens);
  const baseline = tokens.map(token=>st.searchBuild(token));
  const result=await bond.recheck(ids, route, mc, askNow, () => signal?.aborted === true, baseline,
    { formChoice, forecast:o.forecast, placementChange:o.placementChange, done: Array.isArray(entry.done) ? entry.done : [], position:entry.position??null, varyNp:true, alternatives:selected, includeOriginal, onProgress,
      teamEffects:team=>readTeamEffects(o.dataDir, tables, team) });
  if(result.ok)result.allowMainBest=!result.win.mysticCode || st.codes.some(c=>c.id===result.win.mysticCode.id);
  return result;
}

/**
 * 算的过程中每 everyMs（默认 5 秒）看一次空闲内存，按“给电脑留的空闲内存”增减引擎（用户 2026-12-10）：
 *   少于留的：关掉一个（标 retired，组队找打法的循环看到就不再接活；retire() 等它手上那一步做完再关），至少留 1 个；
 *   比留的多出一个引擎（700 MB）：再开一个（grow()），最多到 max 个；
 *   一次只增减一个，上一次做完（关掉的退出了、新开的载入了）以后至少隔 settleMs（默认 30 秒）才做下一次。
 * engines：[{ retire() → 退出时兑现的 Promise }]，新开的会 push 进来并交给 onAdded。返回 { stop, tick }；tick 给测试直接调用。
 */
export function watchMemory({ engines, free, keepFreeGB = KEEP_FREE_GB, max = Infinity, grow = null, everyMs = 5000, settleMs = 30000, pause = null,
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
    } else if (grow && !pause?.paused && live.length < max && memoryRoomy(f, keepFreeGB)) {
      busy = Promise.resolve(grow()).then((e) => {
        if (!e) return;
        if (pause?.paused) return e.retire?.();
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
export async function startEngines(pool, { want, bondThreads, keepFreeGB = KEEP_FREE_GB, free, cpus, signal = null, pause = null }) {
  const lim = engineLimits({ want, free: free(), cpus, bondThreads, keepFreeGB });
  const ready = await pool.start(1);
  const rest = Math.min(lim.count - 1, moreEngines({ free: free(), bondThreads, keepFreeGB }));
  // 首引擎就绪便可绑定参考打法。在启动阶段暂停时只保留它，恢复后由 watchMemory 增开。
  if (rest > 0 && !signal?.aborted && !pause?.paused) ready.push(...await pool.start(rest));
  const wrap = () => ({ ask: (req) => pool.request(req), retire: () => pool.retire() });
  const n = pool.workers.length;
  const engines = Array.from({ length: n }, wrap);
  const head = want === 'auto' ? `自动，CPU 允许 ${lim.cpu} 个` : `最多 ${lim.max} 个`;
  const note = `引擎 ${n} 个（${head}；给电脑留 ${keepFreeGB} GB 空闲内存时内存允许 ${lim.mem} 个${n < lim.count ? `；开了第一个以后空闲内存只够再开 ${n - 1} 个` : ''}）`;
  const grow = async () => { if (signal?.aborted || pause?.paused) return null; await pool.start(1); return wrap(); };
  return { engines, ready, note, max: lim.max, grow };
}

/** 后台线程池：固定每组三名参战者求羁绊上限 */
function bondPool({ n, worker, log, pause, signal }) {
  const idle = [], queue = [], waiting = new Map(); let seq = 0, done = 0;
  let closed = false, sleeping = false;
  const pump = () => {
    if (closed || signal?.aborted || !idle.length || !queue.length) return;
    if (pause?.paused) {
      if (!sleeping) {
        sleeping = true;
        pause.wait().then(() => { sleeping = false; pump(); });
      }
      return;
    }
    while (idle.length && queue.length) { const w = idle.pop(), job = queue.shift(); w.job = job.id; w.postMessage(job); }
  };
  const workers = Array.from({ length: Math.max(1, n) }, () => {
    const w = new Worker(new URL('./practicalBondWorker.js', import.meta.url), { workerData: worker });
    w.on('message', (m) => { if (!m.ready) { done++; waiting.get(m.id)?.(m.upper); waiting.delete(m.id); } idle.push(w); pump(); });
    const lost = () => {
      if (w.lost) return;
      w.lost = true;
      const i = idle.indexOf(w);
      if (i >= 0) idle.splice(i, 1);
      waiting.get(w.job)?.(Infinity);
      waiting.delete(w.job);
      if (workers.every(x => x.lost)) {
        for (const job of queue.splice(0)) { waiting.get(job.id)?.(Infinity); waiting.delete(job.id); }
      }
    };
    w.on('error', e => { log('羁绊线程出错：' + e.message); lost(); });
    w.on('exit', lost);
    return w;
  });
  return {
    n: workers.length,
    upper: (ids, line, progress, formChoice) => closed || signal?.aborted || workers.every(w => w.lost) ? Promise.resolve(Infinity) : new Promise((r) => { const id = ++seq; waiting.set(id, r); queue.push({ id, ids, line, progress, formChoice }); pump(); }),
    count: () => done,
    close: () => {
      closed = true;
      for (const resolve of waiting.values()) resolve(Infinity);
      waiting.clear();
      queue.length = 0;
      workers.forEach((w) => w.terminate());
    },
  };
}
