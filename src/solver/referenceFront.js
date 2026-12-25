import {supportMoves} from '../core/support.js';
// 普通多面本的参考打法（SPEC 第 10 节 2026-12-11，用户：“把参考打法做到最简单”）。
// 只填前排三位（可以有一位助战）和可选的礼装。不验证打法，当作已知能过：
// 前排就是这三人时的最大羁绊作为下限，搜索只找比它高的（practicalRun.js 的 referenceFloor）。
// 礼装：选了的等同编队锁定，要填突破次数和等级（ceStats.js）；'auto' 由羁绊计算挑；null 不带。
// 存法沿用原来的参考打法（settings.referenceByQuest[关卡]：六格 cells 加每面操作 waves），这里只读 cells[0..2]，
// 旧的存档照样能读。网页和本机服务共用，不依赖 Node。
import { svtAllowed } from '../core/input.js';
import { ceStatsError, isCE } from './ceStats.js';
import { lockedFront, locksForParty } from './lockedFront.js';

const normCe = (x) => (x === undefined || x === 'auto' ? 'auto' : x === null ? null : isCE(x) ? x : 'auto');

/** 前排三位：[{ kind: 'own' | 'support', id（没选是 null）, ce（'auto' / null / 礼装编号）, stats（突破和等级） }] */
export function referenceFront(reference) {
  const cells = Array.isArray(reference?.cells) ? reference.cells : [];
  return [0, 1, 2].map((i) => {
    const c = cells[i];
    return { kind: c?.kind === 'support' ? 'support' : 'own', id: Number.isSafeInteger(c?.id) ? c.id : null,
      ce: normCe(c?.ces?.[0]), stats: c?.ceStats?.[0] ?? null };
  });
}

// 编队格子的位置名（和编队页一样：前排 1～3、后排 1～3）
const at = (i) => (i < 3 ? '前排 ' : '后排 ') + (i % 3 + 1);
const sameStats = (a, b) => a?.limitCount === b?.limitCount && a?.lv === b?.lv;
// “程序选人 + 交给程序选礼装”的格子、没选从者的己方格和留空一样（buildInput 的规则）
const free = (c) => !c || (c.kind === 'ownAny' && normCe(c.ces?.[0]) === 'auto') || (c.kind === 'own' && c.id == null);

/**
 * 参考打法的前排三人放进编队六格（编队里其他锁定照样生效）。前排谁站哪格不影响羁绊，
 * 只有编队前排锁了格子时才要配对：锁定的己方从者必须是参考里的同一位，助战格必须放参考里的助战，
 * “程序选人 + 指定礼装”的格子放参考里的一位己方从者。礼装：一边交给程序选时用另一边的，两边都定了要一样。
 * 返回 { variants（几种六格，前排三格都填好；羁绊不同的才各留一份）, problem（对不上时的说明） }。
 * nameOf(id)：报错时的从者名字。
 */
export function referenceCells(reference, teCells = [], nameOf = (id) => '#' + id, supportLock = null) {
  const front = referenceFront(reference);
  const cells = Array.from({length:6},(_,i)=>teCells?.[i]??null);
  const base = referenceAt(front,cells,nameOf,supportLock);
  const row=front.some(m=>m.kind==='support')?'front':'back';
  const variants=base.variants.slice();
  for (const move of supportMoves(cells,supportLock,row,true))
    variants.push(...referenceAt(front,move.cells,nameOf,supportLock).variants);
  return variants.length?{variants,problem:null}:base;
}
function referenceAt(front,cells,nameOf,supportLock){
  const te = locksForParty(cells,front,supportLock);
  const fail = (problem) => ({ variants: [], problem });
  const sup = front.findIndex((m) => m.kind === 'support');
  const teSup = te.findIndex((c) => c?.kind === 'support');
  if (sup >= 0 && supportLock?.id != null && front[sup].id !== supportLock.id)
    return fail('参考打法的助战与指定的助战从者不符');
  for (let i = 3; i < 6; i++) {
    const c = te[i];
    if (c?.kind === 'own' && front.some((m) => m.kind==='own' && m.id === c.id)) return fail(`参考打法：编队${at(i)} 锁定了 ${nameOf(c.id)}，参考打法又把他放在前排`);
  }
  if (teSup >= 3 && sup >= 0) return fail(`参考打法：编队里助战锁在${at(teSup)}，前排里不能有助战`);
  for (let i = 0; i < 3; i++) {
    const c = te[i];
    if (c?.kind === 'own' && c.id != null && !front.some((m) => m.kind === 'own' && m.id === c.id))
      return fail(`参考打法：编队${at(i)} 锁定了 ${nameOf(c.id)}，前排里要有他（己方）`);
    if (c?.kind === 'support') {
      if (sup < 0) return fail(`参考打法：编队${at(i)} 是助战位，前排里要有一位助战`);
      if (c.id != null && c.id !== front[sup].id) return fail(`参考打法：编队${at(i)} 锁定的助战是 ${nameOf(c.id)}，参考打法的助战要一样`);
    }
  }
  // 前排没有助战：助战放后排，后排要有空格（或者编队已经把助战锁在后排）
  if (sup < 0 && teSup < 0 && ![3, 4, 5].some((i) => free(te[i]))) return fail('参考打法：前排没有助战，编队后排三格又都锁定了，助战没有位置');

  let clash = null;
  // 参考里的一位 m 放进编队第 i 格（锁定 c）。放不进返回 null
  function merge(m, c, i) {
    if (free(c) && m.kind === 'support' && supportLock) c = supportLock;
    if (!free(c)) {
      if (c.kind === 'own' && (m.kind !== 'own' || m.id !== c.id)) return null;
      if (c.kind === 'ownAny' && m.kind !== 'own') return null;
      if (c.kind === 'support' && (m.kind !== 'support' || (c.id != null && c.id !== m.id))) return null;
      if (!['own', 'ownAny', 'support'].includes(c.kind)) return null;
    }
    let ce = m.ce, stats = m.stats;
    const pin = free(c) ? 'auto' : normCe(c.ces?.[0]);
    if (pin !== 'auto') {
      const pinStats = c.ceStats?.[0] ?? null;
      if (ce === 'auto') { ce = pin; stats = pinStats; }
      else if (ce !== pin || (isCE(ce) && !sameStats(stats, pinStats))) {
        clash ??= `参考打法：${nameOf(m.id)} 的礼装和编队${at(i)} 锁定的不一样`;
        return null;
      }
    }
    const lock = isCE(ce) && stats ? { ceStats: [stats, null] } : {};
    if (m.kind === 'support') return { kind: 'support', id: m.id, ces: [ce, null], ...lock };
    // 编队里给这位指定了形态的照旧；没指定的不写（和组队时一样，按找打法用的再临形态算羁绊）
    return { kind: 'own', id: m.id, ...(c?.kind === 'own' && c.form != null && { form: c.form }), ces: [ce, null], ...lock };
  }
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const seen = new Set(), variants = [];
  for (const p of perms) {
    const cells = te.map((c) => (free(c) ? null : c));
    let ok = true;
    for (let i = 0; i < 3 && ok; i++) {
      const cell = merge(front[p[i]], te[i], i);
      if (cell) cells[i] = cell; else ok = false;
    }
    if (!ok) continue;
    // 前排里谁在哪格不影响羁绊：前排三格的内容一样（不看顺序）就只留一份
    const sig = JSON.stringify(cells.slice(0, 3).map((c) => JSON.stringify(c)).sort());
    if (seen.has(sig)) continue;
    seen.add(sig);
    variants.push(cells);
  }
  if (!variants.length) return fail(clash ?? '参考打法：前排三人和编队里锁定的前排格子对不上');
  return { variants, problem: null };
}

