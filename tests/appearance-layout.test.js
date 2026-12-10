import {expect,it} from 'vitest';
import {appearances} from '../src/solver/appearances.js';
import {bindCells} from '../src/solver/locks.js';
import {projectLayouts} from '../src/solver/projectLayouts.js';
import {bondNow} from '../src/solver/bondPool.js';
import {DEFAULT_SETTINGS,buildInput} from '../src/core/input.js';
import {evaluateLayout} from '../src/core/bond.js';
import {createTraining} from '../src/solver/training.js';
import {replayRequest} from '../src/solver/substitutes.js';
import {createSupportConfig} from '../src/solver/supportConfig.js';
import {refineTraining} from '../src/solver/refineTraining.js';

const group=(t,...appearances)=>({t,appearances});
const groups=[group([],{lc:0},{lc:1}),group([],{lc:4}),group([7],{lc:2},{costume:4001})];
const buff={kind:'pct',v:100,to:'pt',cond:[[7]]};
const ids=[1,2,3,4,5];
const data={
  servants:ids.map(id=>({id,cost:2,r:5,forms:[1,4].includes(id)?groups:[group([],{lc:0})]})),
  ces:[{id:41,cost:1,bond:{base:buff,mlb:buff}}],
  quests:[{id:91,bond:1000}],
};
const account={servants:Object.fromEntries(ids.map(svtId=>[svtId,{svtId,limitCount:2,lv:120,tdLv:1,
  skillLvs:[9,10,10],appendLvs:[10,10,10,10,10],atkFou:2000,hpFou:2000,cardStrengthens:[500,500,500,500,500]}])),
  ces:{41:{count:1}},classBoards:{},grands:[]};
const config={profile:()=>({limitCount:1})};
const own=(id,form=0,ce=null)=>({kind:'own',id,form,ces:[ce,null]});
const support=(ce=null)=>({kind:'support',ces:[ce]});
const key=layout=>JSON.stringify(layout.map(c=>c&&[c.kind,c.id,c.form??0,c.ces[0]??null]));

it('形态组与实际出击外观分开，己方、同名助战、后排和空位逐槽独立',()=>{
  const cells=[own(1),support(),own(2),null,own(4,2),null];
  const choices=s=>[...appearances(data,account,s,config)(cells,1)];
  expect(choices({})).toHaveLength(4);
  expect(choices({actualAppearance:true})).toEqual([]);
  expect(choices({actualAppearance:true,battleForms:{o1:0,o2:0,o4:2}})).toEqual([[0,1,0,null,2,null]]);
  const expanded=choices({costumes:[4001]});
  expect(expanded).toHaveLength(12);
  expect(new Set(expanded.map(a=>JSON.stringify(a))).size).toBe(12);
  expect(expanded).toContainEqual([0,1,0,null,4001,null]);
  expect(choices({battleForms:{o1:1,s1:0,o4:2}})).toEqual([[1,0,0,null,2,null]]);
  expect(choices({battleForms:{s1:4}})).toEqual([]);
  expect(choices({battleForms:{o4:4001}})).toEqual([]);
  expect(choices({forms:{1:2},battleForms:{o1:2,s1:0}})).toEqual([[2,0,0,null,2,null]]);
});

