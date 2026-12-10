import {evaluateOrder} from './margins.js';
import {gearAllowed} from './gearRules.js';
// 下列指标只用于排队。单次成功轨迹和局部手牌计数均不能证明覆盖率。
const clip=(n,a=0,b=1)=>Math.min(b,Math.max(a,n));
export const gearId=j=>j.req?.mysticCode?.id??j.combo?.mc?.id??null;
export function margin(rows,pure=false){
 if(!rows?.length)return {score:pure?1:0,known:false};
 let hp=1,np=1,star=1,faces=0,critical=false,known=true;
 for(const w of rows){
   for(const [i,h] of (w.hp??[]).entries())if(h>0){
     const d=w.damage?.[i]??0;
     if(d<h)known=false; // 非攻击清场、记录缺失等不能推断余量
     else hp=Math.min(hp,clip((d-h)/h));
   }
   for(const n of w.npBefore??[])np=Math.min(np,clip((n-100)/50));
   if((w.hp??[]).some((h,i)=>h>(w.npDamage?.[i]??0))){
     faces+=w.faces??0;
     if(w.crits){critical=true;star=Math.min(star,clip((w.stars??0)/Math.max(1,w.starTarget??42)))}
   }
 }
 const score=(pure?1:0)+.55*(known?hp:0)+.25*np+.2*star-.09*Math.min(5,faces)-(critical ? .18 : 0);
 return {score,known,hp:known?hp:null,np,star,faces,critical,pure};
}

// 只比较相同局部节点的游标。不同手牌层互相嵌套，不能把计数相加解释成整场覆盖率。
export function traceProgress(before,after,ms=1){
 const f=after?.frame??{},old=before?.frame??{};
 const edges=Object.keys(f.npDone??{}).length;
 let done=0,total=0,advanced=Math.max(0,edges-Object.keys(old.npDone??{}).length),fraction=0,depth=0;
 const levels=[];
 for(const field of ['wide','progress'])for(const [k,x] of Object.entries(f[field]??{})){
   if(!x?.count)continue;
   const i=clip(x.i??0,0,x.count),prev=old[field]?.[k];
   advanced+=Math.max(0,i-(prev?.id===x.id?prev.i??0:0));
   done+=i;total+=x.count;
   const wave=Number(field==='wide'?k:k.split(':')[1])||0;
   depth=Math.max(depth,wave);
   levels.push({field,wave,done:i,left:x.count-i});
   // 内层接近结束时外层可能刚开始，首面进度有更高权重。
   fraction=Math.max(fraction,i/x.count/Math.max(1,wave));
 }
 const rate=advanced/Math.max(.001,ms/1000);
 return {done,total,advanced,fraction,depth,rate,levels,edges,retry:f.retry??0,audit:!!f.final};
}
export function updateProgress(j,before,after,ms,fallback){
 const p=traceProgress(before,after,ms);
 const moved=p.advanced>0||p.depth>(j.trace?.depth??0)||fallback>(j.progress??0);
 j.quiet=moved?0:(j.quiet??0)+1;
 j.trace=p;j.progress=fallback;
 j.momentum=p.audit?5:clip(.4*fallback+.45*p.fraction+.25*rateScore(p.rate)+.12*Math.min(3,p.depth)
   -.2*Math.min(3,p.retry)-.12*Math.min(4,j.quiet),0,1.6);
 return p;
}
const rateScore=n=>n/(1+n);
export const quality=j=>(j.margin?.score??0)+2*(j.momentum??j.progress??0)-.22*Math.min(4,j.quiet??0);
export const advancing=j=>j.momentum>0&&(j.quiet??0)<2&&!(j.trace?.retry>1);

