// 固定礼装购买、奖励、合并的时机，仅重排段内的礼装。结果还须按每段真实库存复算。
import {available,optionsFor,gainFor} from './plan.js';
export function compactSlots(ctx,template,pool,limit=1.8){
 const {plan,q,solver}=ctx,{balances}=plan,actions=plan.actions;
 const stock=structuredClone(plan.inventory),money={...balances};
 const opts=optionsFor(plan,[{quest:q,options:pool}]);
 const variables=[],rows=[],obj=[],pending={},segments=[],counts=actions.map(()=>0);
 let n=0;
 const sum=(a,k)=>a.flatMap(x=>{const v=k(x);return v?[v+' '+x.name]:[]}).join(' + ')||'0';
 const total=(id,op,rhs)=>rows.push(sum(pending[id],v=>v.o.gain[id])+' '+op+' '+(rhs-money[id]));
 for(const r of plan.resources)pending[r.id]=[];
 const flush=()=>{
  if(!n)return;
  const enough=opts.filter(o=>available(o,stock));
  const xs=[];
  for(const o of enough){
   const v={name:'a'+variables.length,o};variables.push(v);xs.push(v);
   obj.push(o.bond+' '+v.name);
   for(const r of plan.resources)pending[r.id].push(v);
  }
  if(!xs.length)throw Error('当前库存无法重排。');
  rows.push(sum(xs,v=>1)+' = '+n);
  const guards=actions.flatMap((a,i)=>{
   if(counts[i]===a.limit||a.type==='buy'&&plan.first&&plan.merge[a.id]&&stock[a.id].mlb>0)return [];
   const c=Object.entries(a.type==='reward'?{[a.pointId]:a.at}:a.cost);
   if(c.length!==1)throw Error('多货币商品不适用定时重排。');
   return c;
  });
  const tails=[];
  if(guards.length){
   const by=new Map();
   for(const v of xs){const k=guards.map(([id])=>v.o.gain[id]).join('/');
    if(!by.has(k))by.set(k,[]);by.get(k).push(v)}
   for(const vs of by.values()){
    const t={name:'a'+variables.length,o:vs[0].o,vs};variables.push(t);tails.push(t);
    rows.push(sum(vs,v=>1)+' - '+t.name+' >= 0');
   }
   rows.push(sum(tails,v=>1)+' = 1');
   for(const [id,amount] of guards)rows.push(sum(pending[id],v=>v.o.gain[id])+tails.map(t=>' - '+t.o.gain[id]+' '+t.name).join('')+' <= '+(amount-money[id]-0.00001));
  }
  segments.push({xs,tails});n=0;
 };
 for(const s of template.steps){
  if(s.type==='run'){n+=s.n;continue}
  flush();segments.push({s});
  if(s.type==='trade'){money[s.from]-=s.n*s.pay;money[s.to]+=s.n*s.get;total(s.from,'>=',0)}
  if(s.type==='prize'){total(s.pointId,'>=',s.at);money[s.itemId]+=s.qty}
  if(s.type==='reward'||s.type==='buy'){
   if(s.type==='reward')total(s.pointId,'>=',s.at);
   for(const [id,c]of Object.entries(s.cost??{})){money[id]-=c;total(id,'>=',0)}
   const j=actions.findIndex(a=>a.type===s.type&&a.shopId===s.shopId&&a.at===s.at&&a.id===s.id);
   counts[j]++;const v=stock[s.id];v.normal+=s.qty;if(plan.merge[s.id]){v.mlb+=Math.floor(v.normal/5);v.normal%=5}
  }
 }
 flush();
 for(const [id,target]of Object.entries(plan.need))total(id,'>=',target);
 const lp=['Maximize',obj.join(' + '),'Subject To',...rows,'General',variables.map(x=>x.name).join(' '),'End'].join('\n');
 const s=solver.solve(lp,{output_flag:false,threads:1,mip_rel_gap:0,mip_abs_gap:0,mip_feasibility_tolerance:1e-8,time_limit:limit});
 if(!s.Columns||!Number.isFinite(s.ObjectiveValue))throw Error(s.Status);
 const val=v=>Math.round(s.Columns[v.name]?.Primal??0),steps=[];
 for(const b of segments){
  if(b.s){steps.push(b.s);continue}
  const last=b.tails.find(t=>val(t))?.vs.find(v=>val(v));
  const output=v=>{if(val(v)>0)steps.push({type:'run',n:val(v),o:v.o})};
  for(const v of b.xs)if(v!==last)output(v);if(last)output(last);
 }
 const runs=steps.reduce((n,s)=>n+(s.n&&s.o?s.n:0),0),bond=steps.reduce((n,s)=>n+(s.o?s.n*s.o.bond:0),0);
 if(runs!==template.runs)throw Error('重排后局数不符。');
 return {steps,runs,bond,status:s.Status};
}



