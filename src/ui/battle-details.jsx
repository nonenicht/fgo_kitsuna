import {HandView} from './hand-view.jsx';
import {useState,useEffect,useRef} from 'preact/hooks';
import {skillLabel} from './hand-strategy.js';

export function Equipment({data,account,s,update,disabled}){
  const [q,setQ]=useState('');
  const selected=s.battleCEs??[];
  const rows=data.ces.filter(c=>account?.ces?.[c.id]?.count>0);
  const text=c=>[c.cn,c.jp,c.id,c.no].join(' ').toLowerCase();
  return <details>
    <summary>参战礼装与副本 · 另选 {selected.length} 种</summary>
    <p>默认使用羁绊礼装池。可加入任意持有的战斗礼装供前排选择。后排自动补全沿用原池。先在上方固定礼装，可在这里指定具体副本。只有已记录等级和突破的副本才能分别使用。</p>
    <input placeholder="搜索礼装名称或编号" value={q} onInput={e=>setQ(e.currentTarget.value.toLowerCase())}/>
    <div style={{maxHeight:'18rem',overflow:'auto'}}>
      {rows.filter(c=>text(c).includes(q)).map(c=><div key={c.id}><label>
        <input type="checkbox" disabled={disabled} checked={selected.includes(c.id)}
          onChange={e=>update({battleCEs:e.currentTarget.checked?[...selected,c.id]:selected.filter(id=>id!==c.id)})}/>
        {c.cn||c.jp} · 可区分副本 {account.ces[c.id].copies?.length||1}
      </label></div>)}
    </div>
    <button disabled={disabled} onClick={()=>update({battleCEs:[]})}>清空额外候选</button>
    {s.cells.map((c,i)=>c?.kind==='own'&&c.ces?.map((id,k)=>{
      const copies=account?.ces?.[id]?.copies;
      if(!copies?.length)return null;
      return <div><label>{i+1} 号位 · 第 {k+1} 张礼装
        <select disabled={disabled} value={c.copyIndex?.[k]??''} onChange={e=>{
          const idx=e.currentTarget.value,copyIndex=[...(c.copyIndex??[])];
          copyIndex[k]=idx===''?null:+idx;
          update({cells:s.cells.map((v,j)=>i===j?{...v,copyIndex}:v)});
        }}>
          <option value="">按库存顺序</option>
          {copies.map((v,n)=><option value={n}>第 {n+1} 张 · Lv.{v.lv} · 突破 {v.limitCount}</option>)}
        </select></label></div>;
    }))}
  </details>;
}
function State({s}){
  if(!s)return null;
  return <div class="small">NP {s.allies?.map(x=>x?(x.np/100)+'%':'空').join(' / ')} · 星 {s.stars} · 敌方 HP {s.enemies?.map(x=>x?.hp??'空').join(' / ')}
    <div>技能冷却 {s.allies?.map(x=>x?.cd?.join('/')??'空').join(' · ')}　御主 {s.masterCd?.join('/')}</div></div>;
}
function Hits({list}){
  return list?.map(a=><div>{a.attacker} · {a.np?'宝具':a.critical?'暴击':'攻击'} · {a.targets?.map(t=>t.name+' '+t.damage?.toLocaleString()).join('，')}</div>);
}
export function Trace({trace,title='代表路径的逐面结算'}){
  if(!trace?.length)return null;
  return <details><summary>{title}</summary>
    {trace.map(w=><section class="card">
      <b>第 {w.wave} 面</b><State s={w.start}/>
      {w.skills?.map(x=><div><strong>{skillLabel(x.move)}</strong><Hits list={x.attacks}/><State s={x.after}/></div>)}
      <b>出卡前</b><State s={w.before}/><Hits list={w.attacks}/><b>结算后</b><State s={w.after}/>
    </section>)}
    <details><summary>完整记录</summary><pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify(trace,null,2)}</pre></details>
  </details>;
}
export function ScoreDetails({entry:e}){
  const d=e.scoreDetails;
  if(!d)return null;
  return <details><summary>总 Cost {d.cost} · 全队羁绊 {d.total} · 查看逐人收益、培养、纹章和单卡强化</summary>
    {e.layout.map((c,i)=>{
      if(!c)return null;
      const row=d.rows.find(r=>r.id===c.id),v=e.battleTeam?.[i];
      return <section><b>{i+1} 号 · {row?'羁绊 '+row.bond:'助战'}</b>
        {v&&<div>{v.grand?"冠位 · ":""}{v.battleForm==null?"":v.battleForm<=4?"再临外观 "+v.battleForm+" · ":"灵衣 "+v.battleForm+" · "}Lv.{v.lv} · 宝具 {v.tdLv} · 技能 {v.skillLvs?.join('/')} · Append {v.appendLvs?.join('/')}
          <div>芙芙 ATK {v.atkFou} / HP {v.hpFou} · 纹章编号 {v.commandCodes?.map(x=>x??'无').join(' / ')||'无'} · 单卡 ATK {v.cardStrengthens?.join('/')||'无'}</div>
          {[v.ce,v.equip3].filter(Boolean).map(x=><div>礼装 {x.id} · Lv.{x.lv} · {x.limitBreak?'满破':'未满破'}</div>)}
        </div>}
      </section>;
    })}
  </details>;
}


