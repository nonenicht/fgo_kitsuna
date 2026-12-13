import { test } from 'vitest';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('取前一两项时，必选和可少选的上界与直接排序一致，覆盖负值、并列和空数组',()=>{
 const source=readFileSync(new URL('../src/core/optimizer.js',import.meta.url),'utf8');
 // 两个内部函数没有导出，读取本仓库中的实现直接与排序结果对照。
 const fn=source.slice(source.indexOf('function bestTwo('),source.indexOf('function selfFlatMaxOf('));
 const [exact,top]=Function(fn+';return [exactKSum,topKSum]')();
 for(let n=0;n<=5;n++){
   for(let m=0;m<5**n;m++){
     const xs=Array.from({length:n},(_,i)=>[-2,-1,0,1,2][Math.floor(m/(5**i))%5]),vs=xs.map(x=>x+2),cs=xs.map(()=>1);
     const sorted=[...xs].sort((a,b)=>b-a);
     for(const k of [1,2]){
       assert.equal(exact(vs,cs,2,k),sorted.slice(0,k).reduce((a,b)=>a+b,0));
       assert.equal(top(vs,cs,2,k),sorted.slice(0,k).reduce((a,b)=>a+Math.max(0,b),0));
     }
   }
 }
});
