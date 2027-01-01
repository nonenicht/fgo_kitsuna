import {preferred} from './refinePreference.js';
import {accountRoutes} from './accountRoutes.js';
import {npCost,rosterModel} from './refineRoster.js';
import {changedNpPlans} from './npChanges.js';
// 只在用户点精细降配后运行。每个结果同时保存实际礼装、技能、选敌和牌位。
import {linkedTable,checkRealTiers} from './refineTable.js';
import {cheapest,codeLevels} from './refineSelection.js';
import {mysticCodeOptions} from './mystic.js';
import {hintPlanOf,verified} from './verifiedBond.js';
import {checkWithColors,refinedPlan,respectsCards,variableIncome} from './refineCards.js';
import {makeCheck,refineStart,teamOf,discreteState} from './practicalRefine.js';
import {sOf} from './refineAtk.js';
const slots=[0,1,2];
/**
 * 一种练法的代价：每位 [ATK（能调的礼装等级 + 从者等级 + 芙芙，sOf）, 各追加技能比账号多几级]。
 * extra：追加技能一共多练几级；attack：ATK 一共比账号现有（sMin，能调时含礼装）多多少。
 */
export function rowCost(model,state,actual){
  let extra=0,attack=0;
  const cost=state.flatMap((x,i)=>{
    if(!x)return [];
    const m=model[i],a=x.app.map((n,j)=>Math.max(0,n-m.appMin[j]));
    const atk=sOf(m,actual[i]);extra+=a.reduce((s,n)=>s+n,0);attack+=atk-m.sMin;
    return [atk,...a];
  });
  return {cost,extra,attack};
}
export function allowedCodes(dataDir,catalog,settings,snapshot,tables){
  const choice=settings.practicalCodes ?? (Array.isArray(snapshot)?{mode:'custom',ids:snapshot.map(c=>c.id)}:null);
  const levels=codeLevels(catalog,choice);
  return mysticCodeOptions(dataDir,levels,tables).all;
}

