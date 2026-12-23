import loadHighs from 'highs';
import wasm from 'highs/runtime?url';
import { priorityTask, runPriority } from './priority.js';
import { supportOf, supportRow } from '../core/support.js';
import { ceLevelCap } from '../solver/ceStats.js';
import { setupLinkedPlan, ordinaryEquivalent } from './linked-plan.js';
import { linkedWin } from './linked-check.js';
import { linkedTask, runLinkedTask } from './linked-run.js';

// 一个联动会话只接受一份活动输入。更换关卡、账号或库存时整份替换，迟到的结果不进入新榜。
let ctx,serial=0,paused=false;
const tasks=new Map(),calls=new Map(),queue=[];
const send=msg=>self.postMessage(msg);
// 活动页只记录满破档位，试伤时按活动的通用等级规则补齐。配队页明确的练度始终优先。
function battleFriend(ctx){
  const pin=supportOf(ctx.settings);
  if(!pin)return null;
  const id=pin.ces?.[0],friend={...pin,row:supportRow(ctx.settings)};
  if(Number.isInteger(id)&&!ctx.supportStats){
    const limitCount=pin.ceStats?.[0]?.limitCount??4;
    const cap=ceLevelCap(ctx.data,id,limitCount);
    friend.ceStats=[{limitCount,lv:ctx.items.has(id)?Math.min(30,cap):cap},null];
  }
  return friend;
}
async function start(input){
  // 与规划器初始化并行，无需启动第二个战斗引擎。旧服务无此资料时沿用原顺序。
  const ids=[...new Set([...input.data.ces.filter(c=>c.bond),...input.event.ces].map(c=>c.id))];
  const profile=fetch('/__client/linked',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({op:'ceProfiles',runToken:crypto.randomUUID(),ids,event:input.event.id})})
    .then(r=>r.ok?r.json():null).catch(()=>null);
  const solver=await loadHighs({locateFile:()=>wasm});
  ctx=setupLinkedPlan({...input,solver,onProgress:label=>send({label})});
  ctx.ceProfiles=(await profile)?.profiles;
  send({ready:true,floor:ctx.N,plain:ordinaryEquivalent(ctx,input.settings),
    ...(input.priority&&{cells:ctx.cells,supportLock:battleFriend(ctx)})});
}
function schedule(key,entry,manual){
  const job={key,entry,manual};
  queue.push(job);
  drain();
}
function drain(){
  if(paused||!ctx)return;
  for(const job of queue.splice(0))void run(job);
}
async function run({key,entry,manual}){
  const report=row=>send({key,row});
  try{
    if(entry?.draft){
      tasks.set(key,priorityTask(ctx,entry.draft));
    }else if(entry){
      const w=linkedWin(entry,ctx.q);
      tasks.set(key,linkedTask(ctx,w));
    }
    const task=tasks.get(key);
    if(!task)throw Error('请重新导入这条战斗记录');
    const verify=task.choices?runPriority:runLinkedTask;
    const result=await verify(ctx,task,request=>new Promise((resolve,reject)=>{
      const id=++serial;
      calls.set(id,{resolve,reject});
      send({key,id,request});
    }),{manual,onProgress:report});
    report(result);
  }catch(e){
    const task=tasks.get(key);
    report({...task?.best??task?.partial,status:task?.best?'verified':'pending',checks:task?.memo?.checks??0,
      reason:String(e.message??e),runs:ctx.N,reset:!task});
  }
}
self.onmessage=({data:m})=>{
  if(m.init)start(m.init).catch(e=>send({error:String(e.message??e)}));
  else if(m.pause!=null){paused=m.pause;drain()}
  else if(m.id){
    const call=calls.get(m.id);
    calls.delete(m.id);
    if(m.error)call?.reject(Error(m.error));else call?.resolve(m.reply);
  }else if(m.key)schedule(m.key,m.entry,m.manual);
};
