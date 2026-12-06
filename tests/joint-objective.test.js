import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { applyAccount } from '../src/account/toplogin.js';
import { buildInput, DEFAULT_SETTINGS } from '../src/core/input.js';
import { optimize } from '../src/core/optimizer.js';
import { evaluateLayout } from '../src/core/bond.js';
import { bondObjective, checkTargetScore } from '../src/solver/bondObjective.js';
import { jointSearch } from '../src/solver/search.js';

it('个人同分仍需证明全队次序，差距和进度只用个人点数', () => {
  const o = bondObjective({mode:'target',targetId:1});
  const packed = 1000000005;
  const b = o.projectBoard({initialUpper:2000000000,tiers:{current:{
    results:[{bond:packed}], unverifiedAbove:[], openBound:packed+3, remainingUpper:packed+3,
    npRemainingUpper:packed, rankBounds:[{upper:packed+3,proven:false,npUpper:packed}],
  }}});
  expect(b.initialUpper).toBe(200);
  expect(b.tiers.current.results[0]).toMatchObject({bond:100,totalBond:105});
  expect(b.tiers.current.rankBounds[0]).toMatchObject({upper:100,gap:0,gapPercent:0,proven:false,totalUpper:108,
    npUpper:100,npProven:true,npGapPercent:0,npTotalUpper:105});
  expect(()=>checkTargetScore({score:packed,tgt:99,oth:10000005})).toThrow();
});

const file = new URL('../public/data/data.json',import.meta.url);
describe.skipIf(!existsSync(file))('实战沿用纯羁绊目标',()=>{
  it('目标锁在后排时仍计入，主分和同分排序均与原计算器一致，初始上限先于战斗展示',async()=>{
    const all=JSON.parse(readFileSync(file,'utf8'));
    const ids=[704700,703000,700900,705100,701000,700100];
    const data={...all,servants:all.servants.filter(x=>ids.includes(x.id))};
    const servants=Object.fromEntries(ids.map(svtId=>[svtId,{svtId,lv:80,skillLvs:[10,10,10],appendLvs:[0,0,0,0,0],copies:1}]));
    const account={servants,ces:{9408800:{count:1,lv:100,limitCount:4}},classBoards:{},bond:{},mysticCodes:{},
      grands:[{key:'400',board:10007,svtId:704700,slot:0}]};
    const questId=94146507;
    account.grands[0].key=data.quests.find(x=>x.id===questId).grand.key;
    const settings={mode:'target',targetId:700900,cells:[null,null,null,{id:700900,ces:['auto',null]},null,null]};
    const s={...applyAccount(structuredClone(DEFAULT_SETTINGS),account,data).settings,...settings,questId,topN:1};
    const b=buildInput(data,s);
    expect(b.error).toBeUndefined();
    const pure=optimize(b.inp).results[0];
    const events=[];
    const engine={workers:[{}],async request(req){
      if(req.mode==='probe')return {ok:true,damage:1};
      return {ok:true,status:'pass',kind:'npOnly',waves:1,replayVerified:true,plan:[{wave:1,skills:[],nps:[0]}]};
    }};
    const output=await jointSearch({data,account,questId,settings,engine,topN:1,targetRank:1,tiers:['current'],
      mysticCodes:[{id:1,level:1}],liveProgressMs:5000,onProgress:x=>events.push(x)});
    expect(events[0].initialUpper).toBe(pure.tgt);
    expect(events[0].tiers.current.results).toHaveLength(0);
    const t=output.tiers.current,entry=t.results[0];
    expect(entry.layout[3].id).toBe(700900);
    const scored=evaluateLayout(b.inp,{cells:entry.layout});
    expect(scored.problems).toEqual([]);
    expect(entry.bond).toBe(scored.target);
    expect(entry.totalBond).toBe(scored.total);
    expect(entry.bond).toBe(pure.tgt);
    expect(entry.totalBond).toBe(pure.tgt+pure.oth);
    expect(t.rankBounds[0]).toMatchObject({proven:true,gap:0,upper:pure.tgt});
    expect(output.milestones.some(m=>m.percent===1)).toBe(true);
  });
});

