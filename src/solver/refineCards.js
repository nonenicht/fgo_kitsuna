import {fixedPlan,verified} from './proofPlan.js';

const slots=[0,1,2];
const hasColors=t=>t?.lockedColors?.length>0;
const mutable=t=>hasColors(t)&&!t.pinLockedColors&&!t.anyOnly;
export const canReselect=mutable;
const positions=t=>t.pattern?.map(n=>n===0?'卡':'宝').join('');
const mismatch=w=>({ok:false,fixedWeakHand:true,failAt:w,kind:'state',
  reason:'第 '+(w+1)+' 面不符合指定的锁卡颜色、普通卡位置或任意卡要求'});

// 只有已确认出过锁卡的非末面才额外试低档。周回计划中的每种前排分别看。
export function hasLockIncome(entry){
  const depends=e=>e?.verification?.fixedPlan?.fixedTurns?.slice(0,-1).some(hasColors);
  return !!(depends(entry)||entry?.activityStages?.some(depends));
}

// 同时考虑自然发牌的条件扣费。这里只决定要不要多试练度，不能据此证明通关。
export function gaugeSlots(entry){
  const slots=new Set(entry?.verification?.fixedPlan?.gaugeSlots??[]);
  for(const stage of entry?.activityStages??[])for(const i of stage?.verification?.fixedPlan?.gaugeSlots??[])slots.add(i);
  return [...slots];
}
export function variableIncome(entry){
  return hasLockIncome(entry)||!!entry?.verification?.fixedPlan?.gaugeSlots?.length||
    !!entry?.activityStages?.some(s=>s?.verification?.fixedPlan?.gaugeSlots?.length);
}

// 重新生成的打法可能换了技能和宝具，不能悄悄解除手动指定的颜色及其出牌位置。
function inherit(turn,rule){
  if(rule?.pinLockedColors)return {...turn,pinLockedColors:true,lockedColors:rule.lockedColors,
    pattern:turn.pattern??rule.pattern};
  if(rule?.anyOnly)return {...turn,anyOnly:true};
  return turn;
}
export function refinedPlan(proof,original){
  const p=fixedPlan(proof,slots,slots,original.critAll);
  return {...p,critFocus:original.critFocus,
    fixedTurns:p.fixedTurns.map((t,w)=>inherit(t,original.fixedTurns?.[w]))};
}

// 手动固定的卡不得被另一种颜色的成功证明替代。自然手牌若原来要求任意出，
// 降配后也不能用看牌挑卡代替。锁卡后选色则必须真的拿到确定的五张手牌。
export function respectsCards(proof,rules){
  if(!verified(proof))return proof;
  for(const [w,t] of (rules.fixedTurns??[]).entries()){
    const wave=proof.waves[w], actual=proof.turns[w]?.lockedColors;
    if(t.pinLockedColors){
      if(!hasColors(t)||!wave?.lockedIncome||String(actual)!==String(t.lockedColors)||
        (t.pattern&&positions(t)!==positions(wave)))return mismatch(w);
    }else if(t.anyOnly&&wave?.level==='pick')return mismatch(w);
  }
  return proof;
}

// 多种宝具组合、御主礼装、阶段共用同一手动约束。
export function retainCardRules(plan,rules=plan){
  const fixed=plan.fixedTurns;
  if(!fixed)return {plan};
  const turns=fixed.map((t,i)=>inherit(t,rules.fixedTurns?.[i]));
  const clash=turns.findIndex((t,w)=>t.pinLockedColors&&
    (!hasColors(t)||t.lockedColors.length!==3-plan.waves[w].np.length||
    (rules.fixedTurns?.[w]?.pattern&&positions(t)!==positions(rules.fixedTurns[w]))));
  if(clash>=0)return {error:mismatch(clash)};
  return {plan:turns.every((t,i)=>t===fixed[i])?plan:{...plan,fixedTurns:turns}};
}
// 先按上一次通过的卡序重放。失败才一起放开自动选色，供引擎沿途回溯 NP、星数与伤害。
// 不改原记录。非锁卡分支只发原请求，不增加引擎试算。
export async function checkWithColors(plan,tryPlan,rules=plan){
  const {plan:direct,error}=retainCardRules(plan,rules);
  if(error)return error;
  const turns=direct.fixedTurns;
  const first=respectsCards(await tryPlan(direct),rules);
  if(verified(first)||!turns?.some((t,i)=>mutable(t)&&
      (!Number.isInteger(first?.failAt)||i<=first.failAt)))return first;
  const unlocked=turns.map(t=>{
    if(!mutable(t))return t;
    const next={...t};delete next.lockedColors;
    return next;
  });
  const again=respectsCards(await tryPlan({...plan,fixedTurns:unlocked}),rules);
  // 原色没过且重选时达到上限，不能把这次未完成的结果缓存成固定失败。
  if(!verified(again))return again?.budget?again:first;
  // 若技能重排后不再锁卡，不能把自动挑色变成了靠自然发牌挑卡。
  for(const [i,t] of turns.entries()){
    if(mutable(t)&&again.waves[i]?.level==='pick'&&
        (!again.waves[i].lockedIncome||!hasColors(again.turns[i])))return first;
  }
  return again;
}