// Independent product over all six physical slots. Neither the optimizer nor
// the partitioner chooses rear members, occupied positions, CEs or forms here.
function brute(inp,{fixedGroup,target,front}){
  const want=new Map();
  const legal=id=>id===1?(fixedGroup?[0]:[0,2]):id===4?[0,2]:[0];
  const rear=front?[3,4,5]:[4,5];
  const cells=[own(1),own(2),front?support():own(3),null,null,front?null:support()];
  function assign(i,used){
    if(i===6){
      if(target&&!cells.some(c=>c?.id===4)) return;
      const result=evaluateLayout(inp,{cells});
      if(!result.problems.length) want.set(key(cells),result.value);
      return;
    }
    const options=i<3||(!front&&i===5)?[cells[i]]:[null,...rear.map(id=>own(id))];
    for(const c of options){
      if(!c){cells[i]=null;assign(i+1,used);continue;}
      if(c.id&&cells.slice(0,i).some(x=>x?.id===c.id)) continue;
      for(const form of c.id?legal(c.id):[0]) for(const ce of !c.id||!used?[null,41]:[null]){
        cells[i]=c.id?own(c.id,form,ce):support(ce);
        assign(i+1,used||!!(c.id&&ce));
      }
    }
    if(i<3||(!front&&i===5)) cells[i]=options[0];
  }
  assign(0,false);
  return want;
}
it.each([
  {front:false,fixedGroup:false,target:false},
  {front:true,fixedGroup:false,target:true},
  {front:false,fixedGroup:true,target:true},
])('完整后排分区逐项等于六槽穷举 %o',async opts=>{
  const {front,fixedGroup,target}=opts;
  const settings={...DEFAULT_SETTINGS,questId:91,topN:1,mode:target?'target':'team',targetId:target?4:null,
    forms:fixedGroup?{1:2}:{},allowedGroups:fixedGroup?{4:[0,2]}:{1:[0,2],4:[0,2]}};
  const {inp}=buildInput(data,settings);
  inp.expandForms=true;
  const P=front?[1,2]:[1,2,3];
  const locks=bindCells([],{supportSlot:front?3:6,ownSlots:front?{1:1,2:2}:{1:1,2:2,3:3}},
    {data,account,pool:ids,supports:data.servants,forms:settings.forms,supportSlots:1});
  const solve=(cells,p={})=>bondNow(data,{...settings,cells,rearExcluded:p.excluded,rearClosed:p.closedRear});
  const f={P,supFront:front,...solve(locks.cells(P,front))};
  const want=brute(inp,opts),got=new Map([[key(f.layout),f.score]]);
  let last=f.score;
  for await(const r of projectLayouts({f,locks,variant:{ces:['auto']},inp,solve,worth:()=>true,includeRear:true,orderRear:true})){
    if(!r) continue;
    expect(r.score).toBeLessThanOrEqual(last);
    last=r.score;
    const id=key(r.layout);
    expect(got.has(id),id).toBe(false);
    got.set(id,r.score);
  }
  expect(want.size).toBeGreaterThan(10);
  expect(got).toEqual(want);
});

it('六槽降配和独立复核保留相同的实际出击外观，拒绝过期布局',async()=>{
  const quest={id:91,phase:1,proveHands:true,battleOptions:{coverage:100}};
  const layout=[own(1,2),own(2),own(3),own(4),null,support()];
  const forms=[4001,0,0,1,null,0];
  const cfg=createSupportConfig({}, {grandQuest:false,supports:data.servants,data,supportSlots:1});
  const currentTeam=layout.map((c,i)=>{
    if(!c)return null;
    c.battleForm=forms[i];
    return {...(c.id?account.servants[c.id]:cfg.build(1,c,false)),battleForm:forms[i]};
  });
  const battleTeam=structuredClone(currentTeam);
  battleTeam[0].skillLvs[0]=10;
  const entry={layout,currentTeam,battleTeam,support:1,supFront:false,supportRole:'verifiedRear',
    supportBuild:currentTeam[5],lowestTier:'custom',verification:{kind:'byHand',strategy:{}}};
  const input={entry,quest,data,account};
  expect(replayRequest(input).team).toEqual(battleTeam);
  const trainer=createTraining({account,options:{expanded:true}});
  expect(trainer.identify(currentTeam,battleTeam)).toBe('custom');
  const seen=[];
  const result=await refineTraining({...input,engine:{request:async q=>{
    seen.push(q.team.map(s=>s?.battleForm??null));
    return {ok:true,status:'pass',proofModel:'hands-v1',replayVerified:true,strategy:{},coveragePercent:100};
  }}});
  expect(result.lowestTier).toBe('current');
  expect(seen).toEqual([forms,forms]);
  layout[3].battleForm=0;
  expect(()=>replayRequest(input)).toThrow();
});

