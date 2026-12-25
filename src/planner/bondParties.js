import {supportInputs} from '../core/support.js';
import { optimize } from '../core/optimizer.js';
import { joint } from './bondJoint.js';
import { dropsFor, plus } from './bond.js';

// 全队型礼装的佩戴者互换不改变结果。满绊角色不能吃到单体羁绊，须单独区分。
function positions(inp, free, friend) {
  const ids = inp.cells.map((_, i) => i);
  const support = ids.find(i => inp.cells[i]?.kind === 'support');
  const open = ids.filter(i => !inp.cells[i]);
  const fixed = ids.filter(i => inp.cells[i]?.kind === 'own' && inp.cells[i].ces[0] === 'auto');
  const individual = inp.ownAuto.some(id => inp.ceEff[id]?.to === 'self') &&
    Object.values(inp.servants).some(s => s.b15 === 1);
  if (individual) fixed.sort((a,b) => (inp.servants[inp.cells[b].id].b15 === 1) - (inp.servants[inp.cells[a].id].b15 === 1));
  const capped = fixed.filter(i => inp.servants[inp.cells[i].id].b15 === 1).length;
  const out = [];
  // 能让核心内部选择位置的场合不多拆一遍。
  const spots = support != null ? [support] : !free.length && friend.id === 'auto' ? [-1] :
    [open.find(i=>i<3),open.find(i=>i>=3)].filter(i=>i!=null);
  for (const pos of spots) {
    if (pos >= 0 && inp.supportRow && inp.supportRow !== (pos < 3 ? 'front' : 'back')) continue;
    const cells = inp.cells.slice();
    if (pos >= 0) cells[pos] = { kind: 'support', ...friend.svt, ces: [friend.id, null] };
    const order = open.filter(i=>i!==pos);
    const n = free.length;
    const limit = Math.min(n, fixed.length);
    for (let l = limit; l >= (individual ? Math.min(capped, n) : limit); l--) {
      const optional = n - l;
      if (optional > order.length) continue;
      const front = order.filter(i=>i<3),back = order.filter(i=>i>=3);
      const first = Math.min(optional, front.length);
      for (let k = first; k >= (individual ? Math.max(0, optional-back.length) : first); k--) {
        const use = [...fixed.slice(0,l), ...front.slice(0,k), ...back.slice(0,optional-k)];
        const pinned = cells.slice();
        use.forEach((i,j) => {
          pinned[i] = { ...(pinned[i] ?? {kind:'ownAny'}), ces:[free[j],null] };
        });
        out.push({ b:{...inp,cells:pinned}, use });
      }
    }
  }
  return out;
}

export function bestParties(inp, event, set, friend) {
  const eventCost = [...set.pinned.map(x => x.id), ...set.free].reduce((n,id) => n + inp.ceCost[id], 0);
  const data = new Map();
  const effects = event.servantEffects?.length;
  let mixed = false;
  if (effects) {
    for (const s of Object.values(inp.servants)) {
      const forms = s.forms.map(f => dropsFor(event,s.id,f));
      data.set(s.id, forms);
      const c = inp.cells.find(c => c?.kind === 'own' && c.id === s.id);
      if (!c ? forms.some(f => Object.keys(f.add).length || Object.keys(f.pct).length)
          : c.form == null && forms.some(f => JSON.stringify(f) !== JSON.stringify(forms[0]))) mixed = true;
    }
    if (inp.cells.filter(c => c?.kind === 'own').length === 5 && inp.cells.every(c => c?.kind !== 'own' || c.form != null ||
        data.get(c.id).every(f => JSON.stringify(f) === JSON.stringify(data.get(c.id)[0])))) mixed = false;
  }
  const rows = new Map();
  for (const v of supportInputs(inp)) for (const { b, use } of positions(v,set.free,friend)) {
    const results = mixed ? joint(b, data) : optimize(b).results;
    for (const item of results) {
      const cells = item.layout.cells;
      const drops = plus(...cells.filter(c=>c?.kind==='own').map(c => data.get(c.id)?.[c.form]));
      const key = JSON.stringify(drops);
      if (rows.get(key)?.bond >= item.score) continue;
      rows.set(key, { bond:item.score, cost:item.cost, cells, free:use, eventCost, drops });
    }
  }
  return [...rows.values()];
}
