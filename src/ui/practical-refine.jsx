import {PlacementEditor,PlacementSummary} from './ce-swap.jsx';
import {moveEntry,placeStages,signature} from '../solver/cePlacement.js';
import {weakHandProgram} from '../solver/practicalEntries.js';
import {trainingChanges} from '../solver/training.js';
import {rosterTarget,rosterEntry} from '../solver/refineBoard.js';
import {recordPlacement,saveCurrentWin} from './refine-store.js';
import {preferred} from '../solver/refinePreference.js';
import {applyTraining} from '../solver/refineRoster.js';
import {useEffect,useRef,useState} from 'preact/hooks';
import {LinkedPanel} from './linked-panel.jsx';
import {CodesEditor} from './practical-options.jsx';
import {mcName,svtName} from './common.jsx';
import {RefinedPlan} from './refined-plan.jsx';
import {localJob} from './refine-store.js';
import {Help} from './help.jsx';
import {prepareCheck} from './prepare-check.js';

// 只把判断要用的几项送给本机服务
// ceLocked 漏传的话，本机服务会把礼装都当锁定，礼装等级就不联动了
const slim = (e) => ({ placement:e.placement,manualPlacement:e.manualPlacement,activityStages:e.activityStages,activityRuns:e.activityRuns,refineCodes:e.refineCodes, layout: e.layout, battleTeam: e.battleTeam, currentTeam: e.currentTeam, ceLocked: e.ceLocked,
  verification: { fixedPlan: e.verification.fixedPlan, request: e.verification.request } });

// 已验证的整套配置若与账号逐项一致，沿用本次证明。普通技能等仍有差别时，
// 对同一套打法只补一次账号原练度核验。切换推荐、取消、重开计算都会使旧回包失效。
function RosterResult({original,runToken,entry,account,quest,model,choice,runLocal,version}){
  const [message,setMessage]=useState('');
  useEffect(()=>{
    setMessage('');
    const target=rosterTarget(entry,account,{actual:choice.actual,model});
    if(!target)return;
    function accept(proof){
      const next=rosterEntry(target,proof);
      if(!next)return false;
      saveCurrentWin(runToken,original,next);
      setMessage('账号现有练度已通过，战斗羁绊榜已同步这套打法。');
      return true;
    }
    if(target.exact&&accept({...choice,ok:true}))return;
    const ctrl=new AbortController();
    setMessage('正在用账号的原宝具、技能和练度核验整套打法…');
    localJob(async()=>{
      if(ctrl.signal.aborted)return;
      let got;
      await runLocal({runToken:crypto.randomUUID(),version,account,practicalRefine:{
        mode:'placement',entry:slim(target.entry),quest}},ctrl.signal,msg=>{
        const value=msg.result?.practicalRefine;
        if(value&&!value.partial)got=value;
      });
      if(!ctrl.signal.aborted&&!accept(got))setMessage('账号原配置未通过，保留已有榜单结果。'+(got?.reason??''));
    }).catch(err=>{if(!ctrl.signal.aborted)setMessage('账号原配置未完成核验，榜单未改动。'+err.message)});
    return ()=>ctrl.abort();
  },[runToken,choice.actual,choice.plan,model,version]);
  return message?<p class="small" role="status">{message}</p>:null;
}

