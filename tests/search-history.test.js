import {it,expect} from 'vitest';
import {mkdtempSync,writeFileSync,rmSync,mkdirSync,rmdirSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {history,readHistory} from '../scripts/search-history.mjs';
it('跨页、续算和主力统计保留早期记录，不把无指定主力的证明算到第一位',async()=>{
 const root=mkdtempSync(join(tmpdir(),'kitsuna-history-')),id='a'.repeat(32);
 try{
 writeFileSync(join(root,'local.key'),randomBytes(32));
 let h=history(id,42,root);
 for(let i=0;i<321;i++)h.add({stage:'提名',lead:7,ms:i});
 expect(h.summary().total).toBe(321);
 h=history(id,42,root);
 const engine={request:async()=>({status:'notFound',clearedWaves:2})};h.wrap(engine,()=>88);
 const team=[{svtId:1},{svtId:7},{svtId:3}];
 await engine.request({mode:'suggestWaves',team,waveActors:[0,2,1]});
 await engine.request({mode:'proveHands',team});
 expect(h.summary().drivers).toEqual({7:{proposed:321,sent:1,returned:1,cleared:2}});
 expect(readHistory({id,page:1},root).rows[0].ms).toBe(0);
 expect(readHistory({id,page:2},root).rows.at(-1).seq).toBe(320);
 expect(readHistory({id},root).rows.at(-1)).toMatchObject({round:2,seq:325});
 expect(()=>readHistory({id,page:'../'},root)).toThrow();
 }finally{rmSync(root,{recursive:true,force:true})}
});

it('索引暂时无法替换时保留跨页记录，恢复后完整发布',()=>{
 const root=mkdtempSync(join(tmpdir(),'kitsuna-history-')),id='c'.repeat(32);
 try{
   writeFileSync(join(root,'local.key'),randomBytes(32));
   const h=history(id,42,root);
   const dir=join(root,readdirSync(root).find(x=>x.length===64),'history');
   const block=join(dir,'index');mkdirSync(block);
   for(let i=0;i<165;i++)h.add({stage:'提名',lead:7,ms:i});
   expect(h.summary().error).toContain('重试');
   rmdirSync(block);
   h.add({stage:'提名',lead:7,ms:165});
   expect(h.summary().error).toBe('');
   expect(readHistory({id,page:1},root).rows).toHaveLength(160);
   expect(readHistory({id},root).rows.map(x=>x.ms)).toEqual([160,161,162,163,164,165]);
   expect(readHistory({id},root).drivers[7].proposed).toBe(166);
 }finally{rmSync(root,{recursive:true,force:true})}
});
