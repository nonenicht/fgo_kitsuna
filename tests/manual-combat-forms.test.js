import { afterAll, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { manualBattle, manualRoute } from '../src/solver/manualBattle.js';
import { practicalSetup } from '../src/solver/practicalRun.js';
import { initialDraft, manualFeedback } from '../src/ui/manual-battle.jsx';
import { pickManualCard } from '../src/ui/manual-wave.jsx';

const dataDir=mkdtempSync(join(tmpdir(),'kitsuna-manual-'));
afterAll(()=>{
  for(const f of readdirSync(dataDir))unlinkSync(join(dataDir,f));
  rmdirSync(dataDir);
});
function save(name,v){writeFileSync(join(dataDir,name+'.json'),JSON.stringify(v));}
save('constData',{svtLimitHides:{1:[{limits:[0,1,2],activeSkills:{1:[7]}}]}});
for(const file of ['mysticCodes','baseSkills','baseFunctions'])save(file,[]);
const people=[1,2,3,4,5,6];
const svt=svtId=>({svtId,limitCount:4,lv:90,tdLv:1,skillLvs:[10,10,10],appendLvs:[0,0,0,0,0],atkFou:1000,hpFou:1000,
  cardStrengthens:[0,0,0,0,0],commandCodes:[null,null,null,null,null]});
const account={kind:'kitsuna-account',region:'JP',bond:{},classBoards:{},grands:[],mysticCodes:{},ces:{},
  servants:Object.fromEntries(people.map(id=>[id,svt(id)]))};
const group=(...x)=>({t:[],appearances:x.map(lc=>lc<=4?{lc}:{costume:lc})});
const data={servants:people.map(id=>({id,cost:2,r:5,traits:[],forms:id===1?[group(0,1,2),group(3,4),group(650)]:[group(0,1,2,3,4)]})),
  quests:[{id:91,bond:1000,w:8}],wars:{8:{ev:42}},ces:[],mysticCodes:{},
  eventBond:{42:{1:{self:500,party:0,limits:[0,1,2]}}}};
save('servants.1',data.servants.map(({id})=>({id,profile:{costume:id===1?{650:{id:11,battleCharaId:650,shortName:'夏'}}:{}}})));
const ids=[1,2,3];
const skill={svt:0,skill:1,target:0,choice:0,tdChoice:3};
const steps=ids.map((id,i)=>({target:0,skillTarget:0,pattern:[-id,0,0],skills:i?[]:[skill]}));
const party=ids.map(id=>({id,support:false}));
const ask=vi.fn(async()=>({ok:true,plan:{...manualRoute(steps),proof:'cards-v2',ok:true,level:'any'}}));
const input=(extra={},members=party)=>{
  const s={questCandidates:{91:{mode:'custom',ids}},borrowRosters:{ordinary:{base:'custom',ids:[],row:'back'}},...extra};
  return {dataDir,data,account,quest:{id:91,phase:1},s,bondSettings:s,waves:3,ask,draft:{party:members,steps}};
};
const first=(battleForm,extra={})=>[{...party[0],battleForm,...extra},...party.slice(1)];
const borrowRosters={ordinary:{base:'custom',ids:[1],row:'front'}};

it('技能选项从零开始，宝具颜色从一开始，两种选项均可省略',()=>{
  expect(manualRoute(steps).turns[0].skills[0]).toEqual(skill);
  const make=patch=>manualRoute([{...steps[0],skills:[{...skill,...patch}]}]);
  expect(()=>make({choice:-1})).toThrow(/技能选项/);
  expect(()=>make({tdChoice:0})).toThrow(/宝具颜色/);
  expect(()=>make({tdChoice:4})).toThrow(/宝具颜色/);
  expect(make({choice:null,tdChoice:null}).turns[0].skills[0]).toEqual({svt:0,skill:1,target:0});
});

it('同组手填非代表再临，实际核验、羁绊、重放及技能选项保持一致',async()=>{
  const normal=await manualBattle(input());
  expect(normal.win.layout[0]).toMatchObject({form:1,battleForm:4});
  ask.mockClear();
  const high=await manualBattle(input({},first(0)));
  expect(ask.mock.calls[0][0].plan.fixedTurns[0].skills[0]).toEqual(skill);
  expect(ask.mock.calls[0][0].team[0].battleForm).toBe(0);
  expect(high.win.team[0].battleForm).toBe(0);
  expect(high.win.layout[0]).toMatchObject({form:0,battleForm:0});
  expect(high.win.score).toBeGreaterThan(normal.win.score);
  expect(high.win.fixedPlan.fixedTurns[0].skills[0]).toEqual(skill);
  expect(high.win.hintPlan[0].skills[0]).toEqual(skill);
  expect((await manualBattle(input({forms:{1:0}}))).win.layout[0]).toMatchObject({form:0,battleForm:2});
  expect((await manualBattle(input({costumes:[650]},first(650)))).win.layout[0]).toMatchObject({form:2,battleForm:650});
});

it('助战不继承己方羁绊形态，可手填独立外观且不污染主搜索名单',async()=>{
  const opts=input({borrowRosters,forms:{1:1},costumes:[650]},first(1,{support:true}));
  const result=await manualBattle(opts);
  expect(result.win.layout[0]).toMatchObject({kind:'support',battleForm:1});
  expect(result.win.team[0]).toMatchObject({support:true,battleForm:1});
  const {shapes}=practicalSetup(opts);
  const before=shapes.tokens.slice();
  const [tokens]=shapes.combinations(ids,opts.draft.party);
  expect(shapes.choice(tokens)[0].support).toBe(1);
  expect(shapes.tokens).toEqual(before);
  expect(shapes.combinations(ids,first(1))).toEqual([]);
  expect(shapes.combinations(ids,first(999,{support:true}))).toEqual([]);
});

it.each([
  [{},650], [{},999], [{forms:{1:1}},1], [{actualAppearance:true},0], [{battleForms:{o1:4}},2],
])('手填与锁定或已开放外观冲突时不换成其他版本 %o',async(settings,look)=>{
  ask.mockClear();
  await expect(manualBattle(input(settings,first(look)))).rejects.toThrow(/外观/);
  expect(ask).not.toHaveBeenCalled();
});

it('独立试算只使用实际选中的再临，不会因为核验通过就把范围外成员送进榜单',async()=>{
  ask.mockClear();
  const out=await manualBattle(input({questCandidates:{91:{mode:'custom',ids:[2,3,4]}}},first(1).map(m=>({...m,ce:null}))));
  expect(out).toMatchObject({ok:true,simulation:true});
  expect(out.win).toBeUndefined();
  expect(ask.mock.calls[0][0].team[0].battleForm).toBe(1);
});

it('按出牌位置编辑卡宝卡和双宝具，指定卡色不可越界或与普通卡位数不符',()=>{
  let w={...steps[0],pattern:[0,0,0]};
  const pick=(i,v)=>{w={...w,...pickManualCard(w,i,v)}};
  pick(0,2);
  expect(w.lockedColors).toEqual([2,0,0]);
  expect(()=>manualRoute([w])).toThrow(/指定/);
  pick(1,-2);pick(2,1);
  expect(w.pattern).toEqual([0,-2,0]);
  expect(w.pinLockedColors).toBe(true);
  expect(manualRoute([w]).turns[0].lockedColors).toEqual([2,1]);
  for(const extra of [{lockedColors:[2]},{lockedColors:[0,1]},{lockedColors:[2,4]},{autoLocked:true}])
    expect(()=>manualRoute([{...w,...extra}])).toThrow();
  pick(0,-1);
  expect(w.lockedColors).toEqual([1]);
  pick(0,3);
  expect(w.lockedColors).toEqual([3,1]);
  pick(2,0);
  expect(w.lockedColors).toBeUndefined();
  expect(w.pattern).toEqual([0,-2,0]);
});

const lockedStep={...steps[1],pattern:[0,-2,0],lockedColors:[2,1]};
function withLock(edit,patch=(w)=>w){
  const o=input();
  o.draft={...o.draft,steps:[steps[0],edit,steps[2]]};
  o.ask=vi.fn(async()=>{
    const proof={...manualRoute([steps[0],lockedStep,steps[2]]),proof:'cards-v2',level:'pick',ok:true,fixedWeakHand:true};
    proof.turns[1].attack.cards[0].critical=true;
    const wave=proof.waves[1];
    Object.assign(wave,{level:'pick',lockedIncome:true,lockedColors:[2,1],choices:[['0/2','0/1']]});
    patch(wave,proof);
    return {ok:true,plan:proof};
  });
  return o;
}
it('指定卡色和自动选色均核验强制手牌，固定标志按本面保存，其余面仍只认任意卡',async()=>{
  for(const edit of [lockedStep,{...lockedStep,pinLockedColors:false},{...lockedStep,lockedColors:undefined,autoLocked:true}]){
    const o=withLock(edit);
    const {win}=await manualBattle(o);
    const sent=o.ask.mock.calls[0][0].plan;
    expect(sent.fixedTurns.map(t=>t.anyOnly)).toEqual([true,false,true]);
    expect(sent.fixedTurns[1].lockedColors).toEqual(edit.lockedColors);
    const turns=win.fixedPlan.fixedTurns;
    expect(turns[1].lockedColors).toEqual([2,1]);
    expect(!!turns[1].pinLockedColors).toBe(edit===lockedStep);
    expect(turns[0].anyOnly&&turns[2].anyOnly).toBe(true);
    const entry={bond:12345,verification:{fixedPlan:win.fixedPlan}};
    const imported=initialDraft(entry,3).steps[1];
    expect(imported.lockedColors).toEqual([2,1]);
    expect(imported.pinLockedColors).toBe(edit===lockedStep);
    expect(imported.pattern).toEqual([0,-2,0]);
    expect(manualFeedback({result:{ok:true,entry}}).detail).toContain('第 2 面锁卡 B（暴击） → 宝具 → A');
  }
});
it('自然发牌挑色、缺手牌证明、色序不符、宝具移位、试算中断均不得入榜',async()=>{
  for(const alter of [w=>delete w.lockedIncome, w=>w.level='any', w=>w.pattern=[-2,0,0],
    w=>w.lockedColors=[1,2],(w,p)=>p.turns[1].lockedColors=[1,2],(w,p)=>p.budget=true]){
    const result=await manualBattle(withLock(lockedStep,alter));
    expect(result.ok).toBe(false);
    expect(result.win).toBeUndefined();
    if(!result.incomplete)expect(result.failedWave).toBe(2);
  }
  expect((await manualBattle(withLock(steps[1]))).ok).toBe(false);
  const noLock=withLock({...steps[1],autoLocked:true},w=>delete w.lockedIncome);
  expect((await manualBattle(noLock)).reason).toContain('未确认强制出卡');
});
it('备选榜导入保留锁卡色序，独立试算返回实际自动选色',async()=>{
  const route=manualRoute([steps[0],lockedStep,steps[2]]);
  expect(initialDraft({route},3).steps[1].lockedColors).toEqual([2,1]);
  const o=withLock({...lockedStep,lockedColors:undefined,autoLocked:true});
  o.s.questCandidates[91].ids=[2,3,4];
  o.draft.party=first(1).map(m=>({...m,ce:null}));
  const result=await manualBattle(o);
  expect(result).toMatchObject({ok:true,simulation:true});
  expect(manualFeedback({result}).detail).toContain('第 2 面锁卡 B（暴击） → 宝具 → A');
});
