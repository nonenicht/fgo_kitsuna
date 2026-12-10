// 使用独立的既有三面样例，检查探针快照和操作派发。
import {spawn} from 'node:child_process';import {createInterface} from 'node:readline';import assert from 'node:assert/strict';
import {schedule,shortlist} from '../../src/solver/temporal.js';
import {mysticCodeOptions} from '../../src/solver/mystic.js';
const data=process.env.KITSUNA_DATA??'D:/dev/chaldea-data/dist',codes=mysticCodeOptions(data,{1:10,40:10,110:10}).all;
const team=[2800100,2801100,2800900].map(svtId=>({svtId,lv:120,limitCount:4,tdLv:5,skillLvs:[10,10,10],appendLvs:[0,10,0,0,10],atkFou:2000,ce:{id:9400340,lv:100,limitBreak:true},classBoard:'full'}));
const base={quest:{id:94139009,phase:1},team,options:{hands:true,extraBuffs:Object.fromEntries(team.map(s=>[s.svtId,{atk:1000,power:1000}]))}};
function end(g){let r;do{r=g.next()}while(!r.done);return r.value}
{
 const exe=process.env.KITSUNA_ENGINE;assert(exe,'请指定 KITSUNA_ENGINE');
 const c=spawn(exe,['--serve',data,process.env.KITSUNA_CACHE??'D:/dev/engine-cache'],{windowsHide:true,stdio:['pipe','pipe','inherit']});
 const it=createInterface({input:c.stdout})[Symbol.asyncIterator](),read=async()=>JSON.parse((await it.next()).value);
 const ask=async q=>{c.stdin.write(JSON.stringify({...base,...q})+'\n');const r=await read();assert(r.ok,r.error);return r};
 try{
 await read();const times=[];
 for(let i=0;i<5;i++){const r=await ask({mode:'suggestWaves',waveActors:[0,1,2],mysticCode:{id:1,level:10},budgetSeconds:4});assert.equal(r.status,'hint');times.push(r.ms)}
 console.log(exe,times);
 let matched=0;
 const ps=[];let waves;
 for(const a of team){const r=await ask({mode:'probe',team:[a]});assert.deepEqual(r.profile.reload[0].slots,[1,1,1]);ps.push(r.profile);waves=r.waves;console.log(JSON.stringify([r.profile.timing,r.profile.reload,r.profile.initial]))}
 const q=end(shortlist(ps,waves,codes));for(const {order,m} of q.slice(0,5)){
 const plans=end(schedule(ps,waves,order,m)).slice(0,5);const r=await ask({mode:'suggestWaves',waveActors:order,mysticCode:{id:m.id,level:10},schedules:plans.map(({steps})=>({steps})),budgetSeconds:2});
 const match=plans.find(p=>JSON.stringify(p.steps.map(x=>[x.wave,x.owner,x.skill]))===JSON.stringify(r.plan?.flatMap(w=>w.skills.map(s=>[w.wave,s.svt??null,s.skill??s.mc]))));
 if(match)matched++;console.log(order,m.id,r.status,r.ms,!!match,r.obstacle,r.warning);
 }
 assert(matched>0,'没有生成与真实执行一致的时序');
 }finally{c.stdin.end();c.kill()}
}

