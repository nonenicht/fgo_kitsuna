import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url)),cache=process.env.KITSUNA_CACHE??'D:/dev/engine-cache';
const shared=process.env.KITSUNA_QUEST_CACHE??path.join(root,'.cache/quest');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const file=url=>path.join(cache,createHash('sha1').update(url).digest('hex'));
const base='https://api.atlasacademy.io/nice/JP/';
const ids=new Map();
for(const row of read(new URL('./coverage.json',import.meta.url)).entries){
 if(!row.required||!row.mechanics?.fieldAiWaves.length)continue;
 let p=file(base+'quest/'+row.id+'/'+row.phase);
 if(!fs.existsSync(p))p=path.join(shared,row.id+'_'+row.phase+'.json');
 if(!fs.existsSync(p))throw Error('需提供原始阶段 '+row.id);
 for(const w of read(p).stages)for(const ai of w.fieldAis??[]){
   if(!ids.has(ai.id))ids.set(ai.id,new Set());
   ids.get(ai.id).add(row.id);
 }
}
for(const [id,quests] of ids){
 const url=base+'ai/field/'+id,p=file(url);
 try{
 if(!fs.existsSync(p)&&process.argv.includes('--fetch')){
   const data=execFileSync('curl',['--fail','--silent','--show-error','--max-time','15',url],{maxBuffer:8<<20});
   if(!Array.isArray(JSON.parse(data).mainAis))throw Error('缺失 mainAis');
   fs.writeFileSync(p,data,{flag:'wx'});
 }
 const rules=read(p).mainAis.map(x=>({timing:x.timing,probability:x.probability,cond:x.cond,neg:x.condNegative,
   vals:x.vals,act:x.aiAct.type,target:x.aiAct.target,skill:x.aiAct.skillId,
   effects:x.aiAct.skill?.functions?.map(f=>[f.funcType,f.funcTargetType,...(f.buffs??[]).map(b=>b.type)])}));
 console.log(JSON.stringify({id,quests:[...quests],rules}));
 }catch(e){console.log(JSON.stringify({id,quests:[...quests],error:e.message}));process.exitCode=1;}
}

