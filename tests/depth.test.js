import {it,expect} from 'vitest';
import {margin,traceProgress,updateProgress,windowJobs,selectNomination,bondTracker,screen} from '../src/solver/depth.js';
import {chooseAction} from '../src/solver/dispatch.js';
import {scheduler} from '../src/solver/practicalSchedule.js';
const row={hp:[100,100],damage:[150,150],npDamage:[150,150],npBefore:[120],stars:12,starTarget:42};
const cursor=(i,id='a')=>({frame:{progress:{'draw:2:0':{id,i,count:100}}}});
const job=id=>({req:{mysticCode:{id}},serial:id});
const phase=j=>j.audit?'audit':'review';
it('逐敌比较最弱一面，超量伤害不能填补另一目标，普通卡暴击只是风险信号',()=>{
 const a=margin([row]),b=margin([{...row,damage:[9999,101]}]);
 expect(a.score).toBeGreaterThan(b.score);
 expect(a.score).toBeGreaterThan(margin([{...row,npBefore:[100]}]).score);
 expect(a.score).toBeGreaterThan(margin([{...row,npDamage:[1,150],faces:1,crits:1}]).score);
 expect(margin([row],true).score).toBeGreaterThan(a.score);
 expect(margin([{...row,damage:[]}]).known).toBe(false);
});
it('局部进度按断点身份区分，不把不同牌库的计数相减',()=>{
 expect(traceProgress(cursor(60),cursor(75),3000)).toMatchObject({advanced:15,total:100,depth:2,rate:5});
 expect(traceProgress(cursor(60),cursor(8,'b')).advanced).toBe(8);
 expect(traceProgress(cursor(60),cursor(60)).advanced).toBe(0);
});
it('深入窗口含在途礼装，审计可直接完成，空位立即补入',()=>{
 const g={},a=[1,2,3,4,5].map(job);
 a[4].momentum=1;
 const audit={...job(7),audit:true};
 const x=windowJobs([...a,audit],phase,g,[job(9)]);
 expect(g.window.size).toBe(3);expect(g.window.has(9)).toBe(true);
 expect(x).toContain(audit);expect(x).toContain(a[4]);expect(x.length).toBe(3);
 const next=windowJobs(a.slice(1),phase,g);
 expect(next.map(x=>x.serial).sort()).toEqual([2,3,5]);
 expect(g.window.has(9)).toBe(false);
});
it('持续推进的路线得到连续时间，停滞后可以换到其他任务',()=>{
 const g=scheduler().get('a'),a=job(1),b=job(2);
 for(let i=0;i<3;i++){
   updateProgress(a,cursor(i),cursor(i+1),1000,0);
   expect(chooseAction([b,a],phase,g,1000*i)).toBe(a);
 }
 for(let i=0;i<3;i++)updateProgress(a,cursor(3),cursor(3),1000,0);
 updateProgress(b,cursor(3),cursor(85),1000,0);
 expect(chooseAction([a,b],phase,g,5000)).toBe(b);
});
it('分位只计每组一次，相同分数取中秩',()=>{
 const rows=[1,2,2].map((value,i)=>({key:i,value,wait:0}));
 expect(selectNomination([...rows,...Array(200).fill(rows[0])])).toMatchObject({groups:3,rank:.75});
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
it('粗筛使用实际分面和充能，同形输入改编号不改评分',()=>{
 const p={initial:100,damage:[[200],[200]]},w=[[100],[100]];
 const a=screen([p,p,p],w,[0,1]);
 expect(screen([p,p,p].map((x,id)=>({...x,id})),w,[0,1])).toEqual(a);
 expect(screen([p,p,p],w,[0,0]).score).toBeLessThan(a.score);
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

it('任意补刀和纯宝具分别读取实际游标，忽略非计数项',()=>{
 const p=traceProgress(null,{frame:{wide:{1:{id:'a',i:4,count:10},floors:{}},npDone:{a:true,b:true}}},1000);
 expect(p).toMatchObject({edges:2,advanced:6,total:10,levels:[{field:'wide',wave:1,left:6}]});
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
it('重点路线可借有限的连续预算，其他任务不能无限延长冷却门槛',()=>{
 const s=scheduler(),g=s.get('a');s.learn('a',1);
 g.focus={momentum:1,quiet:0};
 s.start('a','certifyHands')(180000);expect(s.paused('a')).toBe(false);
 s.start('a','certifyHands')(60000);expect(s.paused('a')).toBe(true);
});
