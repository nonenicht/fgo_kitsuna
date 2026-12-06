// 实际对照动画前场地技能的子效果，输入只改变一项历史条件。
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
const quest={id:94144909,phase:1};
const releaseRows=JSON.parse(readFileSync(new URL('./coverage-load.json',import.meta.url))).results
 .find(r=>r.phase==='94144909/1').fieldReleases;
function state(enabled){
 const fieldReleases=Object.fromEntries(releaseRows.map(x=>[x.id,enabled&&x.id===10144704]));
 const input={quest,team:[{svtId:100100,lv:90}],options:{fieldReleases},detail:true,
   dataDir:process.env.KITSUNA_DATA??'D:/dev/chaldea-data/dist',cacheDir:process.env.KITSUNA_CACHE??'D:/dev/engine-cache'};
 return JSON.parse(execFileSync(process.env.KITSUNA_ENGINE??'D:/dev/kitsuna-engine.exe',[],{
   input:JSON.stringify(input),encoding:'utf8',maxBuffer:8<<20})).final.allies[0].buffs;
}
const without=state(false),withRelease=state(true);
const delta=withRelease.filter(x=>!without.includes(x));
console.log('启用 10144704 后增加',delta);
assert.ok(delta.some(x=>x.includes('upNpdamage）100')));

