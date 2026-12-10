import {HandView} from './hand-view.jsx';
import {useState,useEffect,useRef} from 'preact/hooks';
import {skillLabel} from './hand-strategy.js';
import {AUDIT_MODEL,canAuditPlaybook} from '../solver/playbook-verify.js';
import {Help} from './help.jsx';
import {localJob,queueSummary,pin,useRefine,updateSide} from './refine-store.js';
import {eventBonus} from './common.jsx';

export function Equipment({data,account,s,update,disabled,eventId=null}){
  const [q,setQ]=useState('');
  const selected=s.battleCEs??[];
  // 本活动的加成礼装排在最前面（SPEC 第 10 节 2026-12-07）
  const rows=data.ces.filter(c=>account?.ces?.[c.id]?.count>0).sort((a,b)=>Number(eventBonus(b,eventId))-Number(eventBonus(a,eventId)));
  const text=c=>[c.cn,c.jp,c.id,c.no].join(' ').toLowerCase();
  return <details class="fold">
    <summary>参战礼装与副本<span class="fold-note">{selected.length ? '另选 ' + selected.length + ' 种' : '只用羁绊礼装'}</span></summary>
    <p class="small">勾选的战斗礼装也可以给前排用。<Help>默认只用羁绊礼装。这里可以加入任何持有的战斗礼装给前排选；后排自动补的仍按原来的礼装池。
      在编队里锁定了礼装后，可以在下面指定用哪一张副本。只有记录了等级和突破的副本才能分开用。</Help></p>
    <input placeholder="搜索礼装名称或编号" value={q} onInput={e=>setQ(e.currentTarget.value.toLowerCase())}/>
    <div style={{maxHeight:'18rem',overflow:'auto'}}>
      {rows.filter(c=>text(c).includes(q)).map(c=><div key={c.id}><label>
        <input type="checkbox" disabled={disabled} checked={selected.includes(c.id)}
          onChange={e=>update({battleCEs:e.currentTarget.checked?[...selected,c.id]:selected.filter(id=>id!==c.id)})}/>
        {c.cn||c.jp}{eventBonus(c,eventId)&&<span class="chip ok ev-tag">本活动加成</span>} · 可区分副本 {account.ces[c.id].copies?.length||1}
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
  return <details><summary>羁绊明细 · 全队 {d.total} · 总 Cost {d.cost} · 每骑的练度、纹章和单卡强化</summary>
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
  return <details class="fold" onToggle={e=>show(e.currentTarget.open)}>
    <summary>战斗外观<span class="fold-note">允许 {allowed.length} 件灵衣 · 固定 {Object.keys(pins).length} 项</span></summary>
    <label><input type="checkbox" disabled={disabled} checked={!!s.actualAppearance} onChange={e=>update({actualAppearance:e.currentTarget.checked})}/> 没单独锁定的己方和助战，只用实际的再临阶段外观</label>
    <Help>默认会自动尝试已开放的各个再临阶段。勾上后证明范围变小，同一队伍要试的外观组合也变少。
      灵衣要手动勾选，表示允许己方或助战用它，持有情况请自己核对。己方还要符合上面的羁绊形态限制。锁定的外观只在这个角色入队时生效。</Help>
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

// 只读取当前战斗结果的审核。不同培养或后排可能共用同一策略对象。

export function ReplayHands({data,account,entry,quest,locks,runLocal,busy,waitReason='',taskEntry}){
  const [trace,setTrace]=useState(null),[message,setMessage]=useState('');
  const v=entry.verification;
  const state=useRefine(v)??{};
  const playbook=v.playbook?.auditModel===AUDIT_MODEL?v.playbook:null;
  const {auditing=false,auditError='',auditProgress=''}=state;
  const replay=useRef();
  useEffect(()=>()=>replay.current?.abort(),[]);
  async function tracePath(branchIndices){
    replay.current?.abort();
    const c=replay.current=new AbortController();
    setTrace(null);setMessage('正在用本次搜索的出击配置重放…');
    try{
      await localJob(()=>runLocal({runToken:crypto.randomUUID(),version:data.generatedAt,account,
        traceRequest:{entry,quest,locks,branchIndices}},c.signal,msg=>{
          if(!c.signal.aborted&&msg.result){setTrace(msg.result.trace);setMessage('所选路径重放通过');}
        }));
    }catch(err){if(!c.signal.aborted)setMessage(err.message);}
  }
  // 只在用户点开打法时调用。没有账号、或结果没有验证过关时不审核。
  // 主搜索还在跑时也可以点（SPEC 第 10 节 2026-12-07）：本机服务另开一个进程和引擎来审核，不影响主搜索的结论，只分算力。
  const coverage=quest?.battleOptions?.coverage??100;
  const blocked=!account?'需要本机账号才能验证打法。':!v.strategy?'当前结果缺少手牌策略。':
    !canAuditPlaybook(v,coverage)?'完整手牌表已收到，但缺少独立重放或覆盖率凭据，不能把简表标为已验证。':'';
  async function openPlaybook(){
    if(playbook||auditing||blocked||!runLocal)return;
    pin(account,taskEntry);
    const c=new AbortController();
    updateSide(v,{auditing:true,auditError:'',auditProgress:'已排入打法任务',auditJob:c});
    try{
      let last=null;
      await queueSummary(async()=>{
        if(c.signal.aborted)return;
        updateSide(v,{auditProgress:'正在独立审核'});
        await runLocal({runToken:crypto.randomUUID(),version:data.generatedAt,account,
          playbookRequest:{entry,quest,locks}},c.signal,msg=>{
            if(msg.result?.playbook){
              last=msg.result.playbook;
              updateSide(v,{auditProgress:'已审核 '+(last.round??last.rounds??1)+' 轮'});
            }
          });
      });
      if(c.signal.aborted)return;
      if(last?.auditModel!==AUDIT_MODEL)throw Error('未收到简表审核结论');
      v.playbook=last;
    }catch(err){if(!c.signal.aborted)updateSide(v,{auditError:err.message})}
    finally{updateSide(v,{auditing:false,auditJob:null,auditProgress:''})}
  }
  return <>{auditing&&<p>{auditProgress} <button onClick={()=>state.auditJob?.abort()}>取消打法审核</button></p>}<HandView coverage={coverage} verification={{...v,playbook}} data={data} entry={entry} onTrace={account?tracePath:null}
      onOpenPlaybook={openPlaybook} auditing={auditing} auditError={auditError||(!playbook&&blocked)||''}/>
    {message&&<p>{message}</p>}<Trace trace={trace} title="所选手牌路径的逐面结算"/></>;
}
