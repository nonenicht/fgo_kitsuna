import {it,expect} from 'vitest';
import {margin,bondTracker} from '../src/solver/depth.js';
const row={hp:[100,100],damage:[150,150],npDamage:[150,150],npBefore:[120],stars:12,starTarget:42};
it('逐敌比较最弱一面，超量伤害不能填补另一目标，普通卡暴击只是风险信号',()=>{
 const a=margin([row]),b=margin([{...row,damage:[9999,101]}]);
 expect(a.score).toBeGreaterThan(b.score);
 expect(a.score).toBeGreaterThan(margin([{...row,npBefore:[100]}]).score);
 expect(a.score).toBeGreaterThan(margin([{...row,npDamage:[1,150],faces:1,crits:1}]).score);
 expect(margin([row],true).score).toBeGreaterThan(a.score);
 expect(margin([{...row,damage:[]}]).known).toBe(false);
});
it('新组、后排与参战配置的提升分别归因，恢复旧结果不计入本轮',()=>{
 const t=bondTracker();
 t.record('a','one','x',100,0,true);
 expect(t.record('a','one','x',110,50,false,300)).toMatchObject({kind:'后排调整',delta:10,topDelta:10});
 expect(t.record('a','two','x',125,60)).toMatchObject({kind:'新三人组',topDelta:15,delta:0});
 expect(t.record('a','one','y',115,70,false,400)).toMatchObject({kind:'参战配置调整',topDelta:0,delta:5,engineMs:100});
 expect(t.record('a','one','y',115,80)).toBeUndefined();
 expect(t.record('b','one','x',90,90).topDelta).toBe(0);
});

import {matchRoster} from '../src/solver/traceRoster.js';
it('压缩扫描记录可还原跨块、同名助战及未提名原因',()=>{
 const row={stage:'搭档扫描',scan:{driver:7,order:[1,2,-7,3],start:2,bits:'1011',kept:[[2,-7]]}};
 const q=ids=>matchRoster(row,(i,x)=>ids[i]===x);
 expect(q([7,2,7])).toHaveLength(1);
 expect(q([7,2,7])[0].why).toContain('代表池，');
 expect(q([3,1,7])[0].why).toContain('不满足');
 expect(q([2,3,7])[0].why).toContain('未进入');
 expect(q([7,1,2])).toEqual([]);
 expect(matchRoster({ids:[7,2],support:7},(i,x)=>[2,7,7][i]===x)).toHaveLength(1);
});

import {experiencePages} from '../src/solver/experience.js';
it('真实候选生成的压缩记录能区分合法和锁位不符，诊断不改提名',()=>{
 const p={damage:[[120],[150]],initial:100,rarity:5};
 const o={own:new Map([1,2,3,4].map(i=>[i,p])),waves:[[100],[100]],fixed:[1]};
 const records=[],a=[...experiencePages(o)];
 expect([...experiencePages({...o,tracePairs:x=>records.push({scan:x})})]).toEqual(a);
 const find=ids=>records.flatMap(r=>matchRoster(r,(i,x)=>x===ids[i]));
 expect(find([1,2,3]).some(x=>x.why.includes('进入资源方向代表池'))).toBe(true);
 expect(find([2,3,4]).every(x=>x.why.includes('不满足'))).toBe(true);
 expect(find([2,3,4]).length).toBeGreaterThan(0);
});
