// 自动选人会改变掉落的活动，须同时保留各档收益。这里按掉落、全队加成、是否满绊分组。
// 每种羁绊礼装组合只遍历候选一次。各档的最优值互不剪枝。最后仍用 evaluateLayout 核对。
import { bondOf, condMatches, formCost, FRONT_BONUS, SUPPORT_FRONT_BONUS, BOND15_BONUS } from '../core/bond.js';
import { plus } from './bond.js';

function profiles(inp, data, units, slots, support, groups) {
  const targets = new Map(), fixed = [], optional = [];
  const make = (id, locked) => {
    const sv = inp.servants[id], g = new Set();
    for (let f = 0; f < sv.forms.length; f++) {
      if (locked != null && inp.cells[locked]?.form != null && inp.cells[locked].form !== f) continue;
      const form = sv.forms[f], drops = data.get(id)[f];
      const party = (sv.eventParty ?? 0) + (sv.b15 ? BOND15_BONUS : 0);
      const earns = sv.b15 !== 1;
      const k = JSON.stringify([locked ?? (inp.forced.includes(id) ? id : -1), party, earns, drops]);
      if (!groups.has(k)) groups.set(k, { party, earns, drops, locked, members: [], ids: new Set(), min: Infinity });
      const group = groups.get(k);
      const u = { id, f, cost:formCost(sv,f), locked, earns, group, traits:new Set(form.t),
        pct:(sv.eventSelf ?? 0)+(form.eventSelf ?? 0), flat:0, rank:0, next:0 };
      group.members.push(u);
      group.min = Math.min(group.min, u.cost);
      group.ids.add(id);
      units.push(u); g.add(group);
    }
    return [...g];
  };
  for (const i of slots) if (inp.cells[i]?.kind === 'own') fixed.push(make(inp.cells[i].id, i));
  for (const id of inp.forced) fixed.push(make(id, null));
  for (const id of inp.pool) make(id, null);
  for (const g of groups.values()) {
    if (g.locked == null && !inp.forced.includes(g.members[0].id)) optional.push(g);
    g.members.sort((a,b) => a.cost-b.cost);
  }
  const cap = Math.min(inp.maxOwn ?? 5, slots.length);
  const layout = [];
  const ws = slots.filter(i => inp.cells[i]?.kind === 'ownAny');
  const free = slots.filter(i => !inp.cells[i]);
  const locked = slots.filter(i => inp.cells[i]?.kind === 'own');
  const pos = support < 3 ? SUPPORT_FRONT_BONUS : 0;
  const must = ws.length + locked.length;
  const autoSlots = slots.filter(i=>!inp.cells[i] || inp.cells[i].ces[0] === 'auto');
  const result = [];
  const add = (i = 0, n = 0) => {
    if (layout.length >= must && layout.length <= cap) {
      const drops = plus(...layout.map(g=>g.drops));
      const k = JSON.stringify(drops);
      if (!targets.has(k)) targets.set(k, { score:-1, drops, covers:[] });
      const party = layout.reduce((t,g)=>t+g.party,0);
      const open = [...ws, ...free.slice(0, layout.length - must)];
      const cells = [...locked, ...open];
      const auto = cells.filter(i=>autoSlots.includes(i));
      const members = layout.slice();
      const numFront = open.filter(i=>i<3).length;
      const gains = members.map(g=>g.locked == null ? null : pos+(g.locked < 3 ? FRONT_BONUS : 0));
      const repeat=members.map((g,i)=>i-members.indexOf(g));
      const min = members.reduce((n,g,i)=>n+g.cheapest[repeat[i]],0);
      result.push({ members, min, repeat, target:targets.get(k), cells, open, auto, party, numFront, pos, gains });
    }
    if (layout.length >= cap) return;
    for (let j=i;j<optional.length;j++) {
      const count = j===i ? n+1 : 1;
      if (count>optional[j].ids.size) continue;
      layout.push(optional[j]); add(j,count); layout.pop();
    }
  };
  const force = j => {
    if (j===fixed.length) { add(); return; }
    for (const g of fixed[j]) { layout.push(g); force(j+1); layout.pop(); }
  };
  for (const g of groups.values()) {
    const costs=new Map();
    for(const u of g.members) if(!costs.has(u.id)) costs.set(u.id,u.cost);
    g.cheapest=[...costs.values()].sort((a,b)=>a-b);
    g.top=new Int32Array(5);
  }
  force(0);
  if (inp.staticStock) {
    for (const a of targets.values()) for (const b of targets.values()) {
      if (a !== b && ['add','pct'].every(key => Object.keys(b.drops[key]).every(
        id => (a.drops[key][id] ?? 0) >= b.drops[key][id]))) a.covers.push(b);
    }
  }
  result.sort((a,b)=>b.members.length-a.members.length || b.party-a.party);
  return { result, targets };
}

