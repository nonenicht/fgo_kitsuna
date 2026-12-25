// 暴力穷举：枚举所有合法编队，用独立求值器 evaluateLayout 计算，返回最高分。只用于小规模对拍。
import { evaluateLayout } from '../src/core/bond.js';

export function bruteForce(inp) {
  const cells0 = inp.cells;
  // 独立枚举让位者，不能用求解器自己的站位推导当作对拍答案。
  if(inp.supportPick && !inp.noMove && !cells0.some(c=>c?.kind==='support') && cells0.some(c=>c?.kind==='ownAny')){
    let result=bruteForce({...inp,noMove:true});
    for(let i=0;i<6;i++)if(cells0[i]?.kind==='ownAny'){
      for(let j=0;j<6;j++)if(!cells0[j]&&(j<3)!==(i<3)){
        const cells=cells0.slice();cells[j]=cells[i];cells[i]={...inp.supportPick,kind:'support'};
        const next=bruteForce({...inp,cells,noMove:true});
        const count=next.count+result.count;
        result={...(next.best>result.best?next:result),count};
      }
    }
    return result;
  }
  const empties = [];
  cells0.forEach((c, i) => { if (!c) empties.push(i); });
  // 程序选从者、礼装指定的格子：只能由己方成员站，站的人普通礼装位就是指定的礼装
  const anyCells = [];
  cells0.forEach((c, i) => { if (c?.kind === 'ownAny') anyCells.push(i); });
  const lockedIds = cells0.filter((c) => c?.kind === 'own').map((c) => c.id);
  const forced = (inp.forced ?? []).filter((id) => !lockedIds.includes(id));
  const pool = inp.pool.filter((id) => !lockedIds.includes(id) && !forced.includes(id));
  const hasSupport = cells0.some((c) => c?.kind === 'support');
  let best = -Infinity, bestLayout = null, count = 0;

  const ownAuto = inp.ownAuto;
  const supSlots = inp.supportSlots ?? 1;

  const tryLayout = (cells) => {
    if(inp.priorityFront){
      for(let i=0;i<3;i++){
        const member=cells[i];
        if(!member || !(member.kind==='support'||member.kind==='own'&&inp.priorityFront.has(member.id)))return;
      }
    }
    // 形态 × 礼装
    const own = cells.map((c, i) => (c?.kind === 'own' ? i : -1)).filter((i) => i >= 0);
    const formChoices = own.map((i) => {
      const c = cells[i];
      const n = inp.servants[c.id].forms.length;
      return c.form != null ? [c.form] : [...Array(n).keys()];
    });
    // 礼装位：[格子, 槽位]
    const slots = [];
    for (const i of own) {
      const c = cells[i];
      const locks = c.ces ?? ['auto', 'auto'];
      slots.push([i, 0, locks[0]]);
      if (inp.grandQuest && c.id === inp.grandId) slots.push([i, 1, locks[1]]);
    }
    const supIdx = cells.findIndex((c) => c?.kind === 'support');
    const supLocks = cells[supIdx].ces ?? Array(supSlots).fill('auto');
    const lockedOwnCEs = new Set(slots.filter((s) => s[2] !== 'auto' && s[2] != null).map((s) => s[2]));
    const avail = ownAuto.filter((id) => !lockedOwnCEs.has(id));

    const formRec = (k, forms, cost = 0) => {
      if (k === own.length) { ceRec(0, forms, [], new Set()); return; }
      const sv = inp.servants[cells[own[k]].id];
      for (const f of formChoices[k]) {
        // 独立按出战形态扣费。费用非负，光从者就超出上限的分支无需枚举礼装。
        const next = cost + (sv.forms[f].cost ?? sv.cost);
        if (next > inp.costLimit) continue;
        forms.push(f); formRec(k + 1, forms, next); forms.pop();
      }
    };
    const ceRec = (k, forms, assign, used) => {
      if (k === slots.length) { supRec(0, forms, assign, []); return; }
      const lock = slots[k][2];
      const opts = lock === 'auto' ? [null, ...avail.filter((id) => !used.has(id))] : [lock];
      for (const id of opts) {
        assign.push(id); if (id != null && lock === 'auto') used.add(id);
        ceRec(k + 1, forms, assign, used);
        assign.pop(); if (id != null && lock === 'auto') used.delete(id);
      }
    };
    const supRec = (k, forms, assign, sup) => {
      if (k === supSlots) { finish(forms, assign, sup); return; }
      const lock = supLocks[k] === undefined ? 'auto' : supLocks[k];
      // 助战两张礼装可以相同
      const opts = lock === 'auto' ? [null, ...inp.supAuto] : [lock];
      for (const id of opts) { sup.push(id); supRec(k + 1, forms, assign, sup); sup.pop(); }
    };
    const finish = (forms, assign, sup) => {
      const out = cells.map((c) => (c ? { ...c } : null));
      own.forEach((i, k) => { out[i] = { kind: 'own', id: cells[i].id, form: forms[k], ces: [null, null] }; });
      slots.forEach(([i, s], k) => { out[i].ces[s] = assign[k]; });
      out[supIdx] = { ...cells[supIdx], kind: 'support', ces: sup.slice() };
      // 活动自身及全队加成都交给求值器按实际出战成员计算，穷举时不按加成合并候选。
      const ev = evaluateLayout(inp, { cells: out });
      count++;
      if (ev.problems.length) return;
      if (ev.value > best) { best = ev.value; bestLayout = out; }
    };
    formRec(0, []);
  };

  // 选人：forced 必选，pool 任选子集；再把成员和助战放进空格
  const subsets = (arr) => arr.reduce((acc, x) => acc.concat(acc.map((s) => [...s, x])), [[]]);
  for (const sub of subsets(pool)) {
    const team = [...forced, ...sub];
    const units = hasSupport ? team.map((id) => ({ id })) : [...team.map((id) => ({ id })), { support: true }];
    if (units.length > empties.length + anyCells.length) continue;
    if (lockedIds.length + team.length > Math.min(5, inp.maxOwn ?? 5)) continue;
    // 放进空格：只关心前排/后排，所以按“每个单位选一个空格”的组合枚举，去掉同排内的排列
    const place = (k, used, cells) => {
      if (k === units.length) { if (anyCells.every((i) => cells[i]?.kind === 'own')) tryLayout(cells); return; }
      for (const e of [...empties, ...anyCells]) {
        if (used.has(e)) continue;
        // 同排对称性：同排里只用编号递增的格子
        const u = units[k];
        const any = anyCells.includes(e);
        if (any && u.support) continue;
        const c = u.support ? { kind: 'support', ces: Array(supSlots).fill('auto'), ...inp.supportPick }
          : { kind: 'own', id: u.id, form: null, ces: [any ? cells0[e].ces?.[0] ?? null : 'auto', 'auto'] };
        used.add(e); cells[e] = c;
        place(k + 1, used, cells);
        used.delete(e); cells[e] = any ? cells0[e] : null;
      }
    };
    place(0, new Set(), cells0.map((c) => (c ? { ...c } : null)));
  }
  return { best, bestLayout, count };
}
