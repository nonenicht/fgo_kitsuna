import {useState} from 'preact/hooks';

function EnemyNumber({label,value,set}){
  return <label>{label} <select value={value} onChange={e=>set(+e.currentTarget.value)}>
    {[0,1,2,3,4,5].map(i=><option key={i} value={i}>敌 {i+1}</option>)}</select></label>;
}

export function ManualTargets({enemies,w,classNames,set}){
  const [scope,setScope]=useState(w.target===w.skillTarget?'both':'target');
  const change=patch=>set({...patch,explicitTargets:true});
  const numbers=<div class="row gap wrap">
    <EnemyNumber label="技能选敌" value={w.skillTarget} set={skillTarget=>change({skillTarget})}/>
    <EnemyNumber label="出牌选敌" value={w.target} set={target=>change({target})}/>
  </div>;
  if(!enemies?.length)return numbers;
  const current=enemies.some(e=>e.field===w.skillTarget)&&enemies.some(e=>e.field===w.target);
  return <div class="manual-targets">
    <div class="row gap wrap"><strong>点击敌人选敌</strong>
      <div class="manual-scope" role="group" aria-label="选敌方式">
        {[['both','技能和出牌'],['skillTarget','只改技能'],['target','只改出牌']].map(([key,title])=>
          <button type="button" key={key} aria-pressed={scope===key} onClick={()=>setScope(key)}>{title}</button>)}
      </div>
      <span class="small muted">开场 HP · 技能对敌 {w.skillTarget+1} · 出牌对敌 {w.target+1}</span>
    </div>
    <div class="manual-foes">{enemies.map(e=>{
      const skill=w.skillTarget===e.field,hit=w.target===e.field;
      const badge=skill&&hit?'技能 · 出牌':skill?'技能':hit?'出牌':'';
      const name=classNames?.[e.classId]?.cn||classNames?.[e.classId]?.name;
      return <button key={e.field} class="manual-foe" type="button"
        aria-label={'敌 '+(e.field+1)+' '+e.name+' '+e.hp+' HP'} aria-pressed={scope==='both'?hit&&skill:scope==='target'?hit:skill}
        onClick={()=>change(scope==='both'?{target:e.field,skillTarget:e.field}:{[scope]:e.field})}>
        <span class="row gap"><b>敌 {e.field+1}</b><small>{name}</small>{badge&&<span class="manual-aim">{badge}</span>}</span>
        <span class="row gap">{/^https:\/\/static\.atlasacademy\.io\//.test(e.face)&&
          <img loading="lazy" alt="" src={e.face} width={42} height={42} referrerpolicy="no-referrer" onError={ev=>ev.currentTarget.hidden=true}/>}
          <span class="manual-enemy-info"><strong>{e.name}</strong><span>{e.hp.toLocaleString('en-US')} HP</span></span>
        </span>
      </button>;
    })}</div>
    {!current&&<p class="small warn">当前技能或出牌目标不在开场站位中，请检查增援或选敌编号。</p>}
    <details><summary>按编号选敌 · 增援或场地变化</summary>{numbers}</details>
  </div>;
}
