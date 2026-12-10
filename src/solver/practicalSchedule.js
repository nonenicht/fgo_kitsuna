import {quality,advancing,canLocal} from './depth.js';
import {observations,stage,localChoice,codeOf} from './dispatch.js';
// 只决定服务顺序。预算耗尽不构成失败证据。每次实际开工占位，返回时按引擎耗时结算。
// 多面实战的战斗引擎数（SPEC 第 10 节 2026-12-09）：最少 2 个（以前固定 2 个），
// 可用内存不到 1 GB 或只有 2 个核时才降到 1 个。每个引擎按 320 MiB 估算（实测 270–310 MB），给系统预留 768 MiB，最多 6 个。
export const ENGINE_MIB=320,RESERVE_MIB=768,LOW_MIB=1024;
export function workerCount(free,cpus){
 const mib=free/1048576,cpu=Math.max(1,cpus-1);
 if(mib<LOW_MIB)return 1;
 return Math.max(Math.min(2,cpu),Math.min(6,cpu,Math.floor((mib-RESERVE_MIB)/ENGINE_MIB)));
}
export function mergeListeners(dst,src){
 if(dst===src)return;
 const seen=new Set(dst);
 for(const fn of src)if(!seen.has(fn)){seen.add(fn);dst.push(fn)}
}
export const stageCost=stage;
// 用近期实际服务量除以目标份额，欠服务的一类优先。没有候选的类不囤积额度。
export function scheduler(clock=Date.now,notify=()=>{}){
 const groups=new Map(),spent=[0,0,0,0],recent=[0,0,0,0],busy=[0,0,0,0];
 let stamp=clock(),last=stamp,won=false,pauses=0,returns=0,turn=0;
 const weights=()=>won?[.30,.45,.15,.10]:[.40,.40,.15,.05];
 function decay(){
   const now=clock(),k=Math.exp(-Math.max(0,now-stamp)/90000);
   for(let i=0;i<4;i++)recent[i]*=k;
   stamp=now;
 }
 function get(k){
   if(!groups.has(k))groups.set(k,{k,round:0,time:0,failed:0,paused:false,started:false,last:0,active:0,
     obs:observations(),tried:new Set(),directions:new Set(),fit:new Map(),created:clock(),lastPick:0});
   return groups.get(k);
 }
 function park(g){
   const factor=2**Math.min(2,g.round);
   if(!g.learned||g.paused||g.done||(g.time<180000*factor&&g.failed<40*factor))return;
   // 只允许仍推进的重点任务借用一次额外时间，避免在临近重放时整组冷却。
   if(g.focus&&advancing(g.focus)&&g.time<180000*factor+60000&&g.failed<40*factor)return;
   g.paused=true;g.since=clock();g.until=g.since+45000*factor;pauses++;
   notify('本轮额度用完，暂缓并保留进度',g);
 }
 function resume(g){
   if(!g.paused)return;
   g.round++;g.time=0;g.failed=0;g.paused=false;returns++;
   notify('回访三人组',g);
 }
 function start(k,mode,q={}){
   const g=get(k),newTeam=!g.started,id=q.mysticCode?.id??null;
   if(newTeam){last=clock();g.started=true}
   const kind=mode==='suggestWaves'?(q.scriptsOnly?'plan':'gear'):mode==='verify'?'probe':'review';
   if(kind==='gear')g.tried.add(id);
   const lane=g.round?3:kind==='review'?1:g.learned?2:0;
   g.engineMs=(g.engineMs??0);
   busy[lane]++;g.active++;g.last=clock();
   return (ms,r)=>{
     decay();busy[lane]--;g.active--;g.time+=ms;g.engineMs+=ms;spent[lane]+=ms;recent[lane]+=ms;
     g.obs.record(id,kind,r,ms);
     park(g);
   };
 }
 const load=i=>(recent[i]+busy[i]*2000)/weights()[i];
 const cooling=g=>g.paused&&clock()<g.until;
 function wantsNew(hasReturn=true,hasNormal=true,hasLocal=false){
   decay();
   // 某类偶尔有任务却无法立即消费额度时，仍给新组保留独立份额。
   const others=[hasNormal?1:0,hasLocal?2:0,hasReturn?3:0].filter(Boolean);
   if(!others.length||clock()-last>=60000)return true;
   const w=weights();
   return load(0)<=others.reduce((n,i)=>n+w[i]*load(i),0)/others.reduce((n,i)=>n+w[i],0);
 }
 function pool(jobs,phase){
   if(!jobs.length)return [];
   decay();turn++;
   const now=clock(),warm=jobs.filter(j=>!cooling(get(j.family))||phase(j)==='audit');
   // 所有工作都在冷却且没有其他可派发工作时才允许提前回访。
   const ready=warm.length?warm:jobs;
   const audit=ready.filter(j=>phase(j)==='audit');
   const lane=j=>{const g=get(j.family);return g.paused||g.round?3:j.local?2:1};
   const lanes=[[],[],[],[]],withReview=new Set(ready.filter(j=>!j.local).map(j=>j.family));
   for(const j of ready){
     const g=get(j.family);
     // 首轮只扩到五个不同方向。仍有复核时，后续换衣由反例或停滞解锁。
     if(j.local&&withReview.has(j.family)&&!canLocal(g,j))continue;
     lanes[lane(j)].push(j);
   }
   const next=[1,2,3].filter(i=>lanes[i].length).sort((a,b)=>load(a)-load(b))[0];
   let a=audit.length&&turn%4?audit:lanes[next];
   const free=a.filter(j=>!get(j.family).active);
   if(free.length)a=free;
   let best=null,high=-Infinity;
   for(const j of a){
     const g=get(j.family),age=Math.max(0,now-(g.lastPick||g.last||g.created));
     const v=Math.min(8,age/30000)+(j.local?0:quality(j))+(j===g.focus&&advancing(j)?2:0)+(phase(j)==='audit'?8:0)+(phase(j)==='np'?1:0)+
       Math.min(2,j.local?(localChoice(g,j.local)?.score??0):
         g.obs.rate(codeOf(j),'review',g.fit.get(codeOf(j))??0,j.progress??0))+
       (won?Math.min(1,(g.value||0)/100000):0);
     if(v>high){best=g;high=v}
   }
   best.preferLocal=next===2&&a!==audit||(next===3&&a.some(j=>j.family===best.k&&j.local)&&(!a.some(j=>j.family===best.k&&!j.local)||((best.picks??0)+1)%4===0));
   resume(best);best.lastPick=now;
   return ready.filter(j=>j.family===best.k);
 }
 return {get,start,pool,wantsNew,cooling:k=>cooling(get(k)),overdue:()=>clock()-last>=60000,seen:k=>!!(groups.get(k)?.started||groups.get(k)?.done),
   close(k){const g=groups.get(k);if(g){g.done=true;g.focus=null;g.paused=false}},
   paused:k=>!!groups.get(k)?.paused,learn(k,value){const g=get(k);g.learned=true;park(g);g.value=Math.max(g.value||0,value||0)},
   reject(k){const g=get(k);g.failed++;g.limit=Math.max(g.limit??5,g.tried.size+1);park(g)},
   win(k){won=true;const g=get(k);g.done=true;g.focus=null;g.paused=false},
   stats(){let paused=0,started=0;for(const g of groups.values()){if(g.paused)paused++;if(g.started)started++}
     return {started,paused,pauses,returns,spent:spent.map(Math.round),sinceNewMs:clock()-last,weights:weights()}}};
}
