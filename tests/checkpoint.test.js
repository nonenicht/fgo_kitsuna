import {it,expect} from 'vitest';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openCheckpoint} from '../src/solver/checkpoint.js';
it('关闭进程后恢复见证、已结案输入和未完成游标，拒绝跨账号混用',async()=>{
  const config={root:mkdtempSync(join(tmpdir(),'kitsuna-test-')),id:randomUUID(),identity:{profile:'one',quest:1}};
  const a=openCheckpoint(config),first={request:async q=>q.team===1?{status:'pending',cursor:{i:24}}:{status:'exhausted'}};
  a.wrap(first);
  const request={mode:'proveHands',team:1,budgetSeconds:1};
  await first.request(request);await first.request({...request,team:2});
  a.win({f:{P:[1],v:0},item:{layout:[]},tier:'current',team:1});
  expect(()=>openCheckpoint({...config,resume:true,identity:{profile:'two',quest:1}})).toThrow();
  const b=openCheckpoint({...config,resume:true}),second={request:async q=>q.cursor};
  b.wrap(second);
  expect([...b.wins()]).toHaveLength(1);
  expect(await second.request({...request,budgetSeconds:4})).toEqual({i:24});
  expect(await second.request({...request,team:2})).toEqual({status:'exhausted'});
});

import {searchFeedback,driverQueue,finishLanes,cardShare} from '../src/solver/experience.js';
it('实际收尾决定奖励，宝具零号位有效，混合分支只分一次，未知不猜',()=>{
 const row=cards=>({cards});
 const card=row([{},{},{}]),np=row([{np:0},{},{}]);
 const f=searchFeedback();
 f.trial('card',1);
 const pass={plan:[{nps:[2]}],strategy:{program:{'1:0':np,'2:0s':card}}};
 expect(f.win('abc',pass)).toBe(true);
 expect(f.win('abc',{plan:[{nps:[0]}]})).toBe(false);
 expect(f.lanes.card.sum).toBeCloseTo(1.2);
 expect(f.lanes.np.sum).toBe(0);
 expect(finishLanes({trace:[{action:np}]})).toEqual(['np']);
 expect(f.win('empty',{})).toBe(false);
 f.win('mixed',{strategy:{program:{'1:0':card,'1:1':np}}});
 expect(f.lanes.card.sum).toBeCloseTo(1.3);
 expect(f.lanes.np.sum).toBeCloseTo(.1);
});
it('加密续算恢复名额、主力收益、轮转及已奖励组，缓存命中可识别',async()=>{
 const config={root:mkdtempSync(join(tmpdir(),'kitsuna-test-')),id:randomUUID(),identity:{quest:2}};
 const cp=openCheckpoint(config),f=searchFeedback(),pass={plan:[{nps:[]}]};
 for(let i=0;i<4;i++){f.trial('np',1);f.trial('card',.1)}
 f.win('a',pass);f.driverYield.set(17,2);f.cardTurns.set('abc',5);f.rotation.credit=.85;
 cp.saveFeedback(f.snapshot());
 const engine={request:async()=>({ok:true,status:'hint'})};cp.wrap(engine);
 await engine.request({mode:'suggestWaves'});
 const next=openCheckpoint({...config,resume:true}),g=searchFeedback(next.feedback);
 expect(g.snapshot()).toEqual(f.snapshot());expect(cardShare(g.lanes)).toBe(cardShare(f.lanes));
 expect(g.win('a',pass)).toBe(false);
 const q=driverQueue([{id:1,rank:1}],[{id:2}],()=>.2,undefined,g.rotation);
 expect(q.next().id).toBe(2);
 const e={request:async()=>({ok:true,status:'hint'})};next.wrap(e);
 expect(next.reused(await e.request({mode:'suggestWaves'}))).toBe(true);
 expect(next.reused(await e.request({mode:'suggestWaves',waveActors:[1]}))).toBe(false);
});
