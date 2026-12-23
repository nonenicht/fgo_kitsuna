// 周回的外层搜索只关心掉落、库存占用、羁绊。活动礼装的副本不按同名合并给一个人。
import { buildInput, DEFAULT_SETTINGS, questCategory, svtAllowed } from '../core/input.js';
import { supportOf, supportFields } from '../core/support.js';
import { phaseOf } from '../core/quest.js';
import { evaluateLayout, ceEffect } from '../core/bond.js';
import { inventory as expandCopies } from '../solver/inventory.js';
import { withRearRange } from '../solver/practicalSettings.js';
import { bestParties } from './bondParties.js';

const auto = x => x === undefined || x === 'auto';
const own = c => c?.kind === 'own' || c?.kind === 'ownAny';
const num = n => Math.max(0, Math.min(5, Math.trunc(Number(n) || 0)));
const tier = mlb => mlb ? 'mlb' : 'normal';
const ceOf = c => c?.ces?.[0];
const pin = c => c?.ceStats?.[0]?.limitCount == null ? null : c.ceStats[0].limitCount >= 4;
export function plus(...sources) {
  const out = { add: {}, pct: {} };
  for (const src of sources) for (const key of ['add', 'pct']) {
    for (const [id, v] of Object.entries(src?.[key] ?? {}))
      if (v) out[key][id] = Math.round(((out[key][id] ?? 0) + v) * 1e8) / 1e8;
  }
  return out;
}
export function dropsFor(event, id, form, support = false) {
  const effects = event.servantEffects?.filter(x => x.id === id && !(support && x.noSupport) &&
    (!x.limits?.length || (form?.appearances?.length && form.appearances.every(a => x.limits.includes(a.lc)))));
  return plus(...(effects ?? []));
}

// 列出可供自动分配的活动礼装多重集。锁定的先扣库存。助战另算。
function packages(inv, stock, eventCEs, cells, ownList) {
  const variants = [];
  for (const id of eventCEs.keys()) for (const mlb of [true, false]) {
    const count = num(stock[id]?.[tier(mlb)]);
    if (count > 0) variants.push({ id, mlb, count, ids: [] });
  }
  for (const [id, b] of inv.builds) {
    const v = variants.find(x => x.id === b.id && x.mlb === b.limitBreak);
    if (v) v.ids.push(id);
  }
  const pinned = [], free = [];
  cells.forEach((c, i) => {
    if (!own(c)) return;
    const id = ceOf(c);
    if (eventCEs.has(id)) pinned.push({ i, id, mlb: pin(c) });
  });
  const picks = [], cases = new Map();
  const max = 5 - cells.filter(c => own(c) && !auto(ceOf(c)) && !eventCEs.has(ceOf(c))).length;
  function emit() {
    const uses = {};
    for (const v of picks) {
      const entry = uses[v.id] ??= { normal: 0, mlb: 0 };
      ++entry[tier(v.mlb)];
    }
    const key = JSON.stringify(uses);
    if (cases.has(key)) return;
    const drops = plus(...picks.map(v => eventCEs.get(v.id)[tier(v.mlb)]));
    cases.set(key, { uses, drops, pinned: pinned.map(x => ({ i: x.i, id: x.code })), free: [...free] });
  }
  function fill(start) {
    emit();
    if (picks.length >= max) return;
    for (let i = start; i < variants.length; i++) {
      const v = variants[i];
      if (!v.count || (ownList && !ownList.has(v.id))) continue;
      picks.push(v);
      free.push(v.ids[--v.count]);
      fill(i);
      ++v.count;
      picks.pop(); free.pop();
    }
  }
  function lock(i) {
    if (i === pinned.length) { fill(0); return; }
    const p = pinned[i];
    for (const v of variants) if (v.id === p.id && v.count && (p.mlb == null || p.mlb === v.mlb)) {
      p.code = v.ids[--v.count];
      picks.push(v); lock(i + 1); picks.pop();
      ++v.count;
    }
  }
  lock(0);
  if (!cases.size) throw Error('锁定的活动礼装超过可用库存，请检查张数和满破状态。');
  return [...cases.values()];
}

