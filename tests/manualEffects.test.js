import {it,expect} from 'vitest';
import {combinedRepairs,preserveLater} from '../src/solver/manualEffects.js';
import {sprint} from '../src/solver/manualSprint.js';
import {verified} from '../src/solver/verifiedBond.js';
import {readTeamEffects} from '../src/solver/manualTables.js';
import {combatTables} from '../src/solver/mystic.js';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const mc=(id,effects=[])=>({id,level:10,effects});
const act=(svt,skill,target=svt)=>({svt,skill,target});
const buff=(type,range,turn,value)=>({type,range,turn,value});
const outfit=(slot,key,value)=>({slot,key,value});
const damage={ok:false,kind:'damage',fixedWeakHand:true,failAt:0};
function fixture(){
  const meta=[
    {skills:[[buff('gainStar','self',0,29)],[],[]]},
    {skills:[[buff('upAtk','ptAll',3,200),buff('gainNp','ptAll',0,2000)],[],[buff('downDefence','enemyAll',1,100)]]},
    {skills:[[buff('upNpdamage','ptOne',-1,250)],[buff('upAtk','ptOne',1,500)],[]]},
  ];
  const team=[{svtId:345},{svtId:912,support:true},{svtId:234}];
  const codeProfiles=[mc(87,[outfit(0,'gainStar|self',13),outfit(1,'addState|ptOne|upAtk',230)]),
    mc(951,[outfit(2,'addState|ptOne|upAtk',350)]),mc(3,[outfit(0,'addState|ptOne|upAtk',5000)])];
  const outfits=codeProfiles.slice(0,2).map(({id,level})=>({id,level}));
  const plan={critAll:42,waves:[0,1,2].map(i=>({np:[i]})),fixedTurns:[
    {target:2,skills:[act(0,0)],pattern:[-1,0,0]},
    {target:1,skills:[act(1,0),act(2,1,0)]},
    {target:0,skills:[act(2,0,0),act(1,2),act(0,0),{mc:2,target:1}]},
  ]};
  const job={req:{team,plan,mysticCode:outfits[1]},result:{score:100,mysticCode:outfits[1]}};
  return {o:{job,outfits,codeProfiles,failure:damage,teamEffects:()=>meta},meta,plan};
}

