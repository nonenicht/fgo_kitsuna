import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
const child=spawn(process.env.KITSUNA_ENGINE??'D:/dev/kitsuna-engine.exe',
  ['--serve',process.env.KITSUNA_DATA??'D:/dev/chaldea-data/dist',process.env.KITSUNA_CACHE??'D:/dev/engine-cache'],
  {stdio:['pipe','pipe','inherit']});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const read=async()=>JSON.parse((await lines.next()).value);
const {team,mysticCode}=JSON.parse(readFileSync('test/cases/grand_saber_medusa.json','utf8')).request;
const ask=async(id,mode='rearCatalog',fieldReleases={})=>{
  child.stdin.write(JSON.stringify({mode,quest:{id,phase:1},team,mysticCode,options:{hands:true,fieldReleases},maxNodes:1})+'\n');
  const r=await read();assert.equal(r.ok,true,r.error);return r;
};
try{
  assert.equal((await read()).fieldReleases,1);
  for(const [id,n] of [[94139009,0],[94145407,0],[94144909,21],[94158204,13],[94152909,12],[94139410,12]]){
    const c=await ask(id);
    assert.equal(c.fieldReleases.length,n);
    assert.match(c.fieldDigest,/^[0-9a-f]{64}$/);
    const missing=await ask(id,'proveHands');
    console.log(id,missing.status,missing.error??'');
    if(n){
      assert.equal(missing.status,'unknown');
      assert.match(missing.error,/历史解锁/);
      for(const yes of [false,true]){
        const flags=Object.fromEntries(c.fieldReleases.map((x,i)=>[x.id,yes&&x.id===Math.min(...c.fieldReleases.map(k=>k.id))]));
        const r=await ask(id,'proveHands',flags);
        console.log('条件',yes,r.status,r.error??'');

        assert.equal(r.status,'pending',r.error);
      }
    }else assert.equal(missing.status,'pending',missing.error);
  }
  await assert.rejects(ask(94144909,'rearCatalog',{10144704:true,10144705:true}),/矛盾/);
  await assert.rejects(ask(94144909,'proveHands',{10144705:true,10144708:false}),/矛盾/);
  const branch=await ask(94139410,'proveHands',{60139304:true});
  assert.equal(branch.status,'unknown');
  for(const id of [94058111,94071716,94139205]){
    const r=await ask(id,'proveHands');
    console.log(id,r.status,r.error??'');
    assert.equal(r.status,'unknown');
  }
}finally{child.stdin.end();child.kill();}

