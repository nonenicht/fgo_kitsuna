import {it,expect} from 'vitest';
import {scheduler,mergeListeners,stageCost,workerCount} from '../src/solver/practicalSchedule.js';
import {repairGain} from '../src/solver/temporal.js';
import {timeRequests,workerClock} from '../src/solver/requestTiming.js';
const phase=j=>j.phase||'review';
it('真实启动才刷新保底，提名、排队、旧组三者都不能重置',()=>{
 let t=0;const s=scheduler(()=>t);
 s.start('a','verify')(100);t=60001;s.get('b');s.start('a','suggestWaves')(50);
 expect(s.overdue()).toBe(true);expect(s.wantsNew()).toBe(true);expect(s.seen('b')).toBe(false);
 s.start('b','verify')(100);expect(s.overdue()).toBe(false);
});
it('第40个失败暂缓，回访翻倍，保留同一任务和进度',()=>{
 let t=0;const s=scheduler(()=>++t);
 s.learn('a',0);const j={family:'a',cursor:{step:38}};
 for(let i=0;i<39;i++)s.reject('a');
 expect(s.paused('a')).toBe(false);s.reject('a');expect(s.paused('a')).toBe(true);
 expect(s.pool([j],phase)[0]).toBe(j);expect(s.get('a').round).toBe(1);
 for(let i=0;i<79;i++)s.reject('a');
 expect(s.paused('a')).toBe(false);s.reject('a');expect(s.paused('a')).toBe(true);
 s.win('a');expect(s.stats().paused).toBe(0);expect(s.stats().weights).toEqual([.30,.45,.15,.10]);
});
it('引擎计时排除排队，复核分片不重复记账，重排也占组额度',async()=>{
 let t=0;const s=scheduler(()=>t);
 const engine={[workerClock]:true,async request(q){t+=90000;const end=q[workerClock]();t+=q.ms;const r={status:'pending',cursor:{},ok:true};end(r);return r}};
 const w=timeRequests(engine,()=>t,q=>s.start('x',q.mode)).engine;
 const a=await w.request({mode:'suggestWaves',ms:110000});s.learn('x',10);
 await w.request({mode:'certifyHands',ms:69999,cursor:a.cursor});expect(s.paused('x')).toBe(false);
 await w.request({mode:'certifyHands',ms:1});expect(s.paused('x')).toBe(true);
 expect(s.stats().spent).toEqual([110000,70000,0,0]);
});
it('持续有普通候选也回访困难组，回访不依赖枚举结束',()=>{
 let t=0;const s=scheduler(()=>t);
 const jobs=[{family:'a'},{family:'b'}];s.learn('a',1);s.learn('b',2);
 s.start('a','certifyHands')(180000);
 const n={a:0,b:0};
 for(let i=0;i<120;i++){const j=s.pool(jobs,phase)[0];n[j.family]++;t+=1000;s.start(j.family,'certifyHands')(1000)}
 expect(n.a).toBeGreaterThan(0);expect(n.b).toBeGreaterThan(n.a);
});
it('复核分段，最终重放优先，CPU 和低内存限制引擎数',()=>{
 expect([0,5000,15000,30000].map(s1Ms=>stageCost({s1Ms}))).toEqual([0,1,2,3]);
 const s=scheduler();expect(s.pool([{family:'b'},{family:'a',phase:'audit',s1Ms:58000}],phase)[0].family).toBe('a');
 expect(workerCount(1,16)).toBe(1);expect(workerCount(12*2**30,16)).toBe(6);expect(workerCount(12*2**30,3)).toBe(2);
});
it('内存紧时也保留 2 个引擎，不到 1 GB 或只有 2 个核才降到 1 个（SPEC 2026-12-09）',()=>{
 const gb=g=>g*2**30;
 expect(workerCount(gb(1.3),16)).toBe(2); // 实验时实际剩下的可用内存
 expect(workerCount(gb(1),16)).toBe(2);
 expect(workerCount(gb(0.99),16)).toBe(1);
 expect(workerCount(gb(1.3),2)).toBe(1);
 expect(workerCount(gb(2.2),16)).toBe(4); // (2253−768)÷320 取整
 expect(workerCount(gb(3),16)).toBe(6);
});
it('大数组合并不展开参数，反复交叉合并不重复通知，不遗漏不同回调',()=>{
 let n=0;const a=[()=>n++],b=[()=>n++];mergeListeners(a,Array(250000).fill(b[0]));
 for(let i=0;i<50000;i++){mergeListeners(b,a);mergeListeners(a,b)}
 expect(a.length).toBe(2);for(const f of a)f();expect(n).toBe(2);
});
it('按失败面实际充能缺口排序，之后才释放的技能不能弥补当前缺口',()=>{
 const team=[{initial:70,damage:[[30]],effects:[{type:'gainNp',target:'self',skill:1,v:3000}]},{initial:0},{initial:0}];
 const gain=steps=>repairGain(team,[[100]],[0],null,{wave:1,actor:0,reason:'np',gap:3000},steps);
 const x={owner:0,skill:0,target:0};
 expect(gain([{...x,wave:1}])).toBeGreaterThan(gain([{...x,wave:2}]));
});

import {schedule} from '../src/solver/temporal.js';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
it('参数错位必须立即报错，不能悄悄变成无界搜索',()=>{
 expect(()=>schedule([],[],[],5,{}).next()).toThrow(/width/);
 expect(()=>schedule([],[],[],5,5).next()).toThrow(/mystic/);
});
it('更换逐面出手者时，低堆和小调用栈下仍能完成多目标技能重排',()=>{
 const file=fileURLToPath(new URL('./fixtures/replan-memory.mjs',import.meta.url));
 const out=execFileSync(process.execPath,['--stack-size=96','--max-old-space-size=96',file],{encoding:'utf8',timeout:25000,windowsHide:true});
 expect(JSON.parse(out).routes).toBeGreaterThan(0);
},30000);
