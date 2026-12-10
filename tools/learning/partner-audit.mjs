// 在项目根目录运行。参数为源码根目录、引擎数据目录、活动分区。全程离线。
import fs from 'node:fs';
import path from 'node:path';

const [root, dir, split = 'train'] = process.argv.slice(2);

import {pathToFileURL} from 'node:url';
const imp=p=>import(pathToFileURL(path.resolve(root,p)));
const X = await imp('src/solver/experience.js');
const { settleBranches } = await imp('src/solver/margins.js');
const dataset = JSON.parse(fs.readFileSync('.cache/learning/dataset.json', 'utf8'));
const probesDir = '.cache/learning/probes';

// 当前敌方版本：引擎缓存里关卡阶段数据的最后一个版本
function currentHashes() {
  const file = '.cache/learning/hashes.json';
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  throw Error('缺少 hashes.json');
}
const hashes = currentHashes();

// 读入一个关卡：账号五星的试伤和真实三人组
export function loadQuest(q) {
  const file = path.join(probesDir, `q${q.questId}.json`);
  if (!fs.existsSync(file)) return null;
  const pr = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!pr.waves?.length) return null;
  const own = new Map(Object.entries(pr.probes).map(([id, x]) => [+id, { ...settleBranches(x.profile), rarity: 5, tdLv: 5 }]));
  const cur = hashes[q.questId + '/1'];
  const trios = new Map();
  for (const t of q.teams) {
    if (!t.allFive || cur && t.enemyHash !== cur || t.turns.length !== pr.waves.length) continue;
    const drivers = t.drivers.filter((d) => own.has(d));
    if (!drivers.length) continue;
    const key = t.trio.join(',') + '|' + t.final;
    const x = trios.get(key) ?? { trio: t.trio, final: t.final, drivers, owned: t.trio.every((d) => own.has(d)), n: 0, cd: false, recast: false };
    x.drivers=[...new Set([...x.drivers,...drivers])]; x.n++; x.cd ||= t.labels.cd; x.recast ||= t.labels.recast;
    trios.set(key, x);
  }
  if (!trios.size) return null;
  return { questId: q.questId, waves: pr.waves, own, trios: [...trios.values()] };
}

const {mysticCodeOptions}=await imp('src/solver/mystic.js');
const ids=JSON.parse(fs.readFileSync(path.join(dir,'mysticCodes.json')));
const codes=mysticCodeOptions(dir,Object.fromEntries(ids.map(x=>[x.id,10]))).all;
const cuts=[1,10,20,100],stats={},times=[],first=[],pages=[];
import {createHash} from 'node:crypto';
const prefix=createHash('sha256');
const actual=process.argv.includes('--pages');
for(const q of dataset.quests.filter(q=>split==='all'||q.split===split)){
  const Q=loadQuest(q);if(!Q)continue;
  const seen=new Map(),best=new Map();
  for(const t of Q.trios){
    if(!t.owned||new Set(t.trio).size!==3)continue;
    const key=[...t.trio].sort((a,b)=>a-b).join(',');
    const r=best.get(key)??{rank:Infinity,cd:false,multi:false};
    for(const d of t.drivers){
      const face=t.final==='card',k=d+'/'+face;
      if(!seen.has(k)){
        const start=performance.now(),rank=new Map();
        for(const s of X.driverSeeds({waves:Q.waves,own:Q.own,support:new Map(),codes},d,face,320)){
          const z=s.P.join(',');if(!rank.has(z))rank.set(z,rank.size+1);
        }
        times.push(performance.now()-start);seen.set(k,rank);
      }
      r.rank=Math.min(r.rank,seen.get(k).get(key)??Infinity);
    }
    r.cd ||= t.recast||t.cd;r.multi ||= t.final==='npMulti';best.set(key,r);
  }
  if(actual&&best.size){
    // 模拟首次预取四页，后续恢复正常轮转。没有实战反馈，也没有羁绊剪枝。
    let warm=true;
    const started=performance.now(),gen=X.experiencePages({waves:Q.waves,own:Q.own,codes,lazyMixed:true,warming:()=>warm});
    const unique=new Set();
    for(let n=0;n<400&&unique.size<150;n++){
      const r=gen.next();if(r.done)break;
      for(const x of r.value)if(unique.size<150)unique.add(x.P.join(','));
      if(warm)prefix.update(JSON.stringify(r.value.map(x=>[x.P,x.actors,x.sup,x.cardWaves])));
      if(n===3){first.push(performance.now()-started);warm=false}
    }
    pages.push({hits:[...unique].filter(x=>best.has(x)).length,n:unique.size,ms:performance.now()-started});
  }
  for(const kind of ['all','cd','multi']){
    const rows=[...best.values()].filter(x=>kind==='all'||x[kind]);if(!rows.length)continue;
    const s=stats[kind]??={quests:0,n:0,hits:cuts.map(()=>0),macro:cuts.map(()=>0)};
    s.quests++;s.n+=rows.length;
    cuts.forEach((k,i)=>{const h=rows.filter(x=>x.rank<=k).length;s.hits[i]+=h;s.macro[i]+=h/rows.length});
  }
}
for(const s of Object.values(stats))s.macro=s.macro.map(x=>+(100*x/s.quests).toFixed(2));
times.sort((a,b)=>a-b);
const median=a=>a.sort((x,y)=>x-y)[a.length>>1];
if(actual)console.log(JSON.stringify({prefix:prefix.digest('hex').slice(0,16),pages:pages.length,hits:pages.reduce((s,x)=>s+x.hits,0),
  firstMs:median(first),pagesMs:median(pages.map(x=>x.ms))}));
console.log(JSON.stringify({split,cuts,stats,codes:codes.length,scans:times.length,medianMs:times[times.length>>1]}));