// 三个深入名额。保留正在执行的任务和持续推进的主任务。
// 其余按实际短试和进度重新竞争。被暂缓的游标仍在原队列。
export function windowJobs(jobs,phase,g,running=[]){
 const scores=new Map(),pinned=new Set();
 for(const j of running)if(!j.local)pinned.add(gearId(j));
 for(const j of jobs){
   if(j.local||phase(j)==='audit')continue;
   const id=gearId(j),v=quality(j)+(phase(j)==='np'?1:0)+(j===g.focus&&advancing(j)?3:0);
   // 同一件衣服反复停滞时，让尚未深入的候选补位。持续推进的路线不扣分。
   const spent=g.obs?.get(id,'review').ms??0;
   scores.set(id,Math.max(scores.get(id)??-Infinity,v-(advancing(j)?0:Math.min(2,spent/20000))));
 }
 for(const [id] of [...scores].sort((a,b)=>b[1]-a[1]))if(pinned.size<3)pinned.add(id);
 g.window=pinned;
 return jobs.filter(j=>j.local||phase(j)==='audit'||pinned.has(gearId(j)));
}

// 对不同三人组的最佳候选求中秩，避免同一组的装备排列挤占名次。
export function selectNomination(rows,ageFirst=false){
 const best=new Map();
 for(const row of rows){
   const prev=best.get(row.key);
   if(!prev||row.value>prev.value)best.set(row.key,row);
 }
 const list=[...best.values()].sort((a,b)=>a.value-b.value);
 let win;
 for(let i=0;i<list.length;){
   let end=i+1;
   while(end<list.length&&list[end].value===list[i].value)end++;
   const rank=(i+end-1)/2/Math.max(1,list.length-1);
   for(let k=i;k<end;k++){
     const x=list[k],age=Math.max(0,x.wait);
     const score=ageFirst?age+rank*.5:rank+age/120000;
     if(!win||score>win.score)win={...x,score,rank,groups:list.length};
   }
   i=end;
 }
 return win;
}

// 每个培养档分别比较已验证结果。组内变化按实际参战配置归因。
export function bondTracker(){
 const groups=new Map(),tops=new Map(),stats={};
 function record(tier,key,front,value,ms,restore=false,engine=0){
   const k=JSON.stringify([tier,key]),old=groups.get(k),top=tops.get(tier);
   if(old&&old.value>=value)return;
   groups.set(k,{front,value,engine});tops.set(tier,Math.max(top??-Infinity,value));
   if(restore)return;
   const kind=!old?'新三人组':old.front===front?'后排调整':'参战配置调整';
   const delta=old?value-old.value:0,topDelta=top==null?0:Math.max(0,value-top);
   const a=(stats[tier]??={})[kind]??={count:0,delta:0,topDelta:0,firstMs:ms};
   const engineMs=Math.max(0,engine-(old?.engine??0));
   a.engineMs=(a.engineMs??0)+engineMs;
   a.count++;a.delta+=delta;a.topDelta+=topDelta;
   if(topDelta&&!a.firstTopMs)a.firstTopMs=ms;
   return {kind,value,delta,topDelta,tier,engineMs};
 }
 return {record,stats};
}

// 低成本粗筛。分面伤害含队友乘区，跨面充能考虑回收和共享资源。
// 减冷却和强制出卡保留探索价值，进入候选后再按具体衣服算能否重开。
export function screen(team,waves,order,mask=[]){
 if(team.length!==3||!waves.length||order.length!==waves.length||order.some(i=>!team[i]))return {score:0};
 const x=evaluateOrder(team,waves,order,mask);
 const effects=team.flatMap(p=>p.effects??[]);
 const cut=effects.reduce((a,e)=>a+(e.type==='shortenSkill'?Number(e.v)||0:0),0);
 const force=effects.some(e=>e.type==='forceTarget'||e.type==='forceSelf');
 return {weak:x.weak,missing:x.missing,cut,force,score:x.score+.12*Math.min(3,cut)+.15*Number(force)};
}

// 深入复核有积压时，只限制继续打开新礼装。已有方向仍可重新分工或调整技能。
// 换礼装补不上的尝试（gearRules.js）不算可做的事，避免派出空的组内任务。
export function canLocal(g,j){
 if(j.local.plans?.length)return true;
 const usable=j.local.variants.filter(x=>gearAllowed(j.local,x));
 return usable.length>0&&(g.tried.size<(g.limit??5)||usable.some(x=>g.tried.has(x.job.combo.mc?.id??null)));
}
