// 默认离线。--fetch 允许验证一个额外敌方版本，若本地已有则直接复用。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
const online=process.argv.includes('--fetch');
const child=spawn(process.env.KITSUNA_ENGINE??'D:/dev/kitsuna-engine.exe',
  ['--serve',process.env.KITSUNA_DATA??'D:/dev/chaldea-data/dist',process.env.KITSUNA_CACHE??'D:/dev/engine-cache'],
  {stdio:['pipe','pipe','inherit'],env:{...process.env,KITSUNA_OFFLINE:online?'0':'1'}});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const read=async()=>JSON.parse((await lines.next()).value);
const ask=async(id,enemyHash)=>{
  child.stdin.write(JSON.stringify({mode:'rearCatalog',quest:{id,phase:1,enemyHash}})+'\n');
  return await read();
};
try{
  assert.equal((await read()).enemyVariants,1);
  for(const id of [94145407,93040105]){
    const d=await ask(id);
    assert.equal(d.ok,true,d.error);
    const same=await ask(id,d.enemyHash);
    assert.equal(same.questDigest,d.questDigest,same.error);
    assert.equal((await ask(id,'../unsafe')).ok,false);
    if(id===94145407)continue;
    const other=d.enemyHashes.find(x=>x!==d.enemyHash);
    assert.ok(other);
    const v=await ask(id,other);
    if(!online&&!v.ok){
      assert.match(v.error,/KITSUNA_OFFLINE/);
      console.log('额外版本尚未缓存，已确认不会误用默认版本');
    }else{
      assert.equal(v.ok,true,v.error);
      assert.equal(v.enemyHash,other);
      assert.notEqual(v.questDigest,d.questDigest);
      console.log(id,d.enemyHash,d.questDigest,other,v.questDigest);
    }
    assert.equal((await ask(id)).questDigest,d.questDigest);
  }
}finally{child.stdin.end();child.kill();}

