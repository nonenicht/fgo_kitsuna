// node scripts/bench-first.mjs <release directory> <private solve request.json> <game cache> <new private output directory> [minutes]
// Use the same input and game data for both builds. The output contains private account-specific teams.
import fs from 'node:fs';
import path from 'node:path';
import {fork} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {unpackUpdates} from '../src/ui/hand-strategy.js';

const [release,input,cache,out,limit='30']=process.argv.slice(2);
if(!out || !(Number(limit)>0 && Number.isFinite(Number(limit))))throw Error('需要发布目录、请求 JSON、游戏缓存、新输出目录和可选的正分钟数');
const app=path.resolve(release),home=path.resolve(out);
const request=JSON.parse(fs.readFileSync(input,'utf8'));
fs.mkdirSync(home,{mode:0o700});
fs.cpSync(cache,path.join(home,'cache'),{recursive:true});
const unpack=unpackUpdates();
const start=performance.now();
const child=fork(path.join(app,'app/solver-worker.js'),[],{windowsHide:true,env:{
  ...process.env,KITSUNA_HOME:home,KITSUNA_OFFLINE:'1',KITSUNA_CACHE:path.join(home,'cache'),
  KITSUNA_DATA:path.join(app,'data/engine'),KITSUNA_SITE_DATA:path.join(app,'app/web/data/data.json'),
  KITSUNA_ENGINE:path.join(app,'engine/kitsuna-engine.exe'),
}});
let done=false,first=false;
child.on('exit',code=>{if(code!==0||!done)process.exitCode=1;});
child.on('message',m=>{
  if(m.type==='error')console.error(m.message);
  if(!m.result)return;
  const wallMs=Math.round(performance.now()-start),r=unpack(m);
  const scope=r.stats.targetScope,board=r.preferred?.[scope]??r;
  const tier=board.tiers[r.stats.targetTier]??board.tiers.current;
  const best=tier.results[0];
  const row={wallMs,searchMs:r.stats.ms,firstAnyMs:r.stats.firstPassMs,scope,
    best:best?.bond??null,upper:board.initialUpper,bounds:tier.rankBounds[0]??null,
    checkpoint:r.checkpoint,stop:r.stats.stopReason};
  fs.appendFileSync(path.join(home,'progress.jsonl'),JSON.stringify(row)+'\n');
  if((best&&!first)||m.type==='done')console.log(row);
  first ||= !!best;
  if(m.type==='done'){
    fs.writeFileSync(path.join(home,'result.json'),JSON.stringify(r),{mode:0o600});
    done=true;
  }
});
child.send({...request,checkpointId:randomUUID(),resume:false,minutes:Number(limit),
  unlimited:false,substitutes:0,compactStrategies:true});