export function PracticalRefine({ codes, updateCodes, data, entry:original, runToken, quest, account, runLocal, blocked, keepFreeGB = null, extra = null }) {
  const [change,setChange]=useState(null),[automatic,setAutomatic]=useState(!original.manualPlacement);
  const edited=change&&original.placement&&signature(original.placement)===change.key;
  const entry={...(edited?moveEntry(original,change.order):original),manualPlacement:!!edited||!automatic};
  const [res, setRes] = useState(null), [panel,setPanel] = useState(0), [mode, setMode] = useState('atkFirst');
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [prog, setProg] = useState(null);
  const [ctrl, setCtrl] = useState(null);
  const [options,setOptions]=useState([]),[summary,setSummary]=useState('');
  const received = useRef([]);
  const retained = useRef([]);
  const [chosen,setChosen]=useState(null),[adjust,setAdjust]=useState(false);
  const [finished,setFinished]=useState(false),[linkedChoice,setLinkedChoice]=useState(null);
  const [compared,setCompared]=useState(false);
  const [outfits,setOutfits] = useState([]);
  const best=preferred(options,mode);
  const ties=best?Array.from(new Map(options.filter(r=>r.attack===best.attack&&r.extra===best.extra&&(r.npExtra??0)===(best.npExtra??0))
    .map(r=>[r.mysticCode.id,r])).values()):[];
  const displayed=ties.find(r=>r.mysticCode.id===chosen)??best;
  const stages=entry.activityStages;
  const recommended=displayed??res?.checkedStarts?.[mode];
  const placed=recommended?.orders?(stages?placeStages(entry,recommended.orders):moveEntry(entry,recommended.orders[0])):entry;
  const assigned=stages?placed:applyTraining(placed,recommended);
  const changed=recommended?.stagePlans&&assigned.activityStages?.map((stage,i)=>{
    const choice=recommended.stagePlans[i];
    return {...stage,verification:{fixedPlan:choice.plan,request:{...stage.verification.request,mysticCode:choice.mysticCode}}};
  });
  const selected=changed?{...assigned,activityStages:changed,verification:changed[0].verification,mysticCode:changed[0].verification.request.mysticCode}
    :recommended?.plan?{...assigned,mysticCode:recommended.mysticCode??assigned.mysticCode,verification:{...assigned.verification,fixedPlan:recommended.plan,request:{...assigned.verification.request,mysticCode:recommended.mysticCode??assigned.verification.request.mysticCode}}}:assigned;
  function resetPlacement(x){
    setFinished(false);setLinkedChoice(null);
    setChange(x);setRes(null);setOptions([]);setCompared(false);setErr('');setSummary('');setOutfits([]);setAdjust(false);
    retained.current=[];received.current=[];setPanel(v=>v+1);
  }
  async function verifyPlacement(){
    const p=await call({mode:'placement'},'核验换位后的原打法');
    if(!p)return;
    if(!p.ok){setErr(p.reason||'该分配未通过，榜单未改动');return}
    const ceName=id=>{const c=data.ces.find(x=>x.id===id);return c?.cn??c?.jp??String(id)};
    const training=trainingChanges(entry.currentTeam,entry.battleTeam,{ceName});
    const next={...entry,key:entry.key.split('|').slice(0,2).join('|')+'|swap-'+crypto.randomUUID(),
      training,lowestTier:training.length?'custom':'current',manualPlacement:true,
      verification:{...entry.verification,fixedPlan:p.plan,level:p.level,plan:p.hint,strategy:weakHandProgram(p.hint)}};
    recordPlacement(runToken,next);
    setSummary('换位通过，已更新本轮同分编成');
  }


  async function call(req, label, planEntry, onPreview) {
    const c = new AbortController();
    setCtrl(c); setBusy(label); setErr(''); setProg(null);
    let got = null;
    try {
      await localJob(() => runLocal({ runToken: crypto.randomUUID(), version: data.generatedAt, account,
        practicalRefine: { entry: slim(planEntry??entry), codes:codes??{mode:'auto'}, quest, ...(keepFreeGB != null && { keepFreeGB }), ...req } }, c.signal, (msg) => {
        const r = msg.result?.practicalRefine;
        if (!r||c.signal.aborted) return;
        if (r.preview) onPreview?.(r.preview);
        if (r.outfits) setOutfits(r.outfits);
        if (['compare','compareDeep'].includes(req.mode) && Array.isArray(r.rows)) {
          const allowed=new Set(r.outfits?.map(c=>c.id));
          received.current = [...retained.current.filter(row=>row.stagePlans?row.stagePlans.every(s=>allowed.has(s.mysticCode.id)):allowed.has(row.mysticCode.id)),...r.rows]; setOptions(received.current);
        }
        if (r.partial) setProg(r); else got = r;
      }));
      if (!got && !c.signal.aborted) throw Error('本机服务没有返回结果');
      return c.signal.aborted?null:got;
    } catch (e) { if (!c.signal.aborted) setErr(e.message); return null; }
    finally { setBusy(''); setCtrl(null); }
  }
  async function compare(deep=false){
    setFinished(false);setLinkedChoice(null);
    retained.current=deep?options:[];received.current=retained.current;
    setOutfits([]); setOptions(received.current); setSummary(''); setRes(null);setChosen(null);setAdjust(false);setCompared(true);
    const r=await call({mode:deep?'compareDeep':'compare',preference:mode},deep?'深入比较御主礼装':'按缺口短试');
    setFinished(!!r&&!r.partial);
    if(r?.errors?.length)setErr(r.errors.map(e=>e.name+' · '+e.reason).join('；'));
    setSummary(r ? (!r.done?'未选择可比较的御主礼装。':
      '已比较 ' + r.done + ' 件 · '+(deep?'深算完成（有限搜索）':'短试完成')+
      (received.current.length?'':deep?'。本次搜索未验证出配置。':'。本次有限短试未验证出配置，可展开各件查看原因，或继续深算。')) : '比较已停止。');

  }
  async function start() {
    setFinished(false);setLinkedChoice(null);
    setRes(null);setOptions([]);setOutfits([]);received.current=[];retained.current=[];setSummary('');setCompared(false);setAdjust(false);setChosen(null);
    const r=await call({mode:'start',preference:mode},'计算原打法的降配起点');
    if(r){setFinished(true);setRes(r);setPanel(n=>n+1);}
  }
  function pick(key){
    setLinkedChoice(null);setMode(key);setChosen(null);setAdjust(false);
    setPanel(n=>n+1);
  }
  const result=displayed??res;
  const confirmed=result?.checkedStarts?.[mode];
  const seed=result?.actual??(confirmed?.ok?confirmed.actual:null);
  const controls=recommended?.model??result?.model;
  const choice=linkedChoice??recommended;
  const free = !busy && !(blocked && !blocked.startsWith('本机服务'));
  return <details class="refine" open={!!busy || !!res || compared || !!err || !!edited || !!summary}
      onToggle={e=>{if(e.currentTarget.open&&!busy)prepareCheck(data.generatedAt,keepFreeGB);}}>
    <summary>{stages?'全程精细降配':'精细降配'} · 比较已验证的练法{busy ? ' · ' + busy : res ? ' · 已算好' : ''}</summary>
    {!stages&&entry.placement&&<>
      <PlacementEditor data={data} slots={original.placement} change={change} onChange={resetPlacement} busy={!!busy}/>
      {edited&&runToken&&<button type="button" disabled={!free} onClick={verifyPlacement}>按原打法核验换位并更新战斗榜</button>}
    </>}
    {(stages||original.placement)&&<p class="small"><label><input type="checkbox" checked={!edited&&automatic} disabled={!!busy||!!edited}
      onChange={e=>{setAutomatic(e.currentTarget.checked);resetPlacement(null)}}/> 自动优化概念礼装位置</label>
      {edited?' · 本次按手动分配降配，恢复原分配后可自动优化。':stages?' · 手动调整请使用上方各段换位，再按全程核验结果降配。':''}</p>}
    {stages?<p class="small muted">保持 {entry.activityRuns} 局的周回安排和累计羁绊，共 {stages.length} 种实际战斗配置。全程使用同一套从者等级、ATK 芙芙和追加技能，保留各段概念礼装和助战。比较时也会尝试分段更换御主礼装。</p>:
    <p class="small muted">ATK 芙芙最低按账号现有值。比较御主礼装时优先试账号宝具等级，可以调整充能时机和跨面宝具分工。普通技能、单卡强化和 HP 芙芙沿用原解。编队锁定的礼装、助战的礼装不动。
      <Help>原打法降配固定技能、目标和宝具位置。比较御主礼装时还会尝试更换出手者、单宝具和双宝具。两种模式都重新核对发牌。
        礼装等级、等级和 ATK 芙芙在战斗里只加 ATK，所以每位只算“ATK 最少要多少”，换算按礼装和从者数据。
        练的先后：先升礼装等级，再升从者等级，最后加芙芙。
        礼装等级只调没锁定、计算时升过级的己方礼装（培养面板勾了“礼装等级 · 允许升级”），从账号现有等级调到计算时的等级；冠位的 ATK 另算。</Help></p>}
    <p class="small muted">锁卡后优先沿用原色序，原色序不通过时可自动重选。手动固定的颜色不变。总 ATK 滑杆列出已通过的搭配。拖动等级或芙芙会自动换算并核验，有限试算不保证全局最低。</p>
    {updateCodes&&<CodesEditor data={data} s={{practicalCodes:codes}}
      update={patch=>updateCodes(patch.practicalCodes)}/>}
    <div class="row gap wrap">
      <label>培养偏好 <select value={mode} disabled={!!busy} onChange={e=>pick(e.currentTarget.value)}>
        <option value="atkFirst">优先保持账号 ATK，可升追加</option><option value="appendFirst">优先少升追加技能</option>
      </select></label>
      <button type="button" disabled={!free} onClick={start}>{res ? '重新计算（不变礼装）' : '开始精细降配（不变礼装）'}</button>
      <button type="button" disabled={!free} onClick={()=>compare()}>比较御主礼装并降配</button>
      {compared&&<button type="button" disabled={!free} onClick={()=>compare(true)}>继续深算</button>}
      {compared&&<Help>优先保持账号 ATK 时，短试会尝试允许的追加上限。账号 ATK 不够时先提高缺口面出手者的 ATK，再试整队，展示实际验证通过的配置。深算扩大礼装技能时序、宝具分工和培养范围，仍有试算上限。</Help>}
      {busy && ctrl && <button type="button" class="ghost" onClick={() => ctrl.abort()}>停止</button>}
      {busy && <span class="small muted">{busy}{prog ? ' · ' + (prog.stage ? prog.stage + ' · ' : '') + '已判断 ' + prog.checks + ' 套' : ''}</span>}
    </div>
    {!busy && blocked && !res && <p class="small muted">{blocked}</p>}
    {err && <p class="warn">{err}</p>}
    {recommended?.orders&&<div class="prf-card"><b>已验证的礼装换位建议</b>
      {stages?assigned.activityStages.map(s=><details><summary>第 {s.ranges.map(x=>x.join('–')).join('、')} 局</summary><PlacementSummary slots={s.ranges.length>1?s.placement.slice(0,3):s.placement} data={data}/></details>):
        <PlacementSummary slots={assigned.placement} data={data}/>}</div>}
    <div class="prf-card">
      {!stages&&<div>原打法御主礼装 · <b>{mcName(data,entry.mysticCode ?? entry.verification?.request?.mysticCode)}</b></div>}
      {confirmed&&!confirmed.ok&&<p class="warn">{confirmed.reason||'该配置复核未通过，请调整培养偏好。'}</p>}
      {confirmed?.ok&&!displayed&&<details open={!!busy}><summary>查看降配起点的已验证练度和打法</summary>
        {confirmed.actual.map((x,i)=>x&&<p key={i}>{svtName(data.servants.find(s=>s.id===res.model[i].svtId))} · Lv.{x.lv} · ATK 芙芙 {x.fou}
          {x.app.map((n,j)=>n>res.model[i].appMin[j]?' · 追加 '+(j+1)+' '+res.model[i].appMin[j]+'→'+n:'').join('')}</p>)}
        <RefinedPlan data={data} entry={selected} hint={confirmed.hint}/></details>}
      {displayed&&<><h3>{busy?'当前推荐':'推荐御主礼装'} · {mcName(data,displayed.mysticCode)}{!displayed.mixed&&' Lv.'+displayed.mysticCode.level}</h3>
        <p>整队已验证 · 相对账号额外 ATK {displayed.attack}，追加共升 {displayed.extra} 级{displayed.npExtra>0&&'，宝具共需提升 '+displayed.npExtra+' 级'}</p>
        {ties.length>1&&<div class="row gap wrap"><b>并列推荐</b>{ties.map(r=><button type="button" key={r.mysticCode.id}
          disabled={!!busy&&!['按缺口短试','深入比较御主礼装'].includes(busy)} aria-pressed={displayed.mysticCode.id===r.mysticCode.id} onClick={()=>{setLinkedChoice(null);setChosen(r.mysticCode.id);setAdjust(false);}}>
          {mcName(data,r.mysticCode)}</button>)}</div>}
        {displayed.actual.map((x,i)=>x&&<p key={i}>{svtName(data.servants.find(s=>s.id===displayed.model[i].svtId))} · Lv.{x.lv} · ATK 芙芙 {x.fou}
          {assigned.battleTeam[i]?.tdLv&&' · 宝具 '+assigned.battleTeam[i].tdLv+' · 技能 '+assigned.battleTeam[i].skillLvs?.join('/')}
          {entry.currentTeam[i]?.skillLvs?.some((lv,j)=>lv<assigned.battleTeam[i]?.skillLvs?.[j])&&
            <span class="chip warn">试算技能高于账号的 {entry.currentTeam[i].skillLvs.join('/')}</span>}
          {x.app.map((n,j)=>n>displayed.model[i].appMin[j]?' · 追加 '+(j+1)+' '+displayed.model[i].appMin[j]+'→'+n:'').join('')}</p>)}
        <RefinedPlan data={data} entry={selected} hint={displayed.hint}/>
      </>}
      {summary && <p>{summary}</p>}
      {outfits.length > 0 && <details><summary>查看 {outfits.length} 件御主礼装的比较</summary>
        <table><thead><tr><th>御主礼装</th><th>进度</th><th>额外 ATK</th><th>追加培养</th>{!stages&&<th>宝具提升</th>}</tr></thead>
        <tbody>{outfits.map(c=><tr key={c.id}><td>{mcName(data,c)}{c.level?' Lv.'+c.level:''}</td><td>{c.status}{c.reason&&c[mode]?.attack!==0&&<div>{c.reason}</div>}</td><td>{c[mode]?.attack ?? '—'}</td><td>{c[mode]?.extra ?? '—'}</td>{!stages&&<td>{c[mode]?c[mode].npExtra??0:'—'}</td>}</tr>)}</tbody></table></details>}
    </div>
    {!stages&&runToken&&finished&&seed&&choice&&choice.ok!==false&&<RosterResult
      original={original} runToken={runToken} entry={selected} model={controls} choice={choice}
      account={account} quest={quest} runLocal={runLocal} version={data.generatedAt}/>}
    {displayed&&!adjust&&<button type="button" disabled={!!busy} onClick={()=>setAdjust(true)}>调整三人 ATK 和 Append</button>}
    {result&&seed&&(!displayed||adjust)&&<LinkedPanel key={panel+'-'+(displayed?.mysticCode.id??'original')} data={data} entry={selected} model={controls} onVerified={stages?null:setLinkedChoice} initialTable={recommended?.orders?undefined:result.linked} linkedSource={recommended?.orders?undefined:(result.linkedSource??confirmed?.linkedSource)} seed={seed} request={call} busy={!!busy}/>}
    {extra}
  </details>;
}
