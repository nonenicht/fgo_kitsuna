import {readPickRule} from './naturalCards.js';
// 避免两处对核验标准、形态和实际出牌顺序作不同解释。此模块供浏览器、桌面服务共用。
export function isCandidate(r){
  return r?.candidate===true && r.ok===true && !r.forced && r.turns?.length>0 && r.waves?.length===r.turns.length;
}
export function verified(r){
  return r?.proof==="cards-v2" && r.ok===true && !r.forced && ['np','any','pick'].includes(r.level) &&
    r.turns?.length>0 && r.waves?.length===r.turns.length &&
    r.waves.every(w=>['np','any','pick'].includes(w.level));
}
// 变身或切换宝具时用实际出手那张卡。旧引擎没有这些字段时保持原格式。
const npDetails=c=>({...(c.color!=null&&{color:c.color}),...(c.td!=null&&{td:c.td})});
function skillDetails(move,other){
  const result={...move};
  for(const k of ['choice','tdChoice','skillId'])if(result[k]==null&&other?.[k]!=null)result[k]=other[k];
  return result;
}
// 固定技能与宝具位置。每次重新验证普通卡。
export function fixedPlan(route,ids,order,critAll){
  const pos=i=>order.indexOf(ids[i]);
  const {turns,waves}=route;
  return {critAll,...(route.gaugeSlots?.length&&{gaugeSlots:route.gaugeSlots.map(pos)}),waves:turns.map(t=>({np:t.attack.cards.filter(c=>c.np).map(c=>pos(c.svt))})),
    fixedTurns:turns.map((t,w)=>({...(route.anyOnly&&{anyOnly:true}),target:t.attack.target,skillTarget:t.skillTarget??t.attack.target,level:waves[w].level,
      ...(t.lockedColors?.length && {lockedColors:[...t.lockedColors]}),
      ...readPickRule(waves[w],pos),
      pattern:waves[w].pattern?.map(i=>i<0?-1-pos(-1-i):0),
      skills:t.skills.map((m,i)=>({...skillDetails(m,t.proofSkills?.[i]),...(m.svt!=null&&{svt:pos(m.svt)}),target:pos(m.target)})),
      cards:t.attack.cards.map(c=>c.np?{svt:pos(c.svt),np:true,...npDetails(c)}:
        {svt:pos(c.svt),card:c.card,...(c.critical&&{critical:true})})}))};
}
// 每面的技能安排（打法栏和引擎 certifyHands 的 hintPlan 格式）：[{ wave（从 1 起）, skills, nps, enemyTarget, level, chain }]。
// 站位按 order（这份编成的前排顺序）；技能取路线里只留必要目标的写法（proofSkills）。结果交给原来的结果区时用（SPEC 第 10 节 2026-12-10）。
// level：这一面的级别（np 宝具清场 / any 任意指令卡都能补 / pick 要挑卡）；chain：出卡顺序，宝具 { np: 站位 }，
// 普通卡 { svt: 站位, card: 第几张, type: 1 蓝 2 红 3 绿, critical }。引擎读 hintPlan 时不看 level 和 chain。
export function hintPlanOf(route,ids,order){
  const pos=i=>order.indexOf(ids[i]);
  return route.turns.map((t,w)=>{
    const shown=route.waves?.[w]?.cards??[];
    return {wave:w+1,...(t.skillTarget!=null&&t.skillTarget!==t.attack.target?{skillTarget:t.skillTarget}:{}),
      skills:(t.proofSkills??t.skills).map((m,i)=>({...skillDetails(m,t.skills?.[i]),...(m.svt!=null&&{svt:pos(m.svt)}),...(m.target!=null&&{target:pos(m.target)})})),
      nps:t.attack.cards.filter(c=>c.np).map(c=>pos(c.svt)),
      ...(t.attack.target!=null&&{enemyTarget:t.attack.target}),
      level:route.waves?.[w]?.level??route.level,
      ...readPickRule(route.waves?.[w],pos),
      ...(typeof route.waves?.[w]?.crit==='boolean'&&{critAll:route.waves[w].crit}),
      ...(route.waves?.[w]?.choices&&{choices:route.waves[w].choices.map(row=>row.map(x=>{const [i,c]=x.split('/');return {svt:pos(+i),color:+c}}))}),
      chain:t.attack.cards.map(c=>c.np?{np:pos(c.svt),...npDetails(c)}:{svt:pos(c.svt),card:c.card,
        type:shown.find(x=>x.svt===c.svt&&x.card===c.card)?.type??null,...(c.critical&&{critical:true})})};
  });
}
