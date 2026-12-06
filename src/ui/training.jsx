import { useEffect, useRef, useState } from 'preact/hooks';
import { codeNames } from '../solver/trainingCatalog.js';
import { TIERS, TIER_NAMES } from '../solver/tiers.js';
import {ReplayHands,ScoreDetails,Trace} from './battle-details.jsx';

export function TrainingOptions({value={},onChange,disabled}){
  const v=value??{}, patch=x=>onChange({...v,...x});
  const [pick,setPick]=useState(''), [filter,setFilter]=useState('');
  const codes=v.codes??{}, source=v.codeSource??'';
  const set=(id,n)=>{
    const next={...codes};
    if(n>0) next[id]=n; else delete next[id];
    patch({codes:next});
  };
  return <details>
    <summary>培养与纹章 · {v.expanded?'搜索档内变化':'常规预设'}</summary>
    <fieldset disabled={disabled}>
      <label><input type="checkbox" checked={!!v.expanded} onChange={e=>patch({expanded:e.currentTarget.checked})}/> 联合搜索也检查档内配置</label>
      <p class="small">默认按各档常规值验证，礼装等级和纹章不动。展开后允许改变等级、技能、任选 Append、芙芙、礼装等级和逐卡强化。每个配置都重新寻找打法，耗时可能显著增加。结果下方也可单独做精细降配。</p>
      <label>档内搜索的纹章来源 <select value={source} onChange={e=>patch({codeSource:e.currentTarget.value||undefined})}>
        <option value="">沿用账号设置，有库存时允许调配</option>
        <option value="fixed">固定原卡位</option><option value="account">账号总库存</option>
        <option value="custom">独立库存</option>
      </select></label>
      {source==='custom'&&<div>
        <p class="small">填写可调配总数，含已装备和已锁定的副本。原配置始终保留。改动纹章时整队须满足数量限制。</p>
        <input placeholder="按名称或 ID 筛选" value={filter} onInput={e=>setFilter(e.currentTarget.value)}/>
        <select value={pick} onChange={e=>setPick(e.currentTarget.value)}>
          <option value="">请选择纹章</option>
          {Object.entries(codeNames).filter(([id,n])=>(id+n).includes(filter)).map(([id,n])=><option value={id}>{n} · {id}</option>)}
        </select>
        <button type="button" disabled={!pick} onClick={()=>set(pick,(codes[pick]??0)+1)}>添加</button>
        {Object.entries(codes).map(([id,n])=><div key={id}><label>{codeNames[id]??id} × <input type="number" min="0" step="1" value={n} onChange={e=>set(id,+e.currentTarget.value)}/></label>
          <button type="button" onClick={()=>set(id,0)}>移除</button></div>)}
      </div>}
      <p class="small">保留账号锁定项和已投入的培养。T1 基础每骑最多提高三个 Append，额外档开放全部及等级至 100。高投入再开放金芙芙、等级至 120 和逐卡强化。宝具等级、冠位资格、突破和助战配置固定。未核对素材、硬币、圣杯、开孔及资格，新增培养均是假设。</p>
    </fieldset>
  </details>;
}