// 技能再次使用时，优先把上一轮给该人的技能移到其最后一次开技能之后。
// 不看从者编号。跨越其他效果的重排必须交给引擎核实。
export function reordered(turns){
  const out=structuredClone(turns);
  for(let w=0;w<out.length-1;w++){
    const later=out.slice(w+1).flatMap(t=>t.skills);
    const acts=out[w].skills;
    for(const a of [...acts]){
      if(a.svt===a.target||a.mc!=null)continue;
      const j=acts.findLastIndex(b=>b.svt===a.target&&later.some(c=>c.svt===b.svt&&c.skill===b.skill));
      const i=acts.indexOf(a);
      if(j>i){acts.splice(i,1);acts.splice(j,0,a);}
    }
  }
  return out;
}
export function* variants(base,code,original){
  const turns=base.fixedTurns.map(({cards,level,pattern,...t})=>({...t,skills:t.skills.filter(a=>a.mc==null)}));
  const pack=fixedTurns=>({...base,flexTarget:true,fixedTurns});
  if(original)yield base;
  const effects=[...new Set(code.effects.map(e=>e.slot))];
  const cuts=new Set(code.effects.filter(e=>/shortenSkill/i.test(e.key)).map(e=>e.slot));
  const orders=[reordered(turns),turns];
  if(original)yield pack(reordered(base.fixedTurns));
  for(const ts of orders)yield pack(ts);
  for(let w=turns.length-1;w>=0;w--){
    const targets=[...new Set([...base.waves[w].np,...slots])];
    for(const target of targets)for(const ts of orders){
      const add=effects.map(mc=>({mc,target}));
      for(const moves of [add,...add.map(a=>[a])]){
        if(!moves.length)continue;
        const x=structuredClone(ts),acts=x[w].skills;
        const at=acts.findIndex(a=>a.svt===target&&x.slice(0,w).some(t=>t.skills.some(b=>b.svt===target&&b.skill===a.skill)));
        acts.splice(at<0?acts.length:at,0,...moves.filter(a=>cuts.has(a.mc)));
        acts.push(...moves.filter(a=>!cuts.has(a.mc)));
        yield pack(x);
        if(!moves.some(a=>cuts.has(a.mc))){
          const y=structuredClone(ts);y[w].skills.unshift(...moves);yield pack(y);
        }
      }
    }
  }
}
export function frontier(rows){
  const dominates=(a,b)=>(a.npExtra??0)<=(b.npExtra??0)&&a.cost.every((v,i)=>v<=b.cost[i])&&
    ((a.npExtra??0)<(b.npExtra??0)||a.cost.some((v,i)=>v<b.cost[i]));
  return rows.filter(b=>!rows.some(a=>dominates(a,b))).sort((a,b)=>a.extra-b.extra||a.attack-b.attack);
}
// 只在礼装比较的短试中用。换装后某次重开因冷却不可用，可省去该次；
// 失败面可使用这件礼装的一项技能。每次调整都从头交给引擎验证。
export async function quickProof(base,code,original,tryPlan){
  const clear={...base,flexTarget:true,fixedTurns:base.fixedTurns.map(t=>({...t,skills:t.skills.filter(s=>s.mc==null)}))};
  const ordered={...clear,fixedTurns:reordered(clear.fixedTurns)};
  const changed=changedNpPlans(ordered).next().value;
  const queue=[...(original?[base]:[]),...(changed?[changed]:[]),ordered,clear];
  const seen=new Set(),effects=[...new Set(code.effects.map(e=>e.slot))];
  while(queue.length&&seen.size<18){
    const p=queue.shift(),key=JSON.stringify([p.waves,p.fixedTurns,p.flexTarget]);
    if(seen.has(key))continue;
    seen.add(key);
    const proof=await tryPlan(p);
    if(verified(proof))return proof;
    const w=proof?.failAt,turn=p.fixedTurns[w];
    if(!turn)continue;
    const cd=/第\s*(\d+)\s*位\s*技能\s*(\d+)\s*不可用/.exec(proof.reason??'');
    if(cd){
      const slot=Number(cd[1])-1,skill=Number(cd[2])-1;
      const j=turn.skills.findIndex(a=>a.svt===slot&&a.skill===skill);
      if(j>=0){
        const changedTurn={...turn,skills:turn.skills.filter((_,i)=>i!==j)};
        queue.unshift({...p,fixedTurns:p.fixedTurns.map((t,i)=>i===w?changedTurn:t)});
      }
    }else{
      const used=new Set(p.fixedTurns.flatMap(t=>t.skills.map(a=>a.mc)));
      for(const target of [...new Set([...p.waves[w].np,...slots])])for(const mc of effects){
        if(used.has(mc))continue;
        const changedTurn={...turn,skills:[...turn.skills,{mc,target}]};
        queue.push({...p,fixedTurns:p.fixedTurns.map((t,i)=>i===w?changedTurn:t)});
      }
    }
  }
  return null;
}
export async function compareCodes({entry,model,codes,ask,meta,curves,ceCurves,width=1,signal,progress=()=>{},fixedCe=[],preference="atkFirst"}){
  const v=entry.verification,base=v.fixedPlan,original=v.request.mysticCode;
  const bench=entry.battleTeam.slice(0,3);
  const roster=rosterModel(model);
  const lowerNp=!!meta?.length&&npCost(model)>0;
  const floor=roster.map(m=>m.own?{s:m.sMin,app:[...m.appMin]}:null);
  const rows=[],seen=new Set();let checks=0,done=0;
  const finished = new Set(), visited = new Set();
  function outfits() {
    return codes.map(({id,name,level}) => {
      const choices = rows.filter(r=>r.mysticCode.id===id);
      const pair = mode => {
        const r=preferred(choices,mode);
        return r ? {attack:r.attack,extra:r.extra,...(r.npExtra&&{npExtra:r.npExtra})} : null;
      };
      const status = choices.length ? '已验证' : finished.has(id) ? (errors.some(e=>e.id===id) ? '检查遇到错误' : '此次未找到') : visited.has(id) ? '已开始比较' : '待比较';
      return {id,name,level,status,atkFirst:pair('atkFirst'),appendFirst:pair('appendFirst')};
    });
  }
  const stop=()=>{if(signal?.aborted)throw Error('已停止')};
  const rawRequest=async req=>{stop();checks++;const q=await ask(req);if(!q.ok)throw Error(q.error??q.reason??'战斗引擎失败');return q};
  async function request(req){
    if(req.mode==='planCheck')return {ok:true,plan:await checkWithColors(req.plan,
      async plan=>(await rawRequest({...req,plan})).plan,base)};
    const reply=await rawRequest(req);
    return {...reply,plan:respectsCards(reply.plan,base)};
  }
  async function reduce(code,r,initial){
    const mysticCode={id:code.id,level:code.level,name:code.name};
    const plan=refinedPlan(r,base);
    const key=JSON.stringify([code.id,plan.fixedTurns.map(({skills,target,skillTarget,pattern,lockedColors})=>
      [skills,target,skillTarget,pattern,lockedColors])]);
    if(seen.has(key))return;seen.add(key);
    const alt={...entry,verification:{fixedPlan:plan,request:{...v.request,mysticCode}}};
    // 每种新打法在需要升宝时先按账号原宝具、原 ATK 重放。不能以高宝通过
    // 假定低宝也过，也不能因为高宝的训练增量为零就停止寻找原宝具解。
    if(lowerNp){
      const actual=discreteState(roster,floor);
      const team=teamOf({entry:alt,model:roster},actual);
      const proof=(await request({...v.request,team,mysticCode,mode:'planCheck',plan})).plan;
      if(verified(proof)&&!proof.budget){
        rows.push({actual,model:roster,...rowCost(roster,floor,actual),mode:'atkFirst',npExtra:0,
          starts:{atkFirst:floor,appendFirst:floor},mysticCode,plan:refinedPlan(proof,base),
          hint:hintPlanOf(proof,slots,slots),checks});
        progress({stage:code.name,found:true,checks,done,outfits:outfits(),rows:frontier(rows)});
        return;
      }
    }
    const ctx={entry:alt,model,width,check:makeCheck({entry:alt,ask:rawRequest})};
    const result=await refineStart(ctx,{signal,initial,onStage:stage=>progress({stage:code.name+' · '+stage,checks,done,outfits:outfits(),rows:frontier(rows)})});
    for(const [mode,state] of Object.entries(result.starts)){
      // 页面按能练出来的礼装等级、等级和芙芙档展示（先礼装、再等级、最后芙芙），按同一套配置再验一次。
      const actual=discreteState(model,state);
      const team=teamOf(ctx,actual);
      const proof=await ctx.check.detail(team);
      if(!verified(proof))continue;
      const {cost,extra,attack}=rowCost(model,state,actual);
      if(rows.some(x=>x.mysticCode.id===code.id&&String(x.cost)===String(cost)))continue;
      rows.push({actual,model,...result,mode,cost,extra,attack,npExtra:npCost(model),mysticCode,
        plan:refinedPlan(proof,plan),hint:hintPlanOf(proof,slots,slots),checks});
      progress({stage:code.name,checks,done,outfits:outfits(),rows:frontier(rows)});
    }
  }
  const floorReached=code=>rows.some(r=>r.extra===0&&r.attack===0&&(!lowerNp||!r.npExtra)&&r.mysticCode.id===code.id);
  const errors=[];
  const orderedCodes=[...codes].sort((a,b)=>Number(b.id===original?.id)-Number(a.id===original?.id));
  const quickSeeds=new Map();
  await accountRoutes({entry,model,meta,codes,curves,ceCurves,width,signal,deep:true,ask:rawRequest,onRow:row=>{
    const cost=rowCost(row.model,row.starts.atkFirst,row.actual);
    rows.push({...row,...cost,npExtra:npCost(row.model),checks});
    visited.add(row.mysticCode.id);
    progress({stage:row.mysticCode.name,found:true,checks,done,outfits:outfits(),rows:frontier(rows)});
  }});
  // 先给每件礼装机会。账号现状、本轮允许的中间练度、计算上限都是探针；
  // 低档未通过不会阻止后面的较高练度或原有的深入降配。
  const portions=preference==="atkFirst"?[[0,false],[0,true],[0.25,true],[0.5,true],[1,true]]:[[0,false],[0.5,false],[1,true]];
  if(variableIncome(entry))portions.splice(-1,0,[0.75,true]);
  for(const [portion,useAppend] of portions){
    const state=model.map(m=>m.own?{s:Math.round(m.sMin+(m.sMax-m.sMin)*portion),app:[...(useAppend?m.appMax:m.appMin)]}:null);
    const actual=discreteState(model,state),team=teamOf({entry,model},actual);
    let next=0;
    async function checkCode(){
      while(next<orderedCodes.length){
        stop();
        const code=orderedCodes[next++]; visited.add(code.id);
        if(floorReached(code)||quickSeeds.has(code.id))continue;
        const mysticCode={id:code.id,level:code.level,name:code.name};
        try{
          progress({stage:'按账号培养区间比较 '+code.name,checks,done,outfits:outfits(),rows:frontier(rows)});
          const proof=await quickProof(base,code,code.id===original?.id,async plan=>(await request({
            ...v.request,team,mysticCode,mode:'planCheck',plan
          })).plan);
          if(!proof)continue;
          const plan=refinedPlan(proof,base);
          const replay=await request({...v.request,team,mysticCode,mode:'planCheck',plan});
          if(!verified(replay.plan))continue;
          quickSeeds.set(code.id,{proof:replay.plan,state});
          const costs=rowCost(model,state,actual);
          rows.push({...costs,actual,model,npExtra:npCost(model),starts:{atkFirst:state,appendFirst:state},mode:'atkFirst',mysticCode,
            plan:refinedPlan(replay.plan,base),hint:hintPlanOf(replay.plan,slots,slots),checks});
          progress({stage:code.name,checks,done,outfits:outfits(),rows:frontier(rows)});
        }catch(error){if(signal?.aborted)throw error;errors.push({id:code.id,name:code.name,reason:error.message})}
      }
    }
    await Promise.all(Array.from({length:Math.min(Math.max(1,width||1),orderedCodes.length)},checkCode));
  }
  // 单件礼装的培养门槛、去重和停止条件都只依赖这一件。不同礼装可以
  // 共用已有的空闲引擎。并行不改变每件内部的出手顺序、预算或同分取舍。
  const order=new Map(orderedCodes.map((c,i)=>[c.id,i]));
  async function forCodes(visit){
    const head=rows.length,firstError=errors.length;
    const lanes=width>=3 && order.size===orderedCodes.length?Math.min(2,orderedCodes.length):1;
    let index=0;
    async function lane(){
      while(index<orderedCodes.length){
        stop();
        const code=orderedCodes[index++];
        await visit(code);
      }
    }
    const ran=await Promise.allSettled(Array.from({length:lanes},lane));
    const bad=ran.find(r=>r.status==='rejected');
    if(bad)throw bad.reason;
    if(lanes>1){
      rows.push(...rows.splice(head).sort((a,b)=>order.get(a.mysticCode.id)-order.get(b.mysticCode.id)));
      errors.push(...errors.splice(firstError).sort((a,b)=>order.get(a.id)-order.get(b.id)));
    }
  }
  // 先让每件已通过的礼装完成一次降配，再搜索其他打法。
  await forCodes(async code=>{
    if(!quickSeeds.has(code.id)||floorReached(code))return;
    const seed=quickSeeds.get(code.id);
    try{await reduce(code,seed.proof,seed.state)}catch(error){if(signal?.aborted)throw error;errors.push({id:code.id,name:code.name,reason:error.message})}
  });
  // 原解和重排各保留机会。首个可行的增益方案也做降配，避免无技能过关就跳过增伤。
  await forCodes(async code=>{
    try {
    const mc={id:code.id,level:code.level};
    let working=null;
    const tried=new Set(),failed=new Set();let enhanced=false;
    const prefix=(p,n)=>JSON.stringify([p.flexTarget??false,p.waves.slice(0,n),p.fixedTurns.slice(0,n)]);
    // 优先试一次末面的单／双宝具互换，免得大量原分工重排挤占它的机会。
    const clean={...base,fixedTurns:base.fixedTurns.map(t=>({...t,skills:t.skills.filter(a=>a.mc==null)}))};
    const seed0=code.id===original?.id?base:clean;
    const early=changedNpPlans(seed0);
    const firstAlternate=early.next().value;
    const plans=function*(){
      if(firstAlternate)yield firstAlternate;
      yield* variants(base,code,code.id===original?.id);
    };
    for(const plan of plans()){
      if(floorReached(code))break;
      const key=JSON.stringify(plan);if(tried.has(key))continue;tried.add(key);
      if(plan.fixedTurns.some((_,w)=>failed.has(prefix(plan,w+1))))continue;
      progress({stage:'比较 '+code.name,checks,done,outfits:outfits(),rows:frontier(rows)});
      const q=await request({...v.request,team:bench,mysticCode:mc,mode:'planCheck',plan});
      if(!verified(q.plan)){
        if(Number.isInteger(q.plan?.failAt)&&!q.plan.budget&&!plan.fixedTurns.slice(0,q.plan.failAt+1)
          .some(t=>t.lockedColors?.length))failed.add(prefix(plan,q.plan.failAt+1));
        continue;
      }
      await reduce(code,q.plan);
      working=refinedPlan(q.plan,base);
      if(tried.size>4&&plan.fixedTurns.some(t=>t.skills.some(a=>a.mc!=null))){enhanced=true;break;}
    }
    if(!enhanced&&!floorReached(code)){
      const q=await request({...v.request,team:bench,mysticCode:mc,mode:'planSearch',plan:{
        waves:base.waves,critAll:base.critAll,critFocus:base.critFocus,proposalOnly:true,extended:true,bounds:false,maxInvest:3,maxSims:2400}});
      if(verified(q.plan))await reduce(code,q.plan);
      else if(q.plan?.candidate){
        const plan={...refinedPlan(q.plan,base),repairMulti:true};
        const replay=await request({...v.request,team:bench,mysticCode:mc,mode:'planCheck',plan});
        if(verified(replay.plan))await reduce(code,replay.plan);
      }
    }
    // 原打法已通过也要试新分工：更换输出手可能把培养降得更低。
    const seed=working && working.waves.every((w,i)=>String(w.np)===String(base.waves[i].np)) ? working : (code.id===original?.id?base:{
      ...base,fixedTurns:base.fixedTurns.map(t=>({...t,skills:t.skills.filter(s=>s.mc==null)}))
    });
    // 只在现有的引擎数内并行。每个可行分工仍按原顺序执行两种降配。
    // 独立试伤碰到需要证明的候选，或额度不足时，回到原队列处理。
    async function checkAssignment(plan,early){
      const check=await request({...v.request,team:bench,mysticCode:mc,mode:'planCheck',plan});
      if(verified(check.plan))return check.plan;
      if(early&&check.plan?.budget)return ()=>checkAssignment(plan,false);
      const job={...v.request,team:bench,mysticCode:mc,mode:'planSearch',
        plan:{waves:plan.waves,critAll:base.critAll,critFocus:base.critFocus,proposalOnly:true,extended:true,bounds:false,maxInvest:3,maxSims:2400}};
      if(!early)return searchInOrder(job);
      const preview=await request({...job,plan:{...job.plan,scanUntilProof:true}});
      return preview.scanComplete===true?null:()=>searchInOrder(job);
    }
    async function searchInOrder(job){
      const search=await request(job);
      if(verified(search.plan))return search.plan;
      if(search.plan?.candidate){
        const fixed={...refinedPlan(search.plan,base),repairMulti:true};
        const q=await request({...v.request,team:bench,mysticCode:mc,mode:'planCheck',plan:fixed});
        if(verified(q.plan))return q.plan;
      }
      return null;
    }
    const source=changedNpPlans({...seed,critFocus:base.critFocus});
    const pending=[];
    try{
      while(!floorReached(code)){
        stop();
        while(pending.length<Math.max(1,Math.min(4,width||1))){
          const next=source.next();
          if(next.done)break;
          const speculative=pending.length>0;
          pending.push(checkAssignment(next.value,speculative).then(plan=>({plan}),error=>({error,speculative,item:next.value})));
        }
        if(!pending.length)break;
        const r=await pending.shift();
        if('error' in r){
          if(!r.speculative||signal?.aborted)throw r.error;
          r.plan=await checkAssignment(r.item,false);
        }
        const proof=typeof r.plan==='function'?await r.plan():r.plan;
        if(proof)await reduce(code,proof);
      }
    }finally{await Promise.all(pending)}
    } catch(error) {
      if(signal?.aborted)throw error;
      errors.push({id:code.id,name:code.name,reason:error.message});
    }
    finished.add(code.id);
    done++;
  });
  // 各件礼装的两种偏好都比较真正核验过的三人 ATK 搭配。
  // 留下原表的中心和打法。用户打开调整面板时，仍按原来的范围补足全部选择。
  const tables=new Map();
  for(const code of orderedCodes){
    const choices=rows.filter(r=>r.mysticCode.id===code.id);
    const seeds=new Set(['atkFirst','appendFirst'].map(m=>preferred(choices,m)).filter(Boolean));
    for(const seed of seeds){
      stop();
      // 已按账号档通过的行没有更低的培养量。需要滑杆时由界面按这条证明的宝具、礼装构造表。
      if(seed.attack===0&&seed.extra===0&&seed.npExtra===0&&meta?.length)continue;
      try{
        const alt={...entry,verification:{fixedPlan:seed.plan,request:{...v.request,mysticCode:seed.mysticCode}}};
        const ctx={entry:alt,model,width,check:makeCheck({entry:alt,ask:rawRequest})};
        let fit;
        if(seed.attack>0){
          // 原来的比较表仍需独立尝试。补查失败不得排除本件礼装。
          try{fit=await checkRealTiers(ctx,seed.actual,signal);}
          catch(e){if(signal?.aborted)throw e;}
        }
        const table=await linkedTable(ctx,seed.actual,
          {signal,bestOnly:true,extraTiers:fit?.extra,onProgress:(n,total)=>progress({stage:code.name+' · 三人 ATK 搭配 '+n+'/'+total,done,checks,outfits:outfits(),rows:frontier(rows)})});
        table.fixedCe=fixedCe;
        const best=cheapest(table.rows,[null,null,null],seed.actual.map((x,i)=>x?sOf(model[i],x):null));
        if(!best)continue;
        const state=best.actual.map((x,i)=>x&&({s:best.atk[i],app:x.app}));
        const metrics=rowCost(model,state,best.actual);
        const proof=await ctx.check.detail(teamOf(ctx,best.actual));
        const result={...seed,...metrics,actual:best.actual,plan:refinedPlan(proof,seed.plan),
          hint:table.hints[best.hint],starts:{...seed.starts,[seed.mode]:state}};
        // 通过的原起点也在表里；联合取舍的最佳行可能与它按人逐项取的值不同。
        if(result.attack<=seed.attack){
          rows.splice(rows.indexOf(seed),1,result);
          tables.set(result,table.bestOnly?{anchor:seed.actual,plan:seed.plan,...(fit?.extra&&{extraTiers:fit.extra})}:table);
        }
      }catch(error){if(signal?.aborted)throw error;errors.push({id:code.id,name:code.name,reason:error.message});}
    }
  }
  const kept=frontier(rows), winners=new Set(['atkFirst','appendFirst'].map(mode=>preferred(kept,mode)));
  return {outfits:outfits(),rows:kept.map(r=>winners.has(r)&&tables.has(r)?{...r,[tables.get(r).anchor?'linkedSource':'linked']:tables.get(r)}:r),checks,done,errors};
}