function effect(eff, id, cost, units, wearer = null) {
  const hits = eff && eff.to !== 'self' ? units.filter(u => u.earns && condMatches(eff.cond,u.traits)) : [];
  return { ids:[id], cost, hits, field:eff?.kind === 'flat'?'flat':'pct', val:eff?.v ?? 0,
    self:eff?.to === 'self', wearer, priority: hits.length*(eff?.v ?? 0)/(cost||1) };
}
function choices(inp, units, sup) {
  const source = sup ? inp.supAuto : inp.ownAuto, eff = sup ? inp.supEff : inp.ceEff;
  const map = new Map();
  for (const id of source) {
    const e = eff[id], cost = sup ? 0 : inp.ceCost[id];
    if (!e?.v || (sup && e.to === 'self')) continue;
    const key = JSON.stringify([e,cost]);
    if (map.has(key)) { if (!sup) map.get(key).ids.push(id); continue; }
    const x = effect(e,id,cost,units);
    if (!x.hits.length && !x.self) continue;
    map.set(key,x);
  }
  const all = [...map.values()].sort((a,b)=>b.priority-a.priority);
  // 可借一张礼装。全体同类上位礼装可以覆盖的，不必再借下位。
  if (sup) return all.filter((x,i)=> !all.some((y,j)=>i!==j && y.field===x.field && y.val>=x.val &&
    (y.val>x.val || y.hits.length>x.hits.length || j<i) &&
    y.hits.length>=x.hits.length && x.hits.every(u=>y.hits.includes(u))));
  return all;
}

function addCE(x,n) {
  if (x.self) return;
  const add=x.val*n;
  if (x.field==='flat') { for (const u of x.hits) u.flat+=add; }
  else { for (const u of x.hits) u.pct+=add; }
}

