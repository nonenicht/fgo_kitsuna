import {it,expect} from 'vitest';
import {chooseCheck,pressure,rotate} from '../src/solver/checkQueue.js';
it('积压升降有不同阈值，保留证明份额',()=>{
 expect(pressure(16,2,false,false).drain).toBe(true);
 expect(pressure(10,2,false,false,true).drain).toBe(true);
 expect(pressure(8,2,false,false,true).drain).toBe(false);
 for(const n of [0,1,6,30]){
  const {weights:w}=pressure(n,2,false,false);
  expect(w.reduce((a,b)=>a+b)).toBeCloseTo(1);expect(w[3]).toBeGreaterThan(0);
 }
});
it('优先完成重放，连续三片后给其他路线机会',()=>{
 const j={cursor:{frame:{final:{}}}},q=[{},j];
 expect(chooseCheck(q,1,new Set())).toBe(1);
 for(let i=1;i<=3;i++)rotate(j,i);
 expect(chooseCheck(q,4,new Set())).toBe(0);
});
it('轮到不同前排，持续到来的重放也不能挤掉备选或最早路线',()=>{
 const q=[{family:'a',alternative:true,serial:3},{family:'a',serial:1},{family:'b',serial:2}];
 expect(chooseCheck(q,4,new Set(),new Map([['a',8]]))).toBe(2);
 q.push({cursor:{frame:{final:{}}},serial:4});
 expect(chooseCheck(q,5,new Set())).toBe(1);
 expect(chooseCheck(q,6,new Set())).toBe(0);
});
