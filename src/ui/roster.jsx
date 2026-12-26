import {useState} from 'preact/hooks';
import {blankServant,copiesOf,edit,get} from '../account/profile.js';
import catalog from '../account/catalog.js';
import {ceLimits} from '../solver/trainingCatalog.js';
import {Help} from './help.jsx';
import {BondTag,BondFilter,useBondFilter} from './bond-filter.jsx';
import {bondValue,rankOf} from '../account/bondRanks.js';

const fields=[
  ['lv','等级',1,120],['limitCount','再临',0,4],['tdLv','宝具',1,5],['atkFou','ATK 芙芙',0,3000],['hpFou','HP 芙芙',0,3000],
  ...[['skillLvs','技能',3,1,10],['appendLvs','追加',5,0,10],['cardStrengthens','指令卡 ATK',5,0,500],['commandCodes','纹章',5,0,99999999]]
    .flatMap(([k,title,n,min,max])=>Array.from({length:n},(_,i)=>[k+'.'+i,title+' '+(i+1),min,max])),
];
const label=s=>'#'+s.no+' '+(s.cn||s.mc||s.jp||s.name)+' · '+s.id;
function NumberBox({value,min=0,max=999,step=1,set,optional=false}){
  // Keep intermediate digits editable (e.g. 2 → 20 for card ATK).
  const [draft,D]=useState(null);
  return <input type="number" min={min} max={max} step={step} required={!optional} value={draft??value??''} style={{width:'6em'}}
    onInput={e=>{const t=e.currentTarget;D(t.value);
      if(!t.value&&optional&&!t.validity.badInput)set(undefined);
      else if(t.value&&t.checkValidity())set(+t.value);
    }}
    onBlur={e=>{if(!e.currentTarget.checkValidity())e.currentTarget.reportValidity();D(null);}}
    onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}}/>;
}
export function Roster({data,session,all,account:a,servantId=null}){
  const filter=useBondFilter();
  const p=session.value,edits=all?p.allEdits:p.edits,training=all?p.allTraining:p.training;
  const [tab,T]=useState('sv'),[query,Q]=useState(''),[id,I]=useState(null),[owned,O]=useState(false);
  const [batch,B]=useState('tdLv'),[value,V]=useState(1);
  const list=tab==='sv'?data.servants:tab==='ce'?data.ces:tab==='code'?catalog.codes:catalog.uniforms;
  const inv=tab==='sv'?a.servants:tab==='ce'?a.ces:tab==='code'?a.commandCodes:a.mysticCodes;
  const filteringBond=tab==='sv'&&filter.active;
  const filtered=list.filter(x=>(tab!=='sv'||filter.includes(x.id))&&(filteringBond||!owned||inv?.[x.id])&&[label(x),x.jp,x.mc,x.clsName,...(x.nick??[])].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const selected=servantId!=null?data.servants.find(x=>x.id===servantId):filtered.find(x=>x.id===id)??filtered[0],key=selected?.id;
  const save=changes=>session.edit(old=>edit(old,all,changes));
  const put=(path,v)=>save({[path]:v});
  const reset=path=>Object.hasOwn(edits,path)?<button onClick={()=>put(path,undefined)}>手动 · 还原</button>:null;
  const trainingKey=all?'allTraining':'training';
  function rules(field,type,v){
    session.edit(old=>{
      const t=structuredClone(old[trainingKey]),k=(tab==='ce'?'ce'+type[0].toUpperCase()+type.slice(1):type);
      const map=t[k]??={};
      if(type==='locks'){
        const locks=new Set(map[key]??[]);
        if(v)locks.add(field);else locks.delete(field);
        map[key]=[...locks];
      }else{
        const caps=map[key]??={};
        if(v==null)delete caps[field];else caps[field]=v;
      }
      return {...old,[trainingKey]:t};
    });
  }
  function lock(field){
    const locks=(tab==='ce'?training.ceLocks:training.locks)?.[key]??[];
    return <label><input type="checkbox" checked={locks.includes(field)} onChange={e=>rules(field,'locks',e.currentTarget.checked)}/> 锁定</label>;
  }
  const cap=(field,min,max,step=1)=><NumberBox optional min={min} max={max} step={step}
    value={(tab==='ce'?training.ceCaps:training.caps)?.[key]?.[field]} set={v=>rules(field,'caps',v)}/>;
  const sv=a.servants[key],path='roster.'+key+'.',cePath='ce.'+key+'.',copies=copiesOf(a.ces[key]);
  const batchFields=fields.filter(([k])=>!k.startsWith('commandCodes'));
  const [,title,min,max]=batchFields.find(([k])=>k===batch);
  function bulk(){
    const ids=filtered.filter(x=>a.servants[x.id]&&!(training.locks?.[x.id]??[]).includes(batch));
    if(!ids.length)return alert('筛选中没有可修改的持有从者');
    if(confirm('将 '+ids.length+' 骑的'+title+'改为 '+value+'？已锁定项目会跳过。'))save(Object.fromEntries(ids.map(x=>['roster.'+x.id+'.'+batch,value])));
  }
  function maxRoster(){
    const changes={};
    for(const x of filtered){
      if(!a.servants[x.id])continue;
      const locks=training.locks?.[x.id]??[];
      for(const [k,,,max] of batchFields)if(!['*',k,k.split('.')[0]].some(t=>locks.includes(t)))changes['roster.'+x.id+'.'+k]=max;
    }
    if(confirm('仅本次全图鉴假设。将筛选内持有从者设为 120 级、五宝、最终再临、技能和追加全满、双芙芙 3000、单卡强化 500。跳过锁定项，纹章不变。特殊从者请单独核对。'))save(changes);
  }
  const setCopies=next=>save({[cePath+'copies']:next,[cePath+'owned']:!!next.length});
  return <section class="card profile">
    <h2>{all?'全图鉴假设':'持有与练度'} · 单项修改和培养范围</h2>
    <p class="small">改了自动保存。<Help>“锁定”：实战计算的培养不能改这一项。
      “上限”：这一骑这一项最多练到多少；和实战计算里的培养上限一起用，取低的那个。留空就只看实战计算里的上限；那里没勾的项目不培养。
      宝具、再临和礼装突破不会被培养改动。点名字旁的羁绊等级可直接修改。形态和冠位在各自的页面改。</Help></p>
    {servantId==null&&<><div class="row gap wrap">{Object.entries({sv:'从者',ce:'概念礼装',code:'账号纹章总数',mc:'御主礼装'}).map(([k,n])=><button class={tab===k?'primary':''} onClick={()=>{T(k);I(null);Q('');}}>{n}</button>)}</div>
    <div class="row gap wrap">
      <input type="search" placeholder="名字、编号或职阶" value={query} onInput={e=>Q(e.currentTarget.value)}/>
      {!filteringBond&&<label><input type="checkbox" checked={owned} onChange={e=>O(e.currentTarget.checked)}/> 仅持有</label>}
      <span>{filtered.length} 项</span>
      <select value={key} onChange={e=>I(+e.currentTarget.value)}>{filtered.map(x=><option value={x.id}>{inv?.[x.id]?'✓ ':''}{label(x)}{tab==='sv'?' · 羁绊 '+(rankOf(a.bond,x.id)??'未记录'):''}</option>)}</select>
    </div>
    {tab==='sv'&&<BondFilter state={filter}/>}
    {tab==='sv'&&<details><summary>批量修改筛选内所有持有从者</summary>
      <select value={batch} onChange={e=>{const k=e.currentTarget.value;B(k);V(batchFields.find(x=>x[0]===k)[2]);}}>{batchFields.map(([k,n])=><option value={k}>{n}</option>)}</select>
      <NumberBox key={batch} value={value} min={min} max={max} step={batch.startsWith('card')?20:1} set={V}/>
      <button onClick={bulk}>预览数量并应用</button>
      {all&&<button onClick={maxRoster}>手动设为满配假设</button>}
    </details>}
    </>}
    {selected&&<div key={tab+key}>
      <h3>{label(selected)} {tab==='sv'&&<BondTag id={key} name={label(selected)}/>}</h3>
      {tab==='sv'?<>
        <label><input type="checkbox" checked={!!sv} onChange={e=>put(path+'owned',e.currentTarget.checked)}/> 计入持有池</label> {reset(path+'owned')}
        {sv&&<>
          {sv.grand&&<label><input type="checkbox" checked={a.grands.find(g=>g.svtId===key)?.bondCeNp50} onChange={e=>put('grandNp.'+key,e.currentTarget.checked)}/> 冠位羁绊礼装改为初始 NP 50% {reset('grandNp.'+key)}</label>}
          <table><thead><tr><th>项目</th><th>原始</th><th>当前</th><th>培养</th><th>上限</th><th>来源</th></tr></thead><tbody>
            {fields.map(([k,n,min,max])=>{
              const code=k.startsWith('commandCodes'),fixed=['tdLv','limitCount'].includes(k),step=k.startsWith('card')?20:1;
              const orig=get(all?blankServant(selected,true):p.base.servants[key],k);
              return <tr key={k}><td>{n}</td><td>{orig??'—'}</td><td>{code?
                <select value={get(sv,k)??0} onChange={e=>put(path+k,+e.currentTarget.value||null)}><option value="0">未装备</option>
                  {catalog.codes.map(c=><option value={c.id}>{c.name} · {a.commandCodes?.[c.id]??'?'}</option>)}</select>:
                <NumberBox value={get(sv,k)} min={min} max={max} step={step} set={v=>put(path+k,v)}/>}</td>
                <td>{fixed?'固定':lock(k)}</td><td>{!fixed&&!code&&cap(k,min,max,step)}</td><td>{reset(path+k)}</td></tr>;
            })}
          </tbody></table>
          {!filter.active&&<><label>羁绊等级 <NumberBox value={rankOf(a.bond,key)} max={Math.max(20,a.bond[key]?.max??0)}
            set={rank=>put('bond.'+key,bondValue(rank,a.bond[key]?.max))}/></label>
          {rankOf(a.bond,key)!=null&&<label>羁绊上限 <NumberBox value={a.bond[key].max??10} min={a.bond[key].rank} max={Math.max(20,a.bond[key].max??0)}
            set={max=>put('bond.'+key,bondValue(a.bond[key].rank,max))}/></label>} {reset('bond.'+key)}</>}
        </>}
      </>:tab==='ce'?<>
        {copies.map((c,i)=><div class="row gap wrap">
          第 {i+1} 张
          <label>等级 <NumberBox min={1} max={ceLimits[key]?.[c.limitCount]??100} value={c.lv} set={lv=>setCopies(copies.map((x,j)=>j===i?{...x,lv}:x))}/></label>
          <label>突破 <NumberBox max={4} value={c.limitCount} set={limitCount=>setCopies(copies.map((x,j)=>j===i?{...x,limitCount}:x))}/></label>
          {c.lv>(ceLimits[key]?.[c.limitCount]??100)&&<span class="warn">等级高于本次突破上限，请修正</span>}
          <button onClick={()=>setCopies(copies.filter((_,j)=>i!==j))}>移除此张</button>
        </div>)}
        <button onClick={()=>setCopies([...copies,{lv:1,limitCount:0}])}>新增一张</button>
        {Object.hasOwn(edits,cePath+'copies')||Object.hasOwn(edits,cePath+'owned')?<button onClick={()=>save({[cePath+'copies']:undefined,[cePath+'owned']:undefined})}>还原此礼装</button>:null}
        <p>本种礼装等级 {lock('lv')} 培养上限 {cap('lv',1,100)}</p>
      </>:<>
        <label>{tab==='mc'?'等级（0 为未持有）':'总数（含已装备）'}
          <NumberBox max={selected.maxLv??999} value={inv?.[key]??0} set={v=>put((tab==='mc'?'mysticCodes.':'commandCodes.')+key,v)}/>
        </label> {reset((tab==='mc'?'mysticCodes.':'commandCodes.')+key)}
      </>}
    </div>}
  </section>;
}

