import {useEffect,useRef,useState} from 'preact/hooks';
import {allocate,ceAdjustable,sOf,requiredFouAtk} from '../solver/refineAtk.js';
import {cheapest,pinMatches} from '../solver/refineSelection.js';
import {svtName,Face,ceLabel} from './common.jsx';
import {RefinedPlan} from './refined-plan.jsx';
import {rangesOf} from '../planner/refineStages.js';

const emptyPins=()=>[null,null,null];
export function LinkedPanel({data,entry,model,seed,initialTable,linkedSource,request,busy}){
  const [table,setTable]=useState(null),[row,setRow]=useState(null),[pins,setPins]=useState(emptyPins);
  const [lock,setLock]=useState(emptyPins),[apps,setApps]=useState(()=>seed.map(x=>x?.app??null));
  const [edit,setEdit]=useState(false),[note,setNote]=useState('');
  const generation=useRef(0),deferred=useRef(emptyPins()),touched=useRef(false);
  const [adding,setAdding]=useState(false);
  function combine(base,more){
    const offset=base.hints.length;
    return {...base,hints:[...base.hints,...more.hints],
      rows:[...base.rows,...more.rows.map(x=>({...x,hint:x.hint+offset}))]};
  }
  async function prepare(state,source){
    const token=++generation.current;
    setTable(null);setRow(null);setPins(emptyPins());setLock(emptyPins());setNote('');
    deferred.current=emptyPins();touched.current=false;
    const prev=state.map((x,i)=>x?sOf(model[i],x):null);
    const present=result=>{
      if(generation.current!==token||!result)return;
      setTable(result);
      // 后续进度只追加已核验的行，不覆盖用户拖到的档位。
      if(!touched.current)setRow(cheapest(result.rows,emptyPins(),prev));
    };
    setAdding(true);
    try{
      const plan=source?.plan?{...entry,verification:{...entry.verification,fixedPlan:source.plan}}:entry;
      const result=await request({mode:'linked',state:source?.anchor??state,extraTiers:source?.extraTiers,liveRows:true},'准备已验证的 ATK 搭配',plan,present);
      if(generation.current!==token||!result)return;
      present(result);
      if(!result.rows.length)setNote('本次检查的 ATK 搭配均未通过。可调整追加技能。');
    }finally{if(generation.current===token)setAdding(false);}
  }
  useEffect(()=>{
    if(initialTable){
      setTable(initialTable);
      setRow(cheapest(initialTable.rows,emptyPins(),seed.map((x,i)=>x?sOf(model[i],x):null)));
    }else prepare(seed,linkedSource);
    return ()=>{generation.current++;};},[]);
  function choose(i,value){
    const next=[...pins];next[i]=value;
    const found=cheapest(table.rows,next,row.atk);
    if(!found)return;
    // 固定相同总 ATK 时保留已经选好的等级、芙芙分配。
    const actual=found.actual.map((x,j)=>found.atk[j]===row.atk[j]?row.actual[j]:x);
    touched.current=true;
    setPins(next);setRow({...found,actual});setNote('');
  }
  async function toggleLock(i){
    const token=generation.current;
    if(lock[i]!=null){
      setLock(lock.map((v,j)=>j===i?null:v));setPins(pins.map((v,j)=>j===i?null:v));setNote('');
      const state=deferred.current[i];
      if(!state)return;
      // 原先锁定时就要等待这些低于参考值的档位。解锁时补算，已通过的档位可以继续拖。
      const present=r=>{if(r&&generation.current===token)setTable(combine(table,r))};
      setAdding(true);
      try{
        const r=await request({mode:'linked',exchangeSlot:i,exchangePart:'lower',state,liveRows:true},
          '补查解锁后的较低 ATK 档位',entry,present);
        if(r&&generation.current===token){present(r);deferred.current[i]=null;}
      }finally{if(generation.current===token)setAdding(false);}
      return;
    }
    const goal=row.atk[i];
    const r=await request({mode:'linked',exchangeSlot:i,exchangePart:'locked',state:row.actual},'准备等级与芙芙的可换档位',entry);
    if(!r||generation.current!==token)return;
    deferred.current[i]=r.deferred?row.actual:null;
    setTable(combine(table,r));
    setLock(lock.map((v,j)=>j===i?goal:v));setPins(pins.map((v,j)=>j===i?goal:v));setNote('');
  }
  function exchange(i,key,value){
    const m=model[i],goal=lock[i],x=row.actual[i];
    const draft=allocate(m,goal,{...(key!=='ceLv'&&{ceLv:x.ceLv}),[key]:value});
    const atk=sOf(m,draft);
    if(atk<goal){setNote('这档还差 '+(goal-atk)+' ATK，已保留上一次通过的配置。');return;}
    const exact=row.atk.map((v,j)=>j===i?atk:v);
    const proof=cheapest(table.rows,exact);
    if(!proof){setNote('这个档位尚无对应整队记录，已保留上一次通过的配置。');return;}
    setRow({...proof,actual:row.actual.map((v,j)=>j===i?{...v,...draft}:v)});
    setPins(exact.map((v,j)=>j===i?v:pins[j]));setNote('');
  }
  function changePart(i,key,value){
    if(lock[i]!=null){exchange(i,key,value);return;}
    // 未锁时改变自身实际 ATK。只在本次已验证的组合中选相近档位。
    const x={...row.actual[i],[key]:value},target=sOf(model[i],x);
    const values=axis(i);
    const nearest=values.reduce((a,b)=>Math.abs(a-target)<=Math.abs(b-target)?a:b);
    choose(i,nearest);
    if(nearest!==target)setNote('已选取最接近的已验证 ATK 档位。');
  }
  function axis(i){
    return [...new Set(table.rows.filter(r=>pinMatches(r,pins,i)).map(r=>r.atk[i]))].sort((a,b)=>a-b);
  }
  return <div class="prf">
    <button type="button" disabled={busy} onClick={()=>{
      if(edit){const next=(row?.actual??seed).map((x,i)=>x&&({...x,app:apps[i]}));prepare(next);}
      setEdit(!edit);
    }}>{edit?'锁定 Append 并计算':'调整 Append'}</button>
    {row&&!edit&&<p class="small">总 ATK 滑杆只列出整队已通过的档位。拖动会指定这一位，其余未指定的位置自动取额外 ATK 合计最低的搭配。</p>}
    {adding&&row&&<p class="small muted">正在补充可选档位。已通过的搭配可以先拖动。</p>}
    {note&&<p role="status">{note}</p>}
    {model.map((m,i)=>{
      if(!m.own)return <p>{i+1} 号 · 助战，沿用助战练度</p>;
      const sv=data.servants.find(s=>s.id===m.svtId),name=svtName(sv),x=row?.actual[i];
      const values=x?axis(i):[],fixed=lock[i]!=null,ceOffset=entry.activityStages?0:(table?.fixedCe?.[i]??0);
      const part=(label,key,min,max,step)=> <label class="prf-row"><span>{label}</span><input type="range" aria-label={name+' '+label} min={min} max={max} step={step}
        value={x[key]} disabled={(busy&&!adding)||edit||min===max} onInput={e=>changePart(i,key,+e.currentTarget.value)}/><output>{x[key]}</output></label>;
      return <section class="prf-card" key={i}>
        <div class="row gap wrap"><Face sv={sv} size={32}/><b>{name}</b>{pins[i]!=null&&<span class="chip info">已指定 ATK</span>}</div>
        {edit?<div>{apps[i].map((v,j)=><label>追加 {j+1} <select value={v} onChange={e=>setApps(apps.map((a,k)=>k===i?a.map((b,h)=>h===j?+e.currentTarget.value:b):a))}>
          {Array.from({length:m.appMax[j]-m.appMin[j]+1},(_,n)=><option value={m.appMin[j]+n}>{m.appMin[j]+n}</option>)}</select> </label>)}</div>:<p>Append 已锁定 · {apps[i].join(' / ')}</p>}
        {x&&<>
          <label class="prf-row"><span>{entry.activityStages?'自身 ATK（含芙芙）':'总 ATK'}</span><input type="range" aria-label={name+' 总 ATK'} min="0" max={values.length-1} value={values.indexOf(row.atk[i])}
            disabled={(busy&&!adding)||edit||fixed||values.length<2} onInput={e=>choose(i,values[+e.currentTarget.value])}/><output>{(row.atk[i]+ceOffset).toLocaleString()}</output></label>
          <button type="button" disabled={busy||edit} onClick={()=>toggleLock(i)}>{fixed?'解锁总 ATK':'锁定总 ATK'}</button>
          {!fixed&&pins[i]!=null&&<button type="button" disabled={busy||edit} onClick={()=>{const p=pins.map((v,k)=>k===i?null:v);setPins(p);const best=cheapest(table.rows,p,row.atk);setRow({...best,actual:best.actual.map((v,k)=>best.atk[k]===row.atk[k]?row.actual[k]:v)});}}>恢复自动分配</button>}
          {entry.activityStages?.map((s,j)=>{
            const ce=s.verification.request.team[i].ce,offset=table.stageOffsets?.[j]?.[i];
            return <p key={j} class="small">第 {rangesOf(s)} 局 · {ce?ceLabel(data,ce.id)+' Lv.'+ce.lv:'无礼装'}{offset!=null?' · 总 ATK '+(row.atk[i]+offset).toLocaleString():''}</p>;
          })}
          {!entry.activityStages&&m.ce&&<p>{ceLabel(data,m.ce.id)} · Lv.{x.ceLv??m.ce.lv}</p>}
          {ceAdjustable(m)&&part('概念礼装等级','ceLv',m.ceLvMin,m.ceLvMax,1)}
          {part('从者等级','lv',m.lvMin,m.lvMax,1)}
          {part('ATK 芙芙','fou',m.fouMin,m.fouMax,m.fouMin<1000?10:20)}
          {fixed&&<p>{entry.activityStages?'参考自身 ATK ':'参考总 ATK '}{(lock[i]+ceOffset).toLocaleString()} · 当前等级所需 ATK 芙芙 {requiredFouAtk(m,lock[i],x.lv,x.ceLv)}</p>}
        </>}
      </section>;
    })}
    {row&&!edit&&<><p class="chip ok">整队已验证 · 额外 ATK {row.atk.reduce((n,v,i)=>n+(v==null?0:v-model[i].sMin),0)}</p>
      <RefinedPlan data={data} entry={entry} hint={table.hints[row.hint]}/></>}
  </div>;
}
