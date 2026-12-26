import {lockedFront} from '../solver/lockedFront.js';
import {batchRange} from '../account/bondRanks.js';
import {BondTag} from './bond-filter.jsx';
import {supportRow} from '../core/support.js';
import {selectedCodeIds,defaultCodeIds} from '../solver/refineSelection.js';
// 新实战计算（普通多面本）在“实战计算”里的设置块（SPEC 第 10 节 2026-12-10）。
// 候选从者（只对这个关卡）、后排范围、培养面板里多出来的几行、御主礼装、停止条件和速度。助战范围在 joint.jsx 原来的“可借助战”里。
import { useEffect, useState } from 'preact/hooks';
import { prepareCheck } from './prepare-check.js';
import { SimplePlan } from './simple-plan.jsx';
import { weakHandProgram } from '../solver/practicalEntries.js';
import { Field } from './help.jsx';
import { recheckOf, recheckRunning, refineRunning, runningRecheck, startRecheck, stopRecheck, useRechecks } from './refine-store.js';
import { CEName, ceLabel, MCName, Modal, ServantList, ServantPickerModal, svtName } from './common.jsx';
import { ceStatsText } from '../solver/ceStats.js';
import { RarityInputs } from './training.jsx';
import { CandidateBatch, candidateConfig, candidateEdits } from './roster-batch.jsx';
import { UnownedConfigModal } from './tier-editor.jsx';
import { TIER_NAMES, tierLists, normalizeRules } from '../solver/servantTiers.js';
import { bonusCandidates, questParticipants, benchExtra, codeChoice, defaultCandidates, questCandidates, rearPool, stopAndSpeed } from '../solver/practicalSettings.js';
import { isOwnedSvt, svtAllowed } from '../core/input.js';

const nameOf = (data, id) => svtName(data.servants.find((x) => x.id === id)) || String(id);

// 默认的说明（用户 2026-12-11 确认的样子）
const DEFAULT_WHY = { grand: '冠位战', single: '单面本', multi: '多面本', unknown: '还不知道几面；开算后发现是单面本，会换成三层全选' };
const tiersText = (t) => (t.every(Boolean) ? '三层全选' : TIER_NAMES.filter((_, i) => t[i]).join('、') || '一层都没选');

