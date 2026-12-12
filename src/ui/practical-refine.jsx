import {preferred} from '../solver/refinePreference.js';
import {useRef,useState} from 'preact/hooks';
import {LinkedPanel} from './linked-panel.jsx';
import {CodesEditor} from './practical-options.jsx';
import {mcName,svtName} from './common.jsx';
import {SimplePlan} from './simple-plan.jsx';
import {weakHandProgram} from '../solver/practicalEntries.js';
import {localJob} from './refine-store.js';
import {Help} from './help.jsx';

// 只把判断要用的几项送给本机服务
// ceLocked 漏传的话，本机服务会把礼装都当锁定，礼装等级就不联动了
const slim = (e) => ({ refineCodes:e.refineCodes, layout: e.layout, battleTeam: e.battleTeam, currentTeam: e.currentTeam, ceLocked: e.ceLocked,
  verification: { fixedPlan: e.verification.fixedPlan, request: e.verification.request } });

export function PracticalRefine({ codes, updateCodes, data, entry, quest, account, runLocal, blocked, keepFreeGB = null, extra = null }) {
  const [res, setRes] = useState(null), [panel,setPanel] = useState(0), [mode, setMode] = useState('atkFirst');
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [prog, setProg] = useState(null);
  const [ctrl, setCtrl] = useState(null);
  const [options,setOptions]=useState([]),[summary,setSummary]=useState('');
  const received = useRef([]);
  const retained = useRef([]);
  const [chosen,setChosen]=useState(null),[adjust,setAdjust]=useState(false);
  const [compared,setCompared]=useState(false);
  const [outfits,setOutfits] = useState([]);
  const best=preferred(options,mode);
  const ties=best?Array.from(new Map(options.filter(r=>r.attack===best.attack&&r.extra===best.extra)
    .map(r=>[r.mysticCode.id,r])).values()):[];
  const displayed=ties.find(r=>r.mysticCode.id===chosen)??best;
  const selected=displayed?{...entry,mysticCode:displayed.mysticCode,verification:{...entry.verification,fixedPlan:displayed.plan,request:{...entry.verification.request,mysticCode:displayed.mysticCode}}}:entry;


  async function call(req, label, planEntry) {
    const c = new AbortController();
    setCtrl(c); setBusy(label); setErr(''); setProg(null);
    let got = null;
    try {
      await localJob(() => runLocal({ runToken: crypto.randomUUID(), version: data.generatedAt, account,
        practicalRefine: { entry: slim(planEntry??entry), codes:codes??{mode:'auto'}, quest, ...(keepFreeGB != null && { keepFreeGB }), ...req } }, c.signal, (msg) => {
        const r = msg.result?.practicalRefine;
        if (!r) return;
        if (r.outfits) setOutfits(r.outfits);
        if (['compare','compareDeep'].includes(req.mode) && Array.isArray(r.rows)) {
          const allowed=new Set(r.outfits?.map(c=>c.id));
          received.current = [...retained.current.filter(row=>allowed.has(row.mysticCode.id)),...r.rows]; setOptions(received.current);
        }
        if (r.partial) setProg(r); else got = r;
      }));
      if (!got && !c.signal.aborted) throw Error('本机服务没有返回结果');
      return got;
    } catch (e) { if (!c.signal.aborted) setErr(e.message); return null; }
    finally { setBusy(''); setCtrl(null); }
  }
  async function compare(deep=false){
    retained.current=deep?options:[];received.current=retained.current;
    setOutfits([]); setOptions(received.current); setSummary(''); setRes(null);setChosen(null);setAdjust(false);setCompared(true);
    const r=await call({mode:deep?'compareDeep':'compare',preference:mode},deep?'深入比较御主礼装':'按缺口短试');
    if(r?.errors?.length)setErr(r.errors.map(e=>e.name+' · '+e.reason).join('；'));
    setSummary(r ? (!r.done?'未选择可比较的已持有礼装。':
      '已比较 ' + r.done + ' 件 · '+(deep?'深算完成（有限搜索）':'短试完成')+
      (received.current.length?'':deep?'。本次搜索未验证出配置。':'。本次有限短试未验证出配置，可展开各件查看原因，或继续深算。')) : '比较已停止。');

  }
  async function start() {
    setRes(null);setOptions([]);setOutfits([]);received.current=[];retained.current=[];setSummary('');setCompared(false);setAdjust(false);setChosen(null);
    const r=await call({mode:'start'},'计算原打法的降配起点');
    if(r){setRes(r);setPanel(n=>n+1);}
  }
  function pick(key){
    setMode(key);setChosen(null);setAdjust(false);
    setPanel(n=>n+1);
  }
  const result=displayed??res;
  const seed=result?.actual??result?.checkedStarts?.[mode]?.actual;
  const free = !busy && !(blocked && !blocked.startsWith('本机服务'));
  return <details class="refine" open={!!busy || !!res || compared}>
    <summary>精细降配：比较已验证的练法{busy ? ' · ' + busy : res ? ' · 已算好' : ''}</summary>
    <p class="small muted">只降 ATK（礼装等级 + 等级 + ATK 芙芙）和追加技能；普通技能 10、ATK 芙芙不低于 1000、单卡强化和 HP 芙芙不动。编队锁定的礼装、助战的礼装不动。
      <Help>原打法降配固定技能、目标和宝具位置。比较御主礼装时还会尝试更换出手者、单宝具和双宝具。两种模式都重新核对发牌。
        礼装等级、等级和 ATK 芙芙在战斗里只加 ATK，所以每位只算“ATK 最少要多少”，换算按礼装和从者数据。
        练的先后：先升礼装等级，再升从者等级，最后加芙芙。
        礼装等级只调没锁定、计算时升过级的己方礼装（培养面板勾了“礼装等级 · 允许升级”），从账号现有等级调到计算时的等级；冠位的 ATK 另算。</Help></p>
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
    <div class="prf-card">
      <div>原打法御主礼装 · <b>{mcName(data,entry.mysticCode ?? entry.verification?.request?.mysticCode)}</b></div>
      {displayed&&<><h3>{busy?'当前推荐':'推荐御主礼装'} · {mcName(data,displayed.mysticCode)} Lv.{displayed.mysticCode.level}</h3>
        <p>整队已验证 · 相对账号额外 ATK {displayed.attack}，追加共升 {displayed.extra} 级</p>
        {ties.length>1&&<div class="row gap wrap"><b>并列推荐</b>{ties.map(r=><button type="button" key={r.mysticCode.id}
          disabled={!!busy&&!['按缺口短试','深入比较御主礼装'].includes(busy)} aria-pressed={displayed.mysticCode.id===r.mysticCode.id} onClick={()=>{setChosen(r.mysticCode.id);setAdjust(false);}}>
          {mcName(data,r.mysticCode)}</button>)}</div>}
        {displayed.actual.map((x,i)=>x&&<p key={i}>{svtName(data.servants.find(s=>s.id===displayed.model[i].svtId))} · Lv.{x.lv} · ATK 芙芙 {x.fou}
          {x.app.map((n,j)=>n>displayed.model[i].appMin[j]?' · 追加 '+(j+1)+' '+displayed.model[i].appMin[j]+'→'+n:'').join('')}</p>)}
        <SimplePlan data={data} entry={selected} verification={{...selected.verification,kind:'practical',coverageModel:'cards-v2',coveragePercent:100,strategy:weakHandProgram(displayed.hint)}}/>
      </>}
      {summary && <p>{summary}</p>}
      {outfits.length > 0 && <details><summary>查看 {outfits.length} 件御主礼装的比较</summary>
        <table><thead><tr><th>御主礼装</th><th>进度</th><th>额外 ATK</th><th>追加培养</th></tr></thead>
        <tbody>{outfits.map(c=><tr key={c.id}><td>{mcName(data,c)} Lv.{c.level}</td><td>{c.status}{c.reason&&c[mode]?.attack!==0&&<div>{c.reason}</div>}</td><td>{c[mode]?.attack ?? '—'}</td><td>{c[mode]?.extra ?? '—'}</td></tr>)}</tbody></table></details>}
    </div>
    {displayed&&!adjust&&<button type="button" disabled={!!busy} onClick={()=>setAdjust(true)}>调整三人 ATK 和 Append</button>}
    {result&&seed&&(!displayed||adjust)&&<LinkedPanel key={panel+'-'+(displayed?.mysticCode.id??'original')} data={data} entry={selected} model={result.model} initialTable={result.linked} seed={seed} request={call} busy={!!busy}/>}
    {extra}
  </details>;
}
