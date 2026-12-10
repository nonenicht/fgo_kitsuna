// 在 engine 目录运行。参数为已编译引擎、数据目录、缓存目录。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';

const [exe,data,cache]=process.argv.slice(2);
const p=spawn(exe,['--serve',data,cache],{stdio:['pipe','pipe','inherit']});
const lines=createInterface({input:p.stdout})[Symbol.asyncIterator]();
const read=async()=>JSON.parse((await lines.next()).value);
async function probe(svtId,quest=94139009){
  p.stdin.write(JSON.stringify({mode:'probe',quest:{id:quest,phase:1},team:[{
    svtId,lv:120,tdLv:5,skillLvs:[10,10,10],appendLvs:[0,10,0,0,0],atkFou:2000
  }],options:{random:900,fullBoards:true}})+'\n');
  const r=await read();
  assert.equal(r.ok,true,r.error);
  assert.equal(r.probeErrors,undefined);
  assert.equal(r.damage,r.profile.damage[0].reduce((a,b)=>a+b,0));
  assert.deepEqual(r.waves.map(x=>x.length),r.profile.damage.map(x=>x.length));
  return r;
}
try{
  assert.ok((await read()).ready);
  const louhi=await probe(705000);
  assert.deepEqual(louhi.waves,[[90601,73248,88578],[64451,361434],[929812]]);
  assert.ok(louhi.profile.aoe);
  assert.equal(louhi.profile.initial,20);
  assert.equal(louhi.profile.self,80);
  assert.equal(louhi.profile.party,20);
  assert.ok(louhi.profile.npBuff>0);
  assert.ok(louhi.profile.damage.flat().every(n=>n>0));
  const single=await probe(2800900);
  assert.equal(single.profile.aoe,false);
  assert.equal(single.profile.damage[1][0],0);
  assert.ok(single.profile.damage[1][1]>0);
  assert.ok(single.profile.damage[2][0]>single.profile.damage[0][0]);
  const caster=await probe(504500);
  assert.equal(caster.profile.self,50);
  assert.equal(caster.profile.party,30);
  assert.equal(caster.profile.target,20);
  assert.equal(caster.profile.flexible,20);
  assert.ok(caster.profile.buff>0);
  const oberon=await probe(2800100);
  assert.equal(oberon.profile.amplify,100);
  assert.equal(oberon.profile.singleBuff,50);
  assert.ok(oberon.profile.buff>=oberon.profile.singleBuff);
  const one=await probe(704700,94146507);
  assert.equal(one.waves.length,1);
  assert.ok(one.damage>0);
  // 全多敌面只加一次首卡采样，且首面最强敌人并非第一只。
  if(process.argv.includes('--multi-face')){
    const multi=await probe(705000,93040103);
    assert.ok(multi.waves.every(w=>w.length>1));
    assert.equal(multi.profile.faceTarget[0],multi.waves[0].indexOf(Math.max(...multi.waves[0])));
    assert.equal(multi.profile.faces[0].filter(m=>m.critical).reduce((n,m)=>n+m.count,0),5);
    assert.ok(multi.profile.faces.slice(1).every(rows=>!rows.length));
  }
  console.log('probe regression passed');
}finally{p.kill()}