// waves：这关有几面（joint.jsx 用 questWaves 算好传进来，不知道是 null），定默认用
export function QuestCandidates({ data, s, update, quest, account, waves = null }) {
  const [pick, setPick] = useState(null), [config, setConfig] = useState(null);
  if (!quest) return null;
  const owned = (id) => !!account?.servants?.[id];
  const lists = tierLists({ servants: data.servants, owned, tdLvOf: (id) => account?.servants?.[id]?.tdLv, rules: normalizeRules(s.tierRules), manual: s.tierManual });
  const cur = questCandidates(s, quest, waves), def = defaultCandidates(quest, waves);
  const changed = s.questCandidates?.[quest.id] != null;
  const save = (v,patch={}) => update({ ...patch,questCandidates: { ...s.questCandidates, [quest.id]: v } });
  const reset = () => { const o = { ...s.questCandidates }; delete o[quest.id]; update({ questCandidates: o }); };
  const tiersNow = cur.mode === 'tiers' ? cur.tiers : [false, false, false];
  const ids = cur.mode === 'custom' ? cur.ids : [];
  const bonus = bonusCandidates(data,quest,s);
  const active=questParticipants({data,account,s,quest,waves});
  const pins=quest.kind!=='grand' && waves!==1 && lockedFront(s.cells);
  const row=supportRow(s,s.borrowRosters?.ordinary?.row);
  const add=(more,patch)=>save({mode:'custom',ids:[...new Set([...ids,...more])]},patch);
  const begin=(more,event=false)=>{
    const fresh=more.filter(id=>!active.includes(id));
    if(fresh.some(id=>!owned(id)))setPick({initial:fresh,event,review:true});
    else if(event)save({...cur,event:true,eventExclude:[]});
    else add(fresh);
  };
  const edit=v=>{update(candidateEdits(s,{[config]:v},owned));setConfig(null)};
  return <Field wide label="候选从者（前排参与作战）" help="本关按分层取并集，也可切换为自己指定。活动羁绊加成随关卡、同期活动和已解锁加成变化。多面本锁定三位己方时，按这三位和允许的助战计算。后排另选。">
    <div>
      <div class="row gap wrap">
        <label><input type="radio" checked={cur.mode === 'tiers'} onChange={() => save({ mode: 'tiers', tiers: def.tiers })} /> 按分层</label>
        {[0, 1, 2].map((i) => <label><input type="checkbox" disabled={cur.mode !== 'tiers'} checked={tiersNow[i]}
          onChange={(e) => save({ ...cur, tiers: tiersNow.map((x, j) => (j === i ? e.currentTarget.checked : x)) })} /> {TIER_NAMES[i]} <span class="muted small">{lists[i].length}</span></label>)}
        <label><input type="checkbox" checked={!!cur.event} disabled={cur.mode!=='tiers'||(!bonus.length&&!cur.event)}
          onChange={e=>{const on=e.currentTarget.checked;e.currentTarget.checked=!!cur.event;
            if(on)begin(bonus,true);else save({mode:'tiers',tiers:tiersNow})}}/> 活动羁绊加成 <span class="muted small">{bonus.length}</span></label>
        <label><input type="radio" checked={cur.mode === 'custom'} onChange={() => save({ mode: 'custom', ids: active })} /> 自己指定</label>
        <button type="button" onClick={()=>setPick({byRank:true})}>按羁绊选人</button>
        <span class="muted small">{pins?'分层或名单中有 ':'共 '}{active.length} 位</span>
      </div>
      {pins&&<div class="rule-note"><b>已锁定三名己方前排</b>　{pins.map(id=>nameOf(data,id)).join('、')}。
        {row==='back'?'助战留在后排，只试这三人。':<>
          {row==='front'?'只试助战上前。':'先保留这三人的组合，也考虑助战上前。'}
          每位允许的助战可替换其中一人，原从者带着礼装退到后排。</>}
        其他己方候选不参与前排试算。</div>}
      <div class="muted small">{changed
        ? <>已改（本关默认{tiersText(def.tiers)}，{DEFAULT_WHY[def.why]}） <button class="link" onClick={reset}>恢复默认</button></>
        : <>默认{tiersText(def.tiers)}，{DEFAULT_WHY[def.why]}</>}</div>
      {cur.event&&<details><summary>查看活动羁绊名单（已排除 {cur.eventExclude.length} 位）</summary>
        <div class="tier-chips">{bonus.filter(id=>!cur.eventExclude.includes(id)).map(id=>
          <span class="tier-chip"><button class="link" onClick={()=>setConfig(id)}>{nameOf(data,id)}{owned(id)?'':'（未持有）'}</button>
            <BondTag id={id} name={nameOf(data,id)}/></span>)}</div>
        <button onClick={()=>setPick({initial:bonus,event:true,review:true,revise:true})}>调整活动名单</button>
        <span class="small muted">排除仅作用于活动名单，其他已选层仍然有效。</span></details>}
      {cur.mode === 'custom' && <div>
        <div class="row gap wrap">整层加入{[0,1,2].map(i=><button onClick={()=>begin(lists[i].map(x=>x.id))}>+ {TIER_NAMES[i]}</button>)}
          <button disabled={!bonus.some(id=>!ids.includes(id))} onClick={()=>begin(bonus)}>加入活动羁绊加成从者</button>
          <button onClick={() => setPick({})}>+ 选从者</button><button class="ghost" onClick={() => save({ mode: 'custom', ids: [] })}>清空</button></div>
        <div class="tier-chips">{ids.map(id=><span class="tier-chip">
          <button class="link" title="逐人调整" onClick={()=>setConfig(id)}>{nameOf(data,id)}{owned(id)?'':'（未持有）'}</button><BondTag id={id} name={nameOf(data,id)}/>
          <button class="link" title="移出" onClick={() => save({ mode: 'custom', ids: ids.filter((x) => x !== id) })}>×</button></span>)}</div>
      </div>}
      {pick && <CandidateBatch title="加入候选从者（全部从者）" {...{data,s,account,quest}}
        scope={pick.byRank?active:null}
        initial={pick.revise?bonus.filter(id=>!cur.eventExclude.includes(id)):pick.initial}
        review={pick.review} existing={pick.revise||pick.byRank?[]:active} allowReplace={pick.byRank} onlyBonus={pick.event} onClose={()=>setPick(null)}
        onApply={(more,patch,replace)=>{
          if(pick.byRank)return save({mode:'custom',ids:replace?more:[...new Set([...active,...more])]},patch);
          if(!pick.event)return add(more,patch);
          const chosen=new Set(pick.revise?more:[...active,...more]);
          save({...cur,event:true,eventExclude:bonus.filter(id=>!chosen.has(id))},patch);
        }}/>}
      {config!=null&&<UnownedConfigModal data={data} id={config} owned={owned(config)}
        initial={candidateConfig(data,s,account,config)} onClose={()=>setConfig(null)}
        onSave={edit} onReset={()=>edit(null)}/>}
    </div>
  </Field>;
}