it('不要求宝具有特殊效果。可将全队长增益、指定增益和降防一起提前，保留后续重开和一回合增益',()=>{
  const {o,plan}=fixture(),saved=structuredClone(plan);
  const [a,b]=combinedRepairs(o);
  expect(a.kind).toBe('combine-effects');
  expect(a.job.req.mysticCode.id).toBe(87);
  expect(a.job.result.mysticCode.id).toBe(87);
  expect(a.plan.fixedTurns[0].skills).toEqual([act(0,0),act(1,0),act(2,0,0),act(1,2),{mc:0,target:0},{mc:1,target:0}]);
  expect(a.plan.fixedTurns[1].skills).toEqual([act(2,1,0)]);
  expect(a.plan.fixedTurns[2].skills).toEqual([act(0,0)]);
  expect(b.plan.fixedTurns.flatMap(t=>t.skills).filter(x=>x.mc!=null)).toEqual([{mc:2,target:0}]);
  expect(a.plan.fixedTurns.every(t=>t.anyOnly&&!t.cards)).toBe(true);
  expect(plan).toEqual(saved);
});
it('只为能跨过本轮门槛的礼装移动纯供星技能',()=>{
  const {o,plan,meta}=fixture();
  meta[1].skills[1]=[buff('gainStar','self',0,5)];
  plan.fixedTurns[1].skills=[act(1,1)];
  plan.fixedTurns[2].skills=[];
  expect(combinedRepairs(o)).toEqual([]);
  plan.critAll=46;
  const list=combinedRepairs(o);
  expect(list).toHaveLength(1);
  expect(list[0].job.req.mysticCode.id).toBe(87);
  expect(list[0].plan.fixedTurns[0].skills).toContainEqual(act(1,1));
});
it('按真实站位和失败面生成卡卡宝、卡宝卡，双宝具将阻断后续攻击的一发放到最后',()=>{
  const {o,plan,meta}=fixture();
  o.failure={...damage,failAt:1};
  meta[1].blocks=true;
  const [a,b]=combinedRepairs(o);
  expect(a.plan.fixedTurns[1].pattern).toEqual([0,0,-2]);
  expect(b.plan.fixedTurns[1].pattern).toEqual([0,-2,0]);
  expect(a.plan.fixedTurns[0].pattern).toEqual([-1,0,0]);
  plan.waves[1].np=[1,2];
  const [c]=combinedRepairs(o);
  expect(c.plan.fixedTurns[1].pattern).toEqual([0,-3,-2]);
  expect(c.plan.waves[1].np).toEqual([2,1]);
  expect(plan.waves[1].np).toEqual([1,2]);
});
it('NP、冷却和无宝具的路线不加载战斗表。未选的衣服不得进入验证',()=>{
  const {o,plan}=fixture();
  o.teamEffects=()=>{throw Error('不应该执行')};
  for(const kind of ['np','state'])expect(combinedRepairs({...o,failure:{...damage,kind}})).toEqual([]);
  plan.waves[0].np=[];
  expect(combinedRepairs(o)).toEqual([]);
});
it('当面改善后又卡在后面，可保留原礼装、供星和降防，只提前跨面增益',()=>{
  const {o,meta,plan}=fixture();
  meta[1].skills[0].push(buff('gainStar','self',0,40));
  const p=preserveLater(o.job,damage,meta);
  expect(p.fixedTurns[0].skills).toEqual([act(0,0),act(2,0,0)]);
  expect(p.fixedTurns[1].skills).toContainEqual(act(1,0));
  expect(p.fixedTurns[2].skills).toContainEqual(act(1,2));
  expect(p.fixedTurns[2].skills).toContainEqual({mc:2,target:1});
  expect(plan.fixedTurns[2].skills).toHaveLength(4);
});
it.each(['gainNp','shortenSkill'])('换装时优先保留前面已经使用的 %s，换到对应的新技能槽，保持目标并避免重复',fn=>{
  const {o,plan}=fixture();
  const k=fn+'|ptOne||[]';
  o.failure={...damage,failAt:1};
  plan.fixedTurns[0].skills.push({mc:1,target:2});
  o.codeProfiles[1].effects.push(outfit(1,k,20));
  o.codeProfiles[0].effects.push(outfit(2,k,20));
  o.outfits.push({id:3,level:10});
  const found=combinedRepairs(o);
  expect(found.at(-1).job.req.mysticCode.id).toBe(3);
  expect(found.slice(0,2).some(x=>x.job.req.mysticCode.id===951)).toBe(true);
  const moved=found.find(x=>x.job.req.mysticCode.id===87).plan.fixedTurns;
  expect(moved[0].skills.at(-1)).toEqual({mc:2,target:2});
  expect(moved.flatMap(t=>t.skills).filter(a=>a.mc===2)).toHaveLength(1);
});
it('只读取三人实际技能等级，继承首级省略值，识别对敌和对己不同的无敌效果',()=>{
  const dir=mkdtempSync(join(tmpdir(),'kitsuna-effects-'));
  try{
    const put=(file,x)=>writeFileSync(join(dir,file+'.json'),JSON.stringify(x));
    put('mysticCodes',[]);
    put('baseSkills',[{id:67,functions:[{funcId:11,svals:[{Turn:3,Value:10},{Value:30}]}]}]);
    put('baseFunctions',[{funcId:11,funcTargetType:'ptAll',buffs:[{type:'upAtk'}]},
      {funcId:12,funcTargetType:'enemyAll',buffs:[{type:'invincible'}]}]);
    put('baseTds',[{id:45,functions:[{funcId:12}]},{id:46,functions:[{funcId:12,funcTargetType:'ptAll'}]}]);
    put('servants.2',[{id:1,skills:[{id:67,num:1}],noblePhantasms:[{id:45}]},{id:2,noblePhantasms:[{id:46}]}]);
    const m=readTeamEffects(dir,combatTables(dir),[{svtId:1,skillLvs:[2]},{svtId:2},{svtId:1,skillLvs:[0]}]);
    expect(m.map(x=>x.blocks)).toEqual([true,false,true]);
    expect(m[0].skills[0][0]).toMatchObject({turn:3,value:30});
    expect(m[2].skills[0]).toEqual([]);
  }finally{rmSync(dir,{recursive:true})}
});

it('新增建议不消耗旧建议次数、不污染失败缓存。出错或未完成时仍派发旧请求且顺序不变',async()=>{
  const {o,meta}=fixture();meta[0].blocks=true;
  const run=async(teamEffects,mode)=>{
    const calls=[],extra=[];let action;
    const r=await sprint({...o,teamEffects,jobs:[o.job],diagnosis:damage,proof:verified,
      expired:()=>false,progress:p=>{action=p.action},atk:()=>0,maxSims:6000,route:{waves:[],turns:[]},
      ask:async q=>{
        if(action==='cards-before'){
          extra.push(q);
          if(mode==='throw')throw Error('本次额外请求失败');
          return {ok:true,plan:{...damage,ok:true,level:'any',proof:'cards-v2',waves:[{level:'any'}],turns:[{}]}};
        }
        calls.push(q);return {ok:true,plan:damage};
      }});
    expect(r).toBeFalsy();expect(calls.length).toBeGreaterThan(0);
    return {calls,extra};
  };
  const old=await run();
  for(const mode of ['throw','incomplete']){
    const {calls,extra}=await run(o.teamEffects,mode);
    expect(calls).toEqual(old.calls);
    expect(extra.length).toBeGreaterThan(0);
    expect(extra.length).toBeLessThanOrEqual(3);
    expect(extra.every(q=>[87,951].includes(q.mysticCode.id))).toBe(true);
  }
  expect((await run(()=>{throw Error('表不全')})).calls).toEqual(old.calls);
});
