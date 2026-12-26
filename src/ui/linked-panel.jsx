import {useEffect,useRef,useState} from 'preact/hooks';
import {swapAtkParts,ceAdjustable,sOf,requiredFouAtk} from '../solver/refineAtk.js';
import {cheapest,pinMatches} from '../solver/refineSelection.js';
import {svtName,Face,ceLabel} from './common.jsx';
import {RefinedPlan} from './refined-plan.jsx';
import {rangesOf} from '../planner/refineStages.js';

const emptyPins=()=>[null,null,null];
function PartNumber({label,value,min,max,step,disabled,set}){
  const [text,write]=useState(null);
  return <input type="number" aria-label={label+' 数值'} {...{min,max,step,disabled}} value={text??value}
    onInput={e=>{
      const el=e.currentTarget;
      write(el.value);
      if(el.value&&el.validity.valid)set(+el.value);
    }}
    onBlur={()=>write(null)}
    onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur();}}}/>;
}
export function LinkedPanel({data,entry,model,seed,initialTable,linkedSource,request,busy,onVerified}){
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
    restore();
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
    setPins(next);setRow({...found,actual,goals:found.atk.map((v,k)=>k!==i&&v===row.atk[k]?row.goals?.[k]??v:v)});setNote('');
  }
  async function toggleLock(i){
    const token=generation.current;
    if(lock[i]!=null){
      setLock(lock.map((v,j)=>j===i?null:v));setPins(pins.map((v,j)=>j===i?null:v));setNote('');
      const state=deferred.current[i];
      if(!state)return;
      // 保留原先解锁后可选择的较低总 ATK 档位。
      const present=r=>{if(r&&generation.current===token)setTable(combine(table,r))};
      setAdding(true);
      try{
        const r=await request({mode:'linked',exchangeSlot:i,exchangePart:'lower',state,liveRows:true},
          '补查解锁后的较低 ATK 档位',entry,present);
        if(r&&generation.current===token){present(r);deferred.current[i]=null;}
      }finally{if(generation.current===token)setAdding(false);}
      return;
    }
    // 锁定仅记录参考值。取整产生的新档由下方按需核验，无须先试遍全部等级和芙芙。
    deferred.current[i]=row.actual;
    const goal=row.goals?.[i]??row.atk[i];
    setLock(lock.map((v,j)=>j===i?goal:v));setPins(pins.map((v,j)=>j===i?row.atk[i]:v));setNote('');
  }
  // 实际总和可能因取整略高于门槛。只在改变总 ATK 档位时重设门槛。
  // 草稿和上次通过的行分开保存，核验失败不能把上一次的打法贴在新数值上。
  const [draft,setDraft]=useState(null),[checking,setChecking]=useState(false);
  const revision=useRef(0);
  const shown=draft??row;
  const restore=()=>{revision.current++;setDraft(null);setNote('');};
  function accept(candidate,proof,more){
    if(candidate.revision!==revision.current)return;
    if(more)setTable(combine(table,more));
    setRow({...proof,actual:candidate.actual,goals:candidate.goals});
    setPins(candidate.pins);setDraft(null);setNote('');
  }
  function changePart(i,key,value){
    const goals=shown.goals??row.atk;
    const actual=shown.actual.slice();
    actual[i]=swapAtkParts(model[i],actual[i],goals[i],key,value);
    const atk=actual.map((x,k)=>x?sOf(model[k],x):null);
    const next={revision:++revision.current,actual,atk,goals,
      pins:(draft?.pins??pins).map((v,j)=>j===i?atk[j]:v)};
    touched.current=true;
    const short=atk.findIndex((v,k)=>v!=null&&v<goals[k]);
    if(short>=0){
      setNote((short+1)+' 号即使另一项补到上限，仍差 '+(goals[short]-atk[short])+' ATK。请调高或恢复。');
      setDraft({...next,invalid:true});
      return;
    }
    const match=cheapest(table.rows,atk);
    if(match){accept(next,match);return;}
    setDraft(next);setNote('');
  }
  useEffect(()=>{
    if(!draft||draft.invalid||busy||adding||checking||edit)return;
    const match=cheapest(table.rows,draft.atk);
    if(match){accept(draft,match);return;}
    const token=generation.current;
    const timer=setTimeout(async()=>{
      if(token!==generation.current||draft.revision!==revision.current)return;
      setChecking(true);
      try{
        const result=await request({mode:'check',state:draft.actual},'自动核验调整后的整队配置',entry);
        if(token!==generation.current||draft.revision!==revision.current)return;
        if(!result?.ok||result.budget||!result.hint){
          setNote(result?.reason||'本次核验未完成。可继续调整，或恢复已通过的配置。');
          setDraft({...draft,invalid:true});
          return;
        }
        const saved={actual:draft.actual,atk:draft.atk,hint:0,plan:result.plan,level:result.level};
        accept(draft,{...saved,hint:table.hints.length},{rows:[saved],hints:[result.hint]});
      }finally{if(generation.current===token)setChecking(false);}
    },260);
    return ()=>clearTimeout(timer);
  },[draft,busy,adding,checking,edit]);
  useEffect(()=>{
    if(!onVerified||!row||draft||adding||edit||busy||!table?.hints?.[row.hint])return;
    if(row.atk.every((n,i)=>n==null||n===model[i].sMin)&&JSON.stringify(row.actual)!==JSON.stringify(seed)){
      onVerified({...row,ok:true,hint:table.hints[row.hint]});
    }
  },[row,adding,busy,edit,draft]);
  function axis(i){
    return [...new Set(table.rows.filter(r=>pinMatches(r,pins,i)).map(r=>r.atk[i]))].sort((a,b)=>a-b);
  }
  return <div class="prf">
    <button type="button" disabled={busy||!!draft} onClick={()=>{
      if(edit){const next=(row?.actual??seed).map((x,i)=>x&&({...x,app:apps[i]}));prepare(next);}
      setEdit(!edit);
    }}>{edit?'锁定 Append 并计算':'调整 Append'}</button>
    {row&&!edit&&<p class="small">总 ATK 滑杆只列出整队已通过的档位。拖动会指定这一位，其余未指定的位置自动取额外 ATK 合计最低的搭配。</p>}
    {row&&!edit&&<p class="small">拖动等级或 ATK 芙芙，另一项自动补足原门槛。取整改变总和时会自动核验。下限为账号现值，上限为本轮允许的练度。</p>}
    {draft&&<div class="row gap wrap" role="status"><span class="chip warn-chip">{draft.invalid?'当前调整尚未通过':checking?'自动核验中…':'换算完成，等待自动核验'}</span>
      <button type="button" onClick={restore}>恢复已验证配置</button></div>}
    {adding&&row&&<p class="small muted">正在补充可选档位。已通过的搭配可以先拖动。</p>}
    {note&&<p role="status">{note}</p>}
    {model.map((m,i)=>{
      if(!m.own)return <p>{i+1} 号 · 助战，沿用助战练度</p>;
      const sv=data.servants.find(s=>s.id===m.svtId),name=svtName(sv),x=shown?.actual[i];
      const values=x?axis(i):[],fixed=lock[i]!=null,ceOffset=entry.activityStages?0:(table?.fixedCe?.[i]??0);
      const goal=shown?.goals?.[i]??lock[i]??row?.atk[i];
      const part=(label,key,min,max,step)=>{
        const disabled=(busy&&!adding&&!checking)||edit||min===max;
        return <div class="prf-row" key={key}><span>{label}</span>
          <input type="range" aria-label={name+' '+label} {...{min,max,step,disabled}} value={x[key]}
            onInput={e=>changePart(i,key,+e.currentTarget.value)}/>
          <PartNumber label={name+' '+label} {...{min,max,step,disabled}} value={x[key]} set={v=>changePart(i,key,v)}/>
        </div>;
      };
      return <section class="prf-card" key={i}>
        <div class="row gap wrap"><Face sv={sv} size={32}/><b>{name}</b>{pins[i]!=null&&<span class="chip info">已指定 ATK</span>}</div>
        {edit?<div>{apps[i].map((v,j)=><label>追加 {j+1} <select value={v} onChange={e=>setApps(apps.map((a,k)=>k===i?a.map((b,h)=>h===j?+e.currentTarget.value:b):a))}>
          {Array.from({length:m.appMax[j]-m.appMin[j]+1},(_,n)=><option value={m.appMin[j]+n}>{m.appMin[j]+n}</option>)}</select> </label>)}</div>:<p>Append 已锁定 · {apps[i].join(' / ')}</p>}
        {x&&<>
          <label class="prf-row"><span>{entry.activityStages?'自身 ATK（含芙芙）':'总 ATK'}</span><input type="range" aria-label={name+' 总 ATK'} min="0" max={values.length-1} value={values.indexOf(row.atk[i])}
            disabled={(busy&&!adding)||!!draft||edit||fixed||values.length<2} onInput={e=>choose(i,values[+e.currentTarget.value])}/><output>{(shown.atk[i]+ceOffset).toLocaleString()}</output></label>
          <button type="button" disabled={busy||edit||!!draft} onClick={()=>toggleLock(i)}>{fixed?'解锁总 ATK':'锁定总 ATK'}</button>
          {!fixed&&pins[i]!=null&&<button type="button" disabled={busy||edit||!!draft} onClick={()=>{const p=pins.map((v,k)=>k===i?null:v);setPins(p);const best=cheapest(table.rows,p,row.atk);setRow({...best,actual:best.actual.map((v,k)=>best.atk[k]===row.atk[k]?row.actual[k]:v)});}}>恢复自动分配</button>}
          {entry.activityStages?.map((s,j)=>{
            const ce=s.verification.request.team[i].ce,offset=table.stageOffsets?.[j]?.[i];
            return <p key={j} class="small">第 {rangesOf(s)} 局 · {ce?ceLabel(data,ce.id)+' Lv.'+ce.lv:'无礼装'}{offset!=null?' · 总 ATK '+(shown.atk[i]+offset).toLocaleString():''}</p>;
          })}
          {!entry.activityStages&&m.ce&&<p>{ceLabel(data,m.ce.id)} · Lv.{x.ceLv??m.ce.lv}</p>}
          {ceAdjustable(m)&&part('概念礼装等级','ceLv',m.ceLvMin,m.ceLvMax,1)}
          {part('从者等级','lv',m.lvMin,m.lvMax,1)}
          {part('ATK 芙芙','fou',m.fouMin,m.fouMax,10)}
          {(fixed||shown.goals)&&<p class="small">{entry.activityStages?'参考自身 ATK ':'参考总 ATK '}{(goal+ceOffset).toLocaleString()} · 当前等级所需 ATK 芙芙 {requiredFouAtk(m,goal,x.lv,x.ceLv)}</p>}
        </>}
      </section>;
    })}
    {row&&!draft&&!edit&&<><p class="chip ok">整队已验证 · 额外 ATK {row.atk.reduce((n,v,i)=>n+(v==null?0:v-model[i].sMin),0)}</p>
      <RefinedPlan data={data} entry={entry} hint={table.hints[row.hint]}/></>}
  </div>;
}
