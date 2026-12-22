import { useMemo, useState, useRef } from 'preact/hooks';
import { PracticalRefine } from '../ui/practical-refine.jsx';
import { refinementEntry } from './refineStages.js';
import { memo } from 'preact/compat';
import { svtName } from '../ui/common.jsx';
import { LinkedSchedule, fmt } from './LinkedSchedule.jsx';
import './LinkedBoard.css';

const goals=[
  ['ordinary','普通羁绊','只找通关队，按单局羁绊排名。'],
  ['both','两榜联动','保留战斗榜，把已通过的队伍逐一送入活动榜。'],
  ['activity','活动优先','适合掉落礼装占位多、普通榜队伍换装后难过关的活动。'],
];

export function LinkedControls({ linked, count, edit, show, busy=false }) {
  const { state, available, issue, event, load, stop, resume, setGoal, goal='ordinary' } = linked;
  const priority=goal==='activity';
  const ready = state.floor != null, hasRows = state.total > 0;
  const blocked = !available || !!issue || state.busy;
  const calculate = (floorOnly) => { load({floorOnly}); show(); };
  return <section class="linked-options" aria-label="活动周回联动">
    <div class="row gap wrap">
      <b>搜索目标</b>
      <span class="small muted">{event?.name}</span>
      {event && <button type="button" class="link" disabled={busy&&priority} onClick={edit}>编辑活动设置</button>}
    </div>
    <div class="linked-goals" role="radiogroup" aria-label="搜索目标">
      {goals.map(([id,name,description])=><label class={id===goal?'selected':''} key={id}>
        <span><input type="radio" name="linked-goal" value={id} checked={goal===id}
          disabled={busy||(!available&&id!=='ordinary')} onChange={()=>setGoal(id)}/> <b>{name}</b></span>
        <span class="small muted">{description}</span>
      </label>)}
    </div>
    {issue && <div class="small warn" role="alert">{issue}</div>}
    {available && <>
      {priority&&<p class="small">先算最低局数，候选打法直接按活动礼装核验。按全程累计羁绊排名。可借的助战多时，核验可能更久。无需掉落加成且编队条件一致时会复用普通搜索。</p>}
      {goal!=='ordinary'&&<p class="small muted">只刷当前关卡，沿用活动规划的库存、进度和兑换目标。两页的锁定同时生效。</p>}
      {linked.dirty&&<p class="small warn">本轮仍沿用开算时的条件。设置有变，请重新计算。</p>}
      {state.ordinary&&priority&&state.floor>0&&<p class="small">本轮无需活动礼装也能达到最低局数，沿用普通搜索。</p>}
      <div class="row gap wrap">
        <button type="button" disabled={!ready && blocked} onClick={ready ? show : () => calculate(true)}>
          {ready ? '查看最低局数 · ' + fmt(state.floor) + ' 局' : '仅算最低局数'}</button>
        {!priority && count > 0 && <button type="button" disabled={blocked} onClick={() => calculate(false)}>
          {hasRows ? '仅重新计算活动方案' : '导入全部战斗榜队伍'}（{count} 队）</button>}
        {state.busy && !(priority&&state.floor==null) && <button type="button" onClick={stop}>暂停活动计算</button>}
        {state.paused && <button type="button" disabled={!!issue} onClick={resume}>继续活动计算</button>}
        {state.error && !ready && !priority && <button type="button" disabled={blocked}
          onClick={() => { load({deep:true}); show(); }}>延长局数计算时间</button>}
        {hasRows && <button type="button" class="link" onClick={show}>查看活动周回榜</button>}
      </div>
      {state.label && <div role="status" class="small linked-label">{state.label}</div>}
      {state.error && <div class="warn" role="alert">{state.error}{priority&&state.error.includes('最少局数')&&' 再次计算将延长求解时间。'}</div>}
    </>}
  </section>;
}

