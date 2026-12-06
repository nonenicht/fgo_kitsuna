import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const run=(team,extra={})=>JSON.parse(execFileSync(process.env.KITSUNA_ENGINE??'D:/dev/kitsuna-engine.exe',[],{encoding:'utf8',input:JSON.stringify({
  dataDir:process.env.KITSUNA_DATA??'D:/dev/chaldea-data/dist',cacheDir:process.env.KITSUNA_CACHE??'D:/dev/engine-cache',
  quest:{id:94139009,phase:1},detail:true,team,...extra
})}));
const result=run([{svtId:100100,lv:90,battleForm:0,limitCount:4},{svtId:100100,lv:1,battleForm:0,limitCount:0},{svtId:800100,lv:80,battleForm:800130}]);
assert.ok(result.ok,result.error);
const [raised,low,costume]=result.final.allies;
assert.ok(raised.skills.every(Boolean));
assert.deepEqual(low.skills.slice(1),[null,null]);
assert.equal(costume.battleForm,800130);
const normal=run([{svtId:800100,lv:80,battleForm:4}]).final.allies[0];
assert.notDeepEqual(normal.traits,costume.traits);
console.log('再临 0 外观',raised.skills,low.skills,'玛修泳装新增特性',costume.traits.filter(x=>!normal.traits.includes(x)));
for(const item of [{svtId:100100,battleForm:800130},{svtId:100100,battleForm:4,limitCount:0}]){
  let response;
  try{response=run([item]);}catch(e){response=JSON.parse(e.stdout);}
  assert.equal(response.ok,false);
}


const imperial=probability=>run([{svtId:100500,lv:80,skillLvs:[10,10,10]}],{
  options:{probability},turns:[{skills:[{svt:0,skill:1}]}]
}).final.allies[0].buffs;
const at=imperial(60),above=imperial(61);
console.log('60% 门槛与 61% 门槛差异',at.filter(x=>!above.includes(x)));
assert.ok(at.filter(x=>!above.includes(x)).some(x=>x.includes('upAtk')));
