import {quality,advancing,canLocal} from './depth.js';
import {gearAllowed} from './gearRules.js';
// 通用实用搜索调度。这里的分数永远不能作为通过证书或无解证明。
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const fresh=()=>({n:0,passes:0,gains:0,miss:0,failed:0,pending:0,ms:0,best:0});
export function observations(){
 const rows=new Map();
 function get(code,kind){
   const k=JSON.stringify([code??null,kind]);
   if(!rows.has(k))rows.set(k,fresh());
   return rows.get(k);
 }
 function record(code,kind,r,ms){
   const a=get(code,kind);
   a.n++;a.ms+=Math.max(1,ms||0);
   const depth=r?.clearedWaves??0;
   if(r?.candidateFailed)a.failed++;
   else if(r?.status==='pass'&&r.replayVerified)a.passes++;
   else if(r?.status==='pending')a.pending++;
   else if(r?.status==='notFound')a.miss++;
   const gap=r?.obstacle?.gap??r?.obstacle?.remainingHp?.reduce((n,x)=>n+x,0);
   const key=String(r?.obstacle?.wave)+'/'+r?.obstacle?.reason+'/'+r?.obstacle?.actor;
   a.gaps??=new Map();
   const old=a.gaps.get(key);
   if(Number.isFinite(gap))a.gaps.set(key,Math.min(old??Infinity,gap));
   const progress=(old!=null&&gap<old)||depth>a.best||r?.status==='hint'||r?.cursor?.frame?.final;
   if(progress)a.gains++;
   a.best=Math.max(a.best,depth);
 }
 function rate(code,kind,fit=0,progress=0){
   const a=get(code,kind);
   // 未完成只增加已消耗时间。短试没找到比真实反例的负证据弱。
   const evidence=a.passes+a.failed+.25*a.miss;
   const pass=(1+a.passes)/(4+evidence);
   const improve=(1+a.gains)/(4+a.n);
   const info=1/Math.sqrt(1+a.n);
   const prior=kind==='plan'?500:kind==='gear'?1600:2500;
   const cost=clamp((2*prior+a.ms)/(2+a.n),200,12000);
   return (pass+.7*improve+.35*info+.45*clamp(fit,0,2)+.6*progress)/(cost/1000);
 }
 return {get,record,rate};
}
export const codeOf=j=>j.req?.mysticCode?.id??j.combo?.mc?.id??null;
// 每第四个新组机会按等待时间优先。其他机会中高分有优势，但优势有界。
export function stage(j){
 const ms=j.s1Ms||0;
 return ms<5000?0:ms<15000?1:ms<30000?2:3;
}
// 每次只选一片。分层减半是软优先级，延后的任务仍保留游标和老化机会。
export function chooseAction(jobs,phase,g,now){
 if(!jobs.length)return;
 g.cohorts??=Array.from({length:4},()=>({arrivals:0,admitted:0}));
 const turn=g.picks=(g.picks??0)+1;
 const age=j=>Math.max(0,now-(j.servedAt??j.born??now));
 const oldest=a=>a.reduce((x,y)=>age(y)>age(x)?y:x);
 const audits=jobs.filter(j=>phase(j)==='audit');
 if(audits.length&&turn%5)return oldest(audits);
 if(audits.length===jobs.length)return oldest(audits);
 if(turn%13===0)return oldest(jobs.filter(j=>!j.local).length?jobs.filter(j=>!j.local):jobs);
 const local=jobs.find(j=>j.local);
 const reviews=jobs.filter(j=>!j.local);
 if(!reviews.length)return local;
 const hot=reviews.filter(j=>advancing(j)&&phase(j)!=='audit').sort((a,b)=>quality(b)-quality(a))[0];
 if(!reviews.includes(g.focus)||!advancing(g.focus))g.focus=hot;
 // 推进中的路线连续取得时间片。周期性让其他候选和新方向竞争。
 if(g.focus&&turn%4)return g.focus;
 const room=g.tried.size<(g.limit??5);
 if(local&&canLocal(g,local)&&g.preferLocal!==false&&!(g.consecutiveLocal>=2)){
   local.breadth=room&&local.local.variants.some(x=>!g.tried.has(x.job.combo.mc?.id??null));
   return local;
 }
 
 const byStage=[[],[],[],[]],ranked=[];
 for(const j of jobs){
   if(j.local)continue;
   const kind=phase(j),id=codeOf(j);
   const fit=g.fit.get(id)??0;
   const progress=kind==='audit'?5:kind==='np'?2:j.progress??0;
   const score=quality(j)+.35*Math.min(2,g.obs.rate(id,'review',fit,progress))+
     (kind==='audit'?10:kind==='np'?1:0);
   const row={j,score:score+Math.min(.15,age(j)/600000)};
   if(!j.local&&kind!=='audit'&&kind!=='np'){
     const s=stage(j);
     if(j.entered!==s){j.entered=s;g.cohorts[s].arrivals++}
     byStage[s].push(row);
   }
   else ranked.push(row);
 }
 const cmp=(a,b)=>b.score-a.score||age(b.j)-age(a.j);
 const reserve=[];
 for(const [s,list] of byStage.entries()){
   const c=g.cohorts[s];
   let slots=s===0?Infinity:Math.max(0,Math.ceil(c.arrivals/2)-c.admitted);
   for(const row of list.sort(cmp)){
     if(row.j.admitted===s)ranked.push(row);
     else if(slots>0){ranked.push(row);slots--}
     else reserve.push(row);
   }
 }
 const j=(ranked.length?ranked:reserve).sort(cmp)[0].j;
 if(!j.local&&j.entered===stage(j)&&j.admitted!==j.entered){
   j.admitted=j.entered;g.cohorts[j.entered].admitted++;
 }
 return j;
}
export function localChoice(g,f,breadth=false,restrict=false){
 let best=null;
 const offer=(type,i,score)=>{if(!best||score>best.score)best={type,i,score}};
 const turn=f.turn??0;
 // 这套分工的缺口换礼装补不上时，不试它的换礼装（gearRules.js）
 const untried=x=>gearAllowed(f,x)&&!g.tried.has(x.job.combo.mc?.id??null);
 const leader=x=>g.directions.has(x.job.combo.mc?.id??null);
 const mustSample=breadth&&f.variants.some(untried);
 const preferLeader=mustSample&&f.variants.some(x=>untried(x)&&leader(x));
 for(const [i,x] of f.variants.entries()){
   if(!gearAllowed(f,x))continue;
   const id=x.job.combo.mc?.id??null,novel=!g.tried.has(id);
   if(restrict&&novel)continue;
   if(mustSample&&!restrict&&(!novel||preferLeader&&!leader(x)))continue;
   const fit=g.fit.get(id)??0;
   x.since??=turn;
   offer('gear',i,g.obs.rate(id,'gear',fit)+(novel ? .12 : 0)+
     (turn-x.since)/36+1/(2+i));
 }
 if(mustSample&&!restrict)return best;
 for(const [i,p] of (f.plans??[]).entries()){
   const id=codeOf(p);
   p.since??=turn;
   offer('plan',i,g.obs.rate(id,'plan',g.fit.get(id)??0,p.feedback?.reason?0.25:0)+
      (turn-p.since)/24+1/(3+i)-Math.min(2,(p.empty??0)*.12));
 }
 return best;
}

