import {it,expect} from 'vitest';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openCheckpoint} from '../src/solver/checkpoint.js';
import {routes,review} from '../scripts/clear-routes.mjs';
function fixture(){
 const root=mkdtempSync(join(tmpdir(),'kitsuna-')),id=randomUUID();
 openCheckpoint({root,id,identity:{}});
 const open=()=>routes(id,root),s=open(),add=i=>s.add({team:[i],options:{coverage:100}},[i],[[i]],'v');
 return {open,s,add};
}
const good={ok:true,status:'pass',proofModel:'hands-v1',strategy:{},replayVerified:true,coveragePercent:100};
it('停止后重开、翻页、去重、逐条暂缓和默认自动互相独立',()=>{
 const {open,s,add}=fixture(),k=add(1);
 for(let i=1;i<=23;i++)add(i);
 expect(open().api({op:'list',page:1})).toMatchObject({auto:true,total:23,rows:[{number:3},{number:2},{number:1,cards:[[1]]}]});
 s.api({op:'choose',k,value:'pause'});
 expect(open().policy().choices[k]).toBe('pause');
 expect(()=>s.api({op:'result',k:'../local.key'})).toThrow();
});
it('手动接续自动进度，停止重开后继续，只有独立重放且覆盖达标才通过',async()=>{
 const {open,s,add}=fixture(),k=add(1),a=new AbortController();
 s.save(k,'main',{status:'pending',cursor:{i:2}});
 await review(s,k,'v',{request:async q=>{
   expect(q.cursor.i).toBe(2);expect(open().policy().choices[k]).toBe('pause');
   a.abort();return {ok:true,status:'pending',cursor:{i:3},totalNodes:3};
 }},a.signal,()=>{});
 expect(open().cursor(k)).toEqual({i:3});expect(open().policy().choices[k]).toBeUndefined();
 for(const r of [{...good,replayVerified:false},{...good,coverageFraction:['99','100']}]){
   expect(s.save(k,'main',r)).toBe('unknown');expect(s.pass(k)).toBeNull();
 }
 await expect(review(s,k,'other',{},a.signal,()=>{})).rejects.toThrow();
 await review(open(),k,'v',{request:async q=>{expect(q.cursor.i).toBe(3);return good}},{},()=>{});
 expect(open().api({op:'result',k})).toEqual(good);
});

it('主榜和扩展复核分别存档，结束后手动扩展不会恢复主榜断点',async()=>{
 const {open,s}=fixture(),k=s.add({team:[3,1,2],options:{simpleOnly:true,simpleRules:true,coverage:100}},[],[],'v');
 s.save(k,'main',{status:'unknown',candidateFailed:true});s.closeFamily('[1,2,3]');
 const r={...good,strategy:{model:'simple-1',program:{}}};
 await review(open(),k,'v',{request:async q=>{expect(q.options.simpleOnly).toBe(false);expect(q.cursor).toBeNull();return r}},{},()=>{},true);
 expect(open().api({op:'extendedResult',k})).toEqual(r);
 expect(open().pass(k)).toBeNull();
 expect(open().api({op:'list',grouped:true,remaining:true}).rows[0]).toMatchObject({closed:true,verified:false,main:{status:'failed'},extended:{status:'pass'}});
});