export function AppearanceOptions({data,s,update,disabled}){
  const [query,setQuery]=useState(''),[open,show]=useState(false);
  const allowed=s.costumes??[],pins=s.battleForms??{};
  const pin=(key,value)=>{
    const battleForms={...pins};
    if(value==='')delete battleForms[key];else battleForms[key]=+value;
    update({battleForms});
  };
  return <details onToggle={e=>show(e.currentTarget.open)}>
    <summary>战斗外观 · 允许 {allowed.length} 件灵衣 · 固定 {Object.keys(pins).length} 项</summary>
    <label><input type="checkbox" disabled={disabled} checked={!!s.actualAppearance} onChange={e=>update({actualAppearance:e.currentTarget.checked})}/> 未单独锁定的己方和助战只用实际再临阶段外观</label>
    <p>勾选会缩小证明范围，可减少同一队伍的外观组合。默认自动尝试已开放的再临阶段。灵衣需手动勾选，表示允许己方或助战使用，请自行核对持有情况。己方还须符合上方的羁绊形态限制。锁定外观只在该角色入队时生效。</p>
    <input placeholder="搜索从者名称或编号" value={query} onInput={e=>setQuery(e.currentTarget.value)}/>
    {open&&<div style={{maxHeight:'18rem',overflow:'auto'}}>{data.servants.filter(v=>[v.id,v.no,v.jp,v.cn,v.mc].join(' ').toLowerCase().includes(query.toLowerCase())).map(v=>{
      const options=v.forms.flatMap(f=>(f.appearances??[]).map(x=>({...x,label:f.label})));
      return <section key={v.id}><b>{v.cn||v.jp}</b>
        {options.filter(x=>x.costume).map(x=><label><input type="checkbox" disabled={disabled} checked={allowed.includes(x.costume)} onChange={e=>{
          const add=e.currentTarget.checked;
          const battleForms=Object.fromEntries(Object.entries(pins).filter(([,id])=>add||id!==x.costume));
          update({battleForms,costumes:add?[...allowed,x.costume]:allowed.filter(id=>id!==x.costume)});
        }}/>{x.label} · {x.costume}</label>)}
        {['o','s'].map(k=><label>{k==='o'?'己方':'助战'} <select disabled={disabled} value={pins[k+v.id]??''} onChange={e=>pin(k+v.id,e.currentTarget.value)}>
          <option value="">自动</option>{options.filter(x=>x.lc!=null||allowed.includes(x.costume)).map(x=><option value={x.lc??x.costume}>{x.lc!=null?'再临 '+x.lc:'灵衣 '+x.costume}</option>)}
        </select></label>)}
      </section>;
    })}</div>}
  </details>;
}

export function ReplayHands({data,account,entry,quest,locks,runLocal,busy}){
  const [trace,setTrace]=useState(null),[message,setMessage]=useState('');
  const replay=useRef();
  useEffect(()=>()=>replay.current?.abort(),[]);
  async function tracePath(branchIndices){
    replay.current?.abort();
    const c=replay.current=new AbortController();
    setTrace(null);setMessage('正在用本次搜索的出击配置重放…');
    try{
      await runLocal({runToken:crypto.randomUUID(),version:data.generatedAt,account,
        traceRequest:{entry,quest,locks,branchIndices}},c.signal,msg=>{
          if(!c.signal.aborted&&msg.result){setTrace(msg.result.trace);setMessage('所选路径重放通过');}
        });
    }catch(err){if(!c.signal.aborted)setMessage(err.message);}
  }
  return <><HandView verification={entry.verification} onTrace={!busy&&account?tracePath:null}/>
    {message&&<p>{message}</p>}<Trace trace={trace} title="所选手牌路径的逐面结算"/></>;
}
