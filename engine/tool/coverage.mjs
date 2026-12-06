// 离线生成按 JP quest/phase 的候选和缺口清单。没有下载，也不把数据存在判为验证通过。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../../',import.meta.url));
const dist=process.env.KITSUNA_DATA??'D:/dev/chaldea-data/dist';
const cache=process.env.KITSUNA_CACHE??'D:/dev/engine-cache';
const shared=process.env.KITSUNA_QUEST_CACHE??path.join(root,'.cache/quest');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const version=read(path.join(dist,'version.json'));
const ui=read(path.join(root,'public/data/data.json'));
const labels=new Map();
for(const q of ui.quests)for(const id of [q.id,...q.alt??[]])labels.set(id,q);
const rows=new Map();
function* chunks(kind){
  const files=fs.readdirSync(dist).filter(x=>new RegExp('^'+kind+'(?:[.]\\d+)?[.]json$').test(x)).sort();
  if(!files.length)throw Error('缺少 '+kind);
  for(const f of files)yield* read(path.join(dist,f));
}
const pointEvents=new Set([...chunks('events')].filter(e=>e.pointBuffs?.length).map(e=>e.id));
for(const w of chunks('wars'))for(const s of w.spots??[])for(const q of s.quests??[]){
  const label=labels.get(q.id),lv=q.recommendLv;
  const repeat=['repeatLast','resetInterval'].includes(q.afterClear);
  const grand=/冠位研鑽戦/.test(q.name)&&lv==='100★★★';
  const ordeal=label?.kind==='ordeal'||(w.id===401&&q.consume===40&&repeat);
  const event=!!w.eventId||ui.wars[w.id]?.cat==='event';
  if(!grand&&!ordeal&&!(event&&['90+','90++'].includes(lv)))continue;
  const scope=!q.phases?.length?'reviewMissingPhase':/高難易度/.test(q.name)?'excludedChallenge':
    !repeat?'reviewNonRepeat':grand?'requiredGrand':ordeal?'ordinary':
    q.flags?.includes('raid')||/・ハント|ハンティング/.test(q.name+' '+w.name)?'optionalRaidHunt':'requiredEvent';
  for(const phase of q.phases?.length?q.phases:[null]){
    const key=q.id+'/'+phase;
    rows.set(key,{scope,required:scope.startsWith('required'),eventId:w.eventId??null,war:w.id,
      event:w.eventName||w.longName||w.name,group:grand?(label?.groupJp??q.name.match(/〔(.+?)〕/)?.[1]):null,
      id:q.id,phase,difficulty:lv,name:q.name,type:q.type,afterClear:q.afterClear,
      closed:q.closedAt<=version.timestamp,flags:q.flags??[],listedEnemies:q.phasesWithEnemies?.includes(phase)??null,
      uiId:label?.id??null,uiBond:label?.ph?.find(x=>x[0]===phase)?.[1]??null,
      uiRestrictions:label?.r?.[phase]??null,validation:'notAudited',gaps:[]});
  }
}
const complete=q=>q?.stages?.length&&q.stages.every(w=>w.enemies?.length);
const variants={};
function inspect(r,q,source){
  r.source=source;
  if(!complete(q)){r.gaps.push('incompleteStage');return;}
  const enemies=q.stages.flatMap(w=>w.enemies);
  const scripts=enemies.flatMap(e=>Object.keys(e.originalEnemyScript??e.enemyScript??{}));
  r.waves=q.stages.map(w=>w.enemies.length);
  r.enemyClasses=q.className??[];
  r.aiIds=[...new Set(enemies.flatMap(e=>e.ai?.aiId?[e.ai.aiId]:[]))];
  r.scripts=[...new Set(scripts)].sort();
  // Presence flags identify review work. A script key alone does not establish
  // its effect, nor does a long enemy list imply simultaneous field occupancy.
  const stageKeys=[...new Set(q.stages.flatMap(w=>Object.keys(w.originalScript??w.script??{})))].sort();
  r.mechanics={
    stageKeys,
    fieldAiWaves:q.stages.filter(w=>w.fieldAis?.length||w.originalScript?.aiFieldIds?.length).map(w=>w.wave),
    overThreeWaves:q.stages.filter(w=>w.enemies.length>3).map(w=>w.wave),
    enemyRoles:[...new Set(enemies.map(e=>e.roleType??'normal'))].sort(),
    enemyDecks:[...new Set(enemies.map(e=>e.deck??'enemy'))].sort(),
    eventPointBuffs:pointEvents.has(r.eventId),
  };
  r.restrictions=q.restrictions?.length??0;
  r.fields=q.individuality??[];
  r.enemyHash=q.enemyHash??null;
  r.variants=q.availableEnemyHashes?.length??0;
  if(r.variants>1)variants[r.id+'/'+r.phase]={current:r.enemyHash,hashes:q.availableEnemyHashes};
  if(r.variants>1)r.gaps.push('checkEnemyVariants');
  if(r.scope==='requiredGrand'&&r.waves.length!==1)r.gaps.push('grandWaveCount');
  if(enemies.some(e=>!(e.hp>0)||!e.svt?.id))r.gaps.push('checkEnemyStats');
}
for(const q of chunks('questPhases')){
  const r=rows.get(q.id+'/'+q.phase);
  if(r)inspect(r,q,'dist');
}
for(const [key,r] of rows){
  if(!r.waves){
    const sha=createHash('sha1').update('https://api.atlasacademy.io/nice/JP/quest/'+key).digest('hex');
    for(const [source,file] of [['engineCache',path.join(cache,sha)],['bondCache',path.join(shared,key.replace('/','_')+'.json')]]){
      if(!fs.existsSync(file))continue;
      try{
        const q=read(file);
        if(q.id!==r.id||q.phase!==r.phase)throw Error();
        inspect(r,q,source);
      }catch{r.gaps.push('invalidCache');}
      if(r.waves)break;
    }
  }
  if(!r.source)r.gaps.push('noLocalStage');
  if(r.uiBond==null)r.gaps.push('noUiBond');
  if(!r.uiRestrictions)r.gaps.push('noUiRestrictions');
  if(r.uiRestrictions?.notes?.length)r.gaps.push('unhandledRestrictions');
  if(r.uiRestrictions?.npcSupport)r.gaps.push('needsNpcSupport');
  if(r.scope.startsWith('review'))r.gaps.push('checkScope');
  if(!r.listedEnemies)r.gaps.push('noEnemyPhaseMarker');
  if(r.required||r.scope==='ordinary')r.gaps.push('mechanicsNotAudited');
}
const entries=[...rows.values()].sort((a,b)=>a.id-b.id||a.phase-b.phase);
const summary={};
for(const r of entries){
  const a=summary[r.scope]??={phases:0,withStages:0,noUiBond:0,variants:0,withScripts:0,withAi:0,withStageScripts:0,withFieldAi:0,withOverThree:0,withPointBuffs:0};
  a.phases++;if(r.waves)a.withStages++;if(r.uiBond==null)a.noUiBond++;if(r.variants>1)a.variants++;
  if(r.scripts?.length)a.withScripts++;if(r.aiIds?.length)a.withAi++;
  if(r.mechanics?.stageKeys.length)a.withStageScripts++;
  if(r.mechanics?.fieldAiWaves.length)a.withFieldAi++;
  if(r.mechanics?.overThreeWaves.length)a.withOverThree++;
  if(r.mechanics?.eventPointBuffs)a.withPointBuffs++;
}
const report={jp:version.utc,uiVersion:ui.version,validation:'inventoryOnly',summary,entries};
const out=process.argv[2]??path.join(root,'engine/tool/coverage.json');
fs.writeFileSync(out,JSON.stringify(report).replaceAll('},{"scope":','},\n{"scope":')+'\n');
if(!process.argv[2]){
  const notices={};
  for(const r of entries.filter(r=>r.required||r.scope==='ordinary')){
    const messages=[];
    if(!r.waves)messages.push('本期 JP 数据缺少完整逐面敌人。纯羁绊仍可计算。补入可靠的阶段数据后可重试实战。');
    if(r.flags?.includes('recollection'))messages.push('回忆战可能包含特殊首发、剧情或血条机制，超出普通周回的证明范围。');
    if(r.mechanics?.enemyDecks?.includes('shift'))messages.push('有敌方切换记录，请核对变身、血条和胜利条件。');
    if(r.mechanics?.overThreeWaves?.length)messages.push('至少一面有超过三条的敌方记录，请核对后续登场和清场规则。');
    if(r.scripts?.includes('probability_type'))messages.push('有概率脚本。发牌覆盖率不包含敌方随机事件的联合概率。');
    if(messages.length)notices[r.id+'/'+r.phase]=messages;
  }
  fs.writeFileSync(path.join(root,'src/ui/phase-notices.json'),JSON.stringify(notices,null,2)+'\n');
}
if(!process.argv[2])fs.writeFileSync(path.join(root,'src/ui/enemy-variants.json'),JSON.stringify(variants,null,2)+'\n');
console.log(version.utc,summary,out);

