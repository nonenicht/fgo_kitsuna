import {bondRace, fixedPlan, hintPlanOf, verified} from './verifiedBond.js';
import {practicalSetup, referenceFloor} from './practicalRun.js';
import {attackRoles} from './frontCe.js';
import {manualScope} from './manualScope.js';
import {selectPair,readPickRule} from './naturalCards.js';

const slots=[0,1,2];
function integer(value,lo,hi,label){
  if(!Number.isInteger(value)||value<lo||value>hi)throw Error('请核对'+label);
  return value;
}
export function manualRoute(steps){
  if(!Array.isArray(steps)||!steps.length||steps.length>10)throw Error('请填写各面操作');
  const turns=[],waves=[];
  for(const [i,t] of steps.entries()){
    const target=integer(t.target,0,5,'出牌选敌'),skillTarget=integer(t.skillTarget,0,5,'技能选敌');
    if(!Array.isArray(t.pattern)||t.pattern.length!==3)throw Error('每面需要三张卡');
    const pattern=t.pattern.map(n=>integer(n,-3,0,'宝具或普通卡'));
    const np=pattern.filter(n=>n<0);
    if(new Set(np).size!==np.length)throw Error('同一面不能重复选择同一人的宝具');
    const colors=t.lockedColors, free=3-np.length;
    if(t.autoLocked!=null&&typeof t.autoLocked!=='boolean')throw Error('请核对锁卡选色方式');
    if(t.selectPair!=null&&typeof t.selectPair!=='boolean')throw Error('请核对看牌选卡设置');
    if(t.pinLockedColors!=null&&typeof t.pinLockedColors!=='boolean')throw Error('请核对锁卡固定设置');
    if(t.autoLocked&&(!free||colors!=null)||t.pinLockedColors&&!colors)
      throw Error('第 '+(i+1)+' 面的锁卡设置与出牌不符');
    if(colors!=null&&(!Array.isArray(colors)||!free||colors.length!==free||!colors.every(c=>[1,2,3].includes(c))))
      throw Error('第 '+(i+1)+' 面请为每张普通卡指定红、蓝或绿，或改用任意卡');
    if(!Array.isArray(t.skills)||t.skills.length>64)throw Error('请检查技能步骤');
    const skills=t.skills.map(m=>({...(m.mc!=null?{mc:integer(m.mc,0,2,'御主技能')}:
      {svt:integer(m.svt,0,2,'施技者'),skill:integer(m.skill,0,2,'从者技能')}),target:integer(m.target,0,2,'技能目标'),
      // 技能按钮从 0 开始。宝具颜色沿用 Laplace 的 1 蓝、2 红、3 绿，具体能否选择交给引擎。
      ...(m.choice!=null&&{choice:integer(m.choice,0,Number.MAX_SAFE_INTEGER,'技能选项')}),
      ...(m.tdChoice!=null&&{tdChoice:integer(m.tdChoice,1,3,'宝具颜色')})}));
    turns.push({skills,skillTarget,...(colors&&{lockedColors:[...colors]}),
      attack:{target,cards:pattern.map(n=>n<0?{svt:-n-1,np:true}:{svt:0,card:0})}});
    waves.push({pattern,level:'any'});
  }
  return {turns,waves};
}
const lockRequested=t=>!!(t.autoLocked||t.lockedColors?.length);
const same=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((c,i)=>c===b[i]);
// 自然发牌的选牌规则要覆盖所有手牌，不能拿一次锁卡或一手有利的发牌代替。
function cardProblem(proof,steps){
  if(proof.waves.length!==steps.length)return {failAt:0,reason:'核验返回的面数与填写的打法不符'};
  for(const [i,t] of steps.entries()){
    const w=proof.waves[i], turn=proof.turns[i], colors=turn.lockedColors;
    const fail=why=>({failAt:i,reason:'第 '+(i+1)+' 面'+why});
    if(!lockRequested(t)){
      if(w.level==='pick' && !(selectPair(t) && !w.lockedIncome && !colors &&
        (w.pickRule?.except?.length && t.pattern[w.pickRule.at]===0 ||
          Array.isArray(w.pickRule?.pairs) && w.pickRule.pairs.length>0 &&
          w.pickRule.pairs.every(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(x=>typeof x==='string' && /^[0-2]\/[123]$/.test(x)))) &&
        same(w.pattern,t.pattern) &&
        same(turn.attack?.cards?.map(c=>c.np?-1-c.svt:0),t.pattern) && turn.attack.target===t.target))
        return fail('不能保证任意出卡均可清场。');
      continue;
    }
    if(w.level!=='pick'||w.lockedIncome!==true||!Array.isArray(colors))
      return fail('未确认强制出卡。请检查锁卡技能和施放目标，或改用任意普通卡。');
    const attack=turn.attack?.cards;
    if(!same(w.pattern,t.pattern)||!same(attack?.map(c=>c.np?-1-c.svt:0),t.pattern)||
        !same(w.lockedColors,colors)||colors.length!==t.pattern.filter(n=>n===0).length||
        colors.some(c=>![1,2,3].includes(c))||(t.lockedColors&&!same(colors,t.lockedColors)))
      return fail('实际出牌顺序与指定的卡色或宝具位置不符。');
  }
}
export async function manualBattle(o){
  const d=o.draft,route=manualRoute(d.steps);
  // 只保留本机为同一份设置算过的对象。绝不使用页面提交的羁绊、后排或通关结论。
  const cache=o.manualCache;
  const key=cache&&JSON.stringify([o.dataDir,o.data.generatedAt,o.account,o.quest,o.restr,o.options,o.s,o.bondSettings,o.waves]);
  const hit=cache&&cache.key===key;
  const st=hit?cache.st:practicalSetup(o);
  for(const m of d.party??[]){
    if(!m?.ce)continue;
    if(!o.data.ces.some(c=>c.id===m.ce.id))throw Error('所选从者礼装不存在');
    integer(m.ce.lv,1,100,'从者礼装等级');
    if(typeof m.ce.limitBreak!=='boolean')throw Error('请核对礼装突破');
  }
  if(!Array.isArray(d.party)||d.party.length!==3||d.party.filter(m=>m.support).length>1)throw Error('请选择三名参战从者，最多一名助战');
  for(const m of d.party){
    integer(m?.id,1,999999999,'从者');
    if(m.battleForm!=null)integer(m.battleForm,0,999999999,'出击外观');
    if(m.limitCount!=null)integer(m.limitCount,0,4,'养成再临');
  }
  if(d.code&&!Object.hasOwn(o.data.mysticCodes??{},d.code))throw Error('游戏图鉴里没有这件御主礼装');
  const mc=d.code?{id:d.code,level:10}:null;
  const ref=hit?cache.ref:referenceFloor(o,st);
  if(cache&&!hit)Object.assign(cache,{key,st,ref,layout:null,layouts:new Map()});
  const scoped=manualScope(o,st,mc);
  if(scoped.failure)return scoped.failure;
  const {review,ids,looks,settings,scope,supports,base,choice:forms}=scoped;
  // 只有出手顺序、攻击职责、装备、出战者和练度完全相符时才复用羁绊编成。
  // 核验仍使用本次选择的所有技能、选敌、卡序和御主礼装。
  const fresh=fixedPlan(route,ids,ids,st.opts.critAll??42);
  fresh.critFocus=st.opts.critFocus??25;
  const layoutKey=JSON.stringify([d.party,forms,attackRoles(fresh)]);
  const layout=hit&&cache.layouts?.get(layoutKey);
  const issues=[];
  let jobs;
  if(layout){
    cache.layout=layout;
    jobs=layout.jobs.map(j=>({...j,req:{...j.req,mysticCode:mc,plan:fresh},result:{...j.result,mysticCode:mc}}));
  }else{
    const race=bondRace({data:o.data,account:o.account,quest:o.quest,options:st.opts,settings,scope,
      supports,build:id=>base[ids.indexOf(id)],atk:st.atk,refineCodes:st.refineCodes,
      manualLayout:true,warn:msg=>issues.push(msg)});
    jobs=race.layoutJobs(ids,route,mc,base,d.party,null,forms,{fixedFirst:true}).jobs;
    if(cache&&jobs.length&&jobs.length<=32){
      cache.layout={key:layoutKey,jobs};
      if(cache.layouts.size>=6)cache.layouts.delete(cache.layouts.keys().next().value);
      cache.layouts.set(layoutKey,cache.layout);
    }
  }
  async function check(req){
    const plan={...req.plan,manualDetails:true,repairMulti:false,flexTarget:false,
      fixedTurns:req.plan.fixedTurns.map((w,i)=>({...w,anyOnly:!lockRequested(d.steps[i])&&!selectPair(d.steps[i])}))};
    const response=await o.ask({...req,plan});
    if(!response.ok)throw Error(response.error??'引擎未返回');
    const proof=response.plan;
    if(!verified(proof)||proof.budget)return {proof,ok:false};
    const issue=cardProblem(proof,d.steps);
    if(issue)return {proof:{...proof,...issue},ok:false};
    return {proof,ok:true};
  }
  function failure(proof){
    // 引擎的 failAt 从 0 开始，无逐面记录时也可能默认为 0。
    const failedWave=Number.isInteger(proof?.failAt)&&proof.failAt>=0&&proof.waves?.[proof.failAt]
      ?proof.failAt+1:null;
    let reason=proof?.reason||'未能证明任意卡均可清场';
    if(d.steps[failedWave-1]?.lockedColors&&proof?.kind==='damage'&&!proof.budget&&
      !proof.waves[failedWave-1].failureDetail&&!reason.includes('剩')&&!reason.includes('锁卡'))
      reason+='。请检查强制出卡后是否有足够的指定颜色，或改用锁卡自动选色。';
    return {reason,failedWave,incomplete:!!proof?.budget};
  }
  let furthest=null,tried=0,simulationReason=null,incomplete=false,simulationTurns=null;
  for(const j of jobs){
    o.signal?.throwIfAborted();
    const original=j.req.team;
    if(original.some((m,i)=>m.svtId!==d.party[i].id||!!m.support!==!!d.party[i].support||
      (m.battleForm??m.limitCount??4)!==looks[i]||j.result.layout[i].battleForm!==looks[i]))continue;
    const edits=d.party;
    if(edits.some((m,i)=>!m || (m.ce!==undefined && !sameCe(m.ce,original[i].ce))))continue;
    const team=original;
    const r=await check({...j.req,team});tried++;
    if(!r.ok){
      const f=failure(r.proof);
      if(!furthest||(f.failedWave??0)>(furthest.failedWave??0))furthest=f;
      incomplete ||= f.incomplete;
      continue;
    }
    simulationTurns??=r.proof.turns.map((t,i)=>({...t,...readPickRule(r.proof.waves[i])}));
    if(ref&&j.result.score<=ref.score){
      simulationReason='打法已通过，这份实际编成的排名分数未超过本轮参考打法。';
      continue;
    }
    // 允许培养范围内的较低练度照常入榜。超范围的结果等本机收到用户确认后再同步。
    const fixed=fixedPlan(r.proof,slots,slots,st.opts.critAll??42);
    for(const [i,w] of fixed.fixedTurns.entries()){
      const t=d.steps[i];
      if(!lockRequested(t)) {
        if(selectPair(t))w.selectPair=true;
        else w.anyOnly=true;
      }
      else if(t.lockedColors&&t.pinLockedColors!==false)w.pinLockedColors=true;
    }
    const sorted=[...ids].sort((a,b)=>a-b);
    return {ok:true,allowMainBest:!review.length,...(review.length&&{review}),win:{...j.result,manualDraft:true,
      ...(review.length&&{manualExceptions:review}),...(d.placed===true&&d.party.every(m=>m.ce!==undefined)&&{manualPlacement:true}),ids:sorted,formChoice:sorted.map(id=>forms[ids.indexOf(id)]),team,refineCodes:st.refineCodes,
      hintPlan:hintPlanOf(r.proof,slots,slots),fixedPlan:{...fixed,critFocus:st.opts.critFocus??25},
      coverage:100,coverageModel:'cards-v2',level:r.proof.level}};
  }
  if(simulationReason)return {ok:true,simulation:true,reason:simulationReason,simulationTurns};
  if(tried)return {ok:false,...furthest,incomplete,tried};
  // 无合法六人队时仍能按明确的三份配置独立试打。不能把未核实的羁绊当作排名分。
  const reason=issues[0]??'在当前 Cost 上限和后排限制下凑不出合法的六人编成。';
  const team=base.map((m,i)=>{
    const ce=d.party[i].ce;
    if(ce===undefined)throw Error(reason+' 前排 '+(i+1)+' 没有可沿用的礼装，请指定礼装或不带。');
    return {...m,ce};
  });
  const plan=fixedPlan(route,slots,slots,st.opts.critAll??42);
  const r=await check({mode:'planCheck',quest:o.quest,options:st.opts,team,mysticCode:mc,plan:{...plan,critFocus:st.opts.critFocus??25}});
  return {ok:r.ok,simulation:true,...(r.ok?{reason:'打法已通过，未入榜。'+reason,
    simulationTurns:r.proof.turns.map((t,i)=>({...t,...readPickRule(r.proof.waves[i])}))}:failure(r.proof))};
}
function sameCe(a,b){
  if(!a||!b)return !a&&!b;
  return a.id===b.id && a.lv===b.lv && !!a.limitBreak===!!b.limitBreak;
}
