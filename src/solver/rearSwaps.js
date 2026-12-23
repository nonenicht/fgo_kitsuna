// 后排“可换成”（SPEC 第 10 节 2026-12-07）：一条实战结果的后排，每一格单独换成别的从者或礼装，
// 羁绊完全不变的列出来。羁绊用搜索核对分数的同一套计算（searchSettings + prepareSupport + buildInput +
// evaluateLayout），先确认能按原条件算回这条结果的羁绊，不对就报错，不列任何可换成。
// 不换人的实战榜仅模拟前排，等分的后排替换不用重放。旧版六格模拟结果仍保留逐项核验。
import { buildInput, svtAllowed } from '../core/input.js';
import { evaluateLayout } from '../core/bond.js';
import { phaseOf } from '../core/quest.js';
import { supportFields } from '../core/support.js';
import { prepareSupport, lockedSupportMlb } from './supportLayouts.js';
import { searchSettings } from './search.js';
import { createSupportConfig, supportCeLocks } from './supportConfig.js';
import { replayRequest } from './substitutes.js';
import { locksForParty } from './lockedFront.js';

function context({ entry, quest, account, settings, data, restr }) {
  const q = data.quests.find((x) => x.id === quest.id);
  if (!q) throw Error('关卡不在当前数据中');
  const [phase] = phaseOf(q, quest.phase);
  const rq = q.kind ? null : q.r?.[phase] ?? restr ?? null;
  const ctx = searchSettings({ account, settings, data, questId: q.id, phase });
  // 结果里存的是真实礼装编号和副本练度；搜索内部按副本拆成不同编号。
  // 编队锁定的格子用这次锁定的编号，其余按练度和突破找回同一种副本（inventory.js 的 internal）。
  const original = ctx.inv.internal(entry.layout);
  // 助战礼装满不满破：结果里存的；没存时按编队助战格锁定的礼装填的突破（SPEC 第 10 节 2026-12-11）
  const supportMlb = entry.supportMlb ?? lockedSupportMlb(supportFields(ctx.s), q.kind === 'grand' ? 2 : 1);
  const prepared = prepareSupport(ctx.data, { ...ctx.s, cells: original, supportMlb });
  const built = buildInput(prepared.data, prepared.settings, rq);
  if (built.error) throw Error(built.error);
  const inp = built.inp;
  // 结果中的 form 是原始形态下标，evaluateLayout 读的是本次 buildInput 裁过的形态表。
  const internal = original.map(c => {
    if (c?.kind !== 'own' || c.form == null) return c;
    const form = inp.servants[c.id]?.formIdxMap?.indexOf(c.form);
    if (!(form >= 0)) throw Error('这套编成的再临或灵衣和当前设置不符，请重新计算');
    return form === c.form ? c : { ...c, form };
  });
  const evaluate = (cells) => evaluateLayout(inp, { cells: prepared.encode(cells) });
  return { q, rq, ctx, inp, internal, evaluate };
}

