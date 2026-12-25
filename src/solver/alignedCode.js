import {chargeOf,npMultiplier} from './gearRules.js';
import {codeEffects} from './margins.js';

function skills(code) {
  const groups=new Map();
  for(const effect of code?.effects??[]){
    const list=groups.get(effect.slot)??[];
    list.push(effect);
    groups.set(effect.slot,list);
  }
  return [...groups].map(([mc,effects])=>{
    const effectsOfSlot={effects};
    const colors=codeEffects(effectsOfSlot)
      .filter(e=>e.type==='upCommandall'||e.type==='upCommandatk').flatMap(e=>e.colors);
    return {mc,colors,effects,charge:chargeOf(effectsOfSlot),scale:c=>npMultiplier(effectsOfSlot,c)};
  });
}

// 只有取得了实际证明才检查一次。当御主魔放和接受者本面宝具不符，
// 为原有充能和增伤各找能承担该工作的技能。判断用来提名，不证明可过。
export function alignedCode(codes,current,plan) {
  if(!current?.effects||!plan?.fixedTurns||codes.length<2)return;
  if(!current.effects.some(e=>/upCommandall|upCommandatk/.test(e.key)))return;
  const old=skills(current),needs=[];
  let mismatch=false;
  for(const [w,t] of plan.fixedTurns.entries()){
    for(const a of t.skills){
      if(a.mc==null)continue;
      const f=old.find(x=>x.mc===a.mc);
      if(!f)return;
      const card=t.cards?.find(c=>c.np&&c.svt===a.target);
      const color=Number(card?.color);
      const off=f.colors.length&&color&&!f.colors.includes(color);
      if(off)mismatch=true;
      // 单纯集星可以在重放时删掉。冷却、特攻等不能确定用途的技能不做这种替换。
      if(f.effects.every(e=>e.key.includes('upStarweight')))continue;
      if(f.effects.some(e=>!e.offense&&!e.key.includes('upStarweight'))||
         !f.charge&&!color||f.effects.some(e=>/upCriticaldamage|shortenSkill/.test(e.key)))return;
      needs.push({w,a,f,color,off});
    }
  }
  if(!mismatch)return;
  let best;
  for(const code of codes){
    if(code.id===current.id)continue;
    const choices=skills(code);
    const moves=new Map();
    const used=new Set();
    function assign(i,score){
      if(i===needs.length){
        if(!best||score>best.score)best={score,code,plan:{...plan,fixedTurns:plan.fixedTurns.map(t=>({
          ...t,skills:t.skills.flatMap(a=>a.mc==null?[a]:moves.has(a)?[moves.get(a)]:[]),
        }))}};
        return;
      }
      const {a,f,color,off}=needs[i];
      for(const alt of choices){
        if(used.has(alt.mc)||alt.charge<f.charge)continue;
        if(off&&!alt.colors.includes(color))continue;
        if(color&&alt.scale(color)<f.scale(color))continue;
        if(off&&alt.scale(color)<=f.scale(color))continue;
        if(f.charge&&f.effects.some(e=>/^gainNp\|pt(All|Full)/.test(e.key))&&
           !alt.effects.some(e=>/^gainNp\|pt(All|Full)/.test(e.key)))continue;
        used.add(alt.mc);
        moves.set(a,{mc:alt.mc,target:a.target});
        assign(i+1,score+(color?alt.scale(color):1));
        moves.delete(a);
        used.delete(alt.mc);
      }
    }
    assign(0,0);
  }
  return best;
}
