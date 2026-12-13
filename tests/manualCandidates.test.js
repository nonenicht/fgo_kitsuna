import {it,expect} from 'vitest';
import {manualCandidates} from '../src/solver/manualCandidates.js';

function example(){
  const team=[{svtId:7},{svtId:9},{svtId:8}];
  const data={servants:[{id:7,np:1},{id:8,np:3},{id:9,np:2}]};
  const outfits=[{id:301,level:10},{id:600,level:10},{id:700,level:10}];
  const codeProfiles=[
    {id:301,effects:[{slot:1,value:2,key:'shortenSkill|ptOne||[]'}]},
    ...[1,2].map((color,i)=>({id:outfits[i+1].id,effects:[
      {slot:0,value:400,key:'addStateShort|ptOne|upCommandall:[{"id":400'+color+'}]:[]|[]'},
      {slot:0,value:200,key:'addStateShort|ptOne|upNpdamage:[]:[]|[]'},
      {slot:2,value:1000,key:'gainNp|ptOne||[]'},
    ]})),
  ];
  const plan={waves:[{np:[1]},{np:[0]},{np:[1]}],
    fixedTurns:[{skills:[{svt:1,skill:2,target:1},{mc:1,target:1}]},
      {skills:[{svt:0,skill:1,target:1}]},{skills:[{svt:1,skill:2,target:1}]}]};
  const job={result:{score:321},req:{mode:'planCheck',mysticCode:outfits[0],team,plan}};
  return {job,data,outfits,codeProfiles,failure:{ok:false,kind:'damage',failAt:0}};
}
it('按失败面的出手者和宝具色选新衣服，换装不带入旧技能槽，不动原请求',()=>{
  const o=example(),snapshot=structuredClone(o);
  const r=manualCandidates({...o,limit:1});
  expect(r).toHaveLength(1);
  expect(r[0].req.mysticCode.id).toBe(700);
  expect(r[0].req.plan.fixedTurns[0].skills).toEqual([{svt:1,skill:2,target:1},{mc:0,target:1}]);
  expect(r[0].job.result.score).toBe(321);
  expect(r[0].job.req).toBe(r[0].req);
  expect(r[0].req.team).toEqual(o.job.req.team);
  expect(o).toEqual(snapshot);
  o.failure.failAt=1;
  expect(manualCandidates(o)[0].req.mysticCode.id).toBe(600);
});
it('选择能补足实际缺口的礼装，充能和加成给实际出手者',()=>{
  const o=example();
  o.failure={ok:false,kind:'np',failAt:0,actor:1,reason:'距满槽还差 10.25 个百分点'};
  o.codeProfiles[1].effects.push({slot:1,value:1000,key:'gainNp|ptOne||[]'});
  const [r]=manualCandidates(o);
  expect(r.req.mysticCode.id).toBe(600);
  expect(r.req.plan.fixedTurns[0].skills.filter(a=>a.mc!=null)).toEqual([
    {mc:2,target:1},{mc:1,target:1},{mc:0,target:1}]);
});
it('缺 CD 可以把用错对象或回合的减 CD 挪到要重开的技能前面，只交一次',()=>{
  const o=example();
  o.failure={ok:false,kind:'state',failAt:2,reason:'第 3 面 第 2 位 技能 3 不可用，剩余 CD 1'};
  o.job.req.plan.fixedTurns[0].skills[1].target=0;
  const candidate=manualCandidates(o).find(c=>c.kind==='cd-code');
  const t=candidate.req.plan.fixedTurns;
  expect(t[2].skills).toEqual([{mc:1,target:1},{svt:1,skill:2,target:1}]);
  expect(t.flatMap(s=>s.skills).filter(a=>a.mc!=null)).toHaveLength(1);
});
it('保留可提前的技能和双宝具，原备选未勾选时不带出原礼装',()=>{
  const o=example();
  const p=manualCandidates({...o,limit:50});
  expect(p.some(c=>c.kind==='advance-skill'&&c.req.plan.fixedTurns[1].skills.length===0)).toBe(true);
  const alternate=manualCandidates({...o,outfits:[o.outfits[2]],limit:50});
  expect(alternate.every(c=>c.req.mysticCode.id===700)).toBe(true);
  expect(alternate.some(c=>c.req.plan.waves[0].np.length===2)).toBe(true);
  expect(new Set(alternate.map(c=>JSON.stringify(c.req))).size).toBe(alternate.length);
});
it('撤销、未完成或强行给满 NP 的结果不给修补推断',()=>{
  for(const k of ['ok','cancelled','timeout','forced','budget','prefixOnly']){
    const o=example();o.failure[k]=true;
    expect(manualCandidates(o)).toEqual([]);
  }
  expect(manualCandidates({...example(),outfits:[]})).toEqual([]);
});
