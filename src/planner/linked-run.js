// 每份战斗记录拥有独立的核验进度。先求最少局数，再在该局数内验证实际编成。
import { linkedProposals, linkedRemix, validateLinked } from './linked-plan.js';
import { createCheck, verifySchedule, verifyMoves, switches } from './linked-check.js';

export function linkedOrder(a,b){
  return b.bond-a.bond||a.switches-b.switches||(a.rank??0)-(b.rank??0);
}
export function linkedTask(ctx,w,options){
  const memo=createCheck(ctx,w);
  if(ctx.plain && memo.cache.size && Number.isSafeInteger(w.bond)){
    // 先按活动实际限制重算本队。零加成排程能达到同一局数、前排完全相同且羁绊不降，才沿用核验。
    for(const keep of [null,true]){
      try{
        const result=linkedProposals(ctx,w,{plain:true,keep});
        if(result.list[0]?.bond>=w.bond*ctx.N&&result.list[0].steps.every(s=>!s.o||memo.known(s.o)))
          return {w,...result,memo,partial:null,best:null};
      }catch{/* 不能锁回这份副本时仍尝试其他合规的活动编成。 */}
    }
  }
  const task={w,...linkedProposals(ctx,w,options),memo,partial:null,best:null};
  task.retained=retainFront(ctx,task);
  return task;
}

// 战斗榜带入的前排和活动核验中途通过的前排都可以复用。不同站位、助战和
// 形态各有自己的 task。每套已验证前排只尝试一次，重排只使用当前账号的库存。
function retainFront(ctx,task){
  const {w,memo,list}=task;
  if(!memo.cache.size||!list.length)return;
  const complete=r=>r.steps.every(s=>!s.o||memo.known(s.o));
  const viable=list.filter(r=>r.steps.every(s=>!s.o||memo.known(s.o)||
    s.o.layout.cells.filter(c=>ctx.items.has(c?.ces?.[0])).length<=3));
  if(!viable.length||complete(viable[0]))return;
  const tried=task.repriced??=new Set();
  let best;
  for(const [key,cert] of memo.cache){
    if(tried.has(key))continue;
    tried.add(key);
    try{
      const team=cert.request.team;
      const extra=linkedProposals(ctx,{...w,team},{quick:true,keep:viable});
      const r=extra.list.find(complete);
      if(r&&(!best||r.bond>best.bond))best=r;
    }catch{/* 副本、Cost 或锁位不满足时，继续原排程。 */}
  }
  return best;
}
function audit(ctx,w,snapshot){
  const totals=validateLinked(ctx,snapshot.steps);
  if(totals.bond!==snapshot.bond||snapshot.covered!==ctx.N)throw Error('复算结果和方案不符');
  for(const {type,o} of snapshot.steps){
    if(type!=='run')continue;
    const r=o.cert?.request;
    if(!r||r.quest.id!==ctx.q.id||r.quest.phase!==ctx.q.phase)throw Error('缺少对应关卡的战斗核验');
    for(let i=0;i<3;i++){
      const cell=o.layout.cells[i],m=r.team[i],ce=cell.ceBuilds?.[0];
      if(cell.id!==m.svtId||w.team[i].svtId!==m.svtId||(cell.kind==='support')!==!!m.support||
         ce?.id!==m.ce?.id||ce&&(ce.lv!==(m.ce.lv??100)||ce.limitBreak!==(m.ce.limitBreak??true)))
        throw Error('实际出击从者或礼装与核验记录不符');
    }
  }
  return {...snapshot,...totals,status:'verified',minimum:true,switches:switches(snapshot.steps),reason:''};
}
export async function runLinkedTask(ctx,task,request,{manual=false,onProgress=()=>{},rotate=false,prefer=null}={}){
  const {memo,w,list,pool}=task;
  if(manual?.changes){
    try{
      const snap=await verifyMoves(ctx,w,task.best??task.partial,memo,manual.changes,request);
      task.best=audit(ctx,w,snap);
      return {...task.best,reason:'手动换位已通过全部阶段核验'};
    }catch(e){
      return {...(task.best??task.partial),status:task.best?'verified':'pending',reason:e.message,checks:memo.checks};
    }
  }
  if(manual){memo.rejected.clear();memo.extra=0}
  // 同一轮切换助战后回来，不重发已到试算上限的同一请求。继续核验才打开这些位置。
  if(!rotate){
    for(const key of memo.incomplete)memo.rejected.delete(key);
    memo.incomplete.clear();
  }
  const before=memo.rejected.size;
  const update=s=>{
    const old=task.partial;
    if(!old||old.covered<=s.covered)task.partial=s;
    onProgress({...task.partial,checks:memo.checks,status:'working'});
  };
  async function attempt(r,failures){
    if(!r||r.runs!==ctx.N||task.best?.bond>r.bond)return;
    const s=await verifySchedule(ctx,w,r,memo,request,{manual,failures,onProgress:update});
    update(s);
    if(s.covered===ctx.N){
      const out=audit(ctx,w,s);
      if(!task.best||linkedOrder(out,task.best)<0)task.best=out;
    }
  }
  if(task.retained&&!task.best){
    await attempt(task.retained,0);
    if(task.best)onProgress({...task.best,checks:memo.checks,updating:true});
  }
  // 限制首轮无进展的探索，不限制成功后剩下多少段，也不按一队累计用时放弃。
  for(const r of prefer?[prefer]:list.slice(0,manual?list.length:3)){
    if(task.best?.bond>=r.bond)break;
    // 活动优先有多种助战身份。第一轮遇到无进展的不同前排，就先试另一身份。
    // 已覆盖的阶段继续保存，不按引擎请求数或经过的秒数截断。
    await attempt(r,rotate?1:manual?3:4);
    if(rotate&&!task.best&&memo.rejected.size>before)break;
    if(!manual&&memo.rejected.size-before>=4)break;
  }
  for(const r of list){
    if(task.best?.bond>r.bond)break;
    if(r.steps.every(s=>!s.o||memo.known(s.o)))await attempt(r,0);
  }
  // 先用这一次实际通过的前排重算后排。只读刚才的核验结果，不再调用引擎。
  if(!task.best&&task.partial?.covered>0){
    const retained=retainFront(ctx,task);
    if(retained)await attempt(retained,0);
  }
  if(!task.best||task.best.bond<list[0]?.bond){
    const options=pool.filter(memo.known);
    if(options.length)await attempt(linkedRemix(ctx,options),0);
  }
  if(task.best)return {...task.best,checks:memo.checks};
  return {covered:0,...task.partial,runs:ctx.N,status:rotate&&memo.rejected.size>before?'deferred':'pending',checks:memo.checks,
    reason:memo.reason||task.notes?.[0]||(!list.length?'当前锁定和库存下还未排出满足最少局数的编成':'还有阶段未通过核验，可继续或换打法核验')};
}
