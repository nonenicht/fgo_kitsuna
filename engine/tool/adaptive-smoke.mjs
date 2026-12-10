// 从项目根目录运行。使用合成账号和刻意放大的增益，只验证整条链路。首次入榜后主动停止。
import fs from 'node:fs';
import {jointSearch} from '../../src/solver/search.js';
import {EnginePool} from '../../src/solver/engine.js';
import {mysticCodeOptions} from '../../src/solver/mystic.js';
const data=JSON.parse(fs.readFileSync('public/data/data.json')),dataDir=process.env.KITSUNA_DATA;
const ids=[2800100,2801100,2800900,100100,100200],ce=9400340;
const account={v:1,kind:'kitsuna-account',region:'JP',servants:Object.fromEntries(ids.map(id=>[id,{svtId:id,userSvtId:id,lv:120,limitCount:4,tdLv:5,skillLvs:[10,10,10],appendLvs:[0,10,0,0,0],atkFou:2000,hpFou:2000,grails:0,cardStrengthens:[0,0,0,0,0],commandCodes:Array(5).fill(null),inStorage:false,copies:1,grand:null}])),ces:{[ce]:{count:3,lv:100,limitCount:4}},mysticCodes:{1:10,40:10,110:10},bond:{},classBoards:{},classStats:{},warnings:[],grands:[]};
const engine=new EnginePool({exe:process.env.KITSUNA_ENGINE,dataDir,cacheDir:process.env.KITSUNA_CACHE,workers:2});
try{
 await engine.start();
 const ctl=new AbortController(),events=new Map();
 const history=()=>({wrap(){},add(e){events.set(e.stage,(events.get(e.stage)??0)+1)},summary(){return {total:[...events.values()].reduce((n,x)=>n+x,0)}}});
 const r=await jointSearch({history,data,account,questId:94139009,phase:1,engine,mysticCodes:mysticCodeOptions(dataDir,account.mysticCodes).all,
 settings:{costLimit:200,rankMode:'party',supportMode:'list',friendCEs:[],battleCEs:[ce]},
 locks:{ownSlots:{4:ids[3],5:ids[4]},anyCells:{0:ce,1:ce,2:ce},supportSlot:6,supportIds:[ids[0]]},
 tiers:['current'],targetTier:'current',targetScope:'global',topN:1,targetRank:1,proveHands:true,practical:true,simpleRules:true,
 battleOptions:{coverage:100,extraBuffs:Object.fromEntries(ids.map(id=>[id,{atk:1000,power:1000}]))},
 signal:ctl.signal,budgetMs:120000,onProgress:x=>{if(x.tiers.current.results.length)ctl.abort()}});
 const v=r.tiers.current.results[0]?.verification;
 console.log({events:Object.fromEntries(events),bondChanges:r.stats.waveSearch.bondChanges});
 if(!events.has('已验证羁绊')||!events.has('试跑反馈')||r.stats.waveSearch.service.weights[0]!==.30)process.exitCode=1;
 console.log({reason:r.stats.stopReason,attempts:r.stats.waveSearch?.attempts,solved:r.stats.waveSearch?.solvedFamilies,verified:v?.replayVerified,coverage:v?.coverageFraction,service:r.stats.waveSearch?.service});
 if(!v?.replayVerified||String(v.coverageFraction)!=='1,1')process.exitCode=1;
}finally{engine.stop()}