function prepare(data, event, quest, settings, account, inventory, restr) {
  const svt = new Map(data.servants.map(c => [c.id, c]));
  const ce = new Map(data.ces.map(c => [c.id, c]));
  const eventCEs = new Map(event.ces.map(c => [c.id, c]));
  const cells = settings.cells ?? [];
  const ss = { ...DEFAULT_SETTINGS, ...settings, cells, questId: quest.id, questPhase: settings.questId === quest.id ? settings.questPhase : null,
    topN: 1, mode: 'team', targetId: null, battleCEs: [],
    ownedCE: { ...settings.ownedCE }, ownedSvt: { ...settings.ownedSvt } };
  if (account?.servants) for (const id of svt.keys()) ss.ownedSvt[id] ??= !!account.servants[id];
  // 名单只限制自动填入的原始礼装，锁定格照常消耗真实库存。空数组表示不自动佩戴。
  const ownList = Array.isArray(settings.plannerOwnCEs) ? new Set(settings.plannerOwnCEs) : null;
  if (Array.isArray(settings.plannerSupportCEs)) {
    ss.supportMode = 'list';
    ss.friendCEs = settings.plannerSupportCEs;
  }
  const ces = {};
  const locks = {};
  for (const c of supportFields(settings)) {
    if (c?.kind === 'support' || c?.kind === 'own') {
      if (c.id && !svt.has(c.id)) throw Error('锁定的从者已不在数据中，请重新选择。');
      if (c.id && !svtAllowed(quest, svt.get(c.id), restr)) throw Error('锁定的从者不符合关卡限制。');
    }
    const id = ceOf(c);
    if (Number.isInteger(id) && !ce.has(id)) throw Error('锁定的礼装已不在数据中，请重新选择。');
    if (Number.isInteger(id) && own(c)) locks[id] = (locks[id] ?? 0) + 1;
  }
  for (const [id, row] of ce) {
    if (eventCEs.has(id)) {
      const copies = [];
      for (const mlb of [false, true]) for (let j = 0; j < num(inventory[id]?.[tier(mlb)]); j++)
        copies.push({ lv: 1, limitCount: mlb ? 4 : 0 });
      ces[id] = { count: copies.length, copies };
      ss.ownedCE[id] = false; // 由周回规划选择，普通羁绊礼装补位时不再选
    } else if (row.bond || locks[id]) {
      const a = account?.ces?.[id];
      const count = num(account?.ces ? (a?.count ?? a?.copies?.length ?? 0)
        : ownList || ss.ownedCE[id] !== false ? 1 : 0);
      if (ownList) ss.ownedCE[id] = ownList.has(id) && count > 0;
      else if (account?.ces && !count) ss.ownedCE[id] = false;
      if ((locks[id] ?? 0) > count) throw Error('锁定的 ' + (row.cn || row.jp || id) + ' 超过持有张数。');
      if (count) ces[id] = { count, copies: Array.from({ length: count }, (_, i) =>
        a?.copies?.[i] ?? { lv: 1, limitCount: a?.limitCount ?? (ss.ceMlb[id] === false ? 0 : 4) }) };
    }
  }
  ss.cells = cells.map(c => own(c) && eventCEs.has(ceOf(c)) ?
    { ...c, ces: [null, null], ceStats: undefined, copyIndex: undefined } : c);
  const ss2 = withRearRange(ss, { data, quest, restr, questCategory });
  const inv = expandCopies(data, { ces }, ss2);
  const { inp, error } = buildInput(inv.data, inv.settings, restr);
  if (error) throw Error(error);
  for (const [id, b] of inv.builds) {
    if (!eventCEs.has(b.id)) continue;
    const row = ce.get(b.id);
    inp.ceCost[id] = row.cost;
    inp.ceEff[id] = ceEffect(row, b.limitBreak, false);
  }
  const isEvent = id => eventCEs.has(inv.real(id));
  inp.ownAuto = inp.ownAuto.filter(id => !isEvent(id) && (!ownList || ownList.has(inv.real(id))));
  inp.supAuto = inp.supAuto.filter(id => !isEvent(id));
  return { inp, inv, eventCEs, ce, svt, ownList };
}

function friendChoices(ctx, event, settings, supports, allowBondSupport, restr) {
  const { inp, eventCEs, ce, svt } = ctx;
  const s = supportOf(settings);
  const id = ceOf(s);
  const fixed = (id, mlb) => ({ id, mlb, eff: ceEffect(ce.get(id), mlb, true), drops: eventCEs.get(id)?.[tier(mlb)] });
  let list = [];
  if (restr?.npcSupport) list = [fixed(null, false)];
  else if (!auto(id)) list = [fixed(id, pin(s) ?? true)];
  else {
    if (allowBondSupport && inp.supAuto.length) list.push({ id: 'auto' });
    for (const c of supports) {
      if (!ce.has(c.id)) throw Error('助战礼装不在数据库中，请重新选择。');
      list.push(fixed(c.id, c.mlb !== false));
    }
    if (!list.length) list.push(fixed(null, false));
  }
  const form = s?.id ? s.form ?? settings.forms?.[s.id] ?? 0 : null;
  const bonus = !restr?.npcSupport && s?.id ? dropsFor(event, s.id, svt.get(s.id)?.forms?.[form], true) : null;
  for (const x of list) {
    x.drops = plus(x.drops, bonus);
    x.svt = s?.id ? { id: s.id, form } : {};
    if (x.id !== 'auto') inp.supEff[x.id] = x.eff;
  }
  return list;
}

