import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ProfilePanel } from './ui/profile.jsx';
import { Planner } from './planner/Planner.jsx';
import { effective, settingsPatch } from './account/profile.js';
import './profile.css';
import { useSettings } from './store.js';
import { buildInput, questCategory } from './core/input.js';
import { bondWindow } from './core/campaign-bond.js';
import { withRearRange } from './solver/practicalSettings.js';
import { useClientUpdates } from './ui/client-update.jsx';
import { IS_CLIENT, FULL, openExternal, cachedRestr, fetchQuestRestr } from './data.js';
import { phaseOf } from './core/quest.js';
import { QuestPicker, TeamGrid } from './ui/team.jsx';
import { EventBondPanel } from './ui/event-bond.jsx';
import { ServantSettings, CESettings, GrandSettings, CandidateSettings, BackupSettings } from './ui/settings.jsx';
import { Results } from './ui/results.jsx';
import { JointPanel } from './ui/joint.jsx';
import { AccountSettings } from './ui/account.jsx';
import { ServantPickerModal, Face, svtName } from './ui/common.jsx';
import { Help } from './ui/help.jsx';
import { isOwnedSvt, svtAllowed, grandCandidates, activeGrand } from './core/input.js';
import { cellsCEProblems, ceStatsOf, lockedCESlots } from './solver/ceStats.js';
import { ceEffect } from './core/bond.js';

const TABS = [
  ['calc', '配队计算'],
  ['farm', '活动周回规划'],
  ['account', '账号'],
  ['svt', '拥有从者 · 绊15'],
  ['ce', '礼装'],
  ['grand', '冠位从者'],
  ['cand', '候选从者'],
  ['backup', '备份'],
];

