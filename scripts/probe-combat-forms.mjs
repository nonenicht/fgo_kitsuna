// 离线实测所有已知开战分组。参数为本地关卡缓存目录、关卡编号、阶段、可选报告路径。
// 例 node scripts/probe-combat-forms.mjs <cacheDir> 94161108 1 <report.json>
// 只传匿名统一练度，不下载关卡，不读取玩家档案。
import { resolve } from 'node:path';
import { EnginePool } from '../src/solver/engine.js';
import { combatForms } from '../src/solver/combatForms.js';
import { settleBranches } from '../src/solver/margins.js';
import { readQuest } from '../src/solver/questRead.js';
import fs from 'node:fs';
const [cacheDir,id,phase='1',output]=process.argv.slice(2);
const quest={id:+id,phase:+phase};
if(!cacheDir||!Number.isSafeInteger(quest.id)||!Number.isSafeInteger(quest.phase))throw Error('请提供离线缓存目录、关卡编号及阶段');
const dir=resolve(process.env.KITSUNA_TEST_CLIENT??'release/Kitsuna'),dataDir=dir+'/data/engine';
const data=JSON.parse(fs.readFileSync(dir+'/app/web/data/data.json','utf8'));
const own=svtId=>({svtId,limitCount:4,lv:90,tdLv:1,skillLvs:[10,10,10],appendLvs:[10,10,10,10,10],atkFou:1000,hpFou:1000,cardStrengthens:[0,0,0,0,0],commandCodes:[null,null,null,null,null]});
process.env.KITSUNA_QUEST_CACHE=cacheDir;process.env.KITSUNA_OFFLINE='1';const engine=new EnginePool({exe:dir+'/engine/kitsuna-engine.exe',dataDir,cacheDir,workers:1});
try{
 await engine.start();

const forms=combatForms(dataDir,data);
let waves;const roster=[];
let total=0, bad=[], warnings=[], changes=[];
const costumes=data.servants.flatMap(s=>s.forms.flatMap(f=>f.appearances.map(x=>x.costume).filter(Boolean)));
for(const sv of data.servants){
 const seen=new Set();
 for(const f of forms(sv.id,own(sv.id),{costumes})){
   if(seen.has(f.key))continue;seen.add(f.key);
   const r=await engine.request({mode:'probe',quest,team:[{...own(sv.id),battleForm:f.battleForm}],mysticCode:null,options:{}});
   total++;
   if (r.ok && r.profile){
     waves??=r.waves;
     const p=settleBranches(r.profile);
     roster.push({...p,id:total,person:sv.id,rarity:sv.r,tdLv:1,...(p.npForms?.length&&{npForms:p.npForms.map(v=>settleBranches(v))})});
   }
   if(!r.ok||!r.profile)bad.push([sv.id,sv.cn,f.battleForm,r.error]);
   if(r.probeErrors?.length)warnings.push([sv.id,sv.cn,f.battleForm,r.probeErrors]);
   if(r.profile?.npForms?.length)changes.push([sv.id,sv.cn,f.battleForm,r.profile.td,...r.profile.npForms.map(p=>[p.td,p.aoe,p.change])]);
 }
}
if (!roster.length) throw Error('没有成功试伤，检查关卡缓存和引擎。');
const reading=readQuest({waves,roster});
if(reading.sheet.length!==roster.length)throw Error('部分形态未保留在读本表');
const summary={quest,total,read:reading.sheet.length,failed:bad.length,warnings:warnings.length,variants:changes.length,seconds:process.uptime()};
if(output)fs.writeFileSync(output,JSON.stringify({summary,bad,warnings,changes},null,2));
console.log(summary);
if(bad.length||warnings.length){console.error(bad.slice(0,3),warnings.slice(0,3));process.exitCode=1}
}finally{engine.stop()}