// 一些活动的从者也会改变掉落。只列不同掉落向量，不在局数问题中排列所有六人。
// 只在求下界时放宽 Cost、出战资格和跨阶段前排一致性。已指定的助战由 friendChoices 计入。
function dropVectors(ctx,event,settings,restr){
  if(!event.servantEffects?.length)return [plus()];
  const cells=settings.cells??[],fixed=cells.filter(c=>own(c)&&c.id);
  const free=5-fixed.length,locked=new Set(fixed.map(c=>c.id));
  const variants=(s,form,support=false)=>(form==null?s.forms:[s.forms[form]]).map(f=>dropsFor(event,s.id,f,support));
  const put=(m,g)=>m.set(JSON.stringify(['add','pct'].map(k=>Object.entries(g[k]).sort())),g);
  const product=(a,b)=>{
    const m=new Map();
    for(const x of a)for(const y of b)put(m,plus(x,y));
    return [...m.values()];
  };
  let base=[plus()];
  for(const c of fixed)base=product(base,variants(ctx.svt.get(c.id),c.form));
  const friends=new Map(),dp=Array.from({length:free+1},()=>new Map());
  put(dp[0],plus());put(friends,plus());
  const borrow=!restr?.npcSupport&&!supportOf(settings)?.id;
  // 每个己方编号至多选一种形态。锁前排和其他明确锁定在实际配队时再次核对。
  for(const id of new Set(event.servantEffects.map(x=>x.id))){
    const s=ctx.svt.get(id);if(!s)continue;
    if(borrow)for(const x of variants(s,null,true))put(friends,x);
    if(locked.has(id)||!free||settings.ownedSvt?.[id]===false)continue;
    const choices=variants(s,null);
    for(let i=free;i>0;i--)for(const x of dp[i-1].values())for(const y of choices)put(dp[i],plus(x,y));
  }
  return product(product(base,dp.flatMap(m=>[...m.values()])),[...friends.values()]);
}

// 只放宽从者和 Cost，沿用原规划器的礼装库存、锁定格和助战借用范围。
// free 是非活动礼装格数，仅用于寻找排程，绝不当作实际羁绊。
export function dropOptions({data,event,quest,settings,account,inventory,supports=[],allowBondSupport=true,restr}){
  const ctx=prepare(data,event,quest,settings,account,inventory,restr);
  const sets=packages(ctx.inv,inventory,ctx.eventCEs,settings.cells,ctx.ownList);
  const friends=friendChoices(ctx,event,settings,supports,allowBondSupport,restr);
  const options=[];
  const extras=dropVectors(ctx,event,settings,restr);
  for(const set of sets)for(const friend of friends)for(const bonus of extras){
    const left=5-set.free.length-set.pinned.length;
    const free=left+Number(!ctx.eventCEs.has(friend.id));
    options.push({uses:set.uses,...plus(set.drops,friend.drops,bonus),free,left,bond:0});
  }
  return options;
}

// 只在保持所需库存不变时合并。今天只有一张普通礼装，明天才满破的两套不能互相覆盖。
export function buildOptions(input) {
  return prepareOptions(input,false)(input.matchDrops);
}

// 同一前排的几个候选排程只改变掉落筛选。一次建立礼装副本与助战选择，不跨前排、库存或锁定复用。
export function prepareOptions({ data, event, quest, settings = {}, account, inventory = {},
  supports = [], allowBondSupport = true, restr = null, onProgress, variableIds }, cacheParties=true) {
  if (!quest || (event.quests && !event.quests.some(q => q.id === quest.id))) throw Error('请选择本活动中的关卡。');
  restr ??= quest.r?.[phaseOf(quest,settings.questId===quest.id ? settings.questPhase : null)[0]] ?? null;
  const ctx = prepare(data, event, quest, settings, account, inventory, restr);
  const { inp, inv, eventCEs } = ctx;
  const sets = packages(inv, inventory, eventCEs, settings.cells ?? [], ctx.ownList);
  const friends = friendChoices(ctx, event, settings, supports, allowBondSupport, restr);
  const changing = variableIds == null ? null : [...new Set(variableIds)];
  const parties = cacheParties ? new Map() : null;
  const base = { inp, inv, event, sets, friends, changing, onProgress, parties };
  return matchDrops => priceOptions(base, matchDrops);
}

