import {expect,it} from 'vitest';
import {shortCompare} from '../src/solver/refineShort.js';

const slots=[0,1,2];
const apps=[0,0,0,0,0];
const model=slots.map(()=>({own:true,lvMin:1,lvMax:2,fouMin:1000,fouMax:1000,
  sMin:1100,sMax:1200,atk:[100,200],appMin:apps,appMax:[0,0,0,0,10]}));
const high=slots.map(()=>({lv:2,atkFou:1000,appendLvs:[0,0,0,0,10]}));
const base={waves:[{np:[0]},{np:[2]}],fixedTurns:[{skills:[]},{skills:[]}]};
const entry={battleTeam:high,verification:{fixedPlan:base,request:{mysticCode:{id:8}}}};
const codes=[17,57].map(id=>({id,level:4,name:String(id),effects:[{slot:1,offense:true,key:'addState|upAtk'}]}));

function proof(p){
  return {ok:true,proof:'cards-v2',level:'np',waves:p.waves.map(()=>({level:'np'})),
    turns:p.waves.map((w,i)=>({skills:p.fixedTurns[i].skills,attack:{target:0,cards:w.np.map(svt=>({svt,np:true}))}}))};
}
it('用失败面和实际施技者决定礼装与追加，流式保留并列的整队证明',async()=>{
  const hits=[];
  const ask=async({team,plan})=>{
    let r=proof(plan);
    if(team[0].lv===1){
      if(!plan.fixedTurns[0].skills.some(a=>a.mc===1&&a.target===0))r={kind:'damage',reason:'第 1 面伤害不足',failAt:0};
      else if(team[2].appendLvs[4]<6)r={reason:'第 2 面 第 3 位 技能 1 不可用，剩余 CD 1',failAt:1};
    }
    return {ok:true,plan:r};
  };
  const out=await shortCompare({entry,model,codes,ask,progress:p=>{if(p.found)hits.push(p.rows.length)}});
  expect(hits).toEqual([1,2]);
  expect(out.rows.map(r=>r.mysticCode.id)).toEqual([17,57]);
  for(const r of out.rows){
    expect([r.attack,r.extra]).toEqual([0,6]);
    expect(r.actual.map(x=>x.app[4])).toEqual([0,0,6]);
    expect(r.plan.fixedTurns[0].skills).toContainEqual({mc:1,target:0});
  }
});
it('未通过的短试只返回原因，助战不参加培养',async()=>{
  const locked=model.map(m=>({...m,own:false}));
  const r=await shortCompare({entry,model:locked,codes:codes.slice(0,1),ask:async()=>({ok:true,
    plan:{failAt:1,reason:'第 2 面 第 2 位 技能 1 不可用，剩余 CD 1'}})});
  expect(r.rows).toHaveLength(0);
  expect(r.outfits[0].reason).toContain('剩余 CD 1');
});

it('账号 ATK 不足时优先补缺口面，保留比全队培养更低的实证点',async()=>{
  const ask=async({team,plan})=>({ok:true,plan:team[0].lv===2?proof(plan):{failAt:0,kind:'damage',reason:'第一面伤害不足'}});
  const r=await shortCompare({entry,model,codes:codes.slice(0,1),ask});
  expect(r.rows[0].actual.map(x=>x.lv)).toEqual([2,1,1]);
  expect(r.rows[0].attack).toBe(100);
});