// 后排（只拿羁绊、不参与作战）的范围（用户 2026-12-11 确认的样子）。和“可借助战”一样：从“账号已有角色”或“全角色”开始，
// 可以再加、再去掉；也可以“只用我选的”。普通本共用一份（s.rearRange）。选人窗口和可借助战的一样，能按层看、整层加入。
export function RearRangeField({ data, s, update, quest, restr, account, planner = false }) {
  const [pick, setPick] = useState(false), [layer, setLayer] = useState(-1);
  if (!quest && !planner) return null;
  const owned = (id) => isOwnedSvt(s, id);
  const p = rearPool({ s, data, quest, restr, owned });
  const r = p.range, allowed = new Set(p.ids);
  const save = (patch) => update({ rearRange: { ...r, ...patch } });
  const legal = data.servants.filter((x) => svtAllowed(quest, x, restr));
  const layers = tierLists({ servants: legal, owned: planner && !account ? owned : (id) => !!account?.servants?.[id], tdLvOf: (id) => account?.servants?.[id]?.tdLv,
    rules: normalizeRules(s.tierRules), manual: s.tierManual });
  const layerOf = new Map(layers.flatMap((l, i) => l.map((x) => [x.id, i])));
  // 点一下：只用我选的就增删名单；从账号已有 / 全角色开始的，记成“加入”或“去掉”
  const toggle = (id) => {
    if (r.base === 'custom') return save({ ids: r.ids.includes(id) ? r.ids.filter((x) => x !== id) : [...r.ids, id] });
    const inBase = r.base === 'all' || owned(id);
    const add = r.add.filter((x) => x !== id), remove = r.remove.filter((x) => x !== id);
    if (allowed.has(id)) { if (inBase) remove.push(id); } else if (!inBase) add.push(id);
    save({ add, remove });
  };
  const addLayer = (i) => {
    const more = layers[i].map((x) => x.id);
    if (r.base === 'custom') return save({ ids: [...new Set([...r.ids, ...more])] });
    save({ remove: r.remove.filter((x) => !more.includes(x)), add: [...new Set([...r.add, ...more.filter((x) => !(r.base === 'all' || owned(x)))])] });
  };
  const chip = (id, sign, onX, title) => <button class="borrow" title={title} onClick={onX}>{sign}{nameOf(data, id)}{owned(id) ? '' : '（没有）'} ×</button>;
  const field = planner ? { label: '可选范围', help: '选择账号已有角色或全角色后，可以单独加入或去掉从者。选择“只用我选的”后，可以搜索、逐个勾选或整层加入。是否允许自动加入绊 15 从者沿用账号设置，混刷时按每关的编成限制分别筛选。' }
    : { label: '后排（只拿羁绊，不参与作战）', help: '前排三人从上面的候选从者里选；后排从这一行定的范围里挑，“只算羁绊”六格都从这里挑。和可借助战一样：从“账号已有角色”或“全角色”开始，可以再加、再去掉；也可以“只用我选的”。后排不作战，练度不影响结果；礼装照旧由羁绊计算从账号的礼装里分配。绊 15 的从者还是按“允许程序加入绊15从者”的设置。普通本共用一份。冠位战、单面本的实战计算还是原来的搜索，不用这一行。' };
  return <Field wide {...field}>
    <div>
      <div class="row gap wrap">
        <label><input type="radio" checked={r.base === 'own'} onChange={() => save({ base: 'own' })} /> 账号已有角色</label>
        <label><input type="radio" checked={r.base === 'all'} onChange={() => save({ base: 'all' })} /> 全角色</label>
        <label><input type="radio" checked={r.base === 'custom'} onChange={() => save({ base: 'custom' })} /> 只用我选的</label>
        <span class="muted small">共 {p.ids.length} 位</span>
      </div>
      <div class={planner ? 'fp-rear-list' : undefined}>
        {r.base === 'custom' ? (r.ids.length ? r.ids.map((id) => chip(id, '', () => toggle(id), '移出')) : <span class="muted">还没选</span>)
          : <>{r.add.map((id) => chip(id, '+ ', () => save({ add: r.add.filter((x) => x !== id) }), '取消加入'))}
            {r.remove.map((id) => chip(id, '− ', () => save({ remove: r.remove.filter((x) => x !== id) }), '取消去掉'))}</>}
        <button onClick={() => setPick(true)}>{r.base === 'custom' ? '选择后排名单' : '加入或去掉…'}</button>
        {(r.base === 'custom' ? r.ids.length > 0 : r.add.length > 0 || r.remove.length > 0) && <button class="ghost" onClick={() => save(r.base === 'custom' ? { ids: [] } : { add: [], remove: [] })}>清空调整</button>}
      </div>
    </div>
    {pick && <Modal title="选择后排能放的从者" wide onClose={() => setPick(false)}>
      <div class="row gap wrap">
        <b>{'现在共 ' + p.ids.length + ' 位（点一下加入或去掉）'}</b>
        <span>看：<select value={layer} onChange={(e) => setLayer(+e.currentTarget.value)}>
          <option value={-1}>全部</option>{TIER_NAMES.map((n, i) => <option value={i}>{n}（{layers[i].length}）</option>)}</select></span>
        {TIER_NAMES.map((n, i) => <button onClick={() => addLayer(i)}>整层加入{n}</button>)}
        <button class="primary" onClick={() => setPick(false)}>完成</button>
      </div>
      <ServantList servants={layer < 0 ? legal : legal.filter((x) => layerOf.get(x.id) === layer)}
        onBatch={(more,action)=>save(batchRange(r,more,action,owned))}
        focusSearch={planner} selectedForms={planner ? s.forms : undefined} isSelected={(id) => allowed.has(id)} onToggle={toggle} onPick={toggle} />
    </Modal>}
  </Field>;
}