function priceOptions({ inp: base, inv, event, sets, friends, changing, onProgress, parties }, matchDrops) {
  // 助战礼装可能同时允许满破和未满破，各轮报价要从同一份效果表出发。
  const inp = { ...base, supEff: { ...base.supEff } };
  const out = new Map();
  const buckets = new Map();
  const unique = new Map();
  for (const set of sets) for (const friend of friends) {
    const drops=plus(set.drops,friend.drops);
    if(matchDrops&&!event.servantEffects?.length&&!matchDrops(drops,set.uses))continue;
    // 没有羁绊效果的活动礼装可共用占位。全队收益只随已用格数和总 Cost 变化。
    const key = JSON.stringify([set.free.length, set.pinned.map(x => [x.i, inp.ceEff[x.id]]),
      set.free.map(id => inp.ceEff[id]), friend.id === 'auto' ? 'auto' : friend.eff]);
    const cost = set.free.reduce((s, id) => s + inp.ceCost[id], 0) +
      set.pinned.reduce((s, p) => s + inp.ceCost[p.id], 0);
    const usage = changing ? changing.map(id=>set.uses[id]) : set.uses;
    const sig = JSON.stringify([key, drops, usage]);
    if (!unique.has(sig) || cost < unique.get(sig).cost) unique.set(sig, { key, set, friend, cost, usage });
  }
  for (const x of unique.values()) {
    if (!buckets.has(x.key)) buckets.set(x.key, []);
    buckets.get(x.key).push(x);
  }
  let count = 0;
  for (const all of buckets.values()) {
    const cache = new Map();
    for (const { set, friend, cost, usage } of all.sort((a,b) => a.cost - b.cost)) {
      if (friend.id !== 'auto') inp.supEff[friend.id] = friend.eff;
      const cells = inp.cells.slice();
      for (const p of set.pinned) cells[p.i] = { ...cells[p.i], ces: [p.id, null] };
      const hasFriend = cells.findIndex(c => c?.kind === 'support');
      if (hasFriend >= 0) cells[hasFriend] = { kind: 'support', ces: [friend.id, null] };
      const b = { ...inp, cells, staticStock: changing?.length === 0 };
      if (!cache.has(cost)) {
        const previous = [...cache.values()].at(-1);
        if (previous?.every(x => x.cost - x.eventCost + cost <= inp.costLimit)) {
          cache.set(cost, previous);
        } else {
          // 单独规划只报价一次，不需要跨轮缓存。
          if(!parties)cache.set(cost,bestParties(b,event,set,friend));
          else {
            // 仅复用同一组礼装、同一助战及有效效果表。重建时仍逐项核算全队羁绊。
            const key = JSON.stringify([set.free, set.pinned, friend.id, friend.mlb,
              friends.map(f => inp.supEff[f.id])]);
            if (!parties.has(key)) parties.set(key, bestParties(b, event, set, friend));
            cache.set(cost, parties.get(key));
          }
        }
      }
      for (const row of cache.get(cost)) {
        const layout = { cells: row.cells.map((c,i) => {
          if (c?.kind === 'support') return { ...c, ...friend.svt, ces: [friend.id === 'auto' ? c.ces[0] : friend.id] };
          if (c?.kind !== 'own') return c;
          const j = row.free.indexOf(i), fixed = set.pinned.find(p => p.i === i);
          return { ...c, ces: [fixed?.id ?? (j < 0 ? ceOf(c) : set.free[j]), null] };
        }) };
        const drops = plus(row.drops, set.drops, friend.drops);
        const key = JSON.stringify([drops, usage]);
        if (out.get(key)?.bond >= row.bond) continue;
        const score = evaluateLayout(b, layout);
        if (score.problems.length || score.total !== row.bond || !Number.isSafeInteger(score.total))
          throw Error('周回羁绊编成核对失败。' + score.problems.join('、'));
        layout.cells = inv.restore(layout.cells).map(c => {
          if (c?.kind === 'support') {
            const mlb = friend.mlb ?? true;
            return { ...c, ...friend.svt, ceBuilds: [ceOf(c) == null ? null : { id: ceOf(c), limitCount: mlb ? 4 : 0, limitBreak: mlb }] };
          }
          if (c?.kind !== 'own') return c;
          const original = inp.servants[c.id].formIdxMap[c.form ?? 0];
          return { ...c, form: original };
        });
        out.set(key, { layout, bond: score.total, cost: score.cost, uses: set.uses, ...drops });
      }
    }
    onProgress?.(++count, buckets.size);
  }
  if (!out.size && matchDrops) return [];
  if (!out.size) throw Error('无法组成队伍，请检查 Cost、助战空位、持有从者与礼装锁定。');
  const values = [...out.values()];
  // 库存始终不变时，多拿材料或点数不会提前合并礼装。此时才能跨掉落档淘汰。
  if (changing?.length !== 0) return values;
  const keep = [];
  for (const v of values.sort((a,b) => b.bond - a.bond)) {
    const keys = Object.keys(v.add), pts = Object.keys(v.pct);
    if (!keep.some(k => keys.every(id => (k.add[id] ?? 0) >= v.add[id]) &&
        pts.every(id => (k.pct[id] ?? 0) >= v.pct[id]))) keep.push(v);
  }
  return keep;
}
