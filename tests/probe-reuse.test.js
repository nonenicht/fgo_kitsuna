import { it, expect, vi } from 'vitest';
import { recentProbes, probeSession } from '../scripts/probe-reuse.mjs';

const source={version:'A',engine:{exe:'one',files:'data'},questDigest:'wave',fieldDigest:'field'};
const q={mode:'probe',team:[{svtId:1,battleForm:3,appendLvs:[0,10,0,0,10],ce:{id:1,lv:100}}],
  quest:{id:47,phase:1},options:{fullBoards:true,random:900}};
const reply={ok:true,profile:{faces:[42]},waves:[1,2,3]};
const pair={...q,mode:'probePair',npOnly:true,team:[...q.team,{svtId:2}]};
const engine=()=>({ask:vi.fn(async req=>req.mode==='probePair'?{ok:true,pair:{damage:[4,5]}}:structuredClone(reply))});

it('同一账号可跨目标复用相同试伤，只保留最近一轮，页面送来的缓存无效',async()=>{
  const session=probeSession();
  const input={version:'A',account:{profileId:'a'},settings:{questId:47,questPhase:1},practical:{waves:3},localProbes:'不可信'};
  const save=session.begin(input);
  expect(input.localProbes).toBeNull();
  const cold=recentProbes({save,source}),a=engine();
  await cold.request(a,q);
  await cold.request(a,pair);
  expect(cold.finish()).toBe(0);
  const next={...input,practical:{waves:3,activityOnly:true},localProbes:'外部值'};
  const second=session.begin(next);
  expect(next.localProbes).not.toBe('外部值');
  const warm=recentProbes({save:second,previous:next.localProbes,source}),b=engine();
  const x=await warm.request(b,q);
  x.profile.faces[0]=5;
  expect(await warm.request(b,q)).toEqual(reply);
  expect((await warm.request(b,pair)).pair.damage).toEqual([4,5]);
  expect(b.ask).not.toHaveBeenCalled();
  await warm.request(b,{...q,mode:'planCheck'});
  await warm.request(b,{...q,mode:'planSearch'});
  expect(b.ask).toHaveBeenCalledTimes(2);
  expect(warm.finish()).toBe(3);
  const switched={...next,account:{profileId:'b'}};
  session.begin(switched);
  expect(switched.localProbes).toBeNull();
  session.begin(input);
  expect(input.localProbes).toBeNull();
});

it('更换游戏数据、场地、引擎、敌人、从者配置、攻击选项、队员顺序或试伤种类不混用结果',async()=>{
  let previous;
  const save=b=>{previous=b};
  const cold=recentProbes({source,save}),e=engine();
  await cold.request(e,q);await cold.request(e,pair);cold.finish();
  expect(previous).toBeTruthy();
  for(const field of Object.keys(source)){
    const b=engine(),r=recentProbes({previous,source:{...source,[field]:'new'},save:()=>{}});
    await r.request(b,q);expect(b.ask).toHaveBeenCalledOnce();
  }
  expect(recentProbes({source:{...source,fieldDigest:null},save})).toBeNull();
  const diff=[
    {...q,facesOnly:true},
    {...q,options:{...q.options,random:1000}},
    {...q,quest:{...q.quest,phase:2}},
    {...q,team:[{...q.team[0],battleForm:4}]},
    {...q,team:[{...q.team[0],ce:{id:1,lv:80}}]},
    {...q,team:[{...q.team[0],appendLvs:[0,10,10,0,10]}]},
    {...pair,team:[...pair.team].reverse()}
  ];
  const r=recentProbes({previous,source,save}),b=engine();
  for(const req of diff)await r.request(b,req);
  expect(b.ask).toHaveBeenCalledTimes(diff.length);
  expect(r.finish()).toBe(0);
});

it('未获有效结果或部分试伤报错就不保存',async()=>{
  for(const value of [null,{ok:false},{ok:true},{...reply,probeErrors:['无法完整试伤']}]){
    const save=vi.fn(),r=recentProbes({source,save,previous:'{}'});
    await r.request({ask:async()=>value},q);
    expect(r.finish()).toBe(0);
    expect(save).not.toHaveBeenCalled();
  }
});
