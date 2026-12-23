import {useEffect,useRef,useState} from 'preact/hooks';
import {questCategory} from '../core/input.js';
import {scoreOf} from '../core/bond.js';
import {withRearRange} from '../solver/practicalSettings.js';
import {pureBondInput} from '../solver/pureBond.js';

// 和「只算羁绊」按钮相同的账号、关卡、后排范围和六格。战斗候选、参考线及手填特例不改变对照榜。
export function comparisonInput({data,s,settings,quest,restr,account}) {
  const rs=withRearRange(s,{data,quest,restr,questCategory});
  return pureBondInput(data,{...rs,bondAsOf:settings.bondAsOf,mode:settings.mode,
    targetId:settings.targetId,topN:1000},quest,restr,account);
}

export function indexScores(scores,mode) {
  const first=new Map();
  scores.forEach((score,i)=>{if(!first.has(score))first.set(score,i+1)});
  return {first,count:scores.length,mode};
}

function entryScore(ranks,entry) {
  if (!ranks?.count || !entry) return null;
  let score=entry.score;
  if (ranks.mode!=='target') score=entry.bond;
  else if (!Number.isSafeInteger(score)&&Number.isSafeInteger(entry.totalBond))
    score=scoreOf('target',entry.totalBond,entry.bond,entry.totalBond-entry.bond);
  return Number.isSafeInteger(score)?score:null;
}

export function matchingRank(ranks,entry) {
  return ranks?.first?.get(entryScore(ranks,entry))??null;
}

export function RankChip({ranks,entry}){
  const position=matchingRank(ranks,entry);
  if(!position) {
    const score=entryScore(ranks,entry);
    if(score==null||score<=ranks.first.keys().next().value)return null;
    return <span class="chip info" title="手填调整、助战替位等可能改变范围。这个分数超过开算时只算羁绊的最高分，不能套用原榜名次。">高于原纯羁绊榜最高分</span>;
  }
  const title='同一轮「只算羁绊」的同分最前名次。只对比分数，不代表前排、礼装或阵容相同。';
  return <span class={position===1?'chip ok':'chip info'} title={title}>
    {position===1?(ranks.mode==='target'?'已达纯羁绊榜最高分':'已达纯羁绊最高值'):'与纯羁绊榜第 '+position+' 名同分'}
  </span>;
}

export function RankNote({ranks}) {
  if(!ranks)return null;
  const {count,running,error,timedOut,mode}=ranks;
  if(error)return <p class="small muted">纯羁绊对照暂不可用。{error}</p>;
  if(!count)return <p class="small muted">{running?'正在核对纯羁绊最高值…':
    timedOut?'10 秒内未确认纯羁绊最高值，本轮不标名次。':'当前条件下，纯羁绊榜没有可对照的方案。'}</p>;
  const score=ranks.first.keys().next().value;
  const target=mode==='target',scale=scoreOf('target',0,1,0);
  const highest=target?('目标 '+Math.floor(score/scale).toLocaleString('zh-CN')+'，其余 '+(score%scale).toLocaleString('zh-CN')):score.toLocaleString('zh-CN');
  return <p class="small muted">纯羁绊最高 {highest} · 已确认{count===1?'第 1 名':'前 '+count.toLocaleString('zh-CN')+' 套'}
    {running?'，继续核对中…':timedOut?'（已到 10 秒上限）':''}。按「只算羁绊」的方案分组，同分标最前名次。{target&&'先比目标，再比其余从者。'}</p>;
}

// 只在点击开算时创建一份。后续主搜索发榜、重新核验、暂停与继续只读取分数索引。
export function createRankLookup(publish, makeWorker=()=>new Worker(new URL('../core/worker.js',import.meta.url),{type:'module'})) {
  let active;
  function stop() {
    const job=active;
    active=null;
    if(job){clearTimeout(job.timer);job.worker?.terminate()}
  }
  function start(token,input) {
    if (!token || active?.token===token)return;
    stop();
    const job=active={token};
    const until=Date.now()+10000;
    let index=indexScores([],input.settings.mode);
    const send=(running,extra={})=>{
      if(active!==job||job.done)return;
      if(!running){
        job.done=true;
        clearTimeout(job.timer);
        job.worker?.terminate();
        job.worker=null;
      }
      publish({token,...index,running,...extra});
    };
    try{
      const {inp,error}=comparisonInput(input);
      if(error)return send(false,{error});
      const w=job.worker=makeWorker();
      w.onmessage=({data})=>{
        if(active!==job||job.done||data.id!==token)return;
        const {ok,res,progress}=data;
        if(!ok||res?.error)return send(false,{error:res?.error??'未能完成对照。'});
        index=indexScores(res.scores,inp.mode);
        send(!!progress,{timedOut:!!res.stats?.timedOut});
      };
      w.onerror=()=>send(false,{error:'对照计算中断。'});
      job.timer=setTimeout(()=>send(false,{timedOut:true}),Math.max(0,until-Date.now()));
      send(true);
      w.postMessage({id:token,inp,bondRanks:true,until:until-50});
    }catch(e){send(false,{error:e.message})}
  }
  return {start,stop};
}

export function useBondRanks() {
  const [ranks,setRanks]=useState(null);
  const ref=useRef(null);
  if(!ref.current)ref.current=createRankLookup(setRanks);
  useEffect(()=>()=>ref.current.stop(),[]);
  return {start:ref.current.start,stop:ref.current.stop,forRun:token=>token&&ranks?.token===token?ranks:null};
}
