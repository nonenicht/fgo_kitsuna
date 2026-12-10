// 每组三人共享调度额度，战斗见证仍按完整输入隔离。
import {model,start,cast,advance,resourceKey,schedule,rate} from './temporal.js';
import {observed} from './resourceOrder.js';
import {backward,plans} from './margins.js';
// 与引擎 _seed 的默认三卡位置一致。只归一对象字段和明确定义的默认值，绝不排序操作。
const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?
 Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
export function reviewKey(input,plan,finishCards=false){
 const rows=plan.map(w=>{
  const n=w.nps??[];
  return {...w,enemyTarget:w.enemyTarget??0,cardPattern:w.cardPattern??[...n,...Array(Math.max(0,3-n.length)).fill(-1)]};
 });
 return JSON.stringify([input,stable(rows),!!finishCards]);
}
// 反例不包含结论。相同站位可以借用发牌提示，目标、出卡、实际牌库均须重新验证。
export function challengeBank(limit=256){
 const exact=new Map(),near=new Map();
 function put(map,key,trace){
  const id=JSON.stringify(trace),old=map.get(key)??[];
  map.delete(key);map.set(key,[{id,trace},...old.filter(x=>x.id!==id)].slice(0,8));
  if(map.size>limit)map.delete(map.keys().next().value);
 }
 return {
  add(input,slots,trace){if(trace?.length){put(exact,input,trace);put(near,slots,trace)}},
  get(input,slots){
   const a=exact.get(input)??[],b=near.get(slots)??[];
   return [...new Map([...a.slice(0,2),...b,...a.slice(2)].map(x=>[x.id,x.trace])).values()].slice(0,3);
  },
  get size(){return exact.size}
 };
}
const cd=k=>k.effects.some(e=>e.type==='shortenSkill');
const charge=k=>k.effects.some(e=>e.type==='gainNp');
const short=k=>k.effects.some(e=>e.turn===1||e.type.startsWith('force'));
const gate=k=>cd(k)||charge(k)||short(k);
export function* replans(team,waves,order,mc,feedback={}){
 if(order.length!==waves.length||order.some(i=>!team[i]))return;
 const ctx={...model(team,mc),waves,order,feedback,measured:waves.map((_,w)=>observed(feedback,order,w)),rows:backward(team,waves,order,feedback.cardWaves)};
 // 有实测缺口时先做一次短时序搜索。保留原来的分工、目标轮换，不靠估算排除队伍。
 if(feedback.reason){
   const gen=schedule(team,waves,order,mc,8,feedback);let x;
   do{x=gen.next();if(!x.done)yield null}while(!x.done);
   for(const s of x.value.slice(0,5))yield {steps:s.steps,actors:order};
 }
 const seen=new Set(),rows=[],last=waves.length-1;
 // 以每个可能受益人为中心，枚举资源集中回合、第一次释放时机和再次释放时机。
 // 不采用固定队伍、技能号、关卡或御主礼装名单。
 for(const focus of new Set([...order.slice().reverse(),0,1,2])){
  for(let pivot=0;pivot<=last;pivot++)for(const style of [0,1,2,3,4,5,6,7]){
   // 让单体减冷却也可以给另一位队友，充能和增伤仍按原分工安排。
   const recipient=style>=6?(focus+style-5)%3:focus;
   let s=start(ctx),low=1,benefit=0;
   for(let w=0;w<=last;w++){
    const actor=order[w],used=new Set();
    for(let step=0;step<ctx.skills.length*2;step++){
     const moves=[];let baseline;
     for(const [j,slot] of ctx.skills.entries()){
      if(s.cd[j]||used.has(j))continue;
      // 普通技能沿用原来的目标分配。分支技能按当面缺口比较各次可选操作。
      for(const a of slot.branched?slot.actions:[null]){
      const k=a?{...slot,effects:a.effects}:slot;
      const own=k.owner===focus,first=order.indexOf(k.owner),again=s.uses[j]>0;
      const support=k.owner==null||first<0;
      const hasTarget=k.targets.length>1;
      let at=0;
      if(cd(k))at=own&&style===3?0:pivot;
      else if(again)at=short(k)||!charge(k)&&style!==4?Math.max(0,order.lastIndexOf(k.owner)):pivot;
      else if(!own){
       if(support)at=short(k)?last:pivot;
       else if(style===1)at=first;
       else if(style===2)at=0;
       else if(hasTarget||short(k))at=Math.min(last,Math.max(pivot,first));
       else if(style===5&&charge(k))at=first;
      }
      if(w<at)continue;
      let target=cd(k)||charge(k)||!short(k)?focus:actor;
      if(style===4&&!cd(k))target=actor;
      if(cd(k))target=recipient;
      if(!k.targets.includes(target))target=k.targets[0];
      const score=cd(k)?(k.owner==null?-4:-2):own?6:hasTarget?2:4;
      if(!a)moves.push({j,target,score});
      else{
       const trial=cast(ctx,s,j,a.target,w,a);
       if(trial)moves.push({j,target:a.target,a,score:score+(target===a.target ? .2 : 0)+
         rate(ctx,trial,w).v[0]-(baseline??=rate(ctx,s,w).v[0])});
      }
      }
     }
     if(!moves.length)break;
     moves.sort((a,b)=>b.score-a.score);
     const {j,target,a}=moves[0];used.add(j);
     const next=cast(ctx,s,j,target,w,a);if(!next)continue;
     if(s.uses[j])benefit+=Number(ctx.skills[j].owner===focus)+Number(gate(ctx.skills[j]));
     s=next;
    }
    if(!ctx.rows[w].face)low=Math.min(low,s.np[actor]/100);
    s=advance(ctx,s,w);
   }
   const key=resourceKey(s)+'/'+JSON.stringify(s.steps);
   if(seen.has(key))continue;seen.add(key);
   rows.push({steps:s.steps,focus,pivot,recipient,score:s.score-5*s.miss+2*low+.1*benefit});
  }
 }
 // 交错不同目标和回合，避免全部预算落在同一个减冷却对象。
 rows.sort((a,b)=>b.score-a.score);
 const groups=new Map();
 for(const r of rows){const k=r.recipient+'/'+r.pivot;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r)}
 function* targeted(){
   while([...groups.values()].some(q=>q.length))for(const q of groups.values())if(q.length)yield q.shift();
 }
 // 更换出手者无需等全部固定分工时序走完。
 const fixed=targeted(),alternate=otherOrders();
 let a=false,b=false;
 while(!a||!b){
   for(let i=0;i<3&&!a;i++){const x=fixed.next();a=x.done;if(!a)yield x.value}
   if(!b){const x=alternate.next();b=x.done;if(!b)yield x.value}
 }
 function* otherOrders(){
 // 后续保留一般跨回合规划，允许更换每面的出手者。
 const orders=[order,...[0,1,2].flatMap(i=>plans(team,waves,i).slice(0,2)).sort((a,b)=>b.score-a.score).map(p=>p.order)];
 for(const actors of [...new Map(orders.map(o=>[String(o),o])).values()]){
   const gen=schedule(team,waves,actors,mc,5,feedback);let x;
   do{x=gen.next();if(!x.done)yield null}while(!x.done);
   for(const s of x.value.slice(0,5))yield {steps:s.steps,actors};
 }
}
}
export function phase(j){
 const f=j.cursor?.frame;
 if(j.local)return 'plan';
 if(f?.final)return 'audit';
 if(!j.shifted&&(j.npClear||f?.npDone&&!f.npMiss))return 'np';
 return j.shifted?'position':'review';
}
// 优先完成已进入审核和正在做纯宝具检查的路线。定期服务最久未调度的队伍。
export function chooseFamily(jobs,accounts,busy,turn=0){
 const age=j=>j.servedAt??j.born??0;
 const free=jobs.filter(j=>!busy.has(j.family));
 const pool=free.length?free:jobs;
 const oldest=a=>a.reduce((x,y)=>age(y)<age(x)?y:x);
 let chosen;
 if(turn%9!==8){
   for(const kind of ['audit','np']){
     const ready=jobs.filter(j=>phase(j)===kind);
     if(ready.length){chosen=oldest(ready);break}
   }
 }
 if(!chosen){
   const times=k=>accounts.get(k)?.spent??0;
   const key=turn%9===8?oldest(pool).family:pool.reduce((x,y)=>times(y.family)<times(x.family)?y:x).family;
   const f=accounts.get(key)??{spent:0,turn:0};accounts.set(key,f);
   const own=pool.filter(j=>j.family===key),kind=['review','plan','review','plan','position'][f.turn++%5];
   const want=own.filter(j=>phase(j)===kind);
   chosen=oldest(want.length?want:own);
 }
 if(!accounts.has(chosen.family))accounts.set(chosen.family,{spent:0,turn:0});
 chosen.servedAt=Date.now();
 return chosen;
}