/**
 * 参考打法哪里填得不对（对了或没启用返回 null）。页面开算前查，本机服务开算时再查一次（practicalRun.js）。
 * ctx：quest（数据里的关卡）、restr（编成限制）、account（看己方有没有这位）、cells（编队六格，查和锁定冲不冲突）、
 *   scope（助战位置 front / back / global）、supports（可借助战：编号或从者）、participants（参与的从者，账号里没有、填了配置的也算）、
 *   owned(id)（不给就看 account.servants）。没给的那一项不查。
 */
export function referenceProblems(data, reference, ctx = {}) {
  if (!reference?.enabled) return null;
  const { quest = null, restr = null, account = null, cells = null, scope = null, supports = null, participants = null, owned = null } = ctx;
  const front = referenceFront(reference);
  const svt = new Map((data?.servants ?? []).map((x) => [x.id, x]));
  const nameOf = (id) => { const x = svt.get(id); return x ? x.mc ?? x.cn ?? x.jp ?? String(id) : '#' + id; };
  const n = front.filter((m) => m.id != null).length;
  if (n < 3) return `参考打法：前排三位都要选（现在选了 ${n} 位）`;
  for (const [i, m] of front.entries()) if (!svt.has(m.id)) return `参考打法：前排 ${i + 1} 找不到这位从者（#${m.id}）`;
  const pins=lockedFront(cells);
  if(restr?.uniqueSvtOnly && front.some(m=>m.kind==='support'&&cells?.some(c=>c?.kind==='own'&&c.id===m.id)))return '参考打法：这个关卡不能重复编入同一位从者';
  if (new Set(front.map((m) => pins&&!restr?.uniqueSvtOnly?m.kind+'/'+m.id:m.id)).size < 3) return '参考打法：同一位从者不能选两次';
  const sups = front.filter((m) => m.kind === 'support');
  if (sups.length > 1) return '参考打法：前排最多一位助战';
  const mine = owned ?? ((id) => !!account?.servants?.[id]);
  const pool = participants ? new Set(participants) : null;
  for (const [i, m] of front.entries()) {
    const who = `参考打法：前排 ${i + 1} 的 ${nameOf(m.id)} `;
    if (quest && !svtAllowed(quest, svt.get(m.id), restr)) return who + '不能编入这个关卡';
    if (m.kind === 'own' && !mine(m.id) && !pool?.has(m.id)) return who + '账号里没有';
  }
  if (scope === 'back' && sups.length) return '参考打法：助战位置是“后排”，前排里不能有助战';
  if (scope === 'front' && !sups.length) return '参考打法：助战位置是“前排”，前排里要有一位助战';
  if (supports) {
    const ok = new Set(supports.map((x) => x?.id ?? x));
    for (const [i, m] of front.entries()) if (m.kind === 'support' && !ok.has(m.id)) return `参考打法：前排 ${i + 1} 的 ${nameOf(m.id)} 不在可借助战里`;
  }
  for (const [i, m] of front.entries()) {
    if (!isCE(m.ce)) continue;
    const ce = data.ces?.find((c) => c.id === m.ce);
    if (!ce) return `参考打法：前排 ${i + 1} 的礼装找不到（#${m.ce}）`;
    const why = ceStatsError(data, m.ce, m.stats);
    if (why) return `参考打法：前排 ${i + 1} 的礼装 ${ce.cn || ce.jp}：${why}`;
  }
  if (cells) {
    const r = referenceCells(reference, cells, nameOf, ctx.supportLock);
    if (r.problem) return r.problem;
  }
  return null;
}