// 培养面板里新算法多出来的几行（用户 2026-12-10 同意把计算基准并进培养面板）：宝具、礼装攻击力、冠位、逐人调整
export function BenchExtraRows({ data, s, update, account }) {
  const [pick, setPick] = useState(false), [edit, setEdit] = useState(null);
  const x = benchExtra(s), owned=id=>!!account?.servants?.[id];
  const over={...Object.fromEntries(Object.entries(s.tierConfigs??{}).filter(([id])=>!owned(id))),...s.benchOverrides};
  const editConfig=(id,v)=>{update(candidateEdits(s,{[id]:v},owned));setEdit(null)};
  const set = (patch) => update({ training: { ...s.training, bench: { ...x, ...patch } } });
  const grands = new Set((account?.grands ?? []).map((g) => g.svtId));
  return <div class="limit-group">
    <div class="limit-group-name">新算法（普通多面本）另外用的</div>
    <Field label="宝具" help="按星级时各星默认五宝，均可调整。按账号时，未持有的从者默认五宝。">
      <div class="row gap wrap"><select aria-label="宝具方式" value={s.training?.npMode==='rarity'?'rarity':x.tdLv==null?'account':'uniform'}
        onChange={e=>{
          const m=e.currentTarget.value;
          update({training:{...s.training,npMode:m,bench:{...x,tdLv:m==='account'?null:x.tdLv??5}}});
        }}>
        <option value="uniform">统一指定宝具等级</option><option value="rarity">按稀有度指定宝具</option><option value="account">按账号</option>
      </select>
      {s.training?.npMode==='rarity'?<RarityInputs np training={s.training} onChange={patch=>update({training:{...s.training,...patch}})}/>
        : x.tdLv!=null&&<><input type="range" min="1" max="5" value={x.tdLv} onInput={e=>set({tdLv:+e.currentTarget.value})}/>
          <input aria-label="统一宝具等级" type="number" min="1" max="5" value={x.tdLv} onChange={e=>set({tdLv:+e.currentTarget.value})}/></>}
      </div>
    </Field>
    <Field label="礼装攻击力" help="全队礼装都自动选时，用这个攻击力试算，再按实际礼装核验。指定礼装、明确选“不带”或勾选额外参战礼装后，按实际编成找打法，保留等级、满破和礼装效果。">
      <input type="range" min="0" max="2400" step="100" value={x.ceAtk} onInput={(e) => set({ ceAtk: +e.currentTarget.value })} />
      <input type="number" min="0" max="2400" value={x.ceAtk} onChange={(e) => set({ ceAtk: +e.currentTarget.value })} />
    </Field>
    <Field label="冠位" help="按账号：账号里的冠位从者算冠位（引擎加基础加成，+1000 ATK），其余不算。要改某一位，在下面逐人调整里勾或取消“冠位”。">
      <span class="muted small">按账号{grands.size ? '：' + [...grands].map((id) => nameOf(data, id)).join('、') : '（账号里没有冠位从者）'}</span>
    </Field>
    <Field label="逐人调整" help="逐人培养值以账号现有练度为下限。账号里没有的从者在分层或候选从者里加入时填配置。">
      <span>{Object.keys(over).map((id) => <span class="tier-chip">
        <button class="link" onClick={() => setEdit(+id)}>{nameOf(data, +id)}</button>
        <button class="link" title="去掉逐人调整" onClick={()=>editConfig(id,null)}>×</button></span>)}
        <button type="button" onClick={() => setPick(true)}>+ 选从者调整</button></span>
    </Field>
    {pick && <ServantPickerModal title="逐人调整（全部从者）" servants={data.servants} onClose={() => setPick(false)} onPick={(id) => setEdit(id)} />}
    {edit != null && <UnownedConfigModal data={data} id={edit}
      owned={owned(edit)} initial={candidateConfig(data,s,account,edit)}
      title={'逐人调整 · '+nameOf(data,edit)} onClose={()=>setEdit(null)}
      onSave={c=>editConfig(edit,c)} onReset={()=>editConfig(edit,null)}/>}
  </div>;
}

export function CodesEditor({ data, s, update }) {
  const c = codeChoice(s);
  const save = (patch) => update({ practicalCodes: { ...c, ...patch } });
  const catalog=data.mysticCodes??{};
  const all=Object.keys(catalog).map(Number).sort((a,b)=>a-b);
  const ids=selectedCodeIds(catalog,c);
  return <Field label="御主礼装" help={`默认 ${defaultCodeIds.length} 件，可从游戏图鉴增减。所有御主礼装按 10 级计算。`}>
    <div><div class="row gap wrap"><b>已选 {ids.length} 件 / 图鉴 {all.length} 件</b>
      <button type="button" onClick={()=>save({mode:'auto',ids:[]})}>恢复默认 {defaultCodeIds.length} 件</button></div>
      <details><summary>选择参与计算的御主礼装</summary><div class="tier-chips">{all.map(id=><label class="tier-chip" key={id}>
        <input type="checkbox" checked={ids.includes(id)} onChange={e=>save({mode:'custom',ownedOnly:true,ids:e.currentTarget.checked?[...ids,id]:ids.filter(x=>x!==id)})}/>
        <MCName data={data} mc={{id}}/> Lv.10</label>)}</div></details></div>
  </Field>;
}

export function StopSpeed({ s, update, priority=false }) {
  const v = stopAndSpeed(s);
  return <>
    <Field label="凑够几个解就停" help={priority?"活动优先按全程核验通过的不同三人组计数，已提交的核验会继续。自动沿用普通搜索时，按普通榜通过数停止。留空不限。":"确认打得过的结果（实际礼装照搬通过）凑够这么多个就停。留空不限，算到时间上限或全部试完。"}>
      <input type="number" min="1" placeholder="不限" value={s.stopAfter ?? ''} onChange={(e) => update({ stopAfter: e.currentTarget.value === '' ? null : +e.currentTarget.value })} /> 个</Field>
    <Field label="计算速度" help="引擎越多找打法越快，后台线程越多羁绊上限算得越快，都会多占 CPU 和内存。引擎选“自动”时最多开到 CPU 允许的个数；填了数字就最多开到这个数。实际开几个按下面“给电脑留的空闲内存”增减。">
      <span>引擎 <select value={String(v.engines)} onChange={(e) => update({ practicalEngines: e.currentTarget.value === 'auto' ? null : +e.currentTarget.value })}>
        <option value="auto">自动</option>
        {Array.from({ length: 16 }, (_, i) => <option value={String(i + 1)}>{i + 1}</option>)}
      </select> 个</span>{' '}
      <span>算羁绊的后台线程 <input type="number" min="1" max="16" value={v.bondThreads} onChange={(e) => update({ bondThreads: +e.currentTarget.value })} /> 个</span>
      {typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? <span class="muted small"> · 本机 {navigator.hardwareConcurrency} 线程</span> : null}
    </Field>
    <Field label={<>给电脑留的<wbr />空闲内存</>} help="程序按这个数增减引擎：空闲内存少于它就关掉一个引擎，多出一个引擎（约 0.7 GB）就再开一个；一次只增减一个，间隔至少 30 秒。一边算一边用电脑时，开程序它会自动少开，关程序它会自动多开。">
      <input type="number" min="0.5" max="64" step="0.5" value={v.keepFreeGB} onChange={(e) => update({ keepFreeGB: e.currentTarget.value === '' ? null : +e.currentTarget.value })} /> GB
    </Field>
  </>;
}