export function App({ initialData }) {
  const [data, setData] = useState(initialData);
  const [guest, updateGuest] = useSettings();
  const [session, setSession] = useState(null);
  const [revision, bump] = useState(0);
  const [all, setAll] = useState(false);
  const [generation, reset] = useState(0);
  const resetView=()=>{setAll(false);reset(x=>x+1);};
  const [status, notify] = useState('');
  const view = useMemo(() => session ? effective(session.value,data,all) : null, [session,revision,data,all]);
  const account = useMemo(() => view ? {...view.a,profileId:session.entry.id,profileName:session.entry.name} : null,[view]);
  const s = view?.s ?? guest;
  const update = session ? patch => session.edit(old=>({...settingsPatch(old,data,all,patch),dataVersion:data.generatedAt})) : updateGuest;
  const changed = () => bump(n=>n+1);
  const login = next => {setAll(false);setSession(next);notify('已保存');setTab('account');};
  const logout = async (remove,discard) => {if(discard)session.discard();else await session.close(remove);setSession(null);setAll(false);setNotice(null);setTab('account');};
  const consumeAll = () => setAll(false);
  const onFavorite = session ? value => {
    const name=prompt('收藏名称','阵容 '+(session.value.favorites.length+1));
    if(name===null)return;
    session.edit(old=>({...old,favorites:[...old.favorites,{name,at:new Date().toISOString(),value:structuredClone(value)}]}));
    setNotice('已加入账号收藏');
  } : undefined;
  useEffect(()=>{
    if(!session)return;
    const warn=e=>{if(session.dirty()||session.busy){e.preventDefault();e.returnValue='';}};
    const flush=()=>{if(document.hidden)session.flush().catch(()=>{});};
    window.addEventListener('beforeunload',warn);
    document.addEventListener('visibilitychange',flush);
    return ()=>{window.removeEventListener('beforeunload',warn);document.removeEventListener('visibilitychange',flush);};
  },[session]);
  const [tab, setTab] = useState(initialData.unavailable?'account':'calc');
  const [linkedEdit, setLinkedEdit] = useState(null);
  function goTab(next, activity = null) {
    setLinkedEdit(activity);
    setTab(next);
    if (activity) window.scrollTo(0, 0);
  }
  useEffect(() => {
    if (!linkedEdit || tab === 'farm') return;
    if (tab === 'calc') document.querySelector('.linked-options')?.scrollIntoView({block:'center'});
    setLinkedEdit(null);
  }, [tab, linkedEdit]);
  const [notice, setNotice] = useState(null);
  const updates = useClientUpdates(initialData, setData);
  const appUpdate = updates.release;

  const quest = data.quests.find((q) => q.id === s.questId) ?? null;

  return (
    <div class="app">
      <header>
        <h1>FGO 羁绊配队计算器 <small>日服</small></h1>
        <nav>{TABS.filter(([k])=>!data.unavailable||k==='account'||k==='backup').map(([k, label]) => <button class={'tab' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{label}</button>)}</nav>
        <div class="row gap wrap">
          <span class="muted small" title={'本地数据生成时间 ' + new Date(data.generatedAt).toLocaleString()}>数据 {data.generatedAt.slice(0, 10)} · v{__APP_VERSION__}</span>
          {IS_CLIENT && <button class="small" disabled={updates.busy} onClick={updates.check}
            title={'从 GitHub 检查游戏数据和程序版本' + (updates.checkedAt ? '。上次检查 ' + new Date(updates.checkedAt).toLocaleString() : '')}>
            {updates.busy ? '检查更新中…' : '检查更新'}
          </button>}
        </div>
      </header>
      {appUpdate && (
        <div class="banner">程序有新版本 v{appUpdate.version}。<button class="link" onClick={() => openExternal(appUpdate.url)}>前往下载</button></div>
      )}
      {updates.notice && <div role="status" class="banner info row gap wrap">
        <span>{updates.checkedAt ? new Date(updates.checkedAt).toLocaleTimeString() + ' · ' : ''}{updates.notice}</span>
        <button class="link" onClick={updates.dismiss}>关闭</button>
      </div>}
      {notice && <div class="banner info" onClick={() => setNotice(null)}>{notice}</div>}
      <div class="banner info row gap wrap">
        {session?<><b>{account.profileName} · {all?'全图鉴假设':'账号持有'} · {Object.keys(account.servants).length} 骑</b>
          <span>快照 {account.capturedAt?.slice(0,10)??'日期未知'} · {status}</span>
          {!data.unavailable&&<label><input type="checkbox" checked={all} onChange={e=>setAll(e.currentTarget.checked)}/> 本次改用全图鉴</label>}
        </>:<span>访客 · 仅羁绊工具沿用旧设置。请登录或注册本地账号后导入、手动建档或明确启用全图鉴。</span>}
        <button onClick={()=>setTab('account')}>管理账号</button>
      </div>
      <main key={session?.entry.id??'guest'}>
        {data.unavailable&&<p class="warn">公共数据缺失，仍可登录、备份和读取个人资料。补齐 data/data.json 后重新打开。</p>}
        {data.unavailable&&session&&<details><summary>读取个人资料</summary><pre class="profile-scroll">{JSON.stringify(session.value,null,1)}</pre></details>}
        {(tab==='account'||tab==='backup')&&<ProfilePanel dataVersion={data.unavailable?null:data.generatedAt} {...{session,login,logout,notify,changed,status,resetView}}/>}
        {/* 本机计算可能持续数分钟。切换到设置页时保留本次任务和结果。 */}
        {!data.unavailable && (FULL || tab === 'calc') && <div hidden={tab !== 'calc'}>
          <CalcPage key={generation} {...{account,consumeAll,onFavorite}} data={data} s={s} update={update} quest={quest} goTab={goTab} />
        </div>}
        {tab === 'farm' && linkedEdit && <div class="card">
          <div class="row gap wrap">
            <button type="button" onClick={()=>setTab('calc')}>返回战斗配队</button>
            <b>活动周回联动 · {linkedEdit.questName}</b>
          </div>
          <div class="small muted">{s.planner?.id === linkedEdit.id
            ? '在这里调整库存、进度和兑换目标。联动只计算战斗页所选关卡，这里的混刷选项仍可用于单独规划。'
            : '已切到其他活动。返回后联动仍按原战斗关卡对应的活动计算。'}</div>
        </div>}
        {tab === 'farm' && <Planner key={account?.profileId??'guest'} data={data} settings={s} {...{account,update}}/>}
        {tab === 'account' && session && !data.unavailable && <AccountSettings {...{data,account,session,all,setAll}} />}
        {tab === 'svt' && <ServantSettings {...{data,s,update,session,account,all}} />}
        {tab === 'ce' && <CESettings data={data} s={s} update={update} />}
        {tab === 'grand' && <GrandSettings data={data} s={s} update={update} />}
        {tab === 'cand' && <CandidateSettings data={data} s={s} update={update} quest={quest} account={account} />}
        {tab === 'backup' && !session && <BackupSettings s={s} update={update} />}
      </main>
      <footer class="muted small">
        数据来源：Atlas Academy（游戏数据）、Chaldea / Mooncell（中文名）。羁绊公式与部分规则尚待实测，见 README。
      </footer>
    </div>
  );
}

function CalcPage({ data, s, update, quest, goTab, account,consumeAll,onFavorite }) {
  const [run, setRun] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [pickTarget, setPickTarget] = useState(false);
  const workerRef = useRef(null);
  useEffect(()=>()=>workerRef.current?.terminate(),[]);
  const grandQuest = quest?.kind === 'grand';
  const grandCands = grandQuest ? grandCandidates(s, quest).map((id) => data.servants.find((x) => x.id === id)).filter(Boolean) : [];
  const grandUse = grandQuest ? activeGrand(s, quest) : null;
  const setGrandUse = (id) => update((o) => ({ grandUse: { ...o.grandUse, [quest.grand.key]: id } }));
  const target = data.servants.find((x) => x.id === s.targetId);

  // 编成限制：白纸化地球、冠位战用数据里的；其他关卡用预先取到的，或者现场向 Atlas 取
  const phaseNo = quest ? phaseOf(quest, s.questPhase)[0] : null;
  // 到生效秒或结束的下一秒就刷新。唤醒休眠中的电脑也立即校正，不用等下载。
  const [, tick] = useState(0);
  const now = Math.floor(Date.now() / 1000);
  const windowStart = bondWindow(data, quest, now).from;
  useEffect(() => {
    let timer;
    const schedule = () => {
      clearTimeout(timer);
      const { from, next } = bondWindow(data, quest);
      if (from !== windowStart) { tick(v => v + 1); return; }
      if (Number.isFinite(next)) timer = setTimeout(schedule, Math.min(2147483647, Math.max(1, next * 1000 - Date.now())));
    };
    schedule();
    window.addEventListener('focus', schedule);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', schedule);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [data, quest, windowStart]);
  const rkey = quest ? `${quest.id}/${phaseNo}` : null;
  const [restrMap, setRestrMap] = useState(cachedRestr);
  const [restrState, setRestrState] = useState({}); // { [rkey]: 'loading' | 错误信息 }
  const restr = !quest || quest.kind ? null : (quest.r?.[phaseNo] ?? restrMap[rkey] ?? null);
  useEffect(() => {
    if (!quest || quest.kind || quest.r?.[phaseNo] || restrMap[rkey]) return;
    let alive = true;
    setRestrState((o) => ({ ...o, [rkey]: 'loading' }));
    fetchQuestRestr(quest.id, phaseNo)
      .then((r) => { if (!alive) return; setRestrMap((o) => ({ ...o, [rkey]: r })); setRestrState((o) => ({ ...o, [rkey]: null })); })
      .catch((e) => { if (alive) setRestrState((o) => ({ ...o, [rkey]: e.message })); });
    return () => { alive = false; };
  }, [rkey]);

  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    const h = setInterval(() => setElapsed((Date.now() - t0) / 1000), 200);
    return () => clearInterval(h);
  }, [busy]);

  // 编队里锁定的礼装要填好突破和等级才能算（SPEC 第 10 节 2026-12-11），和实战计算同一条规则
  const lockCtx = { grandQuest, grandId: grandUse, supportSlots: grandQuest && s.grandSupport2 ? 2 : 1, npcSupport: !!restr?.npcSupport };
  const ceProblem = cellsCEProblems(data, s.cells, lockCtx)[0] ?? '';
  const calc = () => {
    setErr('');
    if (ceProblem) { setErr(ceProblem); return; }
    const grandId=quest?.kind==='grand'?activeGrand(s,quest):null;
    const ownCEs=s.cells.flatMap(c=>c?.kind==='own'?(c.ces??[]).slice(0,c.id===grandId?2:1):c?.kind==='ownAny'?(c.ces??[]).slice(0,1):[]).filter(Number.isInteger);
    if(new Set(ownCEs).size!==ownCEs.length){
      setErr('仅羁绊计算每种己方礼装最多锁定一张。同一种礼装锁定在几格时，请运行实战计算。');return;
    }
    // 只算羁绊没有人作战，六格都按“后排（只拿羁绊）”的范围挑，不用这个关卡的候选从者（用户 2026-12-11）
    const rs = withRearRange(s, { data, quest, restr, questCategory });
    // 锁定的己方礼装满不满破按格子里填的突破算（上面已限定每种最多锁一张）
    const ceMlb = { ...rs.ceMlb };
    for (const c of s.cells) {
      if (c?.kind !== 'own' && c?.kind !== 'ownAny') continue;
      for (const k of lockedCESlots(c, lockCtx)) ceMlb[c.ces[k]] = ceStatsOf(c, k).limitCount >= 4;
    }
    const bondAsOf = bondWindow(data, quest).from;
    const b = buildInput(data, { ...rs, ceMlb, bondAsOf }, restr);
    if (b.error) { setErr(b.error); return; }
    // 助战格锁定、没满破的礼装按没满破算（SPEC 第 10 节 2026-12-11）。这个编号只给锁定的那一位用，从自动挑的名单里拿掉
    const supCell = s.cells.find((c) => c?.kind === 'support');
    for (const k of lockedCESlots(supCell, lockCtx)) {
      const id = supCell.ces[k], ce = data.ces.find((x) => x.id === id);
      if (!ce || ceStatsOf(supCell, k).limitCount >= 4) continue;
      b.inp.supEff[id] = ceEffect(ce, false, true);
      b.inp.supAuto = b.inp.supAuto.filter((x) => x !== id);
    }
    workerRef.current?.terminate();
    const w = new Worker(new URL('./core/worker.js', import.meta.url), { type: 'module' });
    workerRef.current = w;
    consumeAll();
    setBusy(true); setElapsed(0);
    w.onmessage = (ev) => {
      setBusy(false);
      w.terminate();
      if (!ev.data.ok) { setErr('计算出错：' + ev.data.error); return; }
      setRun({ inp: b.inp, res: ev.data.res, teapot: s.teapot, quest: b.quest, bond: b.bond, phase: b.phase, notes: b.notes,
        bondAsOf, version: data.generatedAt });
    };
    w.onerror = (e) => { setBusy(false); setErr('计算出错：' + e.message); };
    w.postMessage({ id: 1, inp: b.inp });
  };
  const stop = () => { workerRef.current?.terminate(); setBusy(false); };

  return (
    <div class="calc">
      <section class="card">
        <h2>1. 关卡</h2>
        <QuestPicker data={data} value={s.questId} phase={s.questPhase} onChange={(id, ph) => update({ questId: id, questPhase: ph })} />
        <EventBondPanel {...{data, quest, s, update, now}} />
        {quest && !quest.kind && <RestrInfo data={data} restr={restr} state={restrState[rkey]} />}
        {grandQuest && (
          <div class="small">
            己方冠位从者：
            {grandCands.length === 0 && <span class="warn">未设置</span>}
            {grandCands.length === 1 && <b>{svtName(grandCands[0])}</b>}
            {grandCands.length === 2 && (
              <span class="grand-use">
                {grandCands.map((sv) => (
                  <label><input type="radio" name="grand-use" checked={grandUse === sv.id} onChange={() => setGrandUse(sv.id)} /> {svtName(sv)}</label>
                ))}
                <span class={grandUse ? 'muted' : 'warn'}>（选这次用哪骑：它有报酬提升位、一定上场；另一骑由程序当普通从者考虑）</span>
              </span>
            )}
            <button class="link" onClick={() => goTab('grand')}>{grandCands.length ? '更改' : '去设置'}</button>
            <label class="ml"><input type="checkbox" checked={s.grandSupport2} onChange={(e) => update({ grandSupport2: e.currentTarget.checked })} /> 助战是冠位从者（两张礼装）</label>
          </div>
        )}
      </section>

      <section class="card">
        <h2>2. 编队（前排 3 格 + 后排 3 格）</h2>
        <TeamGrid account={FULL?account:null} data={data} s={s} update={update} quest={quest} restr={restr} />
      </section>

      <section class="card">
        <h2>3. 目标与选项</h2>
        <div class="row gap wrap">
          <label><input type="radio" name="mode" checked={s.mode === 'team'} onChange={() => update({ mode: 'team' })} /> 全队模式（羁绊总和最大）</label>
          <label><input type="radio" name="mode" checked={s.mode === 'target'} onChange={() => update({ mode: 'target' })} /> 特定从者模式</label>
          {s.mode === 'target' && (
            <span class="row gap">
              {target ? <><Face sv={target} size={28} /><b>{svtName(target)}</b></> : <span class="warn">未选择</span>}
              <button onClick={() => setPickTarget(true)}>选择目标从者</button>
            </span>
          )}
        </div>
        <div class="row gap wrap">
          <label>Cost 上限 <input type="number" min="0" max="200" value={s.costLimit} onInput={(e) => update({ costLimit: Math.max(0, +e.currentTarget.value || 0) })} style={{ width: '5em' }} /></label>
          <label>显示前 <input type="number" min="1" max="20" value={s.topN} onInput={(e) => update({ topN: Math.min(20, Math.max(1, +e.currentTarget.value || 1)) })} style={{ width: '4em' }} /> 套方案</label>
          <label><input type="checkbox" checked={s.teapot} onChange={(e) => update({ teapot: e.currentTarget.checked })} /> 茶壶（羁绊 ×2，只影响显示）</label>
          <label><input type="checkbox" checked={s.allowB15} onChange={(e) => update({ allowB15: e.currentTarget.checked })} /> 允许程序加入绊15从者</label>
          <Help>绊15 的从者会给全队 +25%（标成“已到上限”的自己不再获得羁绊）。不勾时，程序不会自己加入绊15 从者；你在编队里锁定的照样用。</Help>
          <label>助战礼装
            <select value={s.supportMode} onChange={(e) => update({ supportMode: e.currentTarget.value })}>
              <option value="all">A：所有羁绊礼装</option>
              <option value="list">B：只用好友能借到的（在“礼装”页勾选）</option>
            </select>
            {/* 问号放在选项里面，窄屏折行时跟着下拉框，不单独掉到下一行（2026-12-11 排版） */}
            <Help>A：假设好友的助战带什么羁绊礼装都借得到。B：只用你在“礼装”页勾选的好友礼装。</Help>
          </label>
        </div>
        <div class="row gap">
          {busy ? <button onClick={stop}>停止（{elapsed.toFixed(1)} 秒）</button> : <button class="primary" disabled={!!ceProblem} title={ceProblem || undefined} onClick={calc}>{FULL ? '只算羁绊' : '计算'}</button>}
          {busy && <span class="muted">计算中…</span>}
          {!busy && ceProblem && err !== ceProblem && <span class="warn">{ceProblem}</span>}
          {err && <span class="warn">{err}</span>}
        </div>
      </section>

      {FULL &&
        <JointPanel {...{account,consumeAll,onFavorite}} data={data} s={s} update={update} quest={quest} restr={restr} goTab={goTab} />}

      <section>
        {run && FULL && <h2>仅羁绊结果 · 未验证通关</h2>}
        {run&&onFavorite&&<button onClick={()=>onFavorite(run)}>收藏本次羁绊结果</button>}
        {run && (run.version !== data.generatedAt || run.bondAsOf !== bondWindow(data, run.quest, now).from) &&
          <p class="warn">游戏数据或加成时段已更新。下方保留开算时的羁绊，重新计算可查看当前结果。</p>}
        <Results data={data} run={run} />
      </section>

      {pickTarget && (
        <ServantPickerModal title="选择目标从者" selectedForms={s.forms}
          servants={data.servants.filter((sv) => isOwnedSvt(s, sv.id) && (!quest || svtAllowed(quest, sv, restr)) && s.bond15[sv.id] !== 1)}
          onPick={(id) => update({ targetId: id })} onClose={() => setPickTarget(false)} />
      )}
    </div>
  );
}

// 编成限制的说明
function RestrInfo({ data, restr, state }) {
  if (state === 'loading') return <div class="small muted">正在从 Atlas 读取这个关卡的编成限制…</div>;
  if (!restr) {
    if (state) return <div class="small warn">编成限制读取失败（{state}），先按没有限制计算。</div>;
    return null;
  }
  const named = (t) => data.traitNames[t] != null;
  const tn = (t) => (data.traitNames[t] ?? `特性 ${t}`).replace(/^(职阶|属性|副属性|性别):/, '');
  const items = [];
  if (restr.supportOnly) items.push(<span class="warn">只能由助战出击，己方从者不能编入</span>);
  if (restr.npcSupport) items.push(<span>助战只能选 NPC（NPC 不带羁绊礼装）</span>);
  if (restr.maxOwn != null) items.push(<span>己方从者最多 {restr.maxOwn} 骑</span>);
  for (const f of restr.front ?? []) {
    const sv = data.servants.find((x) => x.id === f.t || x.traits.includes(f.t));
    items.push(<span>{sv ? svtName(sv) : f.text} 必须首发（前排）{f.npcOk ? '，没有的话由 NPC 版本代替' : ''}</span>);
  }
  if (restr.supportRow) items.push(<span>助战必须在{restr.supportRow === 'front' ? '前' : '后'}排</span>);
  (restr.allow ?? []).forEach((g, i) => {
    const txt = restr.allowText?.[i];
    items.push(<span>只能编入：{g.every(named) || !txt ? g.map(tn).join(' 或 ') : txt}</span>);
  });
  if (restr.deny?.length) items.push(<span>不能编入：{restr.deny.every(named) || !restr.denyText ? restr.deny.map(tn).join('、') : restr.denyText.join('；')}</span>);
  if (restr.grand) items.push(<span>必须编入己方冠位从者（{restr.grand.map(tn).join(' 或 ')}，没有报酬提升位）</span>);
  for (const n of restr.notes ?? []) items.push(<span class="warn">程序没有处理的限制：{n}</span>);
  if (!items.length) return <div class="small muted">编成限制：无</div>;
  return <div class="small restr">编成限制：{items.map((x, i) => <div key={i}>· {x}</div>)}</div>;
}