it('联合证明能找到非默认灵衣、独立锁定同名助战并按实际外观重建六槽',async()=>{
  const {jointSearch}=await import('../src/solver/search.js');
  const owned={...account,bond:{},ces:{}};
  const locks={ownSlots:{1:1,2:2,3:3,4:4,5:5},supportSlot:6,supportIds:[1]};
  const settings={rankMode:'party',supportMode:'list',friendCEs:[],costumes:[4001],battleForms:{s1:1,o4:0}};
  const checked=[];
  const engine={workers:[{}],rearTeam:true,battleForms:true,async request(q){
    if(q.mode==='rearCatalog')return {ok:true,allRear:true};
    if(q.mode==='probe')return {ok:true,damage:1};
    if(q.mode!=='proveHands')return {ok:true,status:'notFound'};
    checked.push(q.team.map(x=>x.battleForm));
    return q.team[0].battleForm===4001?
      {ok:true,status:'pass',proofModel:'hands-v1',strategy:{branches:[]},replayVerified:true,coveragePercent:100}:
      {ok:true,status:'exhausted',proofModel:'hands-v1'};
  }};
  const result=await jointSearch({data,account:owned,settings,locks,questId:91,engine,
    mysticCodes:[{id:1,level:10}],tiers:['current'],proveHands:true,topN:1,targetRank:1,budgetMs:3000});
  expect(checked.length).toBeGreaterThan(1);
  expect(checked.every(a=>a[5]===1 && a[3]===0 && a[0]!==4)).toBe(true);
  const entry=result.tiers.current.results[0];
  expect(entry.layout.map(c=>c.battleForm)).toEqual([4001,0,0,0,0,1]);
  expect(entry.layout[0].form).toBe(2);
  expect(replayRequest({entry,data,account:owned,locks,quest:result.quest}).team).toEqual(entry.battleTeam);
});

it('后排助战的多个外观只占一个前排分组，可证明不足两名',async()=>{
  const {jointSearch}=await import('../src/solver/search.js');
  const locks={ownSlots:{1:1,2:2,3:3,4:4,5:5},supportSlot:6,supportIds:[1,2]};
  const engine={workers:[{}],rearTeam:true,battleForms:true,async request(q){
    if(q.mode==='rearCatalog')return {ok:true,allRear:true,enemyHash:'sample'};
    if(q.mode==='probe')return {ok:true,damage:1};
    if(q.mode!=='proveHands')return {ok:true,status:'notFound'};
    return {ok:true,status:'pass',proofModel:'hands-v1',strategy:{branches:[]},replayVerified:true,coveragePercent:100};
  }};
  const run=enemyHash=>jointSearch({data,account:{...account,bond:{}},settings:{enemyHash,rankMode:'party'},locks,questId:91,engine,
    mysticCodes:[{id:1,level:10}],tiers:['current'],proveHands:true,topN:2,targetRank:2,budgetMs:3000});
  const result=await run('sample'),board=result.tiers.current;
  expect(board.results).toHaveLength(1);
  expect(board.npRemainingUpper).toBeNull();
  expect(board.rankBounds[0].npProven).toBe(true);
  expect(result.stats.stopReason).toBe('npProven');
  await expect(run('different')).rejects.toThrow(/敌方版本/);
});

it('缺失或错关的进度不能启动证明，明确未满足必须传到实战和复核',async()=>{
  const {jointSearch}=await import('../src/solver/search.js');
  const locks={ownSlots:{1:1,2:2,3:3,4:4,5:5},supportSlot:6,supportIds:[1]};
  const groups=[{id:7}],seen=[],sent=[];
  const engine={workers:[{}],rearTeam:true,battleForms:true,async request(q){
    if(q.mode==='rearCatalog')return q.options?.fieldReleases?.[7]?{ok:false,error:'模拟进度冲突'}:{ok:true,allRear:true,fieldReleases:groups};
    sent.push(q.options.fieldReleases);
    if(q.mode==='probe')return {ok:true,damage:1};
    if(q.mode!=='proveHands')return {ok:true,status:'notFound'};
    return {ok:true,status:'pass',proofModel:'hands-v1',strategy:{branches:[]},replayVerified:true,coveragePercent:100};
  }};
  const owned={...account,bond:{}};
  const run=fieldReleases=>jointSearch({data,account:owned,settings:{rankMode:'six'},locks,questId:91,engine,
    battleOptions:{fieldReleases},onFields:g=>seen.push(g),
    mysticCodes:[{id:1,level:10}],tiers:['current'],proveHands:true,topN:1,targetRank:1,budgetMs:3000});
  await expect(run({})).rejects.toThrow(/场地进度/);
  await expect(run({7:false,8:true})).rejects.toThrow(/场地进度/);
  await expect(run({7:true})).rejects.toThrow(/模拟进度冲突/);
  expect(seen).toEqual([groups,groups,groups]);
  expect(sent).toEqual([]);
  const result=await run({7:false});
  expect(sent.length).toBeGreaterThan(0);
  for(const flags of sent)expect(flags).toEqual({7:false});
  const entry=result.tiers.current.results[0];
  expect(replayRequest({entry,data,account:owned,locks,quest:result.quest}).options.fieldReleases).toEqual({7:false});
});
