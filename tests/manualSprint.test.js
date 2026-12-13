import {it,expect} from 'vitest';
import {sprint} from '../src/solver/manualSprint.js';
import {verified,fixedPlan} from '../src/solver/verifiedBond.js';

const slots=[0,1,2];
const route={ok:true,proof:'cards-v2',level:'np',
  turns:slots.map(i=>({skills:[{svt:i,skill:1,target:i}],attack:{target:0,cards:[{svt:i,np:true}]}})),
  waves:slots.map(wave=>({wave,level:'np',cards:[]}))};
const confirmed={...route,fixedWeakHand:true};
const miss={ok:false,fixedWeakHand:true,kind:'np',actor:0,failAt:0,sims:0,reason:'距满槽还差 10 个百分点'};
const options=(ask,overrides={})=>{
  const outfits=[{id:1003,level:10},{id:2007,level:10}];
  const codeProfiles=[{...outfits[0],effects:[]},{...outfits[1],effects:[{slot:1,key:'gainNp|ptOne||[]',value:1000}]}];
  const team=slots.map(i=>({svtId:i+10,support:i===1}));
  const plan={...fixedPlan(route,slots,slots,42),critFocus:25};
  const req={team,plan,mode:'planCheck',mysticCode:outfits[0],quest:{id:789},options:{coverage:100}};
  const job={req,result:{team,score:5421,mysticCode:outfits[0]}};
  return {jobs:[job],route,diagnosis:miss,outfits,codeProfiles,data:{servants:[]},atk:()=>0,
    ask,expired:()=>false,progress:()=>{},proof:verified,asFixed:r=>fixedPlan(r,slots,slots,42),maxSims:6000,...overrides};
};

it('短试命中后，按同一实际队伍、御主礼装和新打法完整重放，未复核前不通过',async()=>{
  const calls=[];let selected;
  const o=options(async req=>{
    calls.push(req);
    if(selected)return {ok:true,plan:confirmed};
    if(req.plan.proposalOnly){selected=req;return {ok:true,plan:{...route,proof:null,candidate:true}}}
    return {ok:true,plan:miss};
  });
  const before=structuredClone(o.jobs);
  const out=await sprint(o);
  expect(out.plan).toBe(confirmed);
  expect(selected).toBeTruthy();
  const last=calls.at(-1);
  expect(last.team).toEqual(selected.team);
  expect(last.mysticCode).toEqual(selected.mysticCode);
  expect(last.plan.fixedTurns).toHaveLength(3);
  expect(last.plan.maxSims).toBe(6000);
  expect(out.job.result.score).toBe(5421);
  expect(o.jobs).toEqual(before);
});
it('不拿短试结果、超额、强制充能、仅有前缀、取消或非完整手牌证明入榜',async()=>{
  for(const flag of ['candidate','budget','forced','prefixOnly','cancelled','timeout','error','pick','truncated']){
    const p=flag==='pick'?{...confirmed,waves:[{level:'pick'},...route.waves.slice(1)]}:
      flag==='truncated'?{...confirmed,turns:route.turns.slice(0,1),waves:route.waves.slice(0,1)}:{...confirmed,[flag]:true};
    let attempts=0;
    const out=await sprint(options(async q=>{attempts++;return {ok:true,plan:q.plan.proposalOnly?{...route,candidate:true}:p}}));
    expect(attempts).toBeGreaterThan(1);expect(out).toBeFalsy();
  }
});
it('新礼装补 NP 后遇到新的冷却缺口，能只省去那次重开，其他回合保留',async()=>{
  const o=options(async req=>{
    const p=req.plan;
    if(req.mysticCode.id!==2007||!p.fixedTurns?.[0].skills.some(x=>x.mc===1))return {ok:true,plan:miss};
    if(p.fixedTurns[2].skills.length)return {ok:true,plan:{...miss,failAt:2,kind:'state',reason:'第 3 面 第 3 位 技能 2 不可用，剩余 CD 1'}};
    return {ok:true,plan:confirmed};
  });
  const x=await sprint(o);
  expect(x.job.result.mysticCode).toEqual(o.outfits[1]);expect(x.plan).toBe(confirmed);
});
it('停止后不接受迟到的证明，不再派发请求',async()=>{
  let n=0;
  const o=options(async()=>{n++;return {ok:true,plan:confirmed}},{expired:()=>n>0});
  expect(await sprint(o)).toBeFalsy();expect(n).toBe(1);
});
it('缺口提示失效时从原打法重查，不能把未选的礼装送去验证',async()=>{
  const a=[];
  const o=options(async r=>{a.push(r);return {ok:true,plan:miss}},{diagnosis:{...miss,budget:true}});
  o.outfits.splice(1);
  await sprint(o);
  expect(a[0].plan.fixedTurns).toEqual(o.jobs[0].req.plan.fixedTurns);
  expect(a.every(r=>r.mysticCode.id===1003)).toBe(true);
});
