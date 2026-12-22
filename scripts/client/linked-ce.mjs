// 只在活动联动时按本次引擎数据读取，不在每支战斗队上重复加载。
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function loadPlacementData(dir){
  const read=async f=>JSON.parse(await readFile(join(dir,f),'utf8'));
  const curves=(await read('constData.json')).svtExp;
  const skills=new Map(Object.values(await read('baseSkills.json')).map(x=>[x.id,x]));
  const funcs=new Map(Object.values(await read('baseFunctions.json')).map(x=>[x.funcId,x]));
  const cards=new Map();
  for(const file of (await readdir(dir)).filter(f=>/^craftEssences\.\d+\.json$/.test(f))){
    for(const c of Object.values(await read(file)))cards.set(c.id,c);
  }
  return (ids,event)=>{
    const out={};
    for(const id of ids){
      const c=cards.get(id),growth=curves[c?.growthCurve];
      if(!c||!growth?.curve?.length)continue;
      const atk=growth.curve.slice(growth.lv?.[0]===0?1:0).map(x=>
        c.atkBase+Math.trunc((c.atkMax-c.atkBase)*x/1000));
      out[id]={atk,base:bonuses(c,skills,funcs,event,false),mlb:bonuses(c,skills,funcs,event,true)};
    }
    return out;
  };
}

// 只供排先后。额外条件、触发时机及实际数值交由引擎核验。
function bonuses(c,skills,funcs,event,mlb){
  const active=new Map();
  for(const s of c.skills??[]){
    if((s.condLimitCount??0)>(mlb?4:0))continue;
    if((active.get(s.num)?.priority??-1)<(s.priority??0))active.set(s.num,s);
  }
  const out={};
  for(const sk of active.values())for(const x of skills.get(sk.id)?.functions??[]){
    const fn=funcs.get(x.funcId),val=x.svals?.[0];
    if(fn?.funcTargetType!=='self'||!val?.Value||val.Value<0)continue;
    if(val.EventId&&val.EventId!==event)continue;
    const groups=fn.funcGroup?.filter(g=>g.eventId);
    if(groups?.length&&!groups.some(g=>g.eventId===event))continue;
    if(fn.funcquestTvals?.length&&!groups?.length)continue;
    for(const b of fn.buffs??[]){
      let key=b.type;
      if(key==='upCommandall'||key==='upCommandatk'){
        const color=b.tvals?.find(v=>v.id>=4001&&v.id<=4003)?.id;
        if(!color)continue;
        key='card'+(color-4000);
      }else if(!['upAtk','upNpdamage','upChagetd','upDamage'].includes(key)||b.tvals?.length)continue;
      out[key]=(out[key]??0)+val.Value;
    }
  }
  return out;
}