// 新实战计算的结果（SPEC 第 10 节 2026-12-10）：进度、打法方案（勾掉的下次不试）。
// 羁绊榜每一条用原来的结果区显示（joint.jsx 的 PracticalBoard），备选榜在它下面（PracticalBackup）。
const SUP = 1e9;
const teamText = (data, ids) => ids.map((id) => (id >= SUP ? '借 ' + nameOf(data, id - SUP) : nameOf(data, id))).join(' + ');
export function PracticalResults({ data, s, update, quest, run }) {
  if (!run) return null;
  const p = run.progress;
  const activity=run.ctx?.request?.practical?.activityOnly;
  const off = new Set(s.practicalPlansOff?.[quest?.id] ?? []);
  const toggle = (key, on) => update({ practicalPlansOff: { ...s.practicalPlansOff, [quest.id]: on ? [...off].filter((k) => k !== key) : [...off, key] } });
  return <div class="battle-output practical-output">
    {p && run.seconds == null && <p class="small">进度 {p.seconds?.toFixed(0)} 秒：三人组已列出 {p.generated}（{p.complete ? '已列完' : p.supplementing ? '首轮已列完，按需补充' : '还在列'}），引擎试过 {p.tried}（{activity?'已提交活动候选 '+(p.proposed??0):'找到打法 '+p.found}），
      {!activity&&'按羁绊剪掉 '+p.pruned+'，'}还在排队 {p.waiting}{p.engines != null ? `；引擎 ${p.engines} 个` : ''}{p.free != null ? `，空闲内存 ${(p.free / 2 ** 30).toFixed(1)} GB` : ''}</p>}
    {run.seconds != null && <p class="small">一共 {run.seconds.toFixed(0)} 秒{run.stats?.stoppedBy === 'count' ? '，凑够设定的解数停下' : ''}。
      {p?.generated!=null&&'本轮列出 '+p.generated+' 组，'}引擎试过 {run.stats?.tried} 组，{activity?'已提交活动候选 '+(run.stats?.proposed??0)+' 组。':'找到打法 '+run.stats?.found+' 组，按羁绊剪掉 '+run.stats?.pruned+' 组。'}{run.engineNote ? run.engineNote + '。' : ''}
      {run.stats?.reusedProbes>0&&`复用相同设置下的单人及搭档试伤 ${run.stats.reusedProbes} 次。`}
      {run.engineChanges?.closed || run.engineChanges?.added ? `按空闲内存中途关掉 ${run.engineChanges.closed} 次、加开 ${run.engineChanges.added} 次，最后 ${run.engines} 个引擎。` : ''}</p>}
    {run.plans?.length > 0 && <details class="fold"><summary>打法方案（{run.plans.length} 套，勾掉的下次开算不试）</summary>
      {run.plans.map((x) => <label class="tier-chip"><input type="checkbox" checked={!off.has(x.key)} onChange={(e) => toggle(x.key, e.currentTarget.checked)} /> {x.label}</label>)}
    </details>}
  </div>;
}

// ---- 参考打法（SPEC 第 10 节 2026-12-11） ----
// 普通多面本的参考打法只填前排三人和礼装，不验证；本机服务按它算出最高羁绊，搜索只找比它高的。
// 榜上方单独一行显示（joint.jsx 放），榜上只列比它高、验证过的结果。

/** 参考打法的编成写成一行：“前排 甲（礼装 满破 · Lv.100）、乙、借 丙 ｜ 后排 …”。r：本机服务给的 reference */
export function referenceLayoutText(data, r, images=false) {
  const layout = r?.layout ?? [];
  const cell = (c) => {
    if (!c) return '空';
    const sup = c.kind === 'support';
    const id = sup ? r.support : c.id;
    const who = (sup ? '借 ' : '') + (id != null ? nameOf(data, id) : sup ? '助战' : '—');
    const ce = c.ces?.[0], b = c.ceBuilds?.[0];
    if (ce == null) return who;
    const card=images&&data.ces.find(x=>x.id===ce);
    if(card)return <>{who}（<CEName ce={card}/>{b?.locked?' '+ceStatsText(b):''}）</>;
    return who + '（' + ceLabel(data, ce) + (b?.locked ? ' ' + ceStatsText(b) : '') + '）';
  };
  const row = (from) => Array.from({ length: 3 }, (_, i) => cell(layout[from + i])).join('、');
  if(images)return <>前排 {Array.from({length:6},(_,i)=><span key={i}>{i===0?'':i===3?' ｜ 后排 ':'、'}{cell(layout[i])}</span>)}</>;
  return '前排 ' + row(0) + ' ｜ 后排 ' + row(3);
}

/** 榜上方的一行：参考打法（你给的前排，未验证）· 羁绊 · 编成。没有参考打法不显示 */
export function ReferenceLine({ data, reference }) {
  if (!reference) return null;
  const bond = reference.bond == null ? '—' : reference.bond.toLocaleString('zh-CN');
  return <p class="small reference-line" title={reference.note || undefined}>
    参考打法（你给的前排，未验证）· 羁绊 {bond} · 编成 {referenceLayoutText(data, reference, true)}</p>;
}

// ---- 备选榜的手动核验（SPEC 第 10 节 2026-12-11） ----
// 用户：2000 ATK 基准队打过、实际编成没过的，给“手动核验”；点了才做，不自动开始。已经核过、只是羁绊低的不给。
// 本机服务分批补核原打法，交替尝试不同编成、礼装和宝具分工。可随时停。

