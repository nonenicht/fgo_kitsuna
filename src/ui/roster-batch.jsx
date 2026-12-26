// 确认前所有选择、移除和练度编辑只留在窗口里。
import {useState} from 'preact/hooks';
import {batchIds} from '../account/bondRanks.js';
import {BondTag} from './bond-filter.jsx';
import {Modal, ServantList, svtName} from './common.jsx';
import {benchBuild, bonusCandidates, candidateDefault, naturalLevel} from '../solver/practicalSettings.js';
import {normalizeConfig} from '../solver/servantTiers.js';

export function candidateConfig(data,s,account,id) {
  const sv=data.servants.find(v=>v.id===id);
  return normalizeConfig(benchBuild({s,sv,id,have:account?.servants?.[id]??null,
    isGrand:account?.grands?.some(g=>g.svtId===id)??false}));
}

// 未持有者单独存放。以后导入账号时，旧的模拟配置不会成为该从者的实际练度。
export function candidateEdits(s,edits,owned) {
  const tierConfigs={...s.tierConfigs}, benchOverrides={...s.benchOverrides};
  for (const [key,v] of Object.entries(edits)) {
    const id=Number(key);
    if (owned(id)) {
      if (v) benchOverrides[id]=normalizeConfig(v);
      else delete benchOverrides[id];
    } else {
      delete benchOverrides[id];
      if (v) tierConfigs[id]=normalizeConfig(v);
      else delete tierConfigs[id];
    }
  }
  return {tierConfigs,benchOverrides};
}

export function BuildInputs({value,onChange,showExtra=false,disabled=false}) {
  const set=patch=>onChange({...value,...patch});
  function box(label,k,i,min,max){
    const v=i==null?value[k]:value[k][i];
    return <label>{label}<input type="number" aria-label={label} min={min} max={max} value={v} disabled={disabled}
      onChange={e=>{
        const num=e.currentTarget.valueAsNumber;
        const n=Number.isFinite(num)?Math.max(min,Math.min(max,Math.round(num))):v;
        e.currentTarget.value=String(n);
        set({[k]:i==null?n:value[k].map((old,j)=>j===i?n:old)});
      }}/></label>;
  }
  return <div class="build-inputs">
    <div>{box('等级','lv',null,1,120)}{box('宝具','tdLv',null,1,5)}{box('再临','limitCount',null,0,4)}
      {box('ATK 芙芙','atkFou',null,0,3000)}</div>
    <div>{value.skillLvs.map((_,i)=>box('技能 '+(i+1),'skillLvs',i,1,10))}</div>
    <div>{value.appendLvs.map((_,i)=>box('追加 '+(i+1),'appendLvs',i,0,10))}</div>
    {showExtra&&<div>{value.cardStrengthens.map((_,i)=>box('卡 '+(i+1),'cardStrengthens',i,0,500))}
      <label><input type="checkbox" checked={!!value.grand} onChange={e=>set({grand:e.currentTarget.checked})}/> 冠位</label></div>}
  </div>;
}

