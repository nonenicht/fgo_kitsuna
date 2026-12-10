import {it,expect} from 'vitest';
import {publish} from '../scripts/atomic-rename.mjs';
import {storage} from '../scripts/search-history.mjs';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
it('短暂共享冲突重试，永久错误有界且向上报告',()=>{
 let n=0;const fail=code=>{throw Object.assign(Error(code),{code})};
 publish('a','b',()=>{if(n++<3)fail('EPERM')},()=>{});expect(n).toBe(4);
 expect(()=>publish('a','b',()=>fail('EBUSY'),()=>{})).toThrow('EBUSY');
 expect(()=>publish('a','b',()=>fail('ENOSPC'),()=>{throw Error('不应等待')})).toThrow('ENOSPC');
});
it('清场索引只追加，读者可持续翻页，缺正文时不发布',()=>{
 const root=mkdtempSync(join(tmpdir(),'route-index-'));
 try{
 writeFileSync(join(root,'local.key'),randomBytes(32));
 const open=()=>storage('b'.repeat(32),root,true,'routes'),w=open(),r=open();
 expect(r.has('list')).toBe(false);
 w.write('k',1);w.write('list',['k']);expect(r.read('list')).toEqual(['k']);
 expect(()=>w.write('list',['k','m'])).toThrow();expect(open().read('list')).toEqual(['k']);
 w.write('m',2);w.write('list',['k','m']);expect(r.read('list')).toEqual(['k','m']);
 expect(()=>w.write('list',[])).toThrow();
 }finally{rmSync(root,{recursive:true,force:true})}
});
