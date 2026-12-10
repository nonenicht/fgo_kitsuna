import {starSupply,sketch} from './mixed.js';
// 在筛第三人之前比较整场分工。这里所有量都是试跑估计，不能关闭证明分支。
import {blank,add,damage,vector,codeEffects} from './margins.js';
import {affects,model} from './temporal.js';
import {roster,legal,seed} from './experience.js';

const seats=[0,1,2];
const label=a=>a.id+(a.borrowed?'b':'o');
const pairKey=(d,a)=>label(d)+'/'+label(a);
const reduces=e=>e.type==='shortenSkill';
const supply=p=>(p.party||0)+(p.target||0);
const sources=p=>(p.effects??[]).filter(reduces).reduce((n,e)=>n+e.v,0);
const positive=x=>Math.max(0,x);
const clamp=x=>Math.min(1,positive(x));
const covers=(e,o,i)=>seats.some(t=>affects(e,o,t,i));
function garments(codes){
  // 同一次估计只能选一件。没有减冷却的衣服交给原逐技能排序。
  return [null,...codes.filter(m=>codeEffects(m).some(reduces))];
}
function* assignments(n){
  if(n===1){yield [0];return;}
  for(const tail of assignments(n-1))for(const i of seats)yield [i,...tail];
}
// 估计第一次使用后最早能再次使用的面。计入宝具的实际先后，
// 单体技能可乐观地覆盖多个对象。后续逐动作规划和模拟核对目标冲突。
function repeats(team,skills,order,mc){
  const out=[];
  for(const k of skills){
    const i=k.owner,start=k.ready;
    if(start>=order.length-1)continue;
    let left=k.cd-(team[i].reload??[]).reduce((n,b)=>n+(b.left&&b.slots?.[k.skill]!==0?b.value:0),0);
    const fits=e=>reduces(e)&&(!e.only||e.only===k.skill+1);
    for(const e of mc)if(fits(e)&&covers(e,null,i))left-=e.v;
    for(let w=start;w<order.length;w++){
      for(const a of skills)if(Math.max(start,a.ready)===w)
        for(const e of a.effects)if(fits(e)&&a.targets.some(t=>affects(e,a.owner,t,i)))left-=e.v;
      if(w>start){
        const j=order[w-1];
        for(const e of team[j].effects??[])if(e.np&&fits(e)&&covers(e,j,i))left-=e.v;
        left--;
      }
      if(left<=0){out.push({k,start,w});break;}
    }
  }
  return out;
}
function waveValue(team,w,hp,i,order,again){
  const p=team[i],u=(i+1)%3,v=(i+2)%3;
  let low=1,sum=0,weight=0,raw=0,card=0;
  for(const [j,h] of hp.entries()){
    const m=p.matchup?.[w]?.[j],c=m?.color,z=blank();
    for(let t=0;t<w;t++)for(const e of team[order[t]].effects??[])
      if(e.np&&!e.target?.startsWith('enemy')&&(e.turn<0||e.turn>w-t)&&covers(e,order[t],i))add(z,e,c);
    for(const r of again)if(r.w<=w)for(const e of r.k.effects){
      // 基线已含一次增益。仅在两次效果可以同时持续时叠第二份。
      if(!e.target?.startsWith('enemy')&&(e.turn<0||e.turn>w-r.start)&&covers(e,r.k.owner,i))add(z,e,c);
    }
    const x=vector(team[u],c),y=vector(team[v],c);
    const ratio=damage(p.damage?.[w]?.[j],m,x,y,z)/Math.max(1,h);
    const a=clamp(ratio),b=Math.sqrt(Math.max(1,h));
    sum+=a*b;weight+=b;low=Math.min(low,a);raw+=Math.min(1.25,ratio)/hp.length;
    card=Math.max(card,x.force,y.force,z.force,vector(p,c,true).force,clamp((x.star+y.star+z.star)/42));
  }
  // 同时看最难的一只、逐敌缺口和全体伤害，不能用杂兵溢伤补另一只。
  const hit=.45*low+.4*sum/weight+.15*raw;
  return {hit,card:Math.min(positive(1-hit),.12*card)};
}
function line(team,waves,order,again){
  const np=team.map((p,i)=>(p.initial||0)+(p.self||0)-(p.flexible||0)+
    team.reduce((n,q,j)=>n+(j===i?0:q.party||0),0));
  let shared=team.reduce((n,p)=>n+(p.target||0),0),missing=0,low=1,hit=0,finish=0,card=0;
  for(const [w,i] of order.entries()){
    for(const r of again)if(r.w===w)for(const e of r.k.effects)if(e.type==='gainNp'){
      if(e.target==='ptOne')shared+=e.v/100;
      else for(const a of seats)if(covers(e,r.k.owner,a))np[a]+=e.v/100;
    }
    const need=positive(100-np[i]),paid=Math.min(need,shared);
    shared-=paid;missing+=need-paid;
    const q=waveValue(team,w,waves[w],i,order,again);
    low=Math.min(low,q.hit);hit+=q.hit;finish=q.hit;card+=q.card;
    np[i]=team[i].refund?.[w]||0;
    for(const a of seats)if(a!==i)np[a]+=team[i].npParty||0;
  }
  const score=2*low+2*hit/order.length+finish+card-missing/90;
  return {score,low,finish,missing,hit,order};
}
function* evaluate(t,waves,codes){
  const skills=model(t,null).skills;
  let best;
  let count=0;
  for(const order of assignments(waves.length)){
    if(++count%16===0)yield;
    const raw=line(t,waves,order,[]),plain=repeats(t,skills,order,[]);
    const base=plain.length?line(t,waves,order,plain):raw;
    for(const g of codes){
      const q=g?line(t,waves,order,repeats(t,skills,order,g.es)):base;
      const lift=positive(q.score-raw.score),gear=positive(q.score-base.score);
      const value=q.score+.25*lift;
      if(!best||value>best.value)best={...q,value,lift,mc:gear>1e-8?g.id:null};
    }
  }
  return best;
}
// 固定末面出手者和一名搭档，完整扫描第三人。按不同瓶颈交错输出，
// 每个合法第三人至少在一条序列中出现。保留下一页的位置，不用固定前几名截断。
export function frontier(rows,values){
  const out=[];
  const dominates=(a,b)=>a.every((v,i)=>v>=b[i])&&a.some((v,i)=>v>b[i]);
  const seen=new Set();
  for(const row of rows){
    const v=values(row),k=JSON.stringify(v);
    if(seen.has(k)||out.some(x=>dominates(x.v,v)))continue;
    seen.add(k);
    for(let i=out.length-1;i>=0;i--)if(dominates(v,out[i].v))out.splice(i,1);
    out.push({row,v});
  }
  return out.map(x=>x.row);
}
export function* partnerPage(o,all,d,a,codes,offset=0,size=12){
  const gear=garments(codes).map(m=>m?{id:m.id,es:codeEffects(m).map(e=>({...e,only:m.effects.find(k=>k.skill===e.skill)?.only}))}:null);
  const list=[];
  for(const b of all){
    if(a===b||d===b||!legal(o,[d,a,b]))continue;
    const t=[d,a,b],q=yield* evaluate(t,o.waves,gear);
    list.push({t,q});
    yield;
  }
  // 在原有候选中核对靠补刀或再开的方向。只展开少量代表，首选仍保留原次序。
  const extra=[];
  if(d.timing?.length&&o.waves.length>1){
    const threshold=o.critAll??42;
    const supplyScore=r=>r.q.value+Math.min(1,r.t.reduce((n,p)=>n+starSupply(p),0)/Math.max(1,threshold))+r.q.lift;
    for(const r of list.slice().sort((x,y)=>supplyScore(y)-supplyScore(x)).slice(0,8)){
      const mc=codes.find(m=>m?.id===r.q.mc);
      const p=sketch(r.t,o.waves,r.q.order,mc,o);
      if(p.rows.some(x=>x.finish)||p.recasts&&r.q.lift>0)extra.push({r,v:p.score});
      yield;
    }
    extra.sort((a,b)=>b.v-a.v);
  }
  const lanes=[q=>q.value,q=>q.score+q.lift,q=>q.score+q.low,q=>q.score+q.finish,q=>q.score-q.missing/100];
  const seq=lanes.map(f=>list.slice().sort((x,y)=>f(y.q)-f(x.q)));
  // 兼任清面和充能的第三人单列。每人已经重算整场分工，不沿用旧队的出手位置。
  const hybrid=({q,t})=>{
    const p=t[2],turns=q.order.map((i,w)=>i===2?w:-1).filter(w=>w>=0);
    const useful=turns.some(w=>w<wavesCount-1);
    const shared=(p.party||0)+(p.npParty||0)+(p.target||0)/2;
    return Math.min(q.low,Math.max(0,1-q.missing/100))+.35*q.hit/wavesCount+
      (useful?.7:0)*Math.min(1,shared/40)+.1*q.lift;
  };
  const wavesCount=o.waves.length;
  const mixed=list.slice().sort((a,b)=>hybrid(b)-hybrid(a));
  const metric=({q,t})=>[q.low,q.finish,-q.missing,q.lift,supply(t[2]),sources(t[2]),vector(t[2],1).force||0,...(t[2].early??[])];
  const metrics=new Map(list.map(x=>[x,metric(x)])),axes=x=>metrics.get(x);
  const pareto=frontier(list,axes);
  const diverse=Array.from({length:7+Math.max(0,o.waves.length-1)},(_,j)=>pareto.slice().sort((a,b)=>axes(b)[j]-axes(a)[j]||b.q.value-a.q.value));
  const ordered=new Set();
  for(let i=0;i<list.length;i++){
    if(i===0)ordered.add(seq[0][0]);
    if(extra[i])ordered.add(extra[i].r);
    ordered.add(mixed[i]);
    for(let j=0;j<Math.max(seq.length,diverse.length);j++){
      if(seq[j]?.[i])ordered.add(seq[j][i]);
      if(diverse[j]?.[i])ordered.add(diverse[j][i]);
    }
  }
  const rows=[...ordered].slice(offset,offset+size).map(({t,q},i)=>({
    ...seed(t,q,'逐敌分工与队友轮换'),relay:true,pareto:pareto.includes([...ordered][offset+i]),preferredCode:q.mc,
    partnerRank:offset+i+1,partnerCount:list.length,lift:q.lift
  }));
  return {rows,more:offset+size<list.length};
}
function anchors(o,all,d){
  const rest=all.filter(a=>a!==d&&(!a.borrowed||!d.borrowed));
  const hp=o.waves.at(-1),j=hp.indexOf(Math.max(...hp)),w=o.waves.length-1,m=d.matchup?.[w]?.[j];
  const power=a=>damage(d.damage?.[w]?.[j],m,vector(a,m?.color))/Math.max(1,hp[j]);
  const utility=a=>power(a)+supply(a)/180+.08*vector(a,m?.color).force;
  const lanes=[utility,a=>sources(a)+utility(a)/4,power,supply,a=>starSupply(a)+utility(a)/4,...o.waves.slice(0,-1).map((_,k)=>a=>a.early[k]+utility(a)/4)];
  const sorted=lanes.map(f=>rest.map(a=>[a,f(a)]).sort((a,b)=>b[1]-a[1]));
  const out=new Set(rest.filter(a=>o.fixed?.includes(a.id)||a.id===d.id));
  // 同名助战单列，仍让纯支援和混合输出在首轮获得机会。
  const first=sorted[0][0]?.[0];
  const result=new Set(first?[first,...out]:out);
  for(let i=0;i<rest.length;i++)for(const l of sorted)result.add(l[i][0]);
  return [...result];
}