export function CandidateBatch({title,data,s,account,quest,existing=[],initial=[],review=false,onlyBonus=false,onClose,onApply,allowReplace=false,scope=null}) {
  const [replace,setReplace]=useState(false);
  const [scoped,setScoped]=useState(false);
  const [eventOnly,setEventOnly]=useState(false);
  const owned=id=>!!account?.servants?.[id], known=new Set(existing);
  const lookup=new Map(data.servants.map(x=>[x.id,x]));
  const eligible=ids=>ids.filter(id=>!known.has(id)&&lookup.has(id));
  const activity=bonusCandidates(data,quest,s);
  const bonus=eligible(activity);
  const pool=data.servants.filter(sv=>(!scoped||scope?.includes(sv.id))&&(!(onlyBonus||eventOnly)||activity.includes(sv.id)));
  const [selected,setSelected]=useState(()=>new Set(eligible(initial)));
  const [edits,setEdits]=useState({});
  const [checking,setChecking]=useState(review);
  const [showHeld,setShowHeld]=useState(false);
  const [bulk,setBulk]=useState(false);
  const ids=[...selected],missing=ids.filter(id=>!owned(id)),held=ids.filter(owned);
  const [all,setAll]=useState(()=>candidateDefault(s,lookup.get(missing[0])));
  const toggle=id=>{
    if(known.has(id))return;
    const next=new Set(selected);
    if(next.has(id))next.delete(id);else next.add(id);
    setSelected(next);
  };
  const change=(list,v)=>setEdits(old=>({...old,...Object.fromEntries(list.map(id=>[id,v]))}));
  const apply=()=>{
    const changes=Object.fromEntries(ids.filter(id=>Object.hasOwn(edits,id)).map(id=>[id,edits[id]]));
    onApply(ids,candidateEdits(s,changes,owned),replace);
    onClose();
  };
  const current=id=>Object.hasOwn(edits,id)
    ? edits[id]??candidateConfig(data,{...s,tierConfigs:{},benchOverrides:{}},account,id)
    : candidateConfig(data,s,account,id);
  const row=id=>{
    const sv=lookup.get(id), edited=Object.hasOwn(edits,id);
    const manual=edited?edits[id]:s.benchOverrides?.[id]??(!owned(id)&&s.tierConfigs?.[id]);
    const v=current(id);
    return <div class="batch-build" key={id}>
      <div class="row gap wrap">
        <b>{svtName(sv)}</b><BondTag id={sv.id} name={svtName(sv)}/><span>{sv.r}★</span>
        <span class="small muted">{manual?'单独配置':'跟随培养设置'}</span>
        {manual&&<button class="link" onClick={()=>change([id],null)}>恢复跟随</button>}
        <button class="ghost batch-remove" aria-label={'移除'+svtName(sv)} title="本次不加入" onClick={()=>toggle(id)}>移除 ×</button>
      </div>
      <BuildInputs value={v} onChange={c=>change([id],c)} showExtra/>
    </div>;
  };
  const useNatural=()=>{
    const adjusted={...edits};
    for(const id of missing){
      const p=current(id);
      adjusted[id]={...p,lv:naturalLevel(lookup.get(id))};
    }
    setEdits(adjusted);
  };
  return <Modal title={checking?'确认加入候选从者':title} onClose={onClose} wide>
    <div class="candidate-batch">
      <div class="row gap wrap batch-actions">
        <b>已选 {ids.length} 位</b><span>未持有 {missing.length} 位</span>
        {scope&&!checking&&<label><input type="checkbox" checked={scoped} onChange={e=>setScoped(e.currentTarget.checked)}/> 只看本关现有候选（{scope.length}）</label>}
        {!checking&&!onlyBonus&&activity.length>0&&<label><input type="checkbox" checked={eventOnly} onChange={e=>setEventOnly(e.currentTarget.checked)}/> 只看活动羁绊加成</label>}
        {allowReplace&&<label><input type="checkbox" checked={replace} onChange={e=>setReplace(e.currentTarget.checked)}/> 只用本次勾选，替换本关名单</label>}
        {!checking&&<><button disabled={!bonus.length} onClick={()=>setSelected(new Set([...selected,...bonus]))}>加入活动羁绊加成从者（{bonus.length}）</button>
          <button class="ghost" disabled={!ids.length} onClick={()=>setSelected(new Set())}>清空勾选</button></>}
        {checking&&<button onClick={()=>setChecking(false)}>返回勾选</button>}
        <button class="ghost" onClick={onClose}>取消</button>
        <button class="primary" disabled={!ids.length} onClick={()=>checking||!missing.length?apply():setChecking(true)}>
          {!checking&&missing.length?'下一步 · 设置未持有从者':(replace?'确定替换':'确定加入')+'（'+ids.length+'）'}</button>
      </div>
      {!checking?<ServantList servants={pool} focusSearch onToggle={toggle} onPick={toggle}
        onBatch={(list,action)=>{
          setSelected(new Set(batchIds(ids,list,action)));
          if(allowReplace&&action==='only')setReplace(true);
        }}
        isSelected={id=>known.has(id)||selected.has(id)} isDisabled={id=>known.has(id)}
        extra={sv=>known.has(sv.id)?'已在名单':owned(sv.id)?'':'未持有'}/>:
      <div>
        {missing.length>0&&<>
          <p>以下 {missing.length} 位账号未持有。可直接确认默认值，可单独修改或移除。未修改的跟随培养设置，已有单独配置的保留原值。</p>
          <div class="row gap wrap">
            <button onClick={()=>{if(!bulk)setAll(current(missing[0]));setBulk(!bulk)}}>{bulk?'收起批量配置':'统一设置本批未持有者'}</button>
            <button onClick={useNatural}>本批设为各自自然满级</button>
          <button onClick={()=>change(missing,null)}>全部跟随培养设置</button>
            <button class="ghost" onClick={()=>setSelected(new Set(held))}>移除所有未持有者</button>
          </div>
          {bulk&&<div class="batch-build"><BuildInputs value={all} onChange={setAll} showExtra/>
            <button onClick={()=>{change(missing,all);setBulk(false)}}>应用到这 {missing.length} 位</button></div>}
          {missing.map(row)}
        </>}
        {held.length>0&&<><button class="link" onClick={()=>setShowHeld(!showHeld)}>{showHeld?'▾':'▸'} 已持有 {held.length} 位 · 现有练度是下限</button>
          {showHeld?held.map(row):<div class="tier-chips">{held.map(id=><button class="tier-chip" title="本次不加入" onClick={()=>toggle(id)}>{svtName(lookup.get(id))} ×</button>)}</div>}</>}
        {!ids.length&&<p class="muted">没有待加入的从者。可返回勾选，或取消本次操作。</p>}
      </div>}
    </div>
  </Modal>;
}
