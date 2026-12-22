// 活动优先。按同一条打法允许的前排分别安排实际库存，不用普通榜名次替代活动羁绊。
import { practicalEntry } from '../solver/practicalEntries.js';
import { linkedTask, runLinkedTask } from './linked-run.js';
import { cover } from './linked-cover.js';
import { linkedRemix } from './linked-plan.js';

export function draftLayout(w){
  return w.team.map(m=>({kind:m.support?'support':'own',id:m.svtId,battleForm:m.battleForm,ces:['auto',null]}));
}

// 仅供预览、手动调整和还原账号练度。各区间通过时，使用区间自己取得的证书。
export function draftEntry(ctx,w){
  const layout=draftLayout(w),ids=w.team.map(m=>m.svtId);
  const entry=practicalEntry({data:ctx.data,account:ctx.account,quest:w.requestQuest,
    win:{...w,layout,ids,hintPlan:w.hint,support:w.team.find(m=>m.support)?.svtId}});
  const verification={...entry.verification,kind:'activityDraft',coverageModel:null,coveragePercent:null};
  return {...entry,verification};
}

export function priorityTask(ctx,candidates){
  const choices=[];
  for(const w of candidates){
    if(w.requestQuest?.id!==ctx.q.id||w.requestQuest?.phase!==ctx.q.phase||w.team?.length!==3||
       !w.fixedPlan?.fixedTurns?.length)throw Error('候选打法和本次活动关卡或阶段不一致');
    try{
      // 快排只决定先核验谁。即使同一排程没给出解，轮到该队时仍按实际库存重新排程。
      const estimate=candidates.length===1?0:linkedTask(ctx,w,{quick:true}).list[0]?.bond??0;
      choices.push({w,estimate,front:w.team.some(m=>m.support)});
    }catch{choices.push({w,estimate:0,front:w.team.some(m=>m.support)})}
  }
  if(!choices.length)throw Error('没有满足锁定的活动前排');
  choices.sort((a,b)=>b.estimate-a.estimate);
  const other=choices.findIndex(x=>x.front!==choices[0].front);
  if(other>1)choices.splice(1,0,choices.splice(other,1)[0]);
  return {choices,current:null};
}

function progress(group,choice,row){
  const checks=group.choices.reduce((n,x)=>n+(x.task?.memo.checks??0),0);
  return {...row,entry:choice.entry,checks};
}

// 首套全程前排没有通过时，看看原本排在下一次重试的前排能否单独完成相同局数。
// 只有下一套更适合输出、重排后仍优于其余候选的预估值，才把既有的第二次机会提前。
// 兑换会改变库存的活动沿用原次序。重排失败不会改变后续机会或淘汰任何助战。
export function frontRetry(ctx,task,estimate){
  const {list,pool,memo}=task;
  if(ctx.plan.actions.length||!list.length||memo.cache.size||memo.rejected.size!==1||
     !(list[0].bond>estimate))return;
  const fronts=r=>cover(r.steps.filter(s=>s.type==='run').map(s=>memo.list(s.o)),memo.score);
  const first=fronts(list[0]);
  const previous=first.keys.get(memo.rejected.values().next().value);
  if(!previous||previous.mask!==first.all)return;
  const next=first.choose(first.all,memo.rejected);
  if(!next||next.score<=previous.score)return;
  const options=pool.filter(o=>memo.list(o).some(v=>v.key===next.key));
  const remix=linkedRemix(ctx,options,0.1);
  if(!remix||!(remix.bond>estimate))return;
  const check=fronts(remix);
  const chosen=check.choose(check.all,memo.rejected);
  if(chosen?.key===next.key&&chosen.mask===check.all)return remix;
}

export async function runPriority(ctx,group,request,{manual=false,onProgress=()=>{}}={}){
  const {choices,current}=group;
  // 手动换位只针对屏幕上这张编成。已通过的队伍不会被换成其他身份的未完成结果。
  const pinned=!!(manual?.changes||current?.task.best);
  const queue=pinned?[current]:current?[current,...choices.filter(x=>x!==current)]:choices.slice();
  // 首轮先照顾不同的助战。每种身份只要通过，后续所有阶段都继续核验。
  // 同一身份两次遇到无法继续的阶段，就保留进度，交给「继续核验」。
  const turns=new Map();
  let best=null,reason,retry;
  while(queue.length){
    const choice=queue.shift();
    const rotate=!manual&&!pinned&&!current&&choices.length>1;
    turns.set(choice,(turns.get(choice)??0)+1);
    try{
      choice.entry??=draftEntry(ctx,choice.w);
      choice.task??=linkedTask(ctx,choice.w);
      const prefer=retry;
      retry=null;
      const result=await runLinkedTask(ctx,choice.task,request,{manual,rotate,prefer,
        onProgress:s=>onProgress(progress(group,choice,s))});
      if(result.status==='verified'){
        group.current=choice;
        return progress(group,choice,result);
      }
      if(result.status==='deferred'&&turns.get(choice)<2){
        if(choice===choices[0]&&queue.length){
          try{retry=frontRetry(ctx,choice.task,Math.max(...queue.map(x=>x.estimate)))}
          catch{/* 重排无法确定时照原顺序轮换，保留原来的重试机会。 */}
        }
        if(retry)queue.unshift(choice);
        else queue.push(choice);
      }
      if(!best||result.covered>best.result.covered||result.covered===best.result.covered&&
          (result.bond??0)>(best.result.bond??0))best={choice,result};
    }catch(e){
      reason=e.message;
      if(choice.task?.best){
        group.current=choice;
        return progress(group,choice,{...choice.task.best,reason});
      }
      if(choice.task?.partial&&!best)best={choice,result:choice.task.partial};
    }
  }
  if(!best)throw Error(reason||'未得到可以核验的活动排程');
  group.current=best.choice;
  return progress(group,best.choice,{...best.result,status:'pending',reason:best.result.reason||reason||
    '尚有阶段未通过，可继续核验或改用其他打法'});
}