// Count work still owed, including alternative positions not yet dispatched.
// Use different entry and exit thresholds to avoid oscillating after each slice.
export function reviewLoad(queue,capacity,previous=false,now=Date.now()){
 let waiting=0,deferred=0,oldest=0;
 for(const j of queue){
   if(j.local)continue;
   waiting++;
   deferred+=j.nextPositions?.length??0;
   oldest=Math.max(oldest,now-(j.servedAt??j.born??now));
 }
 const high=Math.max(4,2*capacity),low=Math.floor(capacity/2);
 return {waiting,deferred,oldest,high,low,
   hold:waiting>0&&(oldest>=30000||waiting+deferred>=(previous?low+1:high))};
}
export function nextPosition(j){
 const q=j.nextPositions;
 if(!q?.length)return;
 const next=q.shift();
 next.nextPositions=q;
 return next;
}

// 积压时仍给组内技能重排独立机会。计数按派发次数，不能解释为 CPU 时间比例。
export function pressuredPool(queue,turn,load){
 const checks=queue.filter(j=>!j.local);
 const plans=queue.filter(j=>j.local?.plans?.length);
 if(!checks.length)return plans.length?plans:queue;
 const period=load.waiting+load.deferred>4*load.high?12:6;
 if(plans.length&&turn%period===period-1)return plans;
 return checks;
}
