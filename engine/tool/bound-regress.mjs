// 从 engine 目录运行。三个低等级角色是固定战斗输入，不检查游戏出击限制。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const args = ['--serve', process.env.KITSUNA_DATA ?? 'D:/dev/chaldea-data/dist',
  process.env.KITSUNA_CACHE ?? 'D:/dev/engine-cache'];
const exe = process.env.KITSUNA_ENGINE;
const child = spawn(exe ?? 'dart', exe ? args : ['run', 'bin/kitsuna_engine.dart', ...args],
  { stdio:['pipe','pipe','inherit'] });
const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
const receive = async () => JSON.parse((await lines.next()).value);
let id = 0;
async function bound(req, options = {}) {
  child.stdin.write(JSON.stringify({...req, mode:'boundNp', options:{hands:true, coverage:100, ...options}, id:++id})+'\n');
  const r = await receive();
  assert.equal(r.id,id);
  assert.equal(r.ok,true,r.error);
  assert.equal(r.proofModel,options.hands===false?'np-bound-v1':'hands-bound-v1');
  return r;
}
try {
  assert.equal((await receive()).boundNp,1);
  const fixture = name => JSON.parse(readFileSync('test/cases/'+name+'.json','utf8')).request;
  for(const name of ['grand_berserker_castoria','grand_saber_medusa']) {
    const req=fixture(name);
    assert.equal((await bound(req)).status,'unknown');
  }
  const weak={quest:{id:94146507,phase:1},team:[704700,703000,705100].map(svtId=>({
    svtId,lv:1,tdLv:1,skillLvs:[1,1,1],appendLvs:[0,0,0,0,0],
  }))};
  const np=await bound(weak,{hands:false});
  assert.equal(np.status,'impossible',np.reason);
  for(const coverage of [95,100]){
    const r=await bound(weak,{coverage});
    assert.equal(r.status,'impossible',r.reason);
    assert.equal(r.deals,3003);
    assert.equal(r.excluded,3003);
  }
  const rear={svtId:100100,lv:90,limitCount:4,ce:{id:9401310,limitBreak:true,lv:1}};
  const six=await bound({...weak,team:[...weak.team,rear,null,null]});
  assert.equal(six.status,'impossible',six.reason);
  const pass=fixture('grand_saber_medusa');
  assert.equal((await bound({...pass,team:[...pass.team.slice(0,3),rear,null,null]})).status,'unknown');
  const reset=await bound({...weak,mysticCode:{id:30,level:1}});
  assert.equal(reset.redraw,true,reset.reason);
  assert.equal(reset.excluded,3003);
  console.log('bound regression passed');
} finally {
  child.kill();
}

