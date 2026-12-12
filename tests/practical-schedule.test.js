import {it,expect} from 'vitest';
import {mergeListeners,workerCount} from '../src/solver/practicalSchedule.js';
import {repairGain} from '../src/solver/temporal.js';
it('CPU 和低内存限制引擎数',()=>{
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
it('参数错位必须立即报错，不能悄悄变成无界搜索',()=>{
 expect(()=>schedule([],[],[],5,{}).next()).toThrow(/width/);
 expect(()=>schedule([],[],[],5,5).next()).toThrow(/mystic/);
});
