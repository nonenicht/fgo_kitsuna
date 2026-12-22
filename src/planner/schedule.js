// 只整理已求出的周回顺序与佩戴位置，不增减任何一种编成的局数。
const full = c => c?.ceBuilds?.[0]?.limitBreak ?? ((c?.ceBuilds?.[0]?.limitCount ?? c?.ceStats?.[0]?.limitCount ?? 0) >= 4);
const card = c => c?.ces?.[0] == null ? '-' : c.ces[0] + '/' + Number(full(c));
const unit = c => c ? [c.kind,c.id ?? '',c.form ?? 0,c.label ?? ''].join('/') : '-';

function describe(step, library, locks) {
  const cells=step.o.layout.cells;
  const free=[];
  cells.forEach((c,i)=>{
    const pin=locks[i]?.ces?.[0];
    if(c?.kind!=='own' || c.ces?.[1]!=null || c.ceBuilds?.[0]?.locked || (pin!==undefined && pin!=='auto'))return;
    const id=c.ces?.[0], ce=library.get(id);
    // 全队型礼装的 cond 约束受益者，与佩戴者无关。自身效果、未知礼装不可移动。
    if(id==null || (ce && (!ce.bond || ce.bond[full(c)?'mlb':'base']?.to==='pt')))free.push(i);
  });
  return {step,cells,free,units:cells.map(unit),cards:cells.map(card)};
}

// 先保留同位置同突破档的副本，再对剩余多重集做一对一匹配。
function match(prev,row) {
  const order=row.cards.map((_,i)=>i);
  if(!prev)return order;
  const open=row.free.filter(i=>row.cards[i]!==prev[i]);
  const pool=new Set(open);
  for(const i of open){
    const j=open.find(k=>pool.has(k)&&row.cards[k]===prev[i]);
    order[i]=j;
    if(j!=null)pool.delete(j);
  }
  for(const i of open)if(order[i]==null&&pool.delete(i))order[i]=i;
  const rest=[...pool];
  for(const i of open)if(order[i]==null)order[i]=rest.shift();
  return order;
}

function rate(rows,align=true) {
  const poses=[];
  let prev, cards, equipment=0, members=0, changes=0, quests=0;
  for(const row of rows){
    const order=match(align?cards:null,row);
    const next=order.map(i=>row.cards[i]);
    let same=!!prev;
    if(prev){
      for(let i=0;i<next.length;i++){
        if(cards[i]!==next[i]){equipment++;same=false;}
        if(prev.units[i]!==row.units[i]){members++;same=false;}
      }
      if(!same)changes++;
      if(prev.step.o.questId!==row.step.o.questId)quests++;
    }
    poses.push({order,same});
    prev=row;cards=next;
  }
  return {poses,equipment,members,changes,quests};
}

function better(a,b) {
  return a.equipment<=b.equipment && a.members<=b.members && a.changes<=b.changes &&
    a.quests<=b.quests && (a.equipment<b.equipment || a.members<b.members || a.changes<b.changes || a.quests<b.quests);
}

// 检查每一项单独门槛首次到达的局次。多种材料同时支付时，各自局次不变则可支付时间不变。
function hits(rows,lo,hi,money,prices){
  return prices.map(([id,target])=>{
    let gap=target-(money[id]??0), played=0;
    if(gap<=0)return 0;
    for(let i=lo;i<hi;i++){
      const {n,o}=rows[i].step, gain=o.gain?.[id]??0;
      if(gain>0 && gap<=gain*n)return played+Math.ceil(gap/gain);
      gap-=gain*n;
      played+=n;
    }
    return Infinity;
  });
}

function segments(steps,plan,rows) {
  const prices=[];
  for(const a of [...(plan.actions??[]),...(plan.rewards??[]),...steps]){
    if(a.pointId!=null&&a.at!=null)prices.push([a.pointId,a.at]);
    if(a.type==='buy')prices.push(...Object.entries(a.cost));
  }
  const money={...plan.balances}, blocks=[];
  const add=(id,x)=>{money[id]=(money[id]??0)+x;};
  let lo=0,hi=0;
  function finish(){
    if(hi-lo>1){
      const start={...money}, begin=lo, end=hi;
      const old=hits(rows,begin,end,start,prices);
      blocks.push({begin,end,safe:()=>hits(rows,begin,end,start,prices).every((v,i)=>v===old[i])});
    }
    for(;lo<hi;lo++){
      const {o,n}=rows[lo].step;
      for(const [id,x] of Object.entries(o.gain??{}))add(id,n*x);
    }
  }
  for(const s of steps){
    if(s.type==='run'){hi++;continue;}
    finish();
    if(s.type==='buy')for(const [id,v] of Object.entries(s.cost))add(id,-v);
    if(s.type==='prize')add(s.itemId,s.qty);
    if(s.type==='trade'){add(s.from,-s.pay*s.n);add(s.to,s.get*s.n);}
  }
  finish();
  return blocks;
}

function materialize(row,{order,same}){
  const {step,cells}=row;
  const placed=cells.map((c,i)=>{
    if(order[i]===i)return c;
    const src=cells[order[i]], target={...c};
    for(const field of ['ces','ceBuilds','ceStats','copyIndex']){
      if(!c[field]&&!src[field])continue;
      target[field]=[src[field]?.[0]??null,...(c[field]?.slice(1)??[])];
    }
    return target;
  });
  return {...step,sameLoadout:same,o:{...step.o,layout:{...step.o.layout,cells:placed}}};
}

export function arrangePlan(result,plan={},data={},cells=[]) {
  if(!result?.steps)return result;
  const library=new Map((data.ces??[]).map(c=>[c.id,c]));
  const rows=result.steps.filter(s=>s.type==='run').map(s=>describe(s,library,cells??[]));
  let best=rate(rows);
  const original=rate(rows,false);
  if(!better(best,original))best=original;
  // 只交换同一段的整批周回。跨段的换装也计入代价，不以增加换人、换本换取表面简化。
  const blocks=segments(result.steps,plan,rows);
  let budget=Math.max(1,Math.floor(30000/Math.max(rows.length,1)));
  for(let pass=0;pass<3&&budget>0;pass++){
    let improved=false;
    for(const {begin,end,safe} of blocks){
      for(let i=begin;i<end&&budget>0;i++)for(let j=i+1;j<end&&budget>0;j++){
        budget--;
        [rows[i],rows[j]]=[rows[j],rows[i]];
        const score=safe()&&rate(rows);
        if(score&&better(score,best)){best=score;improved=true;}
        else [rows[i],rows[j]]=[rows[j],rows[i]];
      }
    }
    if(!improved)break;
  }
  let k=0;
  const steps=result.steps.map(s=>{
    if(s.type!=='run')return s;
    const i=k++;
    return materialize(rows[i],best.poses[i]);
  });
  return {...result,steps};
}