/** 这一行给不给“手动核验”按钮 */
export const canRecheck = (x) => x?.kind === 'layoutsFailed' && x.jobs > 0;
/** 核验状态的 key：本次计算 # 三人组 | 御主礼装 */
export const recheckKey = (run, x) => run + '#' + x.ids.join('/') + '|' + (x.mysticCode?.id ?? x.mysticCode ?? 0) + (x.position ? '|'+x.position : '') + (x.formChoice||x.route?.formChoice ? '|'+JSON.stringify(x.formChoice??x.route.formChoice) : '');
/** 和 verifiedBond.js 的 rankBoard 一样的说法 */
export const belowReason = (rank, size) => `羁绊排第 ${rank} 名，榜只列前 ${size} 名`;
// 榜上的条目（practicalEntry）没有 ids，三人组在 key 的第一段
const trioOf = (e) => e.ids ?? e.key.split('|')[0].split('/').map(Number);
// 按羁绊从高到低。两边都有 score（特定从者模式下和羁绊不同）就比 score，否则比羁绊
const byScore = (a, b) => (a.score != null && b.score != null ? b.score - a.score : (b.bond ?? -Infinity) - (a.bond ?? -Infinity));

/**
 * 手动核验通过的结果并进榜（用户 2026-12-11 选“羁绊够高就进榜”）。排法和 rankBoard 一样：
 * 打得过的都按羁绊排，前 boardSize 名是羁绊榜，其余按名次进备选榜；同分时原来的在前，新的要严格更高才挤得进。
 * 同一三人组只留羁绊高的一份。
 * p：{ board, backup, boardSize }；passed：[{ key, entry, score }]（entry 是本机服务按 practicalEntry 给的条目）。
 * 返回 { board, backup, extra, placed }：extra 是没进榜的通过结果（显示成完整结果卡，{ key, entry, rank }），
 * placed：核验 key → { rank, onBoard, size }（rank 为 null：同一三人组已有更高的结果）。
 */
export function mergeRechecks(p, passed = []) {
  const size = p.boardSize ?? p.board.length;
  // 提交参考前已完成或仍在进行的手动核验也必须遵守新下限。目标模式优先比较排名分。
  const above = x => !p.reference || byScore(x, p.reference) < 0;
  const boardRows = p.reference ? p.board.filter(above) : p.board;
  const backup = p.reference ? (p.backup ?? []).filter(x => x.rank == null || above(x)) : (p.backup ?? []);
  if (!passed.length) return { board: boardRows, backup, extra: [], placed: new Map() };
  const items = [
    ...boardRows.map((e) => ({ kind: 'board', e, score: e.score ?? null, bond: e.bond, trio: trioOf(e).join('/') })),
    ...backup.filter((x) => x.rank != null).sort((a, b) => a.rank - b.rank)
      .map((x) => ({ kind: 'row', x, score: x.score ?? null, bond: x.bond, trio: x.ids.join('/') })),
  ];
  const extra = [], placed = new Map();
  for (const r of passed) {
    const y = { kind: 'check', key: r.key, e: r.entry, score: r.score ?? r.entry.score ?? null, bond: r.entry.bond, trio: trioOf(r.entry).join('/') };
    if (!above(y)) {
      placed.set(r.key, { belowReference: true, rank: null, onBoard: false, size });
      continue;
    }
    const same = items.findIndex((z) => z.trio === y.trio);
    if(same>=0&&y.key.includes('#placement-')&&byScore(y,items[same])===0){
      const old=items[same];
      items[same]=old.kind==='row'?{...old,x:{...old.x,entry:y.e}}:{...old,e:y.e};
      continue;
    }
    if(same>=0 && y.key.includes('#manual-') && items[same].e && byScore(y,items[same])===0){
      const current=items[same].e;
      items[same]={...items[same],manualKeys:[...(items[same].manualKeys??[]),y.key],
        e:{...current,alternatives:[...(current.alternatives??[]),y.e]}};
      continue;
    }
    if (same >= 0 && byScore(y, items[same]) >= 0) { extra.push({ key: r.key, entry: r.entry, rank: null }); placed.set(r.key, { rank: null, onBoard: false, size }); continue; }
    if (same >= 0) {
      const old=items.splice(same, 1)[0];
      for (const key of [old.key,...(old.manualKeys??[])]) if(key) placed.set(key,{rank:null,onBoard:false,size});
    }
    items.push(y);
  }
  items.sort(byScore); // 稳定排序：同分时原来的在前
  const board = [], below = [];
  items.forEach((y, i) => {
    const rank = i + 1, onBoard = i < size && y.kind !== 'row';
    if (y.kind === 'check') placed.set(y.key, { rank, onBoard, size });
    for(const key of y.manualKeys??[]) placed.set(key,{rank,onBoard,size,alternative:true});
    if (onBoard) return board.push(y.e);
    if (y.kind === 'check') return extra.push({ key: y.key, entry: y.e, rank });
    // 被挤出榜的进备选榜，原来排不进的名次往后挪
    const x = y.kind === 'row' ? y.x : { ids: trioOf(y.e), bond: y.e.bond ?? null, ...(y.e.score != null && { score: y.e.score }), support: y.e.support ?? null, kind: 'below', entry: y.e, pushedOut: true };
    below.push({ ...x, rank, reason: belowReason(rank, size) });
  });
  return { board, backup: [...below, ...backup.filter((x) => x.rank == null)], extra, placed };
}

