import {useState,useMemo,useEffect,useRef} from 'preact/hooks';
import {Face,svtName,CEName} from '../ui/common.jsx';
import {BondTag} from '../ui/bond-filter.jsx';
import {PlannerInputs} from './Inputs.jsx';
import {accountStock,eligibleTrades} from './plan.js';
import {activityOptions} from '../ui/quest-order.js';
import {QuestBrowser} from '../ui/quests.jsx';
import {cachedRestr} from '../data.js';
import {bondWindow} from '../core/campaign-bond.js';
import './planner.css';

const fmt=x=>Number(x).toLocaleString('zh-CN',{maximumFractionDigits:2});
const names=xs=>Object.fromEntries(xs.map(x=>[x.id,x.name]));
const questName=q=>q.lv+' · '+(q.cn||q.jp);
function Team({data,o}){
  return <div class="farm-lineup">{o.layout.cells.map((c,i)=>{
    const sv=data.servants.find(x=>x.id===c?.id);
    const ce=data.ces.find(x=>x.id===c?.ces?.[0]);
    const aid=c?.kind==='support';
    const form=sv?.forms?.[c?.form??0];
    return <div class={'farm-slot'+(aid?' borrowed':'')} key={i}>
      <div class="small muted">{i<3?'前排':'后排'} {i%3+1} {aid?'· 助战':sv?'· Cost '+(form?.cost??sv.cost):''}</div>
      <div class="row gap wrap">{sv&&<Face sv={sv} size={36}/>}<b>{sv?svtName(sv):aid?'助战':'空位'}</b>
        {sv&&<BondTag id={sv.id} name={svtName(sv)} assist={aid}/>}</div>
      {form?.label&&sv.forms.length>1&&<div class="small">{form.label}</div>}
      {ce?<><CEName ce={ce}/> <span class="small muted">{c.ceBuilds?.[0]?.limitBreak?'满破':'未满破'}</span></>:<span class="small muted">未装备礼装</span>}
    </div>;
  })}</div>;
}
const phaseNames={runs:'最少局数',bond:'累计羁绊',simple:'兑换与换装'};
function PhaseInfo({task,tick}){
  const {progress,begin,stageStart,end,busy,result}=task;
  const rows=progress?.phases??result?.phases??[];
  const phase=busy?progress?.phase:null;
  if(!begin)return null;
  const seconds=n=>Math.max(0,n/1000).toFixed(1)+' 秒';
  return <div class="row gap wrap small muted farm-timing">
    <span>本次总计 {seconds((end??tick)-begin)}</span>
    {rows.map(x=><span key={x.phase}>{phaseNames[x.phase]} {x.status==='reused'?'沿用已证明的结果':
      x.seconds.toFixed(1)+' 秒'+(x.status==='Time limit reached'?'（已到时限）':x.status==='Optimal'?'':'（未完成）')}</span>)}
    {phase&&<span>{phaseNames[phase]} 已用 {seconds(tick-stageStart)} / {progress.limit} 秒</span>}
  </div>;
}
function Results({data,event,sol,quests,busy}){
  const items=[...event.currencies,...event.points], label=names(items), ce=names(event.ces);
  const cost=o=>Object.entries(o).map(([id,v])=>fmt(v)+' '+label[id]).join('、');
  const tip=s=>{
    if(s.type==='buy')return '优先兑换「'+ce[s.id]+'」× '+s.qty+'，支付 '+cost(s.cost);
    if(s.type==='merge')return '合并为满破「'+ce[s.id]+'」× '+s.qty;
    if(s.type==='trade')return '用 '+fmt(s.pay*s.n)+' '+label[s.from]+' 换 '+fmt(s.get*s.n)+' '+label[s.to];
    return label[s.pointId]+' 达到 '+fmt(s.at)+' 时领取 '+(s.ceId?ce[s.ceId]:label[s.itemId])+' × '+s.qty;
  };
  let n=0,previous;
  const changes=step=>{
    const cells=step.o.layout.cells, prior=previous;
    previous=cells;
    if(!prior)return '';
    if(step.sameLoadout)return '沿用上段编成，无需换装';
    const key=c=>[c?.kind,c?.id,c?.form??0,c?.label,c?.ces?.[0],!!c?.ceBuilds?.[0]?.limitBreak].join('/');
    const positions=cells.flatMap((c,i)=>key(c)===key(prior[i])?[]:[(i<3?'前排':'后排')+(i%3+1)+(c?.kind==='support'?'（助战）':'')]);
    return positions.length?'调整 '+positions.join('、'):'';
  };
  return <section class="card farm-output">
    <div class="row wrap gap"><h2>周回安排</h2><span class={'farm-grade'+(sol.maxBond?'':' pending')}>{sol.minimal?'均值模型下次数最少':'当前可行方案'} · {sol.maxBond?'同局数羁绊最高':!sol.minimal?'最少局数尚未确定':busy?'正在确认累计羁绊上限':'累计羁绊尚未证优'}</span></div>
    <div class="farm-metrics">
      <span>预计剩余 <strong>{fmt(sol.runs)}</strong> 局</span>
      <span>消耗 <strong>{fmt(sol.ap)}</strong> AP</span>
      <span>全队累计羁绊 <strong>{fmt(sol.bond)}</strong></span>
    </div>
    {sol.runs===0&&<p>现有进度已够完成目标，无需继续周回。请按下列提示领取或兑换。</p>}
    {sol.steps.map((s,i)=>{
      if(s.type!=='run')return <div key={i} class="farm-action">{tip(s)}</div>;
      n+=s.n;
      const diff=changes(s);
      return <details key={i} class="farm-block" open={n===s.n}>
        <summary><b>第 {n-s.n+1}{s.n>1?'–'+n:''} 局</b>　{questName(quests.get(s.o.questId))}　× {s.n}　·　每局羁绊 {fmt(s.o.bond)}　·　Cost {s.o.cost}
          {diff&&<span class="small farm-diff">{diff}</span>}</summary>
        <div class="small muted">每局预计获得 {cost(s.o.gain)}</div>
        <Team data={data} o={s.o}/>
      </details>;
    })}
    <h3>兑换后预计剩余</h3>
    <div class="farm-balances">{items.map(it=><span>{it.name} <b>+{fmt(Math.max(0,sol.balance[it.id]-sol.need[it.id]))}</b></span>)}</div>
    {!!sol.shopping.length&&<details class="farm-list"><summary>最后兑换的商品 · {sol.shopping.length} 项</summary>
      {sol.shopping.map(({id,n})=>{const row=event.shop.find(r=>r.id===id);return <div>{row.name} × {fmt(n*row.unit)} <small>（兑换 {n} 次）</small></div>;})}
    </details>}
    <p class="small muted">按样本均值规划，实际掉落有波动。建议到兑换节点时更新余额和库存。计划中的购买、合并与领取不会改写实际进度。</p>
  </section>;
}
export function Planner({data,settings,account,update}){
  const events=useMemo(()=>activityOptions(data.farming??[],Date.now()/1000),[data]), saved=settings.planner??{};
  const [browse,setBrowse]=useState(false),[task,setTask]=useState({}),[tick,tock]=useState(Date.now());
  const [depth,start]=useState(0);
  const ref=useRef(null), running=useRef(false), active=useRef(false);
  const event=events.find(e=>e.id===saved.id)??events.find(e=>e.quests.some(q=>q.id===settings.questId))??events[0];
  const qs=useMemo(()=>new Map(data.quests.map(q=>[q.id,q])),[data]);
  // 与羁绊、战斗共用搜索窗口，只展示活动统计所对应的阶段。
  const catalog=useMemo(()=>{
    const byId=new Map(),quests=[];
    for(const e of events)for(const row of e.quests){
      const q=qs.get(row.id);
      if(!q||!['90+','90++'].includes(q.lv))continue;
      const ph=q.ph.filter(([n])=>n===row.phase);
      if(!ph.length)continue;
      byId.set(q.id,e);
      quests.push({...q,ph,searchAlso:[e.name,e.id],noSample:!row.runs||!row.items.length});
    }
    return {data:{...data,quests},byId};
  },[data,qs,events]);
  useEffect(()=>()=>ref.current?.terminate(),[]);
  useEffect(()=>{
    const id=setInterval(()=>tock(Date.now()),1500);
    return ()=>clearInterval(id);
  },[]);
  if(!event)return <div class="card">当前数据包没有可用的活动周回统计。请检查数据版本。</div>;
  const source=saved.events?.[event.id]??{};
  const p={...source,inventory:source.inventory??accountStock(event,account)};
  const valid=event.quests.filter(q=>qs.has(q.id)).map(q=>q.items.length?q:{...q,runs:0});
  const def=valid.find(q=>q.runs&&q.id===settings.questId)??valid.find(q=>q.runs&&qs.get(q.id).lv==='90++')??valid.find(q=>q.runs);
  const selected=valid.filter(q=>q.runs&&(p.quests??[def?.id]).includes(q.id));
  const quest=qs.get((selected[0]??valid[0])?.id);
  const stop=()=>{ref.current?.terminate();ref.current=null;running.current=false;};
  const patch=delta=>{
    // 重选相同从者不改变计算输入，不能在此时清空已有的结果或停掉求解。
    if(Object.entries(delta).every(([k,v])=>JSON.stringify(p[k])===JSON.stringify(v)))return;
    if(running.current)stop();
    if(depth<0)start(0);
    setTask({});
    update(old=>{
      const prev=old.planner??{},events=prev.events??{};
      const next={inventory:p.inventory,...events[event.id],...delta};
      return {planner:{...prev,id:event.id,events:{...events,[event.id]:next}}};
    });
  };
  const change=id=>{
    active.current=false;stop();setTask({});start(0);
    update({planner:{...saved,id}});
  };
  const chooseQuest=id=>{
    const e=catalog.byId.get(id);
    if(!e)return;
    setBrowse(false);active.current=false;stop();setTask({});start(0);
    update(old=>{
      const prev=old.planner??{},events=prev.events??{};
      return {planner:{...prev,id:e.id,events:{...events,[e.id]:{...events[e.id],quests:[id]}}}};
    });
  };
  const cache=cachedRestr();
  const restrictions=Object.fromEntries(selected.map(q=>[q.id,qs.get(q.id).r?.[q.phase]??cache[q.id+'/'+q.phase]]));
  const windowKey=selected.map(q=>bondWindow(data,qs.get(q.id),Math.floor(tick/1000)).from).join('/');
  const computeKey=JSON.stringify([event.id,source,selected.map(q=>q.id),windowKey,account?.profileId,account?.rosterMode,
    settings.ownedSvt,settings.ownedCE,settings.bond15,settings.ceMlb,settings.costLimit,settings.eventBondChoices,settings.friendCEs,
    settings.supportMode,settings.forms,settings.candidates,p.rearRange??settings.rearRange,settings.allowB15,account?.ces,restrictions]);
  useEffect(()=>{
    if(!active.current)return;
    if(running.current)stop();
    if(!selected.length){setTask({});return;}
    const timer=setTimeout(()=>{
      const begin=Date.now();
      const fail=error=>{stop();setTask(x=>({...x,busy:false,label:'计算中断',error,end:Date.now()}));};
      try{
        const worker=ref.current??=new Worker(new URL('./worker.js',import.meta.url),{type:'module'});
        running.current=true;
        setTask({busy:true,label:'准备活动数据',begin,...(depth<0&&task.result?{result:task.result}:{})});
        worker.onerror=e=>fail(e.message||'规划计算进程启动失败。');
        worker.onmessage=({data:r})=>{
          if(r.error){fail(r.error);return;}
          if(r.done)running.current=false;
          const phase=r.result?.phases?.at(-1);
          const finished=r.result?.maxBond?'规划完成':phase?.status==='Time limit reached'?
            phaseNames[phase.phase]+'计算达到 '+phase.limit+' 秒上限':'已保留当前可行方案';
          setTask({busy:!r.done,label:r.done?finished:r.label,result:r.result,begin,
            progress:r.progress,stageStart:Date.now(),end:r.done?Date.now():null});
        };
        const {planner,...base}=settings;
        worker.postMessage({data,event,quests:selected,restrictions,settings:base,p,deep:depth<0,account:account&&{
          profileId:account.profileId,ces:account.ces,servants:account.servants,rosterMode:account.rosterMode}});
      }catch(e){fail(e.message);}
    },350);
    return ()=>clearTimeout(timer);
  },[computeKey,depth,data]);
  const run=deep=>{active.current=true;start(v=>(deep?-1:1)*(Math.abs(v)+1));};
  const warnings=[...new Set([...(event.warnings??[]),...selected.flatMap(q=>q.warnings||[])])];
  const items=[...event.currencies,...event.points];
  if((event.trades?.length||0)>eligibleTrades(event).length)
    warnings.push('本活动有循环或重复的材料互换，仅计算可识别的单向兑换。');
  return <div class="farm">
    <section class="card">
      <h2>活动周回规划</h2>
      <div class="muted small">先满足选定的兑换目标与全部点数，再按最少局数、累计羁绊、额外兑换与换装依次比较。无需记录已刷局数。</div>
      <div class="farm-select">
        <input type="search" class="quest-search" aria-label="搜索活动或关卡" placeholder="🔍 搜索 90+、90++ 关卡" value="" readOnly
          onFocus={e=>{e.currentTarget.blur();setBrowse(true);}} onClick={()=>setBrowse(true)}/>
        <select aria-label="选择活动" value={event.id} onChange={e=>change(+e.currentTarget.value)}>
          {events.map(e=><option value={e.id}>{e.name} · {e.id}</option>)}
        </select>
      </div>
      <button onClick={()=>setBrowse(true)}>浏览 90+、90++ 关卡</button>
      {browse&&<QuestBrowser data={catalog.data} onPick={chooseQuest} onClose={()=>setBrowse(false)}/>}
      {valid.some(q=>p.quests?.includes(q.id)&&!q.runs)&&<div class="banner">所选关卡暂无可用的掉落样本，已跳过。可勾选同活动其他关卡。</div>}
      <div class="small muted">勾选一个或多个副本。多选时允许混刷。下表为单局基础均值，括号内为平均掉落堆数。</div>
      <div class="farm-scroll"><table><thead><tr><th>关卡</th><th>AP</th><th>羁绊</th><th>样本</th>{items.map(r=><th>{r.name}</th>)}</tr></thead>
        <tbody>{valid.map(q=>{
          const r=qs.get(q.id),checked=selected.includes(q);
          return <tr key={q.id} class={checked?'chosen':''}>
            <td><label><input type="checkbox" checked={checked} disabled={!q.runs} onChange={e=>patch({quests:e.currentTarget.checked?[...selected.map(x=>x.id),q.id]:selected.filter(x=>x!==q).map(x=>x.id)})}/>{questName(r)}</label></td>
            <td>{q.ap}</td><td>{fmt(r.bond)}</td><td>{q.runs?fmt(q.runs):'暂无样本'}</td>
            {items.map(it=>{const drop=q.items.find(d=>d.id===it.id);return <td>{drop?<>{fmt(drop.amount)} <small>({fmt(drop.stacks)})</small></>:'—'}</td>;})}
          </tr>;
        })}</tbody></table></div>
      {warnings.map(w=><div class="banner" key={w}>{w}</div>)}
    </section>
    <PlannerInputs key={event.id} {...{data,event,settings,account,p,patch,quest}} restr={restrictions[quest?.id]} />
    <section class="card farm-controls">
      <div class="row gap wrap">
        <button class="primary" disabled={task.busy||!selected.length} onClick={()=>run(false)}>计算周回方案</button>
        {task.busy?<button onClick={()=>{stop();active.current=false;setTask(x=>({...x,busy:false,label:'已停止',end:Date.now()}));}}>停止计算</button>:
          (task.error||task.result&&!task.result.maxBond)&&<button onClick={()=>run(true)}>延长计算时间</button>}
        <span role="status">{!selected.length?'请选择有掉落统计的副本':task.label??(task.result?'规划完成':'首次点击后，调整进度将自动重算。')}</span>
      </div>
      <PhaseInfo task={task} tick={tick}/>
      {task.error&&<div role="alert" class="warn">{task.error}</div>}
      {task.result?.simple===false&&!task.busy&&<div class="small muted">兑换与换装次数可能还有减少空间。</div>}
      {task.result&&!task.busy&&!task.result.maxBond&&<div class="banner">{task.result.minimal
        ?'最少局数已确定。已保留通过复算的方案，可能还有同局数、累计羁绊更高的安排。'
        :'已逐段核对可行性。还不能确定局数最少。'}{task.label!=='已停止'&&!task.error&&depth>=0&&' 可点「延长计算时间」。'}</div>}
    </section>
    {task.result&&<Results sol={task.result} busy={task.busy} quests={qs} {...{data,event}}/>}
  </div>;
}