// 当商店和点数合计恰好满破一张时，保留前期兑换，另算满破前后各有多少空位。
// 这些只是重排候选。所有候选都受同一个已证明的局数和同一份库存约束。
const sum=(xs,f)=>xs.reduce((z,x)=>z+f(x),0);
const ceil=x=>Math.ceil(x-1e-9);
export function alternatives(ctx,{limit=.25,tries=2,price=null}={}){
 const {floor,N,event:e,q,plan,p,solver}=ctx;
 const costs=new Map(ctx.data.ces.map(c=>[c.id,c.cost]));
 if(!floor?.minimal||floor.runs!==N||e.points.length!==1||plan.rewards.length||plan.initial.length)return [];
 const r=plan.actions.find(a=>a.type==='reward'),buys=plan.actions.filter(a=>a.type==='buy');
 if(!r||r.limit!==1||r.qty!==1||plan.actions.length!==buys.length+1||buys.some(b=>b.id!==r.id)||!plan.merge[r.id])return [];
 const P=r.pointId,pc=e.ces.find(c=>c.id===r.id),small=pc?.normal?.pct?.[P],big=pc?.mlb?.pct?.[P];
 if(!(small>0&&big>=small)||!p.supports.some(s=>s.id===r.id&&s.mlb)||Object.keys(pc.mlb.add??{}).length||Object.keys(pc.normal.add??{}).length)return [];
 const ix=floor.steps.findLastIndex(x=>x.type==='buy'),prefix=floor.steps.slice(0,ix+1);
 if(prefix.some(s=>!['run','buy'].includes(s.type))||sum(prefix,x=>x.type==='buy'?x.qty:0)!==sum(buys,x=>x.qty*x.limit))return [];
 const pts=plan.inventory[r.id];
 if(pts.mlb||pts.normal+sum(buys,x=>x.qty*x.limit)!==4)return [];
 const ar=floor.steps.slice(ix+1).filter(s=>s.type!=='run'&&s.type!=='trade');
 if(ar.length!==2||ar[0].type!=='reward'||ar[1].type!=='merge')return [];
 const drop=i=>q.items.find(x=>x.id===i);
 const prefixRuns=prefix.filter(s=>s.o),left=N-sum(prefixRuns,s=>s.n);
 const base=i=>plan.balances[i]+sum(prefixRuns,s=>s.n*gainFor(q,s.o,plan.resources)[i]);
 const start=base(P),d=drop(P)?.amount;
 if(!(d>0&&start<r.at))return [];
 const mats=e.currencies.map(({id})=>{
   const ce=e.ces.find(c=>c.mlb.add?.[id]),item=drop(id);
   if(!ce||!(item?.stacks>0)||plan.inventory[ce.id].normal||Object.keys(ce.mlb.add).length!==1||Object.keys(ce.mlb.pct??{}).length)return;
   return {id,ce:ce.id,extra:ce.mlb.add[id]*item.stacks,missing:plan.need[id]+sum(buys,b=>b.limit*(b.cost[id]||0))-base(id)-left*item.amount};
 });
 if(mats.some(m=>!m)||e.ces.length!==mats.length+1)return [];
 const trades=[null,...plan.trades.flatMap(t=>[1,2].map(n=>({...t,type:'trade',n})))];
 const totals=trades.map(t=>{
   const need=mats.map(m=>Math.max(0,ceil((m.missing+(t?.from===m.id?t.pay*t.n:0)-(t?.to===m.id?t.get*t.n:0))/m.extra)));
   return {t,need,count:sum(need,x=>x)};
 }).sort((a,b)=>a.count-b.count);
 const {t,need,count}=totals[0],states=[];
 const missing=(plan.need[P]-start)/d-left*(1+big);
 for(let k=1;k<=left;k++){
   // 满破前第 k 局是首次达到点数奖励的局。
   const maxBefore=ceil(((r.at-start)/d-(k-1)*(1+big))/small)-1;
   const minA=Math.max(0,ceil(((r.at-start)/d-k*(1+big))/small),ceil((missing-(left-k)*big)/small));
   for(let A=minA;A<=Math.min(4*k,maxBefore+4);A++){
     const B=Math.max(0,ceil((missing-A*small)/big)),F=5*left-A-B-count;
     if(B<=left-k&&F>=0)states.push({k,A,B,F,last:Math.max(0,A-maxBefore)});
   }
 }
 if(!states.length)return [];
 states.sort((a,b)=>b.F-a.F||a.last-b.last);
 const pool=[];
 for(const o of ctx.slotOptions){
   const {normal=0,mlb=0}=o.uses[r.id]??{};
   if(o.free!==o.left||Math.abs((o.pct[P]||0)-normal*small-mlb*big-big)>1e-8||normal>4||mlb>1)continue;
   const cost=sum(Object.entries(o.uses),([id,x])=>costs.get(+id)*(x.normal+x.mlb));
   for(const pre of [true,false])if(pre?!mlb:!normal)pool.push({pre,o,cost,normal,mlb,name:'x'+pool.length});
 }

 // 有真实编成时，使用对应编成的实际羁绊。
 if(price){
   const key=o=>[...mats.map(m=>o.add[m.id]||0),o.pct[P],o.uses[r.id]?.normal||0,o.uses[r.id]?.mlb||0].join('/');
   const choices=pool.filter(v=>v.o.free<=Math.ceil(states[0].F/left));
   const layouts=price(choices.map(v=>v.o));
   const best=new Map();
   for(const o of layouts)best.set(key(o),Math.max(best.get(key(o))??0,o.bond));
   for(const v of pool)v.score=best.get(key(v.o));
 }
 const results=[];
 for(let round=0;round<tries;round++){
   const {k,A,B,F,last}=states[(price?round:Math.floor(round/2))%states.length];
   const vars=pool.filter(v=>(!price||v.score!=null)&&v.o.free<=Math.min(F,Math.max(1,Math.ceil(F/left))));
   if(!vars.length)continue;
   const best=price?Math.max(...vars.map(v=>v.score)):0;
   const expr=f=>vars.flatMap(v=>f(v)?[f(v)+' '+v.name]:[]).join(' + ')||'0';
   const objective=v=>price?best+1-v.score:1+(round%2?(v.cost>50?20:0)+(v.cost>54?20:0)+v.o.free*v.cost:(v.cost+9*v.o.free)**2);
   const rows=[expr(v=>+v.pre)+' = '+k,expr(v=>+!v.pre)+' = '+(left-k),
     expr(v=>v.normal)+' = '+A,expr(v=>v.mlb)+' = '+B,
     ...mats.map((m,j)=>expr(v=>v.o.uses[m.ce]?.mlb)+' = '+need[j]),
     expr(v=>+(v.pre&&v.normal>=last))+' >= 1'];
   const lp=['Minimize',expr(objective),'Subject To',...rows,'General',vars.map(v=>v.name).join(' '),'End'].join('\n');
   const sol=solver.solve(lp,{threads:1,output_flag:false,mip_rel_gap:0,time_limit:limit});
   if(!sol.Columns||sol.Status!=='Optimal')continue;
   const amount=v=>Math.round(sol.Columns[v.name]?.Primal??0),used=vars.filter(v=>amount(v)>0);
   const tail=used.find(v=>v.pre&&v.normal>=last);
   if(!tail||sum(used,amount)!==left)continue;
   const run=v=>({type:'run',n:amount(v),o:{...v.o,questId:q.id,ap:q.ap,gain:gainFor(q,v.o,plan.resources)}});
   const steps=[...prefix,...used.filter(v=>v.pre&&v!==tail).map(run),run(tail),...ar,...used.filter(v=>!v.pre).map(run),...(t?[t]:[])];
   results.push({steps,runs:N,label:(price?'alt-trio-':'alt-')+round,bond:sum(steps,s=>s.o?s.n*s.o.bond:0)});
 }
 return results;
}
