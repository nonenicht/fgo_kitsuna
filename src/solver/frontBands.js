// 固定五张己方礼装，助战在剩下的一格。只复用羁绊计算，不合并战斗身份。
// 每一类记录全部己方成员。按前排实际占去的名额补后排，无须列出所有六人组合。
import {bondOf, condMatches, formCost, FRONT_BONUS, SUPPORT_FRONT_BONUS, BOND15_BONUS} from '../core/bond.js';

export function frontBands(inp, selected, supports={}, maxPreview=320) {
  if (!inp || inp.grandQuest || inp.mode!=='team' || inp.forced?.length ||
      (inp.maxOwn??5)<5 || inp.cells.filter(c=>c?.kind==='ownAny').length!==5) return;
  const slot=inp.cells.findIndex(c=>c?.kind!=='ownAny');
  const helper=inp.cells[slot]??inp.supportPick;
  if (helper?.kind && helper.kind!=='support') return;
  const guest=helper?.ces?.[0];
  if (guest===undefined || guest==='auto') return;
  const front=slot<3;
  if (inp.supportRow && inp.supportRow!==(front?'front':'back')) return;
  const effects=[];
  const aid=inp.supPinnedEffects && 0 in inp.supPinnedEffects ? inp.supPinnedEffects[0] : inp.supEff[guest];
  if (aid && aid.to==='pt') effects.push(aid);
  let budget=inp.costLimit;
  for (const c of inp.cells) if (c?.kind==='ownAny') {
    const ce=c.ces?.[0], effect=inp.ceEff[ce];
    if (ce==='auto' || effect && effect.to!=='pt') return;
    if (effect) effects.push(effect);
    budget-=inp.ceCost[ce]??0;
  }
  // 对同一形态同时计 Cost、活动加成和礼装条件。存在取舍时交还原优化器。
  const types=[], classes=new Map(), index=new Map();
  for (const id of inp.pool) {
    const sv=inp.servants[id];
    let cost=Infinity, pct, flat;
    for (const [i,f] of sv.forms.entries()) {
      const traits=new Set(f.t);
      let p=(sv.eventSelf??0)+(f.eventSelf??0), fix=0;
      for (const eff of effects) if (condMatches(eff.cond, traits)) {
        if (eff.kind==='pct') p+=eff.v;
        else fix+=eff.v;
      }
      if (i && (p!==pct || fix!==flat)) return;
      pct=p; flat=fix;
      cost=Math.min(cost,formCost(sv,i));
    }
    const party=(sv.b15>0?BOND15_BONUS:0)+(sv.eventParty??0);
    const key=[cost,sv.b15,pct,flat,party].join('/');
    let group=classes.get(key);
    if (!group) {
      group={type:types.length,cost,pct,flat,party,earns:sv.b15!==1,remaining:0,ids:[]};
      classes.set(key,group);
      types.push(group);
    }
    group.remaining++;
    if (selected.has(id)) { group.ids.push(id); index.set(id,group.type); }
  }
  if (index.size!==selected.size) return;
  const own=types.filter(t=>t.ids.length), size=front?2:3;
  // 有大量不同效果时不在战斗线程等待，改用按需提名和后台上界。
  if (own.length**size * types.length**(5-size)>2500000) return;
  const bonus=front?SUPPORT_FRONT_BONUS:0;
  const earned=(t,row,team)=>t.earns?bondOf(inp.base,row+bonus,t.pct+team,t.flat):0;
  const combinations=[], values=new Map();
  const frontTypes=[], rear=[];
  // 同类拿走一人，后排就少一人。组内不同从者仍可同时上场。
  function choose(groups,chosen,start,n,left,party,done) {
    if (!n) { done(left,party); return; }
    for (let i=start;i<groups.length;i++) {
      const t=groups[i];
      if (t.cost>left || !t.remaining) continue;
      t.remaining--; chosen.push(t);
      choose(groups,chosen,i,n-1,left-t.cost,party+t.party,done);
      chosen.pop(); t.remaining++;
    }
  }
  // 前排限于参战范围，补后排时加回仅能在后排上场的成员。
  for (const t of own) {
    t.extra=t.remaining-t.ids.length;
    t.remaining=t.ids.length;
  }
  function offer(left,party) {
    let best=-Infinity;
    for (const t of own) t.remaining+=t.extra;
    choose(types,rear,0,5-size,left,party,(_,sum)=>{
      let score=0;
      for (const t of frontTypes) score+=earned(t,FRONT_BONUS,sum);
      for (const t of rear) score+=earned(t,0,sum);
      if (score>best) best=score;
    });
    for (const t of own) t.remaining-=t.extra;
    if (!Number.isFinite(best)) return;
    const key=frontTypes.map(t=>t.type).join('/');
    values.set(key,best);
    combinations.push({groups:frontTypes.slice(),score:best});
  }
  choose(own,frontTypes,0,size,budget,0,offer);
  if (!combinations.length) return;
  combinations.sort((a,b)=>b.score-a.score);
  // 只提前展开一个窗口，其余所有前排在生成时按类别查分。
  const cards=new Map(), pairs=new Map(), samples=front?pairs:cards;
  const path=[];
  function expand(groups,score,i,start) {
    if (i===size) { samples.set(path.slice().sort((a,b)=>a-b).join('/'),score); return; }
    const list=groups[i].ids;
    for (let k=start;k<list.length && samples.size<maxPreview;k++) {
      path.push(list[k]);
      expand(groups,score,i+1,groups[i]===groups[i+1]?k+1:0);
      path.pop();
    }
  }
  for (const {groups,score} of combinations) {
    if (samples.size>=maxPreview) break;
    expand(groups,score,0,0);
  }
  function value(ids) {
    const types=ids.map(id=>index.get(id));
    if (types.includes(undefined)) return 0;
    return values.get(types.sort((a,b)=>a-b).join('/'))??0;
  }
  function find(ids) {
    if (!front) return value(ids);
    let best=0;
    for (let i=0;i<3;i++) if (supports[ids[i]]) best=Math.max(best,value(ids.filter((_,j)=>j!==i)));
    return best;
  }
  return {find,cards,pairs,top:combinations[0].score,mark:combinations.at(-1).score,bands:values.size};
}