export function LinkedTabs({ active, change, combat, backup, state }) {
  const list = [['battle', '战斗羁绊榜', combat], ['linked', '活动周回榜', state.board.length], ['backup', '备选榜', backup]];
  return <nav class="linked-tabs" aria-label="切换榜单">
    {list.map(([key, name, count]) => <button key={key} type="button" class={'tab' + (active === key ? ' on' : '')}
      aria-pressed={active === key} onClick={() => change(key)}>{name} · {count}</button>)}
    {!!state.pending.length && <span class="muted small">活动待核验 {state.pending.length} 队</span>}
  </nav>;
}

export function frontNames(data, entry) {
  return entry.layout.slice(0, 3).map((c, i) => {
    const aid = c?.kind === 'support';
    const id = entry.battleTeam?.[i]?.svtId ?? (aid ? entry.support : c?.id);
    const name = svtName(data.servants.find(x => x.id === id));
    return (aid ? '借 ' : '') + (name || '#' + id);
  }).join(' · ');
}

const checkLabel = { pending: '待核验', queued: '排队中', working: '核验中', verified: '全程通过' };

export function RowSummary({ row, data, rank }) {
  const valid = rank != null || row.otherOf != null;
  return <summary class="plan-head">
    {rank != null && <span class="plan-rank">第 {rank} 名</span>}
    {row.otherOf != null && <span class="small muted">第 {row.otherOf} 名的其他方案</span>}
    {row.bond != null && <>
      <span class="plan-bond">{fmt(row.bond)}</span>
      <span class="small muted">{valid ? '累计羁绊' : '预计累计羁绊'}{row.runs > 0 && ' · 每局平均 ' + fmt(row.bond / row.runs)}</span>
    </>}
    <span class={'chip ' + (valid ? 'ok' : 'warn-chip')}>{checkLabel[row.status] ?? '待核验'}</span>
    {row.draft?<span class="small muted">活动优先</span>:
      <span class="small muted">战斗榜{row.rank ? '第 ' + row.rank + ' 名' : '已导入'} · 单局 {fmt(row.combat)}</span>}
    <strong class="linked-front">{frontNames(data, row.entry)}</strong>
  </summary>;
}

export function Verification({ row, retry, disabled }) {
  const retryable = !row.updating&&['pending', 'verified'].includes(row.status);
  return <>
    <div class="row gap wrap">
      {row.runs > 0 && <>
        <progress value={row.covered ?? 0} max={row.runs} aria-label="已核验局数"/>
        <span>已核验 {fmt(row.covered ?? 0)} / {fmt(row.runs)} 局</span>
      </>}
      {row.checks != null && <span class="muted small">引擎核验 {row.checks} 次</span>}
      {row.ap != null && <span class="muted small">消耗 {fmt(row.ap)} AP</span>}
      {Number.isFinite(row.switches) && <span class="muted small">调整 {row.switches} 次</span>}
    </div>
    {row.updating?<p class="small muted">已通过，正在尝试更高羁绊的方案。</p>:row.reason && <p class="small">{row.reason}</p>}
    {retryable && <div class="row gap wrap">
      {row.status === 'pending' && <button type="button" disabled={disabled} onClick={() => retry(row.key)}>继续核验</button>}
      <button type="button" disabled={disabled} onClick={() => retry(row.key, true)}>手动核验 · 尝试换打法</button>
    </div>}
  </>;
}