function search(inp, data, support) {
  const units=[], groups=new Map();
  const slots=inp.cells.map((_,i)=>i).filter(i=>i!==support && inp.cells[i]?.kind!=='npc');
  const { result, targets }=profiles(inp,data,units,slots,support,groups);
  if (!result.length) return [];
  const fixed=[], picks=[], self=[], assigned=[], taken=[];
  let budget=inp.costLimit;
  for (const i of slots) {
    const id=inp.cells[i]?.ces[0];
    if (!Number.isInteger(id)) continue;
    const x=effect(inp.ceEff[id],id,inp.ceCost[id],units,i);
    budget-=x.cost;
    if (x.self) fixed.push(x);
    else addCE(x,1);
  }
  const own=choices(inp,units,false), sup=inp.cells[support]?.ces[0];
  const possible=sup==='auto'||sup===undefined?choices(inp,units,true):[effect(inp.supEff[sup],sup,0,units)];
  if (!possible.length) possible.push(effect(null,null,0,units));
  const base=inp.base;
  let supId,ceCost=0,capacity=0;
  for (const r of result) if (r.auto.length>capacity) capacity=r.auto.length;

  // 只有大流士肖像这类“仅自身”效果跟佩戴者有关。锁了礼装没锁人时，
  // 同排能获得羁绊的人优先穿固定值更高的，余下的自动选礼装分给有空位的。
  function commit(r,cost) {
    const { party, pos, members, target, open, numFront }=r;
    const movable=[];
    let score=0;
    for(let i=0;i<members.length;i++){
      const u=taken[i];
      if (r.gains[i]!=null) {
        assigned[u.locked]=u;
        if(u.earns) score+=bondOf(base,r.gains[i],party+u.pct,u.flat);
      } else {
        const back=u.earns?bondOf(base,pos,party+u.pct,u.flat):0;
        const diff=u.earns?bondOf(base,pos+FRONT_BONUS,party+u.pct,u.flat)-back:0;
        score+=back;
        movable.push({u,diff});
      }
    }
    movable.sort((a,b)=>b.diff-a.diff);
    for(let i=0;i<numFront;i++) score+=movable[i].diff;
    if (self.length || fixed.length) {
      // 存在只对自己生效的卡时，前后排的分配可能影响该卡收益。最多五人，直接枚举。
      let best=-1;
      const rec=(i,sc)=>{
        if (i===open.length) {
          let s=sc;
          for (const x of fixed) if(assigned[x.wearer].earns) s+=x.val;
          const free=r.auto.filter(j=>assigned[j].earns);
          for(let j=0;j<Math.min(free.length,self.length);j++) s+=self[j].val;
          if (s>target.score && s>best) { best=s; save(r,cost,s,free); }
          return;
        }
        const p=open[i];
        for(let j=i;j<movable.length;j++){
          const w=movable[i];movable[i]=movable[j];movable[j]=w;
          assigned[p]=movable[i].u;
          rec(i+1,sc+(p<3?movable[i].diff:0));
          movable[j]=movable[i];movable[i]=w;
        }
      };
      let straight=score;
      for(let i=0;i<numFront;i++)straight-=movable[i].diff;
      rec(0,straight);return;
    }
    if (score<=target.score) return;
    let a=0,b=numFront;
    for(const j of open) assigned[j]=movable[j<3?a++:b++].u;
    save(r,cost,score,[]);
  }
  function save(r,cost,score,free) {
    const cells=inp.cells.slice();
    cells[support]={kind:'support',...(inp.supportPick?.id!=null&&{id:inp.supportPick.id}),ces:[supId]};
    for (const i of r.cells) {
      const u=assigned[i], ce=cells[i]?.ces[0];
      cells[i]={kind:'own',id:u.id,form:u.f,ces:[ce==='auto'?null:ce??null,null]};
    }
    const first=[...free,...r.auto.filter(i=>!free.includes(i))];
    let k=0;
    for(const x of self) cells[first[k++]].ces[0]=x.id;
    for(const x of picks) cells[first[k++]].ces[0]=x;
    Object.assign(r.target,{score,cost:inp.costLimit-budget+ceCost+cost,layout:{cells}});
    for (const t of r.target.covers) if (score > t.score) { t.score=score; t.layout=null; }
  }

  // 表内成员按 Cost 升序。比某候选便宜、且各项都不差的独立替身若有五人，任意队伍都能替换。
  const list=[...groups.values()];
  for (const g of list) g.best=[];
  const maxCount=Math.max(...result.map(r=>r.open.length));
  function rank(g,remaining){
      const max=g.locked!=null?1:maxCount;
      let n=0;
      for(const u of g.members){
        if(u.cost>remaining)break;
        let c=0;
        for(let i=0;i<n && c<max;i++){
          const a=g.best[i];
          if(a.pct<u.pct || a.flat<u.flat)continue;
          if(a.id===u.id){c=max;break;}
          let dup=false;
          for(let j=0;j<i;j++) if(g.best[j].id===a.id && g.best[j].pct>=u.pct && g.best[j].flat>=u.flat){dup=true;break;}
          if(!dup)c++;
        }
        if(c<max)g.best[n++]=u;
      }
      g.best.length=n;
      g.best.sort((a,b)=>b.pct-a.pct||b.flat-a.flat||a.cost-b.cost);g.used=true;
  }
  const maxPct=Math.max(...possible.map(x=>x.field==='pct'?x.val:0));
  const maxFlat=Math.max(...possible.map(x=>x.field==='flat'?x.val:0));
  const promising=[];
  function arrange(profiles,precheck=false){
    const remaining=budget-ceCost;
    for (const g of list) {
      g.p=-1;g.f=0;g.used=false;g.top.fill(-1);
      const n=g.locked!=null?1:maxCount;
      for(const u of g.members){
        if(u.cost>remaining)break;
        if(u.pct>g.top[n-1]){
          let j=n-1;
          while(j>0 && g.top[j-1]<u.pct){g.top[j]=g.top[j-1];j--;}
          g.top[j]=u.pct;
        }
        if(u.pct>g.p)g.p=u.pct;
        if(u.flat>g.f)g.f=u.flat;
      }
    }
    let selfMax=0;
    if(self.length){self.sort((a,b)=>b.val-a.val);for(const x of self)selfMax+=x.val;}
    for(const x of fixed)selfMax+=x.val;
    const count=picks.length+self.length;
    const delta=precheck?maxPct:0;
    const flat=precheck?maxFlat:0;
    for(const r of profiles){
      if(r.auto.length<count || r.min>remaining)continue;
      const members=r.members;
      let ub=selfMax,gain=0;
      for(let i=0;i<members.length;i++){
        const g=members[i];
        const pk=g.top[r.repeat[i]];
        if (pk<0){ub=-1;break;}
        if(!g.earns)continue;
        const v=bondOf(base,r.gains[i]??r.pos,pk+r.party+delta,g.f+flat);
        ub+=v;
        if(r.gains[i]==null && r.numFront)gain=Math.max(gain,bondOf(base,r.pos+FRONT_BONUS,pk+r.party+delta,g.f+flat)-v);
      }
      if(ub<0 || ub+gain*r.numFront<=r.target.score)continue;
      if(precheck){promising.push(r);continue;}
      const max=ub+gain*r.numFront;
      function choose(k,cost,start,limit){
        if(limit<=r.target.score || cost>remaining)return;
        if(k===members.length){commit(r,cost);return;}
        const g=members[k];
        if(!g.used)rank(g,remaining);
        for(let i=start;i<g.best.length;i++){
          const t=g.best[i];
          if(t.cost+cost>remaining)continue;
          let dup=false;
          for(let j=0;j<k;j++)if(taken[j].id===t.id){dup=true;break;}
          if(dup)continue;
          taken[k]=t;
          const penalty=g.earns?Math.max(0,Math.floor(base*(g.top[r.repeat[k]]-t.pct)/1000)+g.f-t.flat):0;
          choose(k+1,cost+t.cost,members[k+1]===g?i+1:0,limit-penalty);
        }
      }
      choose(0,0,0,max);
    }
  }

  function enumerate(i,left){
    if (possible.length===1) arrange(result);
    else {
      promising.length=0;arrange(result,true);
      if(promising.length)for (const x of possible) {
        supId=x.ids[0];addCE(x,1);
        arrange(promising);
        addCE(x,-1);
      }
    }
    if (!left) return;
    for(let j=i;j<own.length;j++){
      const x=own[j];
      const n=Math.max(0,Math.min(left,x.ids.length,Math.floor((budget-ceCost)/Math.max(1,x.cost))));
      const size=self.length;
      for(let k=0;k<n;k++){
        if(x.self)self.push({id:x.ids[k],val:x.val});else picks.push(x.ids[k]);
        ceCost+=x.cost;addCE(x,1);
        enumerate(j+1,left-k-1);
      }
      ceCost-=n*x.cost;addCE(x,-n);
      if(x.self)self.length=size;else picks.length-=n;
    }
  }
  if (possible.length===1) { supId=possible[0].ids[0];addCE(possible[0],1); }
  enumerate(0,capacity);
  return [...targets.values()].filter(t=>t.layout);
}

export function joint(inp,data) {
  const at=inp.cells.findIndex(c=>c?.kind==='support');
  const indices=at<0?[inp.cells.findIndex((c,i)=>i<3&&!c),inp.cells.findIndex((c,i)=>i>=3&&!c)]:[at];
  const candidates=[];
  for(const pos of indices){
    if(pos<0 || (inp.supportRow && inp.supportRow!==(pos<3?'front':'back')))continue;
    candidates.push(...search(inp,data,pos));
  }
  return candidates;
}
