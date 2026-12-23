import { afterAll, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {signature} from '../src/solver/cePlacement.js';
import { manualBattle, manualRoute } from '../src/solver/manualBattle.js';
import { practicalEntry } from '../src/solver/practicalEntries.js';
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
save('servants.1',data.servants.map(({id})=>({id,...(id===2&&{skills:[0,1,3].map((condLimitCount,i)=>({num:i+1,id:51+i,condLimitCount}))}),profile:{costume:id===1?{650:{id:11,battleCharaId:650,shortName:'夏'}}:{}}})));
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

it('培养上限包括账号原值和中间宝具等级，已锁的技能不填数字也不能使用',async()=>{
  const hero={...svt(2),lv:60,tdLv:1,limitCount:2,skillLvs:[1,1,1],atkFou:0};
  const team=party.map(m=>m.id===2?{...m,lv:60,tdLv:1,skillLvs:[1,1,null],limitCount:2,atkFou:0}:m);
  const o=input({training:{bench:{tdLv:5}}},team);
  o.account={...account,servants:{...account.servants,2:hero}};
  const old=structuredClone(o.account);
  for(const level of [1,3,5]){
    team[1].tdLv=level;
    const r=await manualBattle(o);
    expect(r).toMatchObject({ok:true,allowMainBest:true});
    expect(r.win.team[1]).toMatchObject({tdLv:level,limitCount:2,skillLvs:[1,1,0],atkFou:0});
  }
  const tried=steps.map((t,i)=>i===1?{...t,skills:[{svt:1,skill:2,target:1}]}:t);
  ask.mockClear();
  const bad=await manualBattle({...o,draft:{party:team,steps:tried}});
  expect(bad).toMatchObject({ok:false,failedWave:2});
  expect(bad.reason).toMatch(/前排 2.*技能 3 未解锁.*再临 3.*当前 2/);
  expect(ask).not.toHaveBeenCalled();
  team[1]={...team[1],limitCount:3,skillLvs:[1,1,4]};
  const raised=await manualBattle({...o,draft:{party:team,steps:tried}});
  expect(raised.win.team[1].skillLvs[2]).toBe(4);
  expect(raised.review.join(' ')).toContain('养成再临');
  expect(o.account).toEqual(old);
});

it('多张同名锁定礼装按己方库存计数，助战不占用。超出的格子单独提示',async()=>{
  const ce={id:700,lv:20,limitBreak:false};
  const pin=(kind,id)=>({kind,id,ces:[700,null],ceStats:[{lv:20,limitCount:0},null]});
  const cells=[...ids.map(id=>pin('own',id)),pin('ownAny'),pin('ownAny'),null];
  const cfg={cells,supportLock:{...pin('support'),row:'back'}};
  const o={...input(cfg,party.map(m=>({...m,ce}))),data:{...data,ces:[{id:700,cost:2,r:5}]}};
  const check=count=>manualBattle({...o,account:{...account,ces:{700:{count,lv:1,limitCount:0}}}});
  expect((await check(5)).allowMainBest).toBe(true);
  const r=await check(4);
  expect(r).toMatchObject({ok:true,allowMainBest:false});
  expect(r.review).toHaveLength(1);
  expect(r.review[0]).toMatch(/后排 2.*700.*超出库存/);
});

it('手填练度低于账号时显示差异，避免把降级写成需要培养',async()=>{
  const o=input({},first(1,{lv:80,skillLvs:[8,10,9],atkFou:0}));
  const r=await manualBattle(o);
  expect(r.review.join(' ')).toMatch(/等级填了 80.*账号现有 90/);
  const entry=practicalEntry({...o,win:r.win});
  expect(entry.training.flatMap(t=>t.changes).join(' ')).not.toMatch(/90→80|10→8|10→9|1000→0/);
  expect(entry.battleTeam[0]).toMatchObject({lv:80,skillLvs:[8,10,9],atkFou:0});
  expect(entry.currentTeam[0].lv).toBe(90);
});

it('三名己方锁定时允许前后排、三种让位和同名助战。调整手填顺序不丢失原礼装',async()=>{
  const cells=ids.map(id=>({kind:'own',id,ces:[700+id,null],ceStats:[{lv:10,limitCount:0},null]})).concat([null,null,null]);
  const supportLock={kind:'support',row:'',ces:[704,null],ceStats:[{lv:20,limitCount:0},null]};
  const config={cells,supportLock,borrowRosters:{ordinary:{base:'all',row:''}}};
  const eq=n=>({id:n,lv:n===704?20:10,limitBreak:false});
  const extra={...data,ces:[701,702,703,704].map(id=>({id,cost:2,r:5}))};
  const owns={...account,ces:Object.fromEntries(extra.ces.slice(0,3).map(x=>[x.id,{lv:10,limitCount:0,count:1}]))};
  const before=structuredClone(config);
  for(const permutation of [[1,2,3],[-4,2,3],[1,-4,3],[1,2,-4],[-4,1,3],[-2,2,3]]) {
    const actors=permutation.map(x=>({id:Math.abs(x),support:x<0,ce:eq(x<0?704:x+700)}));
    const r=await manualBattle({...input(config,actors),data:extra,account:owns});
    expect(r.allowMainBest,r.review?.join(' ')).toBe(true);
    expect(r.win.layout.filter(c=>c?.kind==='support')).toHaveLength(1);
    for (const id of ids) expect(r.win.layout.find(c=>c?.kind==='own'&&c.id===id)?.ces[0]).toBe(id+700);
    expect(r.win.team.map(m=>m.svtId)).toEqual(permutation.map(Math.abs));
  }
  expect(config).toEqual(before);
});

it('指定助战只在后排与手选前排助战不一致时要确认。关卡禁同名和 Cost 则不能覆盖',async()=>{
  const borrowed=first(1,{id:2,support:true});
  const o=input({borrowRosters:{ordinary:{base:'all',row:'back'}}},borrowed);
  const r=await manualBattle(o);
  expect(r).toMatchObject({ok:true,allowMainBest:false});
  expect(r.review.join(' ')).toContain('本轮只允许助战在后排');
  await expect(manualBattle({...o,restr:{uniqueSvtOnly:true}})).rejects.toThrow(/禁止重复/);
  await expect(manualBattle({...o,restr:{supportRow:'back'}})).rejects.toThrow(/关卡要求助战/);
  const expensive=await manualBattle(input({costLimit:1},party.map(m=>({...m,ce:null}))));
  expect(expensive).toMatchObject({ok:true,simulation:true});
  expect(expensive.reason).toContain('Cost');
  expect(expensive.win).toBeUndefined();
});

it('超出库存、换走指定礼装、使用非候选和未持有从者，只影响这条记录',async()=>{
  const ce={id:700,lv:30,limitBreak:true},d={...data,ces:[{id:700,r:5,cost:2},{id:701,r:5,cost:2}]};
  const o=input({cells:[{kind:'own',id:1,ces:[701,null],ceStats:[{lv:30,limitCount:4},null]},null,null,null,null,null],
    questCandidates:{91:{mode:'custom',ids:[1,3]}}},party.map(m=>({...m,ce})));
  const a={...account,ces:{700:{count:1,copies:[{lv:30,limitCount:4}]},701:{count:1,lv:30,limitCount:4}},servants:{...account.servants}};
  delete a.servants[2];
  const snapshot=JSON.stringify([a,o.s]);
  const r=await manualBattle({...o,account:a,data:d});
  expect(r).toMatchObject({ok:true,allowMainBest:false});
  expect(r.win.layout.slice(0,3).map(c=>c.ces[0])).toEqual([700,700,700]);
  const notes=r.review.join(' ');
  expect(notes).toMatch(/原锁定.*701.*本次.*700/);
  expect(notes).toContain('不在本轮参战候选');
  expect(notes).toContain('账号未持有');
  expect(r.review.filter(x=>x.includes('其他位置占用'))).toHaveLength(2);
  expect(JSON.stringify([a,o.s])).toBe(snapshot);
});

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
  [{},650], [{},999],
])('未开放或不存在的外观不换成其他版本 %o',async(settings,look)=>{
  ask.mockClear();
  await expect(manualBattle(input(settings,first(look)))).rejects.toThrow(/外观/);
  expect(ask).not.toHaveBeenCalled();
});

