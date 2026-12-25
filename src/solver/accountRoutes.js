// 比较御主礼装时先让队伍自己解决充能。无御主技能的失败只用于指路，
// 每一件入选礼装都必须在自己的真实队伍上给出完整证明。
import {exchangePlans,retimed,freeCeOrders,targetsFor} from './refineRoutes.js';
import {rosterModel,npCost} from './refineRoster.js';
import {moveEntry} from './cePlacement.js';
import {teamOf,refineModel} from './practicalRefine.js';
import {hintPlanOf,verified} from './proofPlan.js';
import {checkWithColors,refinedPlan} from './refineCards.js';
import {jointNpScale,chargeOf,npMultiplier} from './gearRules.js';

const slots=[0,1,2];
const unique=a=>[...new Set(a)];
const won=q=>verified(q)&&!q.budget;
function teamFloor(entry,model,orders) {
  const actual=model.map(m=>m.own?{lv:m.lvMin,fou:m.fouMin,ceLv:m.ceLvMin,app:[...m.appMin]}:null);
  return {model,actual,orders,team:teamOf({entry,model},actual)};
}
function plansFor(base,meta) {
  // 让同类宝具交换分工。保留早期光炮，单体先削主目标、光炮后收尾优先试。
  // 同面两种先后都可以入选，不能把这个偏好当成一定成立的条件。
  function weight(p) {
    let score=0;
    for(const [w,t] of p.waves.entries()){
      const prev=base.waves[w].np;
      const isAll=i=>!!meta[i]?.area;
      if(t.np.some(isAll)!==prev.some(isAll))score-=12;
      if(t.np.some((i,k)=>prev[k]!==i))score+=w+1;
      if(t.np.length===2&&isAll(t.np[1])&&!isAll(t.np[0]))score+=2;
      if(t.np.length===2&&t.np.some(i=>!prev.includes(i)))score+=4;
      if(w&&t.np.some(i=>p.waves[w-1].np.includes(i)))score-=3;
    }
    return score;
  }
  const paired=base.waves.some(w=>w.np.length===2);
  const swaps=paired?exchangePlans(base).sort((a,b)=>weight(b)-weight(a)):[];
  const picks=swaps.length?[swaps[0],base,...swaps.slice(1,3)]:[base];
  const out=picks.map(p=>retimed(p,base,meta));
  // 单面换人不一定要把全队的一回合魔放也带走。后面仍有普通卡，
  // 先留给原面补刀；若前一面不够，保留随宝具移动的提案。
  const reserve=retimed(picks[0],base,meta,{saveBurst:true});
  const moves=p=>JSON.stringify(p.fixedTurns.map(t=>t.skills));
  if(moves(reserve)!==moves(out[0]))out.unshift(reserve);
  return out;
}
function need(q) {
  if(q?.kind==='np'||/放不了宝具|NP 不足/.test(q?.reason))return 'np';
  if(/星数|暴击星不足/.test(q?.reason))return 'stars';
  if(q?.kind==='damage'||/清场|伤害/.test(q?.reason))return 'damage';
  return null;
}
function fit(code,actors,meta,kind) {
  if(kind==='np')return chargeOf(code);
  const colors=actors.map(i=>meta[i]?.color);
  if(!colors.length)return 1;
  return colors.length===1?npMultiplier(code,colors[0]):jointNpScale(code,colors,colors.map(()=>1));
}
function* assists(code,p,q,meta) {
  const w=q?.failAt,kind=need(q);
  if(!kind||!p.fixedTurns[w])return;
  const actors=p.waves[w].np;
  const used=new Set(p.fixedTurns.flatMap(t=>t.skills.map(m=>m.mc)));
  const match=e=>kind==='np'?/^gainNp\|/.test(e.key):kind==='stars'?/gainStar/.test(e.key):
    e.offense&&!/^gainNp/.test(e.key)||/gainStar/.test(e.key);
  const ids=unique(code.effects.filter(e=>!used.has(e.slot)&&match(e)).map(e=>e.slot));
  if(!ids.length)return;
  const targets=ids.map(slot=>targetsFor(code,slot,kind==='np'&&q.actor!=null?[q.actor]:actors,meta));
  // 只在有单体技能时尝试另一名出手者。全体技能不会因目标不同重复试。
  for(let n=0;n<Math.min(2,Math.max(...targets.map(t=>t.length)));n++){
    const skills=ids.map((mc,i)=>({mc,target:targets[i][n]??targets[i][0]}));
    const fixedTurns=p.fixedTurns.map((t,i)=>i===w?{...t,skills:[...t.skills,...skills]}:t);
    yield {...p,fixedTurns};
  }
}
export async function accountRoutes({entry,model,meta,codes,curves,ceCurves,ask,signal,onRow,deep=false,width=1}){
  const {fixedPlan:base,request}=entry.verification;
  if(!meta?.length||!codes.length||entry.activityStages||!base?.fixedTurns)return;
  const low=rosterModel(model);
  const movable=curves?freeCeOrders(entry):[];
  const isPair=base.waves.some(w=>w.np.length===2);
  const partyLate=base.fixedTurns.some((t,i)=>i>0&&t.skills.some(a=>
    meta[a.svt]?.skills?.[a.skill]?.some(e=>e.type==='gainNp'&&/^pt(All|Full)/.test(e.range))));
  if(!isPair&&!movable.length&&!partyLate&&!npCost(model))return;
  const active=new Set(codes.map(c=>c.id));
  const candidates=plansFor(base,meta);
  // 有后置群充不等于能调度。涉及多开、短效增伤等因素时可能完全没动，
  // 相同分工、相同技能下的账号宝具由逐件短试处理。深算仍可另探低宝分支。
  if(!isPair&&!movable.length&&(!deep||!npCost(model))){
    const moves=p=>p.fixedTurns.map(t=>t.skills.filter(a=>a.mc==null));
    if(candidates.every(p=>JSON.stringify(moves(p))===JSON.stringify(moves(base))))return;
  }
  const first=teamFloor(entry,low);
  const asCode=({id,name,level})=>({id,name,level});
  const test=async(ctx,p,code)=>checkWithColors(p,async plan=>{
    signal?.throwIfAborted();
    const ans=await ask({...request,mode:'planCheck',team:ctx.team,plan,mysticCode:asCode(code)});
    if(!ans.ok)throw Error(ans.error??ans.reason??'战斗引擎没有返回结果');
    return ans.plan;
  },base).catch(error=>{
    if(signal?.aborted)throw error;
    // 额外提案可能要求当前形态不具备的技能。只放弃这次尝试，原打法仍要走。
    return {ok:false,reason:error.message};
  });
  function save(ctx,code,q) {
    const {model,actual,orders}=ctx;
    const state=model.map(m=>m.own?{s:m.sMin,app:[...m.appMin]}:null);
    active.delete(code.id);
    onRow({model,actual,orders,mode:'atkFirst',starts:{atkFirst:state,appendFirst:state},
      mysticCode:asCode(code),plan:refinedPlan(q,base),hint:hintPlanOf(q,slots,slots)});
  }
  const probes=[];
  async function probe(ctx,p) {
    const code=codes.find(c=>active.has(c.id));
    if(!code)return;
    const q=await test(ctx,p,code);
    if(won(q))save(ctx,code,q);
    if(won(q)||need(q))probes.push({ctx,p,q});
    return q;
  }
  const a=await probe(first,candidates[0]);
  // 按第一次实际缺口决定有无必要重分配。优先借用同队已有的初始 NP。
  if(!won(a)&&movable.length&&active.size){
    const actor=a?.actor??candidates[0].waves[a?.failAt]?.np?.[0];
    const gain=o=>Number(actor!=null&&o[actor]!==actor)*2+Number(entry.placement[o[actor]]?.ce?.limitBreak);
    const orders=movable.sort((a,b)=>gain(b)-gain(a));
    for(const order of orders.slice(0,deep?4:1)){
      const next=moveEntry(entry,order);
      const ctx=teamFloor(next,rosterModel(refineModel({entry:next,curves,ceCurves})),[order]);
      if(won(await probe(ctx,candidates[0])))break;
    }
  }
  // 新分工即使在满配时过不了，也不能据此排除账号原来那一套。
  if(!won(a)&&candidates.length>1&&active.size){
    const reachedLast=()=>probes.some(x=>won(x.q)||x.q.failAt===base.waves.length-1);
    for(const p of candidates.slice(1,deep?5:4)){
      if(!deep&&reachedLast())break;
      if(won(await probe(first,p)))break;
    }
  }
  probes.sort((a,b)=>Number(won(b.q))-Number(won(a.q))||(b.q.failAt??-1)-(a.q.failAt??-1));
  const best=probes[0];
  if(!best||!active.size)return;
  const actors=best.p.waves[best.q.failAt]?.np??[];
  const priority=c=>fit(c,actors,meta,need(best.q));
  const picks=codes.filter(c=>active.has(c.id)).sort((a,b)=>priority(b)-priority(a));
  let next=0;
  async function worker(){
    while(next<picks.length){
      const code=picks[next++];
      let attempts=0;
      for(const {ctx,p,q} of probes){
        if(!active.has(code.id)||attempts>=(deep?9:3))break;
        const choices=won(q)?[p]:assists(code,p,q,meta);
        for(const plan of choices){
          const x=await test(ctx,plan,code);attempts++;
          if(won(x)){save(ctx,code,x);break;}
          if(need(q)==='np'&&need(x)==='damage'&&x.failAt>=q.failAt){
            const more=assists(code,plan,x,meta).next().value;
            if(more){
              const y=await test(ctx,more,code);attempts++;
              if(won(y)){save(ctx,code,y);break;}
            }
          }
          if(attempts>=(deep?9:3))break;
        }
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(picks.length,Math.max(1,width))},worker));
}