// 对角轮换主手和第二人。只缓存最近的排序，后续页按相同顺序重新生成。
function* pairs(o,all){
  const drivers=all.filter(p=>p.boss>0||p.group==='both'||p.group==='advantage')
    .sort((a,b)=>Number(b.rarity===5)-Number(a.rarity===5)||b.rank-a.rank);
  const cache=new Map();
  for(let k=0;k<drivers.length+all.length;k++){
    for(let i=Math.min(k,drivers.length-1);i>=0;i--){
      const d=drivers[i],j=k-i;if(j>=all.length)continue;
      if(!cache.has(d)){
        if(cache.size>=48)cache.delete(cache.keys().next().value);
        cache.set(d,anchors(o,all,d));
      }
      const a=cache.get(d)[j];if(a)yield {d,a,offset:0};
    }
  }
}
export function relay(o,codes,onError){
  const all=roster(o),index=new Map(all.map(a=>[label(a),a])),fresh=pairs(o,all);
  const next=[],observed=[],seen=new Set(),buffer=[],served=new Map();
  let timer=null,closed=false,gen=null,current,round=0,turn=0,ended=false;
  function start(){
    if(!closed&&!timer&&buffer.length<64)timer=setTimeout(pump,4);
  }
  function pump(){
    timer=null;if(closed)return;
    const until=performance.now()+4;
    try{
      while(buffer.length<64&&performance.now()<until){
        if(!gen){
          round++;
          current=(round%2===0&&observed.shift())||(round%4===1&&next.shift());
          if(!current&&!ended){
            const r=fresh.next();ended=r.done;current=r.value;
          }
          current||=observed.shift()||next.shift();
          if(!current)return;
          gen=partnerPage(o,all,current.d,current.a,codes,current.offset,4);
        }
        const r=gen.next();
        if(!r.done)continue;
        gen=null;
        for(const x of r.value.rows){
          const k=JSON.stringify([x.P,x.sup,x.actors,x.preferredCode]);
          if(seen.has(k))continue;
          seen.add(k);if(seen.size>32768)seen.delete(seen.values().next().value);buffer.push(x);
        }
        if(r.value.more)next.push({...current,offset:current.offset+4});
      }
    }catch(e){onError(String(e));closed=true;return;}
    start();
  }
  start();
  return {
    observe(team,order){
      if(!order?.length||observed.length>24)return;
      const t=team.slice(0,3).map(x=>index.get(x?.svtId+(x?.support?'b':'o')));
      const d=t[order.at(-1)];if(!d)return;
      for(const driver of new Set([d,...t]))for(const a of t)if(driver&&a&&a!==driver&&!seen.has(pairKey(driver,a))){
        const d=driver;
        seen.add(pairKey(d,a));observed.push({d,a,offset:0});
      }
      start();
    },
    take(){
      if(!buffer.length)return null;
      const score=x=>x.quality+.3*x.lift-.65*(served.get(x.driver)||0)-.12*(x.partnerRank-1);
      const at=++turn%4===0?0:buffer.reduce((i,x,j)=>score(x)>score(buffer[i])?j:i,0);
      const x=buffer.splice(at,1)[0];served.set(x.driver,(served.get(x.driver)||0)+1);start();return x;
    },
    close(){closed=true;clearTimeout(timer);buffer.length=next.length=observed.length=0;}
  };
}