const STAGES = { finish: '核验原打法', search: '用实际礼装重新找打法', repair: '优先调整打法', deep: '深入搜索技能顺序' };
const REPAIRS = {diagnose:'核对原打法缺口', 'charge-damage':'调整充能和增伤', 'boost':'调整增伤',
  'boost-double':'调整增伤与双宝具', 'change-output':'改换宝具', 'advance-skill':'提前开技能',
  'combine-effects':'组合跨面增伤与供星', 'cards-before':'调整增伤，普通卡先出',
  'reserve-effects':'保留后续供星与降防',
  'layout':'调整同分编成', guided:'按已有技能顺序试打', replan:'重排技能', prove:'复核手牌覆盖',
  'charge-only':'补充 NP', solo:'改用单宝具'};
/** 核验中的进度一行。r：本机服务的进度 { stage（finish / search）, checks, layout（第几份实际编成）, of（共几份） } */
export function recheckProgress(r, seconds = null) {
  const at = r?.layout ?? null, of = r?.of ?? null;
  const gap = {damage:'清场不足',np:'NP 不足',state:'技能或状态受限'}[r?.kind];
  const action = REPAIRS[r?.action] ?? (r?.action?.startsWith('cd-') && '调整技能冷却');
  return ['正在手动核验', r?.outfits && `御主礼装 ${r.outfit} / ${r.outfits}`, r?.stage && (STAGES[r.stage] ?? r.stage),
    gap&&Number.isInteger(r.failAt)&&`针对第 ${r.failAt+1} 面${gap}`,action,
    r?.steps&&`宝具安排 ${r.step} / ${r.steps}`,at != null && of != null && `第 ${at} / ${of} 份实际编成`,
    r?.checks != null && `引擎判断 ${r.checks} 次`, seconds != null && `已用 ${seconds} 秒`].filter(Boolean).join(' · ');
}
/**
 * 没通过（或停了）时的一行。r：本机服务的 { reason, tried（引擎判断次数）, jobs（实际编成几种）, left（尚未完成的编成）, stopped }。
 * reason 已经写了实际编成几种、停在哪里，这时只补引擎判断次数；没有 reason（页面这边断开的）时写数目。
 */
export function recheckFailText(r) {
  const head = r.reason ?? (r.stopped ? '已停止，还没找到能通过的' : '手动核验没有通过');
  const counts = [!r.reason && r.jobs != null && `实际编成 ${r.jobs} 种`, !r.reason && r.left > 0 && `还有 ${r.left} 种没有重新找打法`,
    r.tried != null && `引擎共判断 ${r.tried} 次`].filter(Boolean);
  return head + (counts.length ? '。' + counts.join('，') + '。' : '');
}
/** 通过时的一行 */
export const recheckPassText = (at) => at?.belowReference ? '手动核验通过，未超过本轮参考分数，不入榜'
  : !at?.rank ? '手动核验通过，这组已有更高的结果，见下面的结果卡'
  : at.onBoard ? `手动核验通过，已进羁绊榜第 ${at.rank} 名` : `手动核验通过，${belowReason(at.rank, at.size)}，见下面的结果卡`;

// 备选榜。rows、extra、placed 是 mergeRechecks 合并过的；runLocal、renderPlan 由 joint.jsx 给（结果卡用原来的 Plan）。
// 定义在模块顶层，每行的核验状态放在 refine-store.js（AGENTS.md：Plan 里定义的小组件状态会丢）。
export function PracticalBackup({ onManual,data, p, rows, extra = [], placed = new Map(), runLocal, renderPlan }) {
  useRechecks();
  // 正在核验的那一组：主计算之后可能把那一行换成别的御主礼装，或自己证明过了把它移走。
  // 照样单独显示它（进度和“停止”），否则别的核验和精细降配会一直被挡住却停不了
  const run = p.ctx?.runToken ?? '', live = runningRecheck();
  const orphan = live && live[0].startsWith(run + '#') && live[1]?.row && !rows.some((x) => recheckKey(run, x) === live[0]) ? live[1].row : null;
  // 这一组已经被主计算证明并上了羁绊榜：核验没必要再做，自动停掉
  const onBoard = orphan && (p.board ?? []).some((e) => String(e.key ?? '').split('|')[0] === orphan.ids.join('/') && (!orphan.position || e.score>=orphan.score));
  useEffect(() => { if (onBoard && !live[1].stopping) stopRecheck(live[0]); }, [onBoard]);
  return <div class="battle-output practical-backup">
    <details class="fold" open={extra.length > 0 || undefined}><summary>备选榜（{rows.length} 条）<span class="fold-note">被挤出榜的、排不进的、找到打法但实际编成没过的</span></summary>
      {rows.some(canRecheck) && <p class="small muted">展开可看基准配置的逐面打法。手动核验先试原打法，再按缺口调整勾选的御主礼装、技能和宝具分工。
        快速尝试未通过时继续深入搜索。只有实际编成通过手牌核验，且羁绊够高，才会进入羁绊榜。每次核验一组，不限时，可随时停。</p>}
      {orphan && <ul class="backup-list"><BackupRow data={data} x={orphan} p={p} runLocal={runLocal} note={onBoard ? '主计算已证明这一组并上榜，正在停止这次核验' : '这一行已被主计算更新或移走，核验照常进行'} /></ul>}
      {rows.length ? <ul class="backup-list">{rows.map((x) => <BackupRow onManual={onManual} renderPlan={renderPlan} key={recheckKey(run,x) + (x.rank != null ? '#' + x.rank : '')} data={data} x={x} p={p} runLocal={runLocal}
        at={placed.get(recheckKey(p.ctx?.runToken ?? '', x))} />)}</ul> : <p class="muted">没有</p>}
      {extra.length > 0 && <div class="backup-extra">
        <p class="small">手动核验通过、羁绊没高过榜上最后一名的，留在备选榜：</p>
        {extra.map((x) => renderPlan(x.entry, x.rank))}
      </div>}
    </details>
  </div>;
}