it.each([
  [{forms:{1:1}},1], [{actualAppearance:true},0], [{battleForms:{o1:4}},2],
])('有效外观只与本轮设置冲突时保留手填值，须确认才可入榜 %o',async(settings,look)=>{
  const o=input(settings,first(look)),original=JSON.stringify(o.s);
  const result=await manualBattle(o);
  expect(result).toMatchObject({ok:true,allowMainBest:false});
  expect(result.review.join(' ')).toContain('开战形态');
  expect(result.win.team[0].battleForm).toBe(look);
  expect(result.win.layout[0].battleForm).toBe(look);
  expect(JSON.stringify(o.s)).toBe(original);
});

it('手动核验只用实际选中的再临，范围外成员需要确认',async()=>{
  ask.mockClear();
  const out=await manualBattle(input({questCandidates:{91:{mode:'custom',ids:[2,3,4]}}},first(1).map(m=>({...m,ce:null}))));
  expect(out).toMatchObject({ok:true,allowMainBest:false});
  expect(out.win.manualExceptions).toEqual(out.review);
  expect(out.review.join(' ')).toContain('不在本轮参战候选');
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
it('卡宝卡看五张再选，只接受目标和顺序相同、覆盖每一手的自然牌规则',async()=>{
  const {lockedColors,...plain}=lockedStep;
  const o=input();
  o.draft.steps=[steps[0],plain,steps[2]];
  const route={...manualRoute(o.draft.steps),proof:'cards-v2',level:'pick',ok:true};
  const wave=route.waves[1];
  wave.level='pick';
  wave.pickRule={at:0,except:['0/3','0/1'],also:[['0/1','0/3']]};
  o.ask=vi.fn(async()=>({ok:true,plan:route}));
  const {win}=await manualBattle(o);
  expect(o.ask.mock.calls[0][0].plan.fixedTurns.map(t=>t.anyOnly)).toEqual([true,false,true]);
  const entry=practicalEntry({win,data,account,quest:o.quest});
  expect(entry.verification.strategy.program['2:0'].pickRule.at).toBe(0);
  expect(entry.verification.strategy.program['2:0'].cards[0].svt).toBeUndefined();
  expect(initialDraft(entry,3).steps[1].selectPair).toBe(true);
  const shown=manualFeedback({result:{ok:true,entry}}).detail;
  expect(shown).toContain('第 2 面看牌选择');
  expect(shown).toContain('前排 1 号的蓝卡 → 前排 1 号的绿卡');
  o.draft.steps[1]={...plain,selectPair:false};
  expect((await manualBattle(o)).ok).toBe(false);
  o.draft.steps[1]=plain;
  route.turns[1].attack.target=1;
  expect((await manualBattle(o)).ok).toBe(false);
  route.turns[1].attack.target=0;
  wave.lockedIncome=true;
  expect((await manualBattle(o)).ok).toBe(false);
  delete wave.lockedIncome;
  delete wave.pickRule;
  expect((await manualBattle(o)).ok).toBe(false);
});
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
  expect(result).toMatchObject({ok:true,allowMainBest:false});
  expect(result.review.join(' ')).toContain('参战候选');
  expect(manualFeedback({result}).detail).toContain('第 2 面锁卡 B（暴击） → 宝具 → A');
});

