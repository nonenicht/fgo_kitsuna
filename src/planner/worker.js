import loadHighs from 'highs';
import wasm from 'highs/runtime?url';
import {supportSettings} from '../core/support.js';
import {buildOptions} from './bond.js';
import {bondWindow} from '../core/campaign-bond.js';
import {preparePlan,solvePlan} from './plan.js';
import {arrangePlan} from './schedule.js';

let solver, cached;
// 计算进程只接收在本机配队所需的资料，不读取存档，也不发起战斗。
self.onmessage=async({data:args})=>{
  const {data,event,settings,account,quests,restrictions,deep}=args;
  const p=supportSettings(args.p);
  const send=(label,result,progress)=>self.postMessage({label,result,progress});
  try {
    const plan=preparePlan(event,p);
    if(!plan.actions.length&&plan.resources.every(r=>plan.balances[r.id]>=plan.need[r.id])){
      self.postMessage({done:true,result:{runs:0,ap:0,bond:0,minimal:true,maxBond:true,
        steps:plan.initial,balance:plan.balances,need:plan.need,shopping:plan.shopping}});
      return;
    }
    const config={...settings,questId:null,questPhase:null,mode:'team',targetId:null,teapot:false,
      rearRange:p.rearRange??settings.rearRange,
      plannerOwnCEs:p.plannerOwnCEs,plannerSupportCEs:p.plannerSupportCEs,
      supportLock:p.supportLock, cells:p.cells||Array(6).fill(null),costLimit:p.costLimit??settings.costLimit,topN:1,bondAsOf:Date.now()/1000};
    delete config.planner;
    const key=JSON.stringify([event.id,data.version,{...config,bondAsOf:undefined},account?.profileId,account?.ces,account?.servants,
      plan.maxInventory,plan.actions.map(a=>a.id),p.supports,p.allowBondSupport,
      quests.map(q=>[q.id,bondWindow(data,data.quests.find(x=>x.id===q.id),config.bondAsOf).from]),restrictions]);
    if(cached?.key!==key){
      const groups=quests.map((q,i)=>{
        const quest=data.quests.find(x=>x.id===q.id);
        const label='计算掉落和羁绊 · 关卡 '+(i+1)+' / '+quests.length;
        send(label);
        const options=buildOptions({data,event,quest,settings:{...config,questId:q.id,questPhase:q.phase},account,
          inventory:plan.maxInventory,variableIds:plan.actions.map(a=>a.id),supports:p.supports,allowBondSupport:p.allowBondSupport!==false,
          restr:restrictions[q.id],onProgress:(n,m)=>send(label+' · '+n+' / '+m)});
        return {quest:q,options};
      });
      cached={key,groups};
    }
    solver??=await loadHighs({locateFile:()=>wasm});
    const arrange=result=>arrangePlan(result,plan,data,config.cells);
    const result=solvePlan(solver,plan,cached.groups,{limit:deep?180:24,simplify:deep?12:3,extend:deep,
      onProgress:(label,r,progress)=>send(label,arrange(r),progress)});
    self.postMessage({done:true,result:arrange(result)});
  } catch(e){self.postMessage({error:e?.message||String(e)});}
};