import {PlacementEditor} from './ce-swap.jsx';
function BackupRow({ onManual,data, x, p, runLocal, renderPlan, at, note = '' }) {
  const key = recheckKey(p.ctx?.runToken ?? '', x);
  const st = recheckOf(key);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!st?.busy) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [st?.busy]);
  const borrowed=id=>id>=SUP || (x.position==='front'&&x.support===id);
  const title=x.opening ? x.ids.map((id,i)=>{
    const look=x.opening[i];
    return (borrowed(id)?'借 ':'')+nameOf(data,id%SUP)+(look==null?'':'（'+(look<=4?'再临 ':'灵衣 ')+look+'）');
  }).join(' + ') : teamText(data,x.ids);
  const line = <>{title} · {x.position && (x.position==='front'?'助战前排 · 候选羁绊 ':'助战后排 · 候选羁绊 ')}{x.bond ?? '—'} · {x.reason}{note && <span class="muted">（{note}）</span>}</>;
  const [expanded,setExpanded]=useState(false);
  const [override,setOverride]=useState(null);
  const snapshot=p.ctx?.request;
  const original=x.mysticCode?.id;
  const catalog=data.mysticCodes??{};
  const initial=selectedCodeIds(catalog,codeChoice({...snapshot?.settings,...snapshot?.practical?.s}));
  const choice=override??{mode:'custom',ids:[...new Set([...initial,...(original!=null?[original]:[])])]};
  const selected=selectedCodeIds(catalog,choice);
  const [tryBare,setTryBare]=useState(true);
  const [placementChange,swap]=useState(null);
  if (x.entry && renderPlan) return <li>{renderPlan(x.entry,x.rank,false)}</li>;
  const plan = expanded && x.preview?.length ? <SimplePlan data={data} preview
    entry={{layout:x.ids.map((id,i)=>({kind:borrowed(id)?'support':'own',id:id%1e9,battleForm:x.opening?.[i]})),mysticCode:x.mysticCode}}
    verification={{strategy:weakHandProgram(x.preview)}}/> : null;
  if (!canRecheck(x)) return <li><details class="fold" onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary>{line}</summary>{plan || <p>{x.reason}</p>}
    {onManual&&x.ids?.length===3&&<button onClick={()=>onManual({...x,placementChange})}>在计算器中调整打法</button>}</details></li>;
  const r = st?.result;
  // 停用的原因（AGENTS.md：调用本机服务的按钮，降配或另一项核验在跑时先停用）
  const why = !p.ctx?.account || !p.ctx?.request ? '缺开算时的设置，请重新计算'
    : st?.busy ? '' : recheckRunning() ? '另一条正在手动核验，请等它结束' : refineRunning() ? '精细降配进行中，请等它结束' : '';
  const empty=!selected.length && (original!=null || !tryBare);
  const start = () => startRecheck(key, (job, receive) => runLocal({ runToken: job.runToken, version: data.generatedAt, account: p.ctx.account,
    practicalRecheck: { sourceRunToken: p.ctx.runToken, codeIds:selected, tryBare, placementChange, entry: x, request: p.ctx.request, quest: p.quest } }, job.controller.signal, receive), x);
  const seconds = st?.busy && st.startedAt ? Math.max(0, Math.floor((now - st.startedAt) / 1000)) : null;
  return <li class="backup-row">
    <details class="fold" onToggle={e=>{
      setExpanded(e.currentTarget.open);
      if(e.currentTarget.open&&p.ctx)prepareCheck(data.generatedAt,p.ctx.request?.practical?.s?.keepFreeGB);
    }}><summary>{line}</summary><p class="small muted">以下是基准配置找到的路线。实际从者和礼装尚未通过核验。</p>{plan}
    {onManual&&<button onClick={()=>onManual({...x,placementChange})}>在计算器中调整打法</button>}
    {expanded&&!st?.busy&&!r?.ok&&<div>
      <PlacementEditor data={data} slots={x.placement} change={placementChange} onChange={swap}/>
      <CodesEditor data={data} s={{practicalCodes:choice}} update={v=>setOverride(v.practicalCodes)}/>
      {original==null&&<label><input type="checkbox" checked={tryBare} onChange={e=>setTryBare(e.currentTarget.checked)}/>先核验原打法（无御主礼装）</label>}
      <p class="small muted">只用于本条核验。勾选原御主礼装时优先试它。</p>
    </div>}
    <div class="row gap wrap small">
      {st?.busy ? <>
        <span>{st.stopping ? '正在停止…' : recheckProgress(st.progress, seconds)}</span>
        <button type="button" class="ghost" disabled={st.stopping} onClick={() => stopRecheck(key)}>停止</button>
      </> : r?.ok ? <span class="chip ok">{recheckPassText(at)}</span> : <>
        <button type="button" disabled={!!why||empty} onClick={start}>{r || st?.error ? '再核验一次' : '手动核验'}</button>
        {why && <span class="muted">{why}</span>}
      </>}
    </div>
    {!st?.busy && r && !r.ok && <p class="small warn">{recheckFailText(r)}</p>}
    {!st?.busy && st?.error && <p class="small warn">{st.error}</p>}
    </details>
  </li>;
}
