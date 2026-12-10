import { describe,it,expect } from 'vitest';
import { DEFAULT_BATTLE_OPTIONS, normalizeBattleOptions,describeExtra,meetsCoverage,parseRandom,checkEngineOptions,applyBattleBoards,validateBonusIds } from '../src/solver/battleOptions.js';
import { skillLabel, cardLabel, coverageLabel, followingStep, matchHand, packUpdates, unpackUpdates } from '../src/ui/hand-strategy.js';
import { replayRequest, checkReplay } from '../src/solver/substitutes.js';

describe('发牌设置、重放和策略传输',()=>{
  it('整场 95 或 100，乱数按千分比精确输入，集星门槛不高于全体门槛',()=>{
    expect(normalizeBattleOptions()).toEqual({random:900,probability:100,critAll:42,critFocus:25,coverage:100,fullBoards:true,manualEvent:false,extraBuffs:{},eventBonus:{}});
    expect(normalizeBattleOptions({fieldReleases:{7:false}}).fieldReleases).toEqual({7:false});
    expect(()=>normalizeBattleOptions({fieldReleases:{7:'false'}})).toThrow();
    expect(parseRandom('1.001')).toBe(1001);
    expect(parseRandom(930)).toBe(930);
    expect(normalizeBattleOptions({random:1100,coverage:95,critAll:0,critFocus:0}).coverage).toBe(95);
    expect(normalizeBattleOptions({probability:60}).probability).toBe(60);
    for(const o of [{probability:101},{probability:0.5},{random:899},{coverage:99},{coverage:0},{critFocus:45},{critAll:50.1},{rand:950}])
      expect(()=>normalizeBattleOptions(o)).toThrow();
    expect(()=>parseRandom('0.9001')).toThrow();
    expect(()=>checkEngineOptions([{proveHands:1}],true,DEFAULT_BATTLE_OPTIONS)).toThrow();
    expect(()=>checkEngineOptions([{}],true,DEFAULT_BATTLE_OPTIONS)).toThrow();
    expect(()=>checkEngineOptions([{}],false,{...DEFAULT_BATTLE_OPTIONS,random:999})).toThrow();
    expect(()=>checkEngineOptions([{proveHands:1,extraBuffs:1}],true,DEFAULT_BATTLE_OPTIONS)).not.toThrow();
  });
  it('满盘不污染原账号，活动加成按从者 ID 校验，保留一位小数',()=>{
    const x=normalizeBattleOptions({manualEvent:true,eventBonus:{1:0,2:33.3}});
    expect(x.eventBonus).toEqual({2:33.3});
    expect(()=>validateBonusIds(x,{servants:[{id:1}]})).toThrow();
    for(const eventBonus of [{1:-1},{1:1.23},{1:1001},{bad:50},[10],{1:'10'}])
      expect(()=>normalizeBattleOptions({manualEvent:true,eventBonus})).toThrow();
    const sv={grand:true,classBoard:[],grandBoard:[],grandStats:{}};
    expect(applyBattleBoards(sv,true,x)).toEqual({grand:true,classBoard:'full',grandBoard:'full',grandStats:'max'});
    expect(applyBattleBoards(sv,false,x)).toEqual({grand:true,classBoard:'full'});
    expect(applyBattleBoards(sv,true,{})).toBe(sv);
    expect(sv.classBoard).toEqual([]);
  });
  it('默认保留自动活动效果，额外加成逐人逐项校验，拒绝旧引擎静默忽略',()=>{
    const row={atk:10,card:20,buster:30,arts:40,quick:50,power:60,np:70,crit:80,npSpecial:90.1};
    const x=normalizeBattleOptions({extraBuffs:{1:row,2:{atk:0,power:null,np:''}}});
    expect(x.extraBuffs).toEqual({1:row});
    expect(x.manualEvent).toBe(false);
    expect(describeExtra(x.extraBuffs[1])).toContain('宝具特攻倍率 +90.1 个百分点');
    expect(()=>validateBonusIds(x,{servants:[{id:2}]})).toThrow();
    for(const extraBuffs of [{1:{wrong:10}},{1:{atk:1.25}},{1:{np:-1}},{1:{crit:1001}},{abc:{atk:5}},{1:[]},{1:{atk:'5'}}])
      expect(()=>normalizeBattleOptions({extraBuffs})).toThrow();
    expect(()=>normalizeBattleOptions({...x,manualEvent:true})).toThrow();
    expect(()=>normalizeBattleOptions({eventBonus:{1:1}})).toThrow();
    expect(()=>checkEngineOptions([{manualEvent:1,proveHands:1}],true,x)).toThrow();
    expect(()=>checkEngineOptions([{manualEvent:1,proveHands:1}],true,normalizeBattleOptions({manualEvent:true}))).not.toThrow();
  });
  it('手牌可共享洗牌子树，也可按变色后的实际卡色展示',()=>{
    const next={wave:2},root={nodes:{x:next},cardTypes:[1]};
    expect(followingStep(root,{redrawId:'x'})).toEqual({redraw:true,next,referenced:true});
    expect(followingStep(root,{nextId:'x'}).redraw).toBe(false);
    expect(followingStep(root,{redraw:next}).next).toBe(next);
    expect(cardLabel(root,0,2)).toContain('红');
  });
  it('临近 100% 时用精确分数判定和展示，不受舍入影响',()=>{
    const r={coveragePercent:100,coverageFraction:['9999999999999999999','10000000000000000000']};
    expect(meetsCoverage(r,100)).toBe(false);
    expect(meetsCoverage(r,95)).toBe(true);
    expect(coverageLabel({...r,strategy:{zeroCardIncome:true},coverageFraction:['1','1']})).toBe('零回收模型内 100%');
    expect(coverageLabel(r)).toContain('99.9999%');
    expect(meetsCoverage({...r,coverageFraction:['0','0']},95)).toBe(false);
    expect(meetsCoverage({...r,coverageFraction:['19','20'],coveragePercent:95},95)).toBe(true);
    expect(coverageLabel({...r,coverageFraction:['1','1']})).toBe('100%');
  });
  const strategy={cardClasses:[[0,1,2],[3],[4],[5],[6],[7]],cardTypes:[1,1,1,3,2],cardCodes:[null,42],
    branches:[{hand:[0,1,3,4,5],ways:3,nextId:'a'}],nodes:{a:{wave:2}}};
  it('按等价类和张数查询并还原实际卡号，保留不可交换的牌',()=>{
    const m=matchHand(strategy,strategy,[2,1,4,5,3]);
    expect(m.branch.nextId).toBe('a');
    expect([m.cardId(0),m.cardId(1)]).toEqual([1,2]);
    expect(cardLabel(strategy,1)).toContain('纹章42');
    expect(matchHand(strategy,strategy,[2,1,0,4,5])).toBeNull();
    expect(matchHand(strategy,strategy,[1,1,3,4,5])).toBeNull();
  });
  it('实时消息只传新策略，页面还原后仍可独立保存',()=>{
    const pack=packUpdates(),unpack=unpackUpdates();
    const e={verification:{kind:'byHand',strategy}};
    const board={tiers:{current:{results:[e,e]}}};
    const r={...board,preferred:{supportFront:board},verifiedArchive:[e]};
    const a=pack(r),b=pack(r);
    expect(Object.keys(a.strategies)).toHaveLength(1);
    expect(b.strategies).toEqual({});
    for(const m of [a,b])expect(unpack(JSON.parse(JSON.stringify(m)))).toEqual(r);
    expect(e.verification.strategy).toBe(strategy);
    pack({tiers:{current:{results:[]}}});
    expect(Object.keys(pack(r).strategies)).toHaveLength(1);
  });
  it('同一策略刷新、离榜和归档后保留审核和降配，不串到新策略',async()=>{
    const {setRefineState,refineOf,pin,pinned}=await import('../src/ui/refine-store.js');
    const send=packUpdates(),receive=unpackUpdates(),account={};
    const e={archiveId:'a',verification:{kind:'byHand',strategy}};
    const frame=(results,verifiedArchive=[])=>receive(JSON.parse(JSON.stringify(send({tiers:{current:{results}},verifiedArchive}))));
    const first=frame([e]).tiers.current.results[0];
    pin(account,first);setRefineState(first,{busy:true});
    const second=frame([e]).tiers.current.results[0];
    first.verification.playbook={rounds:2};
    expect(second.verification.playbook.rounds).toBe(2);
    expect(refineOf(second).busy).toBe(true);
    frame([]);
    const archive=frame([], [e]).verifiedArchive[0];
    expect(archive.verification.playbook.rounds).toBe(2);
    expect(refineOf(archive).busy).toBe(true);
    expect(pinned(account)).toEqual([first]);
    const other=frame([{...e,archiveId:'b'}]).tiers.current.results[0];
    expect(refineOf(other)).toBeNull();expect(other.verification.playbook).toBeUndefined();
  });
  it('核对整场策略、覆盖要求和重放标记，拒绝低于门槛或不同操作的结果',()=>{
    const account={servants:{1:{},2:{},3:{}},grands:[],classBoards:{}};
    const data={servants:[1,2,3].map(id=>({id})),quests:[{id:1}]};
    const entry={layout:[1,2,3].map(id=>({id,kind:'own',ces:[]})),lowestTier:'current',supFront:false,
      verification:{kind:'byHand',strategy,plan:[]}};
    const req=replayRequest({account,data,entry,quest:{id:1,phase:1,proveHands:true,battleOptions:{random:930,coverage:95}}});
    expect(req).toMatchObject({mode:'replayHands',strategy,options:{hands:true,random:930,coverage:95}});
    const options=normalizeBattleOptions({extraBuffs:{2:{npSpecial:50,crit:30.2}}});
    const replay=battleOptions=>replayRequest({account,data,entry,quest:{id:1,phase:1,proveHands:true,battleOptions}});
    expect(replay(options).options).toEqual({...options,hands:true});
    expect(replay({manualEvent:true,eventBonus:{2:50}}).options).toMatchObject({manualEvent:true,eventBonus:{2:50},extraBuffs:{}});
    const pass={ok:true,status:'pass',kind:'byHand',proofModel:'hands-v1',strategy,coveragePercent:95,replayVerified:true};
    expect(checkReplay(req,pass).replayOK).toBe(true);
    for(const delta of [{replayVerified:false},{coveragePercent:94.9999},{status:'unknown'},{strategy:{}}])
      expect(checkReplay(req,{...pass,...delta}).replayOK).toBe(false);
  });
});


it('操作说明保留第一个技能按钮和所选宝具颜色',()=>{
  expect(skillLabel({svt:0,skill:1,target:2,choice:0,tdChoice:3})).toBe('1 号技能 2 → 3 号，选第 1 项，选绿宝具');
});
