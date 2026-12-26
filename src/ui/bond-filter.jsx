import {createContext} from 'preact';
import {useContext,useMemo,useRef,useState,useEffect} from 'preact/hooks';
import {edit} from '../account/profile.js';
import {bondValue,emptyBondFilter,matchesBond,rankOf,readRank} from '../account/bondRanks.js';
import {bond15Of} from '../account/toplogin.js';
import {isOwnedSvt} from '../core/input.js';

const Context=createContext(null);
const series=n=>Array.from({length:n+1},(_,i)=>i);
const label=s=>s?.mc??s?.cn??s?.jp??'';
const field=(n,upper,set,name)=><select aria-label={name} value={n} onChange={e=>set(+e.currentTarget.value)}>
  {series(upper).map(k=><option key={k} value={k}>{k}</option>)}
</select>;

export function BondScope({children,session,account,s,update,all,data}){
  const [id,show]=useState(null);
  const view=useMemo(()=>{
    const bond=account?.bond??{...s.guestBond};
    // 访客只知道“已绊 15”的旧记录。不把其余从者当作绊 0。
    if(!account)for(const [k,v] of Object.entries(s.bond15??{})){
      if(v&&!bond[k])bond[k]={rank:15,max:v===1?15:16};
    }
    const upper=Object.values(bond).reduce((v,x)=>Math.max(v,readRank(x?.rank)??0,readRank(x?.max)??0),20);
    const owned=i=>account?!!account.servants?.[i]:isOwnedSvt(s,i);
    return {bond,upper,owned,show};
  },[account,s]);
  const sv=id==null?null:data.servants?.find(v=>v.id===id);
  const path='bond.'+id;
  function save(value){
    if(session)session.edit(old=>edit(old,all,{[path]:value}));
    else update(old=>{
      const guestBond={...old.guestBond},bond15={...old.bond15};
      if(value)guestBond[id]=value;else delete guestBond[id];
      const status=bond15Of(value);
      if(status)bond15[id]=status;else delete bond15[id];
      return {guestBond,bond15};
    });
  }
  const edits=session?(all?session.value.allEdits:session.value.edits):s.guestBond;
  const manual=!!sv&&Object.hasOwn(edits??{},session?path:id);
  return <Context.Provider value={view}>
    {children}
    {sv&&<RankEditor key={id} {...{sv,view,session,all,manual,save}} onClose={()=>show(null)}/>}
  </Context.Provider>;
}

function RankEditor({sv,view,session,all,manual,save,onClose}){
  const dialog=useRef(null);
  useEffect(()=>{
    const d=dialog.current,prior=document.activeElement;
    d.showModal();
    return ()=>{d.close();if(prior?.isConnected)prior.focus({preventScroll:true});};
  },[]);
  const v=view.bond[sv.id],rank=rankOf(view.bond,sv.id),cap=Math.max(rank??0,readRank(v?.max)??10);
  return <dialog ref={dialog} class="rank-editor" aria-label="修改羁绊等级" onCancel={onClose}
    onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div>
      <h3>{label(sv)} · 羁绊等级</h3>
      <p class="small">{session?all?'全图鉴假设 · 不改本人持有记录':'本机账号 · 修改自动保存':'访客设置 · 只保存在本机'}
        {!view.owned(sv.id)&&' · 不改变持有状态'}</p>
      <div class="row gap wrap">
        <label>当前等级 <select aria-label="当前羁绊等级" value={rank??''}
          onChange={e=>save(bondValue(+e.currentTarget.value,cap))}>
          {rank==null&&<option value="" disabled>未记录</option>}
          {series(view.upper).map(k=><option key={k} value={k}>{k}</option>)}
        </select></label>
        <label>当前上限 <select aria-label="当前羁绊上限" disabled={rank==null} value={cap}
          onChange={e=>save(bondValue(rank,+e.currentTarget.value))}>
          {series(view.upper).map(n=><option key={n} value={n} disabled={n<rank}>{n}</option>)}
        </select></label>
      </div>
      <p class="small muted">上限随等级自动补足。筛选即时更新，已选名单保持不变。正在计算的队伍沿用开算时的设置。</p>
      <div class="row gap wrap">
        {manual&&<button type="button" onClick={()=>save(undefined)}>{session?'还原账号记录':'清除手动记录'}</button>}
        <button type="button" class="primary" onClick={onClose}>完成</button>
      </div>
    </div>
  </dialog>;
}

export function BondTag({id,name,assist=false}){
  const view=useContext(Context);
  if(!view||id==null)return null;
  const n=rankOf(view.bond,id),text=n==null?'未记录':n;
  return <button type="button" class={'bond-tag'+(n==null?' unknown':'')} title={(assist?'本人同名从者 · ':'')+'点击修改羁绊等级'}
    aria-label={(name??id)+' · 修改羁绊 '+text}
    onClick={e=>{e.preventDefault();e.stopPropagation();view.show(id);}}>
    {assist?'本人羁绊':'羁绊'} {text}
  </button>;
}

export function useBondFilter(){
  const view=useContext(Context);
  const [filter,set]=useState(emptyBondFilter);
  return useMemo(()=>({view,filter,set,active:!!view&&filter.mode!=='all',
    includes:id=>!view||matchesBond(view.bond,id,view.owned(id),filter),
    rank:id=>rankOf(view?.bond,id)}),[view,filter]);
}

const modes=[['all','不限'],['lte','≤ 不高于'],['gte','≥ 不低于'],['eq','= 等于'],['range','区间'],['pick','多选等级'],['cap','已到上限'],['open','未到上限'],['missing','未记录']];
export function BondFilter({state,assist=false}){
  const {view,filter:f,set,active}=state;
  if(!view)return null;
  const patch=p=>set({...f,...p});
  const range=f.mode==='range';
  const toggle=n=>patch({ranks:f.ranks.includes(n)?f.ranks.filter(x=>x!==n):[...f.ranks,n]});
  return <div class="rank-filter">
    <div class="row gap wrap">
      <label>{assist?'本人羁绊':'羁绊等级'} <select aria-label="羁绊筛选方式" value={f.mode} onChange={e=>patch({mode:e.currentTarget.value})}>
        {modes.map(([mode,title])=><option key={mode} value={mode}>{title}</option>)}
      </select></label>
      {(range||f.mode==='gte')&&field(f.min,view.upper,min=>patch({min}),'羁绊下限')}
      {range&&<span>到</span>}
      {(range||f.mode==='lte'||f.mode==='eq')&&field(f.max,view.upper,max=>patch({max}),f.mode==='eq'?'指定羁绊等级':'羁绊上限筛选')}
      {active&&<><label><input type="checkbox" checked={f.owned} onChange={e=>patch({owned:e.currentTarget.checked})}/> 仅持有</label>
        {!['cap','open','missing'].includes(f.mode)&&<label><input type="checkbox" checked={f.onlyOpen} onChange={e=>patch({onlyOpen:e.currentTarget.checked})}/> 仅未到上限</label>}
        <button type="button" class="link" onClick={()=>set(emptyBondFilter())}>清除羁绊筛选</button></>}
      {assist&&<small class="muted">按本人同名从者筛选</small>}
      {range&&f.min>f.max&&<span class="warn">下限不能高于上限</span>}
    </div>
    {f.mode==='pick'&&<div class="chips">{series(view.upper).map(n=><button type="button" key={n}
      class={'chip'+(f.ranks.includes(n)?' on':'')} aria-pressed={f.ranks.includes(n)}
      onClick={()=>toggle(n)}>{n}</button>)}</div>}
  </div>;
}
