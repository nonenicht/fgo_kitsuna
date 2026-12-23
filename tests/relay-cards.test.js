import {expect,it} from 'vitest';
import {firstRelay,supportOpening} from '../src/solver/supportOpenings.js';
import {openingScripts} from '../src/solver/practicalRace.js';
import {fixedPlan,hintPlanOf} from '../src/solver/proofPlan.js';
import {weakHandProgram} from '../src/solver/practicalEntries.js';
import {pickText,selectPair} from '../src/solver/naturalCards.js';

const waves=[3,1,2].map((n,index)=>({n,index,top:0,H1:200}));
const carrier={id:9,initial:50,self:65,aoe:true,party:15,npParty:10,refund:[45],damage:[[260],[170],[85]]};
const helper={id:17,initial:50,self:30,party:5,npParty:20,npBuff:40,damage:[[0],[0],[0]]};
const finisher={id:31,initial:50,self:35,party:30,damage:[[125],[250],[180]]};
const roster=[carrier,helper,finisher];
const script={waves:[{np:[0]},{np:[0]},{np:[2]}]};
it('开局辅助宝具加在原方案之外，辅助本人也须有机会充满',()=>{
  const [old,extra]=openingScripts(script,roster);
  expect(old).toBe(script);
  expect(old.waves[0].np).toEqual([0]);
  expect(extra.waves.map(w=>w.np)).toEqual([[1,0],[0],[2]]);
  expect(supportOpening(script,[carrier,{...helper,initial:0},finisher])).toBeNull();
  expect(supportOpening({waves:[{np:[0,2]},{np:[0]}]},roster)).toBeNull();
  expect(supportOpening({waves:[{np:[0]},{np:[1]}]},roster)).toBeNull();
});
it('提前试打遵守候选、御主礼装和分工的限制，不改人物编号或原有名单',()=>{
  const seed=(rules={},party=roster)=>firstRelay({waves},party,rules,
    ids=>[{ids,plan:2,ok:true,mcTry:[829,398]}],()=>0,()=>script);
  expect(seed({},[helper,finisher,carrier])).toMatchObject({x:{ids:[9,17,31]},code:829,p:{waves:[{np:[1,0]},{np:[0]},{np:[2]}]}});
  expect(seed({allowTrio:()=>false})).toBeNull();
  expect(seed({planAllowed:()=>false})).toBeNull();
  expect(seed({tierOf:()=>1,maxTier:0})).toBeNull();
  expect(seed({},[carrier,finisher])).toBeNull();
});
it('看牌选卡随实际前排重排，普通卡不冒充锁卡，保留明确要求任意出的模式',()=>{
  const wave={pattern:[0,-3,0],level:'pick',crit:true,pickRule:{at:0,except:['0/3','0/1'],also:[['0/1','0/3']]}};
  const turn={skills:[],attack:{target:0,cards:[{svt:1,card:3,critical:true},{svt:2,np:true},{svt:0,card:1,critical:true}]}};
  const r={waves:[wave],turns:[turn]},ids=[17,9,31],order=[9,17,31];
  const p=fixedPlan(r,ids,order,42).fixedTurns[0];
  const hints=hintPlanOf(r,ids,order);
  const show=weakHandProgram(hints).program['1:0'];
  expect(p.lockedColors).toBeUndefined();
  expect(show.pickRule).toEqual(p.pickRule);
  expect(p.pickRule.except).toEqual([{svt:1,color:3},{svt:1,color:1}]);
  expect(pickText(show.pickRule)).toContain('前排 2 号的蓝卡 → 前排 2 号的绿卡');
  expect(show.cards).toEqual([{critical:true},{np:2},{critical:true}]);
  expect(selectPair(wave)).toBe(true);
  expect(selectPair({...wave,selectPair:false})).toBe(false);
  expect(selectPair({...wave,lockedColors:[2,3]})).toBe(false);
});
