// 离线调参。运行目录为项目根目录。共享答案只在提名完成后计分。
// 参数依次为源码根目录、引擎数据目录、输出目录、阶段、并发数。
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const [root,dir,out,stage='train',workers='3',name]=process.argv.slice(2);
// 固定校准前的软参数，避免将来默认值改变后手工对照也跟着改变。
const legacy={segment:.9,score:'one',wRatio:2,wJoint:1,wEarly:1,wSupply:1};
const base={prior:.22,hybrid:.18,recast:.35,finish:.2,spread:.22,interval:4};
const grid={
  manual:{},strongRepeat:{recast:.8},weakRepeat:{recast:.1},strongCards:{finish:.8},
  weakCards:{finish:.05},measured:{prior:.08,hybrid:.06},partners:{prior:.4,hybrid:.35},
  depth:{spread:.04},breadth:{spread:.55},more:{interval:3},less:{interval:6},
  synergy:{recast:.65,finish:.55,prior:.12,hybrid:.3},
  balance:{spread:.4,recast:.55,finish:.45,interval:3},
  early:{tuning:{wEarly:2,wJoint:2}},supply:{tuning:{wSupply:2,wEarly:1.5}},
  driver:{tuning:{score:'two'}},segment:{tuning:{segment:.8}},cardShare:{share:.3}
};
const file=(s,k)=>path.join(out,s+'-'+k+'.json');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const write=(p,v)=>fs.writeFileSync(p,JSON.stringify(v,null,2));
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
const hash=s=>createHash('sha256').update(s).digest('hex');
const group=q=>q.eventId?'event'+q.eventId:'war'+q.war;
const fold=k=>parseInt(hash(k).slice(0,8),16)%5;
fs.mkdirSync(out,{recursive:true});
async function measure(split,k){
  const imp=p=>import(pathToFileURL(path.resolve(root,'src/solver',p)));
  const {experiencePages}=await imp('experience.js'),{settleBranches}=await imp('margins.js');
  const {mysticCodeOptions}=await imp('mystic.js');
  const codes=mysticCodeOptions(dir,Object.fromEntries(read(path.join(dir,'mysticCodes.json')).map(m=>[m.id,10]))).all;
  const hashes=read('.cache/learning/hashes.json'),groups=new Map(),result=[];
  const {tuning,share,...weights}=grid[k];
  for(const q of read('.cache/learning/dataset.json').quests){
    const g=group(q);
    if(groups.has(g)&&groups.get(g)!==q.split)throw Error('活动跨区 '+g);
    groups.set(g,q.split);
    if(q.split!==split)continue;
    const p='.cache/learning/probes/q'+q.questId+'.json';
    if(!fs.existsSync(p))continue;
    const pr=read(p),waves=pr.waves;if(!waves?.length)continue;
    const own=new Map(Object.entries(pr.probes).map(([id,x])=>[+id,{...settleBranches(x.profile),rarity:5,tdLv:5}]));
    const cur=hashes[q.questId+'/1'],truth=new Map();
    for(const t of q.teams){
      if(!t.allFive||cur&&cur!==t.enemyHash||t.turns.length!==waves.length||!t.drivers.some(d=>own.has(d))||
        new Set(t.trio).size!==3||!t.trio.every(d=>own.has(d)))continue;
      const key=[...t.trio].sort((a,b)=>a-b).join(',');
      const row=truth.get(key)??{cd:false,card:false,multi:false};
      row.cd ||= t.labels.cd||t.labels.recast;row.card ||= t.final==='card';row.multi ||= t.final==='npMulti';
      truth.set(key,row);
    }
    if(!truth.size)continue;
    let warm=true;
    const gen=experiencePages({waves,own,codes,lazyMixed:true,warming:()=>warm,tuning:{...legacy,...tuning},
      partnerWeights:{...base,...weights},cardShare:()=>share??.2});
    const order=new Set(),prefix=[],start=performance.now();
    for(let page=0;page<400&&order.size<150;page++){
      const r=gen.next();if(r.done)break;
      if(warm)prefix.push(r.value.map(x=>[x.P,x.actors,x.sup,x.cardWaves]));
      for(const x of r.value)if(order.size<150)order.add(x.P.join(','));
      if(page===3)warm=false;
    }
    const ms=performance.now()-start;
    const hits=[...order].flatMap((x,i)=>truth.has(x)?[{rank:i+1,...truth.get(x)}]:[]);
    const h=n=>hits.filter(x=>x.rank<=n).length;
    // 同时看能否较早碰到一个已知组，以及前 150 组覆盖的广度。未上传队伍没有负标签。
    const first=hits[0]?.rank??null;
    const score=.35*(first?1/Math.log2(1+first):0)+(.3*h(40)+.35*h(150))/truth.size;
    result.push({id:q.questId,g,n:truth.size,prefix:hash(JSON.stringify(prefix)),first,h40:h(40),h150:h(150),
      cd:hits.filter(x=>x.cd).length,card:hits.filter(x=>x.card).length,multi:hits.filter(x=>x.multi).length,score,ms});
  }
  if(!result.length)throw Error('没有可比关卡');
  write(file(split,k),result);
}
function summary(a){
  const sum=k=>a.reduce((s,r)=>s+r[k],0);
  const groups=[...new Set(a.map(r=>r.g))];
  return {quests:a.length,groups:groups.length,n:sum('n'),hits40:sum('h40'),hits150:sum('h150'),
    found:a.filter(r=>r.first).length,cd:sum('cd'),card:sum('card'),multi:sum('multi'),
    score:mean(groups.map(g=>mean(a.filter(r=>r.g===g).map(r=>r.score)))),
    medianMs:a.map(r=>r.ms).sort((x,y)=>x-y)[a.length>>1]};
}
function compare(a,b){
  if(a.length!==b.length||a.some((r,i)=>r.id!==b[i].id||r.n!==b[i].n))throw Error('样本不一致');
  const x=summary(a),y=summary(b);
  const changed=a.filter((r,i)=>r.prefix!==b[i].prefix).length;
  // 首批必须一致。保留早期覆盖、至少命中一次的关卡数和总命中。
  return {...y,changed,eligible:!changed&&y.hits40>=x.hits40&&y.found>=x.found&&y.hits150>=x.hits150&&y.score>=x.score};
}
function choose(rows,keep){
  const a=rows.manual.filter(keep),scores=Object.fromEntries(Object.entries(rows).map(([k,r])=>[k,compare(a,r.filter(keep))]));
  let best='manual';
  for(const [k,r] of Object.entries(scores))if(r.eligible&&r.score>scores[best].score+1e-9)best=k;
  return {best,scores};
}
async function run(split,keys){
  if(!Number.isInteger(+workers)||+workers<1)throw Error('并发数应为正整数');
  const queue=[...new Set(keys)];
  await Promise.all(Array.from({length:Math.max(1,Math.min(6,+workers||1))},async()=>{
    while(queue.length){
      const k=queue.shift();
      await new Promise((ok,fail)=>{
        const p=spawn(process.execPath,[fileURLToPath(import.meta.url),root,dir,out,'worker',split,k],{stdio:'inherit'});
        p.on('error',fail);p.on('exit',c=>c===0?ok():fail(Error(k+' '+c)));
      });
      console.log(split,k,JSON.stringify(summary(read(file(split,k)))));
    }
  }));
}
if(stage==='worker')await measure(workers,name);
else if(stage==='train'){
  await run('train',Object.keys(grid));
  const rows=Object.fromEntries(Object.keys(grid).map(k=>[k,read(file('train',k))]));
  const cv=[],held=[],baseRows=[];
  for(let i=0;i<5;i++){
    const {best}=choose(rows,r=>fold(r.g)!==i);
    const a=rows.manual.filter(r=>fold(r.g)===i),b=rows[best].filter(r=>fold(r.g)===i);
    if(!a.length)continue;
    cv.push({fold:i,best,base:summary(a),result:compare(a,b)});held.push(...b);baseRows.push(...a);
  }
  const fit=choose(rows,()=>true);
  write(path.join(out,'fit.json'),{grid,...fit,cv,cvBase:summary(baseRows),cvHeld:compare(baseRows,held)});
}else if(stage==='validate'){
  const fit=read(path.join(out,'fit.json')),k=fit.best;
  await run('val',['manual',k]);
  const a=read(file('val','manual')),b=read(file('val',k)),result=compare(a,b);
  const selected=result.eligible&&fit.cvHeld.score>=fit.cvBase.score?k:'manual';
  write(path.join(out,'decision.json'),{candidate:k,base:summary(a),result,selected,parameters:grid[selected]});
}else if(stage==='test'){
  const {selected,candidate}=read(path.join(out,'decision.json'));
  await run('test',['manual',candidate]);
  const a=read(file('test','manual')),b=read(file('test',candidate));
  write(path.join(out,'report.json'),{selected,candidate,base:summary(a),result:compare(a,b)});
}else throw Error('阶段应为 train、validate 或 test');