it('从备选导入实装顺序并应用六格换位。宝具、发技能的人和目标一起映射',()=>{
  const ce=id=>({id,lv:id+10,limitBreak:id%2===0});
  const placement=[2,1,3,4,5,6].map((id,i)=>({id,kind:i===1?'support':'own',free:i!==1,ce:ce(id)}));
  const change={key:signature(placement),order:[3,1,2,0,4,5]};
  const route=manualRoute([{...steps[0],pattern:[0,-1,0],skills:[{svt:0,skill:0,target:1},{mc:1,target:0}]}]);
  const source={ids:[1,2,3],opening:[2,4,3],position:'front',support:1,placement,route,placementChange:change};
  const d=initialDraft(source,1);
  expect(d.party.map(x=>[x.id,x.support,x.battleForm,x.ce])).toEqual([[2,false,4,ce(4)],[1,true,2,ce(1)],[3,false,3,ce(3)]]);
  expect(d.steps[0].pattern).toEqual([0,-2,0]);
  expect(d.steps[0].skills).toEqual([{svt:1,skill:0,target:0},{mc:1,target:1}]);
  expect(d.placed).toBe(true);
  expect(initialDraft({...source,placementChange:null},1).party[0].ce).toEqual(ce(2));
  expect(placement[0].ce).toEqual(ce(2));
});
it('部分指定未持有的图鉴礼装，按实装计分并指出库存和候选差异，等待确认',async()=>{
  const ce={id:734,lv:30,limitBreak:true},o=input({},first(0,{ce}));
  const ask=vi.fn(async()=>({ok:true,plan:{...manualRoute(steps),proof:'cards-v2',ok:true,level:'any'}}));
  const r=await manualBattle({...o,data:{...o.data,ces:[{id:734,cost:5}]},ask});
  expect(r).toMatchObject({ok:true,allowMainBest:false});
  expect(r.review.join(' ')).toMatch(/734.*账号未持有/);
  expect(r.review.join(' ')).toContain('自动选择的礼装');
  expect(r.win.layout[0].ces[0]).toBe(734);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(ask.mock.calls[0][0].team[0].ce).toEqual(ce);
});
it('同编成只改第 3 面也要实打新操作，更改出击形态不能借用前一份分数',async()=>{
  const manualCache={},good=async q=>({ok:true,plan:{...manualRoute(steps),proof:'cards-v2',ok:true,level:'any'}});
  const ask=vi.fn(q=>q.plan.fixedTurns[2].target===2?
    {ok:true,plan:{ok:false,fixedWeakHand:true,reason:'第三面失败',failAt:2,waves:[{},{},{}]}}:good(q));
  const o={...input({},party.map(m=>({...m,ce:null}))),manualCache,ask};
  const firstResult=await manualBattle(o);
  const layout=manualCache.layout;
  expect(firstResult.win).toBeTruthy();
  const other=structuredClone(o.draft);other.steps[2].target=2;
  expect(await manualBattle({...o,draft:other})).toMatchObject({ok:false,failedWave:3});
  expect(manualCache.layout).toBe(layout);
  expect(ask).toHaveBeenCalledTimes(2);
  expect(ask.mock.calls[1][0].plan).toMatchObject({repairMulti:false,flexTarget:false,manualDetails:true});
  const next=structuredClone(o.draft);next.party[0].battleForm=1;
  const changed=await manualBattle({...o,draft:next});
  expect(changed.win.score).toBeGreaterThan(firstResult.win.score);
  expect(manualCache.layout).not.toBe(layout);
  const st=manualCache.st;
  await manualBattle({...o,quest:{...o.quest,enemyHash:'other'}});
  expect(manualCache.st).not.toBe(st);
});