/** 后排每一格单独换，羁绊不变的候选。返回 { slots: [{ index, kind, svt, svtAlts, ces: [{ k, id, alts }] }], cost, costLimit } */
export function rearAlternatives({ entry, quest, account, settings, data, locks = {}, restr }) {
  if (settings?.cells) settings={...settings,cells:locksForParty(settings.cells,entry.layout,settings.supportLock)};
  const { q, rq, ctx, inp, internal, evaluate } = context({ entry, quest, account, settings, data, restr });
  const base = evaluate(internal);
  // 结果里的 scoreDetails 是搜索核对过的完整分数（特定从者模式下 bond 只是显示用的本人羁绊）
  const expected = entry.scoreDetails?.value ?? entry.bond;
  if (base.problems.length || base.value !== expected)
    throw Error('按这次计算的条件算不回这条结果的羁绊（' + (base.problems.join('，') || base.value + ' ≠ ' + expected) + '），请重新计算后再看可换成');
  const real = (v) => ctx.inv.real(v);
  const same = (cells) => { const r = evaluate(cells); return !r.problems.length && r.value === base.value; };
  const pinned = settings?.cells ?? [];
  const inTeam = new Set(internal.filter((c) => c?.kind === 'own').map((c) => c.id));
  const slots = [];
  for (let i = 3; i < 6; i++) {
    const c = internal[i];
    if (!c || c.kind === 'npc') continue;
    const lock = pinned[i] ?? (c.kind === 'support' ? settings?.supportLock : null);
    const slot = { index: i, kind: c.kind, ces: [] };
    if (c.kind === 'own') {
      slot.svt = c.id;
      // 编队里锁定了这一格的从者，就不换人
      if (!(lock?.kind === 'own' && lock.id != null)) {
        slot.svtAlts = inp.pool.filter((id) => !inTeam.has(id) && inp.servants[id]).filter((id) => {
          // 形态（再临、灵衣）会改变特性：每一种形态羁绊都不变才列出，战斗里用哪种形态都行
          const n = inp.servants[id].forms.length;
          for (let f = 0; f < n; f++) {
            const cells = internal.map((x, j) => (j === i ? { ...x, id, form: f } : x));
            if (!same(cells)) return false;
          }
          return true;
        });
      } else slot.svtAlts = [];
      (c.ces ?? []).forEach((ce, k) => {
        // “程序选从者 + 指定礼装”的格子：人可以换，第一个礼装位（包括“不带”）不能换
        const locked = (lock?.kind === 'own' && lock.ces?.[k] !== undefined && lock.ces[k] !== 'auto') || (lock?.kind === 'ownAny' && k === 0);
        const usedCE = new Set(internal.flatMap((x, j) => (x?.kind === 'own' ? x.ces.filter((y, kk) => y != null && !(j === i && kk === k)) : [])));
        const pool = [null, ...inp.ownAuto].filter((v) => v !== ce && !usedCE.has(v));
        const alts = [];
        const seen = new Set();
        if (!locked) for (const v of pool) {
          const key = v == null ? null : real(v);
          if (seen.has(key) || key === real(ce)) continue;
          const cells = internal.map((x, j) => (j === i ? { ...x, ces: x.ces.map((y, kk) => (kk === k ? v : y)) } : x));
          if (same(cells)) { seen.add(key); alts.push({ id: key, internal: v, build: v == null ? null : ctx.inv.builds.get(v) ?? null }); }
        }
        slot.ces.push({ k, id: ce == null ? null : real(ce), alts });
      });
    } else {
      // 助战本人不拿羁绊；只有礼装突破按助战设定可能不同，突破一样的才算羁绊不变（和替代助战复核一样）
      slot.svt = entry.support;
      const grandQuest = q.kind === 'grand';
      const allowed = data.servants.filter((sv) => svtAllowed(q, sv, rq) && (!locks.supportIds || locks.supportIds.includes(sv.id)));
      // 助战格锁定的礼装按填的突破，谁来借都一样（supportConfig.js 的 supportCeStats）
      const slots = grandQuest ? 2 : 1;
      const cfg = createSupportConfig({ ...locks, ...supportCeLocks(supportFields(ctx.s), slots) }, { grandQuest, supports: allowed, data, supportSlots: slots });
      // 新实战计算的结果后排助战不指定是哪一位（只看礼装，SPEC 第 10 节 2026-12-10）：这时不列“换成别的助战”
      const mlb = entry.support == null ? null : cfg.profile(entry.support).ceMlb;
      slot.svtAlts = mlb == null || (lock?.kind === 'support' && (lock.id != null || locks.supportIds?.length === 1)) ? [] : allowed.map((sv) => sv.id)
        .filter((id) => id !== entry.support && (c.ces ?? []).every((ce, k) => ce == null || cfg.profile(id).ceMlb[k] === mlb[k]));
      (c.ces ?? []).forEach((ce, k) => {
        const locked = lock?.kind === 'support' && lock.ces?.[k] !== undefined && lock.ces[k] !== 'auto';
        const alts = [];
        if (!locked) for (const v of inp.supAuto) {
          if (v === ce) continue;
          const cells = internal.map((x, j) => (j === i ? { ...x, ces: x.ces.map((y, kk) => (kk === k ? v : y)) } : x));
          if (same(cells)) alts.push({ id: v });
        }
        slot.ces.push({ k, id: ce, alts });
      });
    }
    slots.push(slot);
  }
  return { slots, cost: base.cost, costLimit: inp.costLimit ?? null, bond: base.value };
}

/**
 * 换了后排一格以后，用同一套打法重放的请求。swap: { index, svt?: id, ce?: { k, id, build } }。
 * 换上的从者按账号现有练度出击（后排不培养）；其他格照原结果。
 */
export function rearReplayRequest({ entry, quest, account, data, locks = {}, swap }) {
  const i = swap?.index;
  const cell = entry.layout[i];
  if (!Number.isInteger(i) || i < 3 || i > 5 || !cell) throw Error('只能换后排有人的格子');
  const layout = entry.layout.map((c) => c && { ...c, ces: c.ces ? [...c.ces] : c.ces, ...(c.ceBuilds && { ceBuilds: [...c.ceBuilds] }) });
  let support = entry.support;
  if (cell.kind === 'own') {
    if (swap.svt != null) { layout[i].id = swap.svt; delete layout[i].battleForm; delete layout[i].form; }
    if (swap.ce) {
      layout[i].ces[swap.ce.k] = swap.ce.id;
      layout[i].ceBuilds ??= layout[i].ces.map(() => null);
      layout[i].ceBuilds[swap.ce.k] = swap.ce.id == null ? null : swap.ce.build ?? null;
    }
  } else if (cell.kind === 'support') {
    if (swap.svt != null) { support = swap.svt; delete layout[i].battleForm; }
    if (swap.ce) layout[i].ces[swap.ce.k] = swap.ce.id;
  } else throw Error('这一格不能换');
  return replayRequest({ entry: { ...entry, layout }, quest, data, account, locks, support, fresh: [i] });
}