const name=(data,id)=>{const s=data.servants.find(x=>x.id===id);return s?.cn||s?.jp||id;};
const describe=row=>row.complete?'已核对整个允许范围':row.withinTierProven?'最低档及该档投入已证':row.lowestTierProven?'已证最低档，档内仍可能降配':'仍有未决配置';
export function TrainingRefine({runLocal,onFavorite,data,entry,quest,training,locks,account:snapshot}){
  const [minutes,setMinutes]=useState(''),[ceiling,setCeiling]=useState(entry.lowestTier);
  const [result,setResult]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const active=useRef(null);
  useEffect(()=>()=>active.current?.controller.abort(),[]);
  if(!entry.currentTeam||!entry.battleTeam||entry.verification?.kind!=='byHand') return null;
  const post=(url,input,signal)=>fetch('/__kitsuna/'+url,{method:'POST',credentials:'omit',redirect:'error',signal,
    headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
  async function stop(){
    try{
      const r=await post('stop',{runToken:active.current.runToken});
      if(!r.ok) throw Error(await r.text());
    }catch(e){setError(e.message);}
  }
  async function start(){
    const job={runToken:crypto.randomUUID(),controller:new AbortController()};
    active.current=job;setBusy(true);setError('');
    try{
      const a=snapshot;
      if(!a) throw Error('请先保存账号');
      const account=Object.fromEntries(['kind','region','servants','ces','bond','mysticCodes','classBoards','grands','classStats','classStatsEstimated','training','commandCodes'].map(k=>[k,a[k]]));
      const body={runToken:job.runToken,account,version:data.generatedAt,
        refine:{entry,quest,training,locks,ceiling,minutes:minutes===''?null:+minutes}};
      // The original full strategy is an optional warm start. If too large
      // for loopback IPC, re-solve the seed in the same unrestricted model.
      if(new Blob([JSON.stringify(body)]).size>15*1024*1024)
        body.refine.entry={...entry,verification:{kind:'byHand',plan:entry.verification.plan}};
      const r=await post('solve',body,job.controller.signal);
      if(!r.ok) throw Error(await r.text());
      const reader=r.body.getReader(),decoder=new TextDecoder();
      let text='';
      while(true){
        const chunk=await reader.read();
        if(chunk.done) throw Error('复核连接中断，保留最后一次结果');
        const lines=(text+decoder.decode(chunk.value,{stream:true})).split('\n');
        text=lines.pop();
        for(const line of lines){
          const msg=JSON.parse(line);
          if(msg.type==='error') throw Error(msg.message);
          if(msg.result) setResult(msg.result);
          if(msg.type==='done') return;
        }
      }
    }catch(e){if(!job.controller.signal.aborted)setError(e.message);}
    finally{if(active.current===job){active.current=null;setBusy(false);}}
  }
  return <details>
    <summary>精细降配与纹章分配</summary>
    <p class="small">固定本条出击阵容、礼装种类、助战及魔术礼装，允许重新选择打法。只比较此出击条件下的培养，保留各项投入互有高低的方案。同成本仅留一套。请先停止主搜索。切换结果前请保存所需信息。</p>
    <label>最高档 <select disabled={busy} value={ceiling} onChange={e=>setCeiling(e.currentTarget.value)}>
      {TIERS.map(t=><option value={t}>{TIER_NAMES[t]}</option>)}
    </select></label>
    <label>分钟 <input disabled={busy} type="number" min="0" step="any" placeholder="留空不限时" value={minutes} onInput={e=>setMinutes(e.currentTarget.value)}/></label>
    <button type="button" onClick={busy?stop:start}>{busy?'停止并保留结果':'开始精细降配'}</button>
    {error&&<p class="warn">{error}</p>}
    {result&&<section aria-live="polite">
      <p>{busy?'计算中':result.stopped==='cancelled'?'已停止':result.stopped==='budget'?'预算已到':'本次结束'} · {describe(result)} · 已试 {result.stats.started} 套，排除 {result.stats.excluded} 套，分片待续 {result.pending}，未判定 {result.openUnknown}</p>
      {result.openUnknown>0&&<p class="warn">{result.reason}</p>}
      {!result.rows.length&&<p>{result.complete?'允许范围内已证无解':'尚未验证出可行配置'}</p>}
      {result.rows.map((row,i)=><details key={JSON.stringify(row.cost)}>
        <summary>{i+1} · {TIER_NAMES[row.tier]} · {row.changes.length?'假设可培养，资源及资格未核对':'无需新增培养'}</summary>
        {row.changes.map(x=><p>{name(data,x.svtId)} · {x.changes.join('，')}</p>)}
        <ScoreDetails entry={{...entry,battleTeam:row.team}}/>
        <Trace trace={row.verification.trace}/>
        <ReplayHands {...{data,quest,locks,runLocal,busy}} account={snapshot} entry={{...entry,battleTeam:row.team,verification:row.verification}}/>
        {onFavorite&&<button type="button" onClick={()=>onFavorite({quest,locks,version:data.generatedAt,entry:{...entry,battleTeam:row.team,training:row.changes,lowestTier:row.tier,lowestTierProven:false,verification:row.verification}})}>收藏降配方案和策略</button>}
        <button type="button" onClick={()=>{
          const url=URL.createObjectURL(new Blob([JSON.stringify({quest,locks,training,entry:{...entry,battleTeam:row.team,training:row.changes,lowestTier:row.tier,lowestTierProven:false,verification:row.verification}})],{type:'application/json'}));
          const a=document.createElement('a');a.href=url;a.download='kitsuna-training-'+(i+1)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
        }}>保存本套配置和复核策略</button>
      </details>)}
    </section>}
  </details>;
}
