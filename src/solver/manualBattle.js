import {bondRace, fixedPlan, hintPlanOf, verified} from './verifiedBond.js';
import {practicalSetup, referenceFloor} from './practicalRun.js';
import {engineServant} from '../account/toplogin.js';

const slots=[0,1,2];
const fields={lv:[1,120],atkFou:[0,3500],tdLv:[1,5],skillLvs:[1,10,3],appendLvs:[0,10,5]};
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
// 自然发牌不能借用“看牌挑色”证明。指定卡色和锁卡自动选色都要求引擎确认唯一手牌。
function cardProblem(proof,steps){
  if(proof.waves.length!==steps.length)return {failAt:0,reason:'核验返回的面数与填写的打法不符'};
  for(const [i,t] of steps.entries()){
    const w=proof.waves[i], turn=proof.turns[i], colors=turn.lockedColors;
    const fail=why=>({failAt:i,reason:'第 '+(i+1)+' 面'+why});
    if(!lockRequested(t)){
      if(w.level==='pick')return fail('不能保证任意出卡均可清场。');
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
function applyBuild(base,edit){
  const copy={...base};
  for(const [key,[lo,hi,count]] of Object.entries(fields)){
    const v=edit[key];
    if(v==null)continue;
    if(count){
      if(!Array.isArray(v)||v.length!==count)throw Error('请核对技能等级数量');
      copy[key]=v.map(n=>integer(n,lo,hi,key));
    }else copy[key]=integer(v,lo,hi,key);
  }
  return copy;
}
function eligibleBuild(team,base,account,data){
  return team.every((m,i)=>{
    const orig=base[i],own=!orig.support&&engineServant(account,m.svtId,data,{activeGrandIds:[]});
    return Object.keys(fields).every(k=>[m[k]].flat().every((v,j)=>{
      const cap=[orig[k]].flat()[j],floor=[own?.[k]].flat()[j]??cap;
      return v===cap || (k!=='tdLv' && own && v>=floor && v<=cap);
    }));
  });
}
export async function manualBattle(o){
  const d=o.draft,route=manualRoute(d.steps),st=practicalSetup(o);
  for(const m of d.party??[]){
    if(!m?.ce)continue;
    if(!o.data.ces.some(c=>c.id===m.ce.id))throw Error('所选从者礼装不存在');
    integer(m.ce.lv,1,100,'从者礼装等级');
    if(typeof m.ce.limitBreak!=='boolean')throw Error('请核对礼装突破');
  }
  if(!Array.isArray(d.party)||d.party.length!==3||d.party.filter(m=>m.support).length>1)throw Error('请选择三名参战从者，最多一名助战');
  const ids=d.party.map(m=>{
    integer(m.id,1,999999999,'从者');
    if(m.battleForm!=null)integer(m.battleForm,0,999999999,'出击外观');
    return m.support&&!st.ids.includes(m.id)?m.id+1e9:m.id;
  });
  if(d.code&&!Object.hasOwn(o.data.mysticCodes??{},d.code))throw Error('游戏图鉴里没有这件御主礼装');
  const mc=d.code?{id:d.code,level:10}:null;
  const ref=referenceFloor(o,st);
  const race=bondRace({data:o.data,account:o.account,quest:o.quest,options:st.opts,settings:o.bondSettings,scope:st.scope,
    supports:st.supports,build:st.searchBuild,atk:st.atk,refineCodes:st.refineCodes});
  const allowed=ids.every((id,i)=>d.party[i].support?!!st.supports[id]:st.ids.includes(id))&&new Set(d.party.map(m=>m.id)).size===3;
  // 手填只核验这一份开战外观，不把其他形态的高羁绊编成或技能版本借来用。
  const looks=d.party.map((m,i)=>{
    const fallback=!m.support&&!st.ids.includes(m.id)?engineServant(o.account,m.id,o.data,{activeGrandIds:[]}):null;
    if(m.support?!st.supports[ids[i]]:!st.ids.includes(m.id)&&!fallback)throw Error('该从者不在账号或可借助战内');
    const look=st.shapes.manualForm(ids[i],m,fallback);
    if(!look)throw Error('前排 '+(i+1)+' 的出击外观不符合本轮再临、已允许灵衣或锁定的形态，请重新选择。');
    return look.battleForm;
  });
  const forms=looks.map((x,i)=>d.party[i].support?{own:null,support:x}:{own:x,support:null});
  const base=allowed?ids.map((id,i)=>({...st.searchBuild(id),battleForm:looks[i]})):null;
  const jobs=base?race.layoutJobs(ids,route,mc,base,d.party,null,forms).jobs:[];
  async function check(req){
    const plan={...req.plan,manualDetails:true,repairMulti:false,flexTarget:false,
      fixedTurns:req.plan.fixedTurns.map((w,i)=>({...w,anyOnly:!lockRequested(d.steps[i])}))};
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
    const team=original.map((m,i)=>applyBuild(m,edits[i]));
    const r=await check({...j.req,team});tried++;
    if(!r.ok){
      const f=failure(r.proof);
      if(!furthest||(f.failedWave??0)>(furthest.failedWave??0))furthest=f;
      incomplete ||= f.incomplete;
      continue;
    }
    simulationTurns??=r.proof.turns;
    if(!eligibleBuild(team,original,o.account,o.data)){
      simulationReason ??= '打法已通过，手填的从者练度与本轮允许的己方或助战配置不符。';
      continue;
    }
    if(ref&&j.result.score<=ref.score){
      simulationReason='打法已通过，这份实际编成的排名分数未超过本轮参考打法。';
      continue;
    }
    // 手选的持有礼装可以参与排名；超出主搜索范围时不能用这个分数剪枝。
    const codeInSearch=!mc||st.codes.some(c=>c.id===mc.id);
    const fixed=fixedPlan(r.proof,slots,slots,st.opts.critAll??42);
    for(const [i,w] of fixed.fixedTurns.entries()){
      const t=d.steps[i];
      if(!lockRequested(t))w.anyOnly=true;
      else if(t.lockedColors&&t.pinLockedColors!==false)w.pinLockedColors=true;
    }
    const sorted=[...ids].sort((a,b)=>a-b);
    return {ok:true,allowMainBest:codeInSearch&&original.every((m,i)=>Object.keys(fields).every(k=>JSON.stringify(m[k])===JSON.stringify(team[i][k]))),win:{...j.result,ids:sorted,formChoice:sorted.map(id=>forms[ids.indexOf(id)]),team,refineCodes:st.refineCodes,
      hintPlan:hintPlanOf(r.proof,slots,slots),fixedPlan:{...fixed,critFocus:st.opts.critFocus??25},
      coverage:100,coverageModel:'cards-v2',level:r.proof.level}};
  }
  if(simulationReason)return {ok:true,simulation:true,reason:simulationReason,simulationTurns};
  if(tried)return {ok:false,...furthest,incomplete,tried};
  const team=d.party.map((m,i)=>{
    const b=m.support?st.supports[ids[i]]:engineServant(o.account,m.id,o.data,{activeGrandIds:[]});
    if(!b)throw Error('该从者不在账号或可借助战内');
    if(m.ce===undefined)throw Error('未找到匹配的实际编成，独立试算请明确选择各人礼装或不带礼装');
    return {...applyBuild(b,m),battleForm:looks[i],ce:m.ce??null};
  });
  const plan=fixedPlan(route,slots,slots,st.opts.critAll??42);
  const r=await check({mode:'planCheck',quest:o.quest,options:st.opts,team,mysticCode:mc,plan:{...plan,critFocus:st.opts.critFocus??25}});
  return {ok:r.ok,simulation:true,...(r.ok?{reason:'打法已通过，未匹配到本轮合法的六人编成。',simulationTurns:r.proof.turns}:failure(r.proof))};
}
function sameCe(a,b){
  if(!a||!b)return !a&&!b;
  return a.id===b.id && a.lv===b.lv && !!a.limitBreak===!!b.limitBreak;
}