import {PlacementEditor} from '../ui/ce-swap.jsx';
import {signature} from '../solver/cePlacement.js';
function ScheduleSwaps({row,retry,disabled,data}){
  const [draft,set]=useState({});
  const steps=row.steps.filter(s=>s.type==='run');
  if(!steps.length||steps.some(s=>!s.o.placement))return null;
  let end=0;
  const submit=()=>{
    const changes=steps.map((s,i)=>({runs:s.n,key:signature(s.o.placement),...draft[i]}));
    retry(row.key,{changes});
  };
  return <div class="prf-card">
    {steps.map((s,i)=>{
      const start=end+1;end+=s.n;
      return <PlacementEditor key={i} label={'第 '+start+(end>start?'–'+end:'')+' 局 · 概念礼装换位'} slots={s.o.placement} data={data}
        change={draft[i]} busy={disabled} onChange={x=>set({...draft,[i]:x})}/>;
    })}
    {Object.values(draft).some(Boolean)&&<button type="button" disabled={disabled} onClick={submit}>核验换位并更新活动榜</button>}
  </div>;
}
function TeamRow({ row, rank, data, event, retry, disabled, onManual, refine }) {
  const [open, setOpen] = useState(rank === 1);
  const [visited,visit]=useState(rank===1);
  const item=useMemo(()=>visited&&refine?refinementEntry(row):null,[row.entry,row.steps,row.status,row.covered,row.runs,visited,!!refine]);
  return <details class="plan" open={open} onToggle={e => {setOpen(e.currentTarget.open);if(e.currentTarget.open)visit(true);}}>
    <RowSummary {...{ row, data, rank }}/>
    {open && <div class="plan-sec">
      <Verification {...{ row, retry, disabled }}/>
      {row.steps?.length>0&&['verified','pending'].includes(row.status)&&<ScheduleSwaps key={JSON.stringify(row.steps.map(s=>s.o?.placement))} row={row} data={data} retry={retry} disabled={disabled||row.updating}/>}
      {row.steps?.length > 0 && <LinkedSchedule {...{ row, data, event, onManual }}/>}
    </div>}
    {item&&<div class="plan-sec"><PracticalRefine key={JSON.stringify(item.activityStages)} data={data} entry={item} {...refine}/></div>}
  </details>;
}

// 用户在原战斗榜操作时，不需要绘制隐藏的逐段六人编队。
export const LinkedBoard = memo(function LinkedBoard({ data, event, state, retry, disabled, onManual, refine, visible=true }) {
  const visited=useRef(false);
  if(visible)visited.current=true;
  if(!visited.current)return null;
  const { total, processed, board, others=[], pending, floor } = state;
  return <section class="linked-output battle-output">
    <h3>活动周回榜 · {event.name}</h3>
    <div class="farm-metrics" role="status">
      {floor == null ? <span>最少局数尚未确定</span> : <span>{board.length || floor === 0 ? '均值模型下已证明最少' : '均值模型下至少需要'} <strong>{fmt(floor)}</strong> 局</span>}
      <span>{state.priority?'候选':'已导入'} <strong>{total}</strong> {state.priority?'套':'队'}</span>
      <span>通过 <strong>{state.teams??board.length}</strong> 队{others.length?' · 共 '+(board.length+others.length)+' 套打法':''}</span>
      <span>待核验 <strong>{pending.length}</strong> {state.priority?'套':'队'}</span>
      {state.busy && <span>已处理 {processed} / {total} {state.priority?'套':'队'}</span>}
    </div>
    {floor === 0 ? <p>当前余额和库存已满足目标，无需继续周回。</p> : <>
      {floor != null && !board.length && <p class="small">这个下界先按掉落和礼装计算，尚未找到能以该局数完成目标的实战编成。</p>}
      <p class="muted small">同一关卡、相同最少局数下，按实际通过各段核验的全队累计羁绊排名。成绩只比较本轮已核验的方案。</p>
      {!total && <p>{state.priority?'尚未收到候选打法。':'等待战斗榜队伍。也可在战斗计算结束后导入全部队伍。'}</p>}
      {board.map((row, i) => <TeamRow key={row.key} rank={i + 1} {...{ data, event, row, retry, disabled, onManual, refine }}/>)}
      {!!others.length && <details>
        <summary>相同前排的其他已通过方案 · {others.length} 套</summary>
        {others.map(row => <TeamRow key={row.key} {...{ data, event, row, retry, disabled, onManual, refine }}/>)}
      </details>}
      {!!pending.length && <>
        <h3>待核验 · {pending.length} {state.priority?'套':'队'}</h3>
        <p class="small muted">展开查看各段进度。未核验完的队伍暂不计入活动排名，可继续核验或手动尝试其他打法。</p>
        {pending.map(row => <TeamRow key={row.key} {...{ data, event, row, retry, disabled, onManual, refine }}/>)}
      </>}
    </>}
  </section>;
});
