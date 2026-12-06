import {expect,it} from 'vitest';
import {pointCatalog} from '../src/solver/pointCatalog.js';
import {pointEvent,updateQuestPoints,describePoints} from '../src/solver/pointBuffs.js';
import {normalizeBattleOptions,checkEngineOptions} from '../src/solver/battleOptions.js';
import {replayRequest} from '../src/solver/substitutes.js';

it('原活动与复刻都使用组零，档次不可互换，零点档也须显式选择',()=>{
  const first=94030101,repeat=94042501;
  expect(pointEvent(first).id).not.toBe(pointEvent(repeat).id);
  expect(normalizeBattleOptions({pointBuffs:{}},first)).not.toHaveProperty('pointBuffs');
  const selected={0:94030200};
  expect(normalizeBattleOptions({pointBuffs:selected},first).pointBuffs).toEqual(selected);
  expect(describePoints(first,selected)).toContain('0 点');
  for(const quest of [repeat,94139009,undefined])
    expect(()=>normalizeBattleOptions({pointBuffs:selected},quest)).toThrow();
  for(const pointBuffs of [null,[],{'00':94030200},{1:94030200},{0:'94030200'},{0:0},{0:94030211}]){
    expect(()=>normalizeBattleOptions({pointBuffs},first)).toThrow();
  }
  expect(()=>normalizeBattleOptions({pointBuffs:selected,manualEvent:true},first)).toThrow();
});

it('同一活动的不同关卡分别保存，组间独立，取消一组不影响其余组',()=>{
  const [a,b]=pointEvent(94057903).quests;
  const original=updateQuestPoints({},a,8031902,80319001);
  const second=updateQuestPoints(original,b,8031902,80319002);
  const next=updateQuestPoints(second,a,8031903,80319011);
  expect(original).toEqual({[a]:{8031902:80319001}});
  expect(next).toEqual({[a]:{8031902:80319001,8031903:80319011},[b]:{8031902:80319002}});
  expect(updateQuestPoints(next,a,8031903,null)).toEqual(second);
  expect(updateQuestPoints(second,b,8031902,null)).toEqual(original);
  expect(()=>updateQuestPoints(next,a,8031902,80319011)).toThrow();
});

it('离线目录逐活动逐组逐档往返校验，关卡归属唯一',()=>{
  const seen=new Set(),ids=new Set();
  for(const e of pointCatalog){
    for(const q of e.quests){
      expect(seen.has(q)).toBe(false);seen.add(q);
      expect(pointEvent(q)).toBe(e);
    }
    for(const g of e.groups) for(const t of g.tiers){
      expect(ids.has(t.id)).toBe(false);ids.add(t.id);
      const pointBuffs={[g.id]:t.id};
      expect(normalizeBattleOptions({pointBuffs},e.quests[0]).pointBuffs).toEqual(pointBuffs);
      expect(describePoints(e.quests[0],pointBuffs)).toContain(t.name);
    }
  }
  expect(describePoints(pointCatalog.find(e=>e.id===80442).quests[0],{8044206:80442060})).toContain('Lv.10');
});

it('未声明点数校验能力的引擎拒绝带档位的请求，独立复核保留档位并再查归属',()=>{
  const pointBuffs={0:94030201},id=94030101;
  const battleOptions=normalizeBattleOptions({pointBuffs},id);
  const ready={proveHands:1,extraBuffs:1};
  expect(()=>checkEngineOptions([ready],true,battleOptions)).toThrow(/点数/);
  expect(()=>checkEngineOptions([{...ready,pointBuffs:1}],true,battleOptions)).not.toThrow();
  const ids=[1,2,3];
  const input={
    account:{servants:Object.fromEntries(ids.map(svtId=>[svtId,{svtId,lv:90}])),grands:[],classBoards:{}},
    data:{quests:[{id},{id:94042501}],servants:ids.map(id=>({id}))},quest:{id,phase:1,battleOptions},
    entry:{supFront:false,layout:ids.map(id=>({kind:'own',id,ces:[]})),lowestTier:'current',verification:{kind:'byHand',strategy:{}}},
  };
  expect(replayRequest(input).options.pointBuffs).toEqual(pointBuffs);
  input.quest.id=94042501;
  expect(()=>replayRequest(input)).toThrow();
});
