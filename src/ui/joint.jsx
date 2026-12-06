import { PointBuffSettings } from './point-buffs.jsx';
import { describePoints,pointEvent } from '../solver/pointBuffs.js';
import { DEFAULT_BATTLE_OPTIONS, EXTRA_LABELS, describeExtra, normalizeBattleOptions, parseRandom } from '../solver/battleOptions.js';
import {phaseOf} from '../core/quest.js';
import variants from './enemy-variants.json';
import notices from './phase-notices.json';
import { skillLabel, unpackUpdates } from './hand-strategy.js';
import { ReplayHands } from './battle-details.jsx';
import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { TIER_NAMES, TIERS } from '../solver/tiers.js';
import { TrainingOptions,TrainingRefine } from './training.jsx';
import { AppearanceOptions,Equipment,Trace,ScoreDetails } from './battle-details.jsx';
import { DEFAULT_SETTINGS, svtAllowed } from '../core/input.js';
import { ceLabel, Modal, ServantList, svtName } from './common.jsx';
import { AppliedBuild, BorrowSettings } from './borrow.jsx';
import { supportOptions } from './support-options.js';
import { LOCAL_SERVICE } from '../data.js';

function releaseLabel(data,c){
  const q=data.quests.find(q=>q.id===c.condId);
  const title=[q?.cn||q?.jp,c.condId].filter(Boolean).join(' · ');
  if(c.condType==='purchaseShop')return '已购买商店项目 '+c.condId+' 至少 '+c.condNum+' 次';
  if(c.condType==='questClear')return '已通关 '+title;
  if(c.condType==='questNotClear')return '尚未通关 '+title;
  if(['questClearPhase','questPhaseClear'].includes(c.condType))return '已完成 '+title+' 第 '+c.condNum+' 阶段';
  return [c.condType,'条件编号 '+c.condId,'要求 '+c.condNum,'分组 '+c.condGroup].join(' · ');
}
const name = (data, id) => svtName(data.servants.find(s => s.id === id)) || String(id);
const number = n => n == null ? '—' : n.toLocaleString('zh-CN');
const scopeNames = grand => ({
  all: '全部适用榜单', global: '全部允许编队（全局榜）',
  ...(grand && { ownGrand: '己方冠位首发' }),
  supportFront: grand ? '双冠首发' : '助战首发',
  supportBack: grand ? '己方冠位首发 · 助战后排' : '助战后排',
});
const percent = n => n == null ? '—' : n.toLocaleString('zh-CN', { maximumSignificantDigits: 6 }) + '%';
const thresholds = [10, 5, 1];
const elapsed = m => m ? (m.ms / 1000).toFixed(1) + ' 秒' : '尚未达到';
const gapStatus = b => b?.proven ? '已证最优' : b?.gap === 0 ? '本人已证，同分排序待定' : '尚未证明';
const tierNames = { ...TIER_NAMES, all: '全部四档' };
const stopNames = {
  npProven: '已完成当前战斗模型内的目标证明',
  cancelled: '已手动停止，保留停止时的结果',
  blocked: '仍有无法判定的战斗输入，证明受阻', proven: '已达到证明目标', budget: '已到时间上限', exhausted: '现有搜索任务已用完', running: '搜索中',
};
const slot = i => (i < 3 ? '前' : '后') + (i % 3 + 1);
const local = LOCAL_SERVICE;

// 只把求解所需的账号字段发给本机进程。登录响应、昵称、好友码留在浏览器。
function battleAccount(a) {
  const { kind, region, servants, ces, bond, mysticCodes, classBoards, grands, classStats, classStatsEstimated,profileId,rosterMode,training,commandCodes } = a;
  return { kind, region, servants, ces, bond, mysticCodes, classBoards, grands, classStats, classStatsEstimated,profileId,rosterMode,training,commandCodes };
}

async function runLocal(input, signal, receive) {
  const response = await fetch('/__kitsuna/solve', {
    method: 'POST', redirect: 'error', credentials: 'omit', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  if (!response.ok) throw Error(await response.text() || '本机实战服务不可用');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const unpack = unpackUpdates();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw Error('本机连接已中断，最近一次榜单仍可查看');
    const lines = (buffer + decoder.decode(value, { stream: true })).split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      const msg = JSON.parse(line);
      if (msg.type === 'error') throw Error(msg.message);
      if (msg.result) msg.result = unpack(msg);
      receive(msg);
      if (msg.type === 'done') return;
    }
  }
}

export function JointPanel({ data, s, update, quest, restr, goTab, account, consumeAll, onFavorite }) {
  const [picker, setPicker] = useState(false);
  const [bonusPicker, setBonusPicker] = useState(false);
  const [run, setRun] = useState(null);
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');
  const [start, setStart] = useState(null);
  const [seconds, setSeconds] = useState(0);
  const controller = useRef(null);
  const [stopping, setStopping] = useState(false);
  const phaseKey=quest?quest.id+'/'+phaseOf(quest,s.questPhase)[0]:'';
  const enemyHash=s.enemyChoices?.[phaseKey]||null;
  const fieldKey=phaseKey+'/'+(enemyHash||'default');
  const [fields,setFields]=useState({}),[reading,read]=useState(false);
  const groups=fields[fieldKey]?.groups;
  const choices=s.fieldChoices?.[fieldKey]??{};
  const saveChoices=v=>update({fieldChoices:{...s.fieldChoices,[fieldKey]:v}});
  async function inspect(){
    read(true);setErr('');
    try{
      const [id,phase]=phaseKey.split('/').map(Number);
      await runLocal({runToken:crypto.randomUUID(),inspectQuest:{id,phase,enemyHash}},new AbortController().signal,
        msg=>{if(msg.result)setFields(old=>({...old,[fieldKey]:msg.result}))});
    }catch(e){setErr(e.message)}finally{read(false)}
  }
  const grand = quest?.kind === 'grand';
  const scope = grand ? 'grand' : 'ordinary';
  const rosterKey = grand ? 'grand:' + quest.grand.key : scope;
  const profile = s.borrowProfiles?.[scope] ?? {};
  const roster = s.borrowRosters?.[rosterKey] ?? (s.borrowRosters ? {} : { ids: s.battleSupports, row: s.battleRow });
  const ids = roster.ids ?? [];
  const saveRoster = patch => update({ borrowRosters: { ...s.borrowRosters, [rosterKey]: { ...roster, ...patch } } });
  const toggle = id => saveRoster({ ids: ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id] });
  const legal = data.servants.filter(x => !quest || svtAllowed(quest, x, restr));
  const eligible = ids.length ? legal.filter(x => ids.includes(x.id)) : legal;
  const params = { ...DEFAULT_BATTLE_OPTIONS, random:'0.900', ...s.battleParams };
  const setParam = (key,value) => update({ battleParams:{ ...params,[key]:value } });
  const bonusDraft = s.battleExtraBuffs?.[quest?.id] ?? {};
  function setBonus(id, value) {
    const next = { ...bonusDraft };
    if (value == null) delete next[id]; else next[id]=value;
    update({battleExtraBuffs:{...s.battleExtraBuffs,[quest.id]:next}});
  }
  const minutes = s.battleMinutes ?? 15;
  const unlimited = s.battleTimeCap !== true;
  const targets = scopeNames(grand);
  const targetScope = s.battleTargets?.[scope] ?? 'all';
  const targetTier = s.battleTargetTier ?? 'all';
  const substitutes = s.checkSupports ? +(s.supportChecks ?? 5) : 0;
  const fixedSlot = s.cells.findIndex(c => c?.kind === 'support');
  const row = fixedSlot >= 0 ? (fixedSlot < 3 ? 'front' : 'back') : (roster.row ?? '');
  const busy = start != null;
  useEffect(() => () => controller.current?.connection.abort(), []);
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(id);
  }, [start]);
  if (!local) return null;

  let options, battleOptions, optionError;
  try {
    if (ids.some(id => !legal.some(x => x.id === id))) throw Error('可借名单含当前关卡不能编入的角色，请移除后重试');
    battleOptions = normalizeBattleOptions({
      fieldReleases:choices,pointBuffs:s.questPointBuffs?.[quest?.id],
      extraBuffs:Object.fromEntries(Object.entries(bonusDraft).map(([id,row])=>[id,
        Object.fromEntries(Object.entries(row).map(([key,v])=>[key,Number(v)]))])),
      probability:params.probability===""?NaN:+params.probability,random:parseRandom(params.random),coverage:+params.coverage,
      critAll:params.critAll==='' ? NaN : +params.critAll,critFocus:params.critFocus==='' ? NaN : +params.critFocus,
    },quest?.id);
    options = supportOptions(profile, grand, eligible, s.cells[fixedSlot]?.ces);
  } catch (e) {
    optionError = e.message;
  }

  // 保持原连接打开，等后台发回停止时的榜单。启动回执到达前的停止请求先记下来。
  async function requestStop(job) {
    if (!job || job.sent) return;
    job.requested = true;
    setStopping(true);
    setStatus('正在停止并整理当前结果…');
    if (!job.ready) return;
    job.sent = true;
    try {
      const response = await fetch('/__kitsuna/stop', {
        method: 'POST', redirect: 'error', credentials: 'omit', signal: job.connection.signal,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runToken: job.runToken }),
      });
      if (!response.ok) throw Error(await response.text() || '停止请求未送达');
    } catch (error) {
      if (controller.current !== job || job.connection.signal.aborted) return;
      job.sent = job.requested = false;
      setStopping(false);
      setStatus('停止请求未确认，可重试。' + error.message);
    }
  }

  async function calculate(resume=false) {
    const c = new AbortController();
    const job = { connection: c, runToken: crypto.randomUUID(), ready: false, requested: false, sent: false };
    controller.current = job;
    setStopping(false);
    let received = false;
    setRun(null);
    setErr('');
    setStatus('正在读取已保存的账号…');
    setSeconds(0);
    setStart(Date.now());
    try {
      const checkpointId=resume?s.checkpointId:crypto.randomUUID();
      if (job.requested) { setStatus('已停止，尚未启动求解'); return; }
      if (!account) throw Error('请先在账号页导入并保存日服账号，建议同时更新设置');
      const locks = { ...options, ...(ids.length && { supportIds: ids }), ...(row && { supportRow: row }) };
      // 求解只用本次生效的设置。其他职阶和未启用的草稿不传给后台线程。
      const settings = Object.fromEntries(Object.keys(DEFAULT_SETTINGS).map(k => [k, s[k]]));
      Object.assign(settings,{actualAppearance:!!s.actualAppearance,topN:s.battleTopN??s.topN,enemyHash,costumes:s.costumes??[],battleForms:s.battleForms??{},rankMode:s.rankMode??'party',battleCEs:s.battleCEs??[],training:s.training??{}});
      
      const snapshot=battleAccount(account);
      const input = { checkpointId,resume,compactStrategies:true, battleOptions, runToken: job.runToken, account:snapshot, settings, locks, minutes: unlimited ? null : +minutes, unlimited, targetScope, targetTier, substitutes, restr, version: data.generatedAt };
      consumeAll?.();
      await runLocal(input, c.signal, msg => {
        if (controller.current !== job || c.signal.aborted) return;
        if(msg.type==="fields")setFields(old=>({...old,[fieldKey]:{...old[fieldKey],groups:msg.groups,mechanics:msg.mechanics}}));
        job.ready = true;
        if (job.requested && msg.type !== 'done') void requestStop(job);
        if (!job.requested && msg.type === 'status') setStatus(msg.message);
        if (msg.result) {
          if(!received&&!resume)update({checkpointId,checkpointHistory:[...new Set([checkpointId,s.checkpointId,...(s.checkpointHistory??[])].filter(Boolean))].slice(0,20)});
          received = true;
          setRun({ profileName:account.profileName,account:snapshot,result: msg.result, settings: s, locks, imported: account.importedAt, targetTier, unlimited, minutes: +minutes });
        }
        if (msg.type === 'done') setStatus(msg.result.substitutesCancelled ? '已停止替代助战复核，保留搜索结果' :
          msg.result.stats.stopReason === 'cancelled' ? '已停止，当前榜单可保存' : '本次搜索已结束');
      });
    } catch (e) {
      setStatus(c.signal.aborted ? (received ? '已停止，保留最近一次收到的榜单' : '已停止，本次还没有收到榜单') : '');
      if (received) setRun(previous => previous && { ...previous, interrupted: true });
      if (!c.signal.aborted) setErr(e.message);
    } finally {
      controller.current = null;
      setStopping(false);
      setStart(null);
    }
  }

  const disabled = (reading?'正在读取场地条件':'') || (!account?'请先在账号页选择日服资料或明确启用全图鉴':'') || optionError || (!quest ? '请先选择关卡' : s.mode === 'target' && !s.targetId ? '请先选择目标从者' :
    restr?.npcSupport ? '本关限定 NPC 助战，当前实战搜索无法构造该 NPC。可继续计算纯羁绊。' :
    restr?.notes?.length ? '本关含未支持的编成条件。'+restr.notes.join('、') :
    grand && !s.grandSupport2 ? '冠位战实战计算目前只支持双礼装冠位助战' :
    s.checkSupports && (!Number.isSafeInteger(substitutes) || substitutes <= 0) ? '请输入正整数复核数量' :
    (!Number.isSafeInteger(s.battleTopN??s.topN)||(s.battleTopN??s.topN)<1)?'请输入正整数名次数量' :
    !(targetTier in tierNames) ? '请重新选择目标培养档' :
    !(targetScope in targets) ? '请重新选择目标榜单' :
    !unlimited && !(+minutes > 0) ? '请输入正数分钟' : !quest.kind && !restr ? '需要先读取关卡编成限制' : '');
  return <section class="card joint">
    <h2>4. 实战计算 · 本机 Laplace</h2>
    {notices[phaseKey]?.map(line=><p class="warn">{line}</p>)}
    <p>沿用上方计算目标。{s.mode === 'target' ? '优先提高' + (s.targetId ? name(data, s.targetId) : '指定己方从者') + '的羁绊，同分时优先全队总和。' : '优先提高全队羁绊总和。'}</p>
    <p><b>{account?.rosterMode==='all'?'本次已主动选择全图鉴。':'己方使用当前本机账号。'}</b>候选从者和礼装受账号持有情况及当前筛选限制。当前配置按已有练度计算。其他档位允许假设培养，结果会列出需要提升的项目。助战独立设置。</p>
    <p>沿用上面的六格编队。选定己方从者或助战位后，可分别锁定礼装。留空的队伍位置由程序安排。</p>
    <div class="row gap wrap">
      <b>可借助战</b>
      {!ids.length && <span class="muted">不限角色</span>}
      {ids.map(id => <button class="borrow" title="移出候选" onClick={() => toggle(id)}>
        {name(data, id)} ×
      </button>)}
      <button onClick={() => setPicker(true)}>选择可借名单</button>
      {!!ids.length && <button class="ghost" onClick={() => saveRoster({ ids: [] })}>恢复不限角色</button>}
      <label>助战位置 <select disabled={fixedSlot >= 0} value={row} onChange={e => saveRoster({ row: e.currentTarget.value })}>
        <option value="">前后排都算</option><option value="front">前排</option><option value="back">后排</option>
      </select></label>
      {fixedSlot >= 0 && <span>已在编队锁定{slot(fixedSlot)}</span>}
    </div>
    <p class="small muted">选一骑即锁定助战，选多骑则只从名单中借。名单不保证每一骑都能替换上场。冠位战按职阶分别保存可借名单。</p>
    <BorrowSettings key={rosterKey} data={data} eligible={eligible} grand={grand} fixedCEs={s.cells[fixedSlot]?.ces}
      profile={profile} save={v => update({ borrowProfiles: { ...s.borrowProfiles, [scope]: v } })} />
    <p class="small muted">按固定首发计算。新版引擎带入真实后排，不允许换人或补位。羁绊按不使用茶壶显示。每套结果可展开查看采用的助战配置。</p>
    <div class="row gap wrap">
      <label><input type="checkbox" checked={!!s.checkSupports} onChange={e => update({ checkSupports: e.currentTarget.checked })} /> 搜索后复核替代助战</label>
      {s.checkSupports && <label>每套最多另试 <input type="number" min="1" value={s.supportChecks ?? 5} onInput={e => update({ supportChecks: e.currentTarget.value })} /> 骑</label>}
      <span class="small muted">只复核当前配置的榜首，沿用原队伍与操作。额外耗时不计入搜索上限。</span>
    </div>
    <div class="row gap wrap">
      <b>本关额外战斗加成</b>
      <button disabled={!quest} onClick={()=>setBonusPicker(true)}>搜索并添加从者</button>
    </div>
    <p class="small muted">保留本地数据中的自动活动、场地和礼装效果。开始计算后可在结果里查看已探测的活动技能。这里只填额外加成，避免重复计算。按关卡保存，同一从者的己方和助战共用。各项可留空，填百分数，最多一位小数。</p>
    <p class="small muted">全色卡和对应单色加成相加。宝具特攻倍率填写额外百分点，例如基础 100% 时填 50，按 150% 计算。己方和助战均按满职阶技能盘计算，冠位战中生效的冠位还按满冠位技能盘和最大冠位统计计算。</p>
    {Object.keys(s.battleEventBonus?.[quest?.id]??{}).length>0 && <p class="warn">本关保留了旧版手动活动设置。新版已恢复自动活动效果，旧值不会叠加。请核对后仅填写额外部分。</p>}
    {Object.entries(bonusDraft).map(([id,values])=><div key={id} class="card">
      <div class="row gap"><b>{name(data,+id)}</b><button class="ghost" onClick={()=>setBonus(id,null)}>移除</button></div>
      <div class="row gap wrap">{Object.entries(EXTRA_LABELS).map(([key,label])=><label key={key}>
        {label} <input type="number" min="0" max="1000" step="0.1" placeholder="0" value={values[key]??''}
          onInput={e=>setBonus(id,{...values,[key]:e.currentTarget.validity.badInput?'无效':e.currentTarget.value})} />
        {key==='npSpecial'?' 个百分点':'%'}
      </label>)}</div>
    </div>)}
    <div class="row gap wrap">
      <label>整场发牌覆盖
        <select value={params.coverage} onChange={e=>setParam('coverage',+e.currentTarget.value)}>
          <option value={100}>100% · 全部合法路径</option>
          <option value={95}>至少 95%</option>
        </select>
      </label>
      <label>固定伤害乱数 <input type="number" min="0.900" max="1.100" step="0.001"
        value={params.random} onInput={e=>setParam('random',e.currentTarget.value)} /></label>
      <label>概率效果判定门槛（%） <input type="number" min="0" max="100" step="1" value={params.probability} onInput={e=>setParam('probability',e.currentTarget.value)}/></label>
      {['critAll','critFocus'].map((k,i)=><label>{i?'集星暴击':'全体暴击'}所需星数 <input type="number"
        min="0" max="50" step="1" value={params[k]} onInput={e=>setParam(k,e.currentTarget.value)} /></label>)}
    </div>
    <p class="small muted">概率门槛对双方固定，按引擎修正后的触发率判定。填 0 时使用最小正门槛 0.1%。</p>
    <p class="small muted">覆盖率按整场合法发牌及洗牌路径的概率计算。每次决策只看当时已知信息。伤害乱数在本次搜索中固定，常规范围为 0.900 到 1.099，1.100 仅供手动测试。覆盖率只描述所设模拟条件，不能保证实战胜率。</p>
    <p class="small muted">达到全体门槛时，所有可暴击的普通卡按暴击计算。低于集星门槛时均按不暴击计算。两者之间仅考虑本手有相对集星优势的牌，最多每十颗星一张，跨过名额的并列组全部略过。</p>
    <PointBuffSettings questId={quest?.id} saved={s.questPointBuffs} disabled={busy} onChange={questPointBuffs=>update({questPointBuffs})}/>
    {battleOptions?.random===1100 && <p class="warn">当前使用手动测试值 1.100，超出常规游戏范围。</p>}
    <div class="row gap wrap">
      <label>目标榜单 <select value={targetScope} onChange={e => update({ battleTargets: { ...s.battleTargets, [scope]: e.currentTarget.value } })}>
        {Object.entries(targets).map(([value, label]) => <option value={value}>{label}</option>)}
      </select></label>
      <label>目标培养档 <select value={targetTier} onChange={e => update({ battleTargetTier: e.currentTarget.value })}>
        {['all', ...TIERS].map(k => <option value={k}>{tierNames[k]}</option>)}
      </select></label>
      <label>实战前 <input type="number" min="1" step="1" value={s.battleTopN??s.topN} onChange={e=>update({battleTopN:e.currentTarget.value===''?null:+e.currentTarget.value})}/> 名</label>
      <button onClick={()=>update({battleTopN:null})}>跟随纯羁绊榜长度</button>
    </div>
    <details open={!!variants[phaseKey]||!!enemyHash}><summary>敌方版本 · {enemyHash||'默认'}</summary>
      <label>本次只计算一个版本 <input disabled={busy} list="enemy-versions" value={enemyHash??''} placeholder="留空按默认版本" onChange={e=>update({enemyChoices:{...s.enemyChoices,[phaseKey]:e.currentTarget.value.trim()}})}/></label>
      <datalist id="enemy-versions">{variants[phaseKey]?.hashes.map(h=><option value={h}/>)}</datalist>
      <p>可输入该阶段的 Atlas enemyHash。{variants[phaseKey]&&'本地目录列出 '+variants[phaseKey].hashes.length+' 个版本，默认 '+variants[phaseKey].current+'。'}覆盖率只针对所选敌人的发牌。首次选择缺少的版本可能需要联网。</p>
    </details>
    <div class="card">
      <button disabled={busy||reading||!quest} onClick={inspect}>{reading?'正在读取场地…':'读取本关场地进度条件'}</button>
      <span class="small">通常无需操作。缺数据时可能联网。涉及任务或商店进度的关卡会在开算时提示补填。</span>
      {fields[fieldKey]?.mechanics?.fieldAi&&<p>本版本有场地脚本。{fields[fieldKey].mechanics.fieldAiIds?.map((ids,i)=>ids.length?' 第 '+(i+1)+' 面 '+ids.join('、')+'。':'')} 进度已填也可能遇到无法判定的动态效果。此时仍保留未决上界。</p>}
      {groups?.length===0&&<p>本版本没有需要手填的场地进度条件。</p>}
      {groups?.map(g=><div key={g.id}><b>场地条件组 {g.id}</b>
        {Array.from(new Set(g.conditions?.map(c=>c.condGroup))).map((group,i)=><div class="small" key={group}>
          {i>0&&<strong>或</strong>}
          {g.conditions.filter(c=>c.condGroup===group).map(c=>releaseLabel(data,c)).join(' 且 ')}
        </div>)}
        <select disabled={busy} value={String(choices[g.id]??'')} onChange={e=>{
          const v=e.currentTarget.value,next={...choices};
          if(v==='')delete next[g.id];else next[g.id]=v==='true';
          saveChoices(next);
        }}><option value="">进度未知</option><option value="true">整组满足</option><option value="false">整组不满足</option></select>
      </div>)}
      {Object.keys(choices).length>0&&<p>本次假设 {Object.entries(choices).map(([k,v])=>k+(v?' 满足':' 不满足')).join('、')} <button disabled={busy} onClick={()=>saveChoices({})}>清除本关进度假设</button></p>}
    </div>
    <AppearanceOptions data={data} s={s} update={update} disabled={busy}/>
    <Equipment data={data} account={account} s={s} update={update} disabled={busy}/>
    <TrainingOptions data={data} value={s.training} onChange={training=>update({training})} disabled={busy}/>
    <label>榜单分组 <select disabled={busy} value={s.rankMode??'party'} onChange={e=>update({rankMode:e.currentTarget.value})}>
      <option value="party">按参战成员分组，区分前排助战身份</option>
      <option value="six">按完整六格编成、实际助战和装备排名</option>
      <option value="legacy">沿用旧版前排与助战礼装分组</option>
    </select></label>
    <div class="row gap wrap">
      <label><input type="checkbox" checked={!unlimited} onChange={e => update({ battleTimeCap: e.currentTarget.checked })} /> 设置时间上限</label>
      {unlimited ? <span>不限时</span> : <label>最多 <input type="number" min="0.01" step="any" value={minutes} onInput={e => update({ battleMinutes: e.currentTarget.value })} /> 分钟</label>}
    </div>
    <p class="small muted">可独立指定实战榜长度。按所选榜单和培养档判断何时结束。默认要求四个培养档各自证明前 {s.battleTopN??s.topN} 名，所有档位共用本次选择的己方候选池。也可只选一个培养档作为停止目标，其他档位仍会展示。限制编队请使用上面的锁定设置。
      程序会验证当前手牌模型。若只在模型内完成证明，程序会停止并注明适用范围。
      点数差为该名次上界减已验证分数。百分比用点数差除以本榜启动时的纯羁绊榜首上界，再乘 100。这个分母在搜索中固定。榜首或全部指定名次首次进入 10%、5%、1% 范围时会弹出提示，计算继续进行。可随时停止并保留当前结果。
      {unlimited ? '不限时可能运行很久。即使现有任务全部完成，也可能有无法证明的名次。' : '到时会返回已验证方案和剩余差距。'}
    </p>
    <div class="row gap wrap">
      {busy ? <button disabled={stopping} onClick={() => requestStop(controller.current)}>{stopping ? '正在停止' : '停止并保留结果'}（{seconds} 秒）</button> :
        <button class="primary" disabled={!!disabled} onClick={()=>calculate(false)}>按当前编队计算通关方案</button>}
      {!busy&&<label>本机断点编号 <input list="recent-checkpoints" value={s.checkpointId??''} onChange={e=>update({checkpointId:e.currentTarget.value.trim()})}/><datalist id="recent-checkpoints">{(s.checkpointHistory??[]).map(id=><option value={id}/>)}</datalist></label>}
      {!busy&&s.checkpointId&&<button disabled={!!disabled} onClick={()=>calculate(true)}>继续上次计算</button>}
      <button class="link" onClick={() => goTab('account')}>管理本机账号</button>
      <span class="small muted">本机加密保存已验证解和战斗分片。继续时须使用原账号、关卡、数据及配置，可调整本次时间。羁绊队列会重建，上界可能暂时放宽。开始新计算会切换续算记录。</span>
    </div>
    <p class="small muted">需要联网的情况：某个关卡第一次实战计算时，要从 Atlas Academy 下载这一关的敌人数据（有场地效果的关卡还有场地 AI），之后存在本机，没网也能算。没下载过又没网时，这一关会显示无法加载、按未验证处理。</p>
    <div role="status">{busy ? status : [status, disabled].filter(Boolean).join(' · ')}</div>
    {err && <p class="warn" role="alert">{err}</p>}
    {run && <>
      <p class="muted small">下方结果使用启动时的配置。更改条件后请重新计算。</p>
      <Boards onFavorite={onFavorite} data={data} run={run} busy={busy} stopping={stopping} stop={() => requestStop(controller.current)} />
    </>}
    {bonusPicker && <Modal title="选择需要额外加成的从者" wide onClose={()=>setBonusPicker(false)}>
      <ServantList servants={legal} isSelected={id=>Object.hasOwn(bonusDraft,id)}
        onPick={id=>{setBonus(id,bonusDraft[id]??{});setBonusPicker(false);}} />
    </Modal>}
    {picker && <Modal title="选择能借到的助战" wide onClose={() => setPicker(false)}>
      <div class="row gap wrap">
        <b>{ids.length ? '只借选中的 ' + ids.length + ' 骑' : '不限角色，可借全部合法助战'}</b>
        <button onClick={() => saveRoster({ ids: [] })}>不限角色</button>
        <button class="primary" onClick={() => setPicker(false)}>完成</button>
      </div>
      <ServantList servants={legal} isSelected={id => ids.includes(id)} onToggle={toggle} onPick={toggle} />
    </Modal>}
  </section>;
}

function download(result) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }));
  a.download = 'kitsuna-' + result.quest.id + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

// 同一榜单和培养档只占一行。关闭仅确认本次已看到的通知，后续进展仍会弹出。
function MilestoneNotice({ result, busy, stopping, stop }) {
  const [seen, setSeen] = useState(0);
  const events = result.milestones ?? [];
  if (events.length <= seen) return null;
  const groups = new Map();
  for (const m of events.slice(seen)) {
    const key = m.scope + '/' + m.tier + '/' + (m.model ?? 'general');
    const g = groups.get(key) ?? { first: new Set(), all: new Set() };
    g[m.kind].add(m.percent);
    g.latest = m;
    groups.set(key, g);
  }
  const labels = scopeNames(!!result.preferred?.ownGrand);
  const ranges = values => [...values].sort((a, b) => b - a).map(n => n + '%').join('、');
  return createPortal(<aside class="milestone-notice" aria-label="实战搜索进展">
    <div class="row gap wrap">
      <b>搜索进展 · {groups.size} 组新记录</b>
      <button onClick={() => setSeen(events.length)}>关闭提示</button>
    </div>
    <div class="milestone-list" role="status" aria-live="polite">
      {[...groups.entries()].reverse().map(([key, { latest: m, first, all }]) => <div key={key}>
        <b>{labels[m.scope] ?? m.scope} · {result.tiers[m.tier]?.name ?? m.tier} · {m.model === 'np' ? (result.stats.proof?.hands?'仅手牌模型':'仅宝具模型') : '一般上界'}</b>
        <div>{!!first.size && '榜首进入 ' + ranges(first)}
          {!!first.size && !!all.size && ' · '}
          {!!all.size && '前 ' + m.targetRank + ' 名全部进入 ' + ranges(all)}</div>
        <small>最近一次用时 {elapsed(m)}</small>
      </div>)}
    </div>
    <div class="row gap wrap">
      <span class="small muted">提示不会停止搜索。完整记录保留在各榜单。</span>
      {busy && <button disabled={stopping} onClick={stop}>{stopping ? '正在停止' : '停止并保留结果'}</button>}
    </div>
  </aside>, document.body);
}

function Boards({ onFavorite,data, run, busy, stopping, stop }) {
  const { result, locks, imported } = run;
  const p = result.preferred ?? {};
  const boards = [
    ['ownGrand', '己方冠位首发', p.ownGrand],
    ['supportBack', p.ownGrand ? '己方冠位首发 · 助战后排' : '助战后排', p.supportBack],
    ['supportFront', p.ownGrand ? '双冠首发' : '助战首发', p.supportFront],
    ['global', '全部允许编队', result],
  ].filter(([, , b]) => b);
  const targetTier = result.stats.targetTier ?? run.targetTier;
  const [tier, setTier] = useState(targetTier === 'all' ? 'current' : targetTier);
  const [focus, setFocus] = useState(null);
  // 全局排名保持不变。优先显示己方冠位首发；同分时直接展示可以把助战留在后排的方案。
  const own = p.ownGrand?.tiers[tier]?.results[0];
  const best = own ?? result.tiers[tier]?.results[0];
  const back = p.supportBack?.tiers[tier]?.results[0];
  const preferred = best && back?.bond === best.bond && back.totalBond === best.totalBond
    ? 'supportBack' : own ? 'ownGrand' : 'global';
  const stats = result.stats;
  const proof = stats.proof;
  const model = proof?.hands ? '手牌模型' : '宝具模型';
  const params = result.battleOptions ?? result.quest.battleOptions;
  const hasNp = currentTier => currentTier.rankBounds.some(b => b.npUpper != null || b.npGap != null);
  const scope = stats.targetScope ?? 'all';
  const rank = stats.targetRank ?? run.settings.topN;
  const goal = scopeNames(!!p.ownGrand)[scope] ?? scope;
  const chosen = boards.find(([k]) => k === (focus ?? scope)) ?? boards.find(([k]) => k === preferred);
  const current = chosen[2].tiers[tier];
  // 助战首发榜首减助战后排榜首的羁绊差（按当前培养档；只有分站位搜索时才有）
  const diff = result.frontMinusBack?.[tier];
  const reason = run.interrupted && stats.stopReason === 'running' ? '已中断，仅显示最后收到的进度' : stopNames[stats.stopReason];
  const missing = Math.max(0, rank - current.results.length);
  const events = result.milestones ?? [];
  const localEvents = events.filter(m => m.scope === chosen[0] && m.tier === tier);
  const target = result.objective?.mode === 'target';
  const firstBound = current.rankBounds[0];
  const stamp = (n, kind, np = false) => elapsed(localEvents.find(m =>
    m.percent === n && m.kind === kind && (np || m.model !== 'np')));
  return <div class="battle-output">
    <MilestoneNotice result={result} busy={busy} stopping={stopping} stop={stop} />
    <div class="row gap wrap">
      <b>{result.quest.name} · 阶段 {result.quest.phase}</b>
      <span class="muted small">已搜索 {Math.round(result.stats.ms / 1000)} 秒 · {result.stats.fronts} 种前排</span>
      <button onClick={() => download(result)}>保存榜单 JSON</button>
    </div>
    <div class="banner">
      <b>{target ? name(data, result.objective.targetId) + '个人羁绊' : '全队羁绊'} · 全部允许编队的纯羁绊最高值 {number(result.initialUpper)}</b>
      {params && <div>整场发牌覆盖要求 {params.coverage}% · 伤害乱数 {(params.random/1000).toFixed(3)}
        {params.random===1100 && '（手动测试）'} · 概率门槛 {params.probability??100}% · 全体 / 集星暴击门槛 {params.critAll} / {params.critFocus} 星</div>}
      {params?.fullBoards && <div>职阶盘全开。冠位战中生效的冠位按满冠位盘、最大统计计算。</div>}
      {pointEvent(result.quest.id)&&<div>活动点数 · {describePoints(result.quest.id,params?.pointBuffs)}</div>}
      {params && !params.manualEvent && <>
        <div>额外战斗加成 · {Object.entries(params.extraBuffs??{}).map(([id,v])=>name(data,+id)+' '+describeExtra(v)).join('；') || '未填写'}</div>
        <EventSkills data={data} rows={result.eventSkills??[]} />
      </>}
      {params?.manualEvent && <div>本关手动活动攻击加成 · {Object.entries(params.eventBonus).map(([id,n])=>name(data,+id)+' +'+n+'%').join('、') || '全部 0%'}。场地及礼装另计。</div>}
      <div>{chosen[1]} · {current.name} · 纯羁绊最高 {number(chosen[2].initialUpper)} · 已验证最高 {number(current.results[0]?.bond)}</div>
      <div>一般上界 {number(firstBound?.upper ?? current.remainingUpper)} · 差距 {number(firstBound?.gap)} 点（{percent(firstBound?.gapPercent)}）</div>
      {proof?.enabled && <div>{model}上界 {number(firstBound?.npUpper ?? current.npRemainingUpper)} · 差距 {number(firstBound?.npGap)} 点（{percent(firstBound?.npGapPercent)}）</div>}
      {target && <div class="small">上界与进度按本人羁绊计算。本人差距为零后仍比较全队总和，两个目标均确定才标记已证最优。</div>}
    </div>
    <p><b>{reason}</b> · {run.unlimited ? '不限时' : '上限 ' + run.minutes + ' 分钟'} · {goal} · {tierNames[targetTier]}前 {rank} 名
      {' · '}{stats.stopReason === 'npProven' ? '已完成所选模型的名次证明' : stats.goalProven ? '当前范围内目标分数已证最优' : '目标尚未全部证明'}</p>
    <p class="small muted">己方按本次账号和筛选取材。当前配置不追加培养，其他档可沿用低档方案。助战按本次可借名单和助战设定计算。</p>
    {proof?.enabled ? <div class="banner">
      <b>{model}验证</b> · {proof.active ? '已进入逐项验证阶段' : '尚未进入逐项验证阶段'}
      {proof.boundChecks != null && <div>数学约束检查 {number(proof.boundChecks)} 次 · 排除 {number(proof.boundRejected)} 次 · 未能判断 {number(proof.boundUnknown)} 次</div>}
      {proof.layouts != null && <div>额外布局 {number(proof.layouts)} 个</div>}
      {stats.waveSearch?.attempts>0 && <div>逐面快搜 {stats.waveSearch.attempts} 次 · 最远通过 {stats.waveSearch.cleared} 面 · 找到 {stats.waveSearch.hints} 条操作建议 · 整场手牌复核通过 {stats.waveSearch.certified} 次</div>}
      {stats.waveSearch?.checkSlices>0 && <div>操作复核累计 {stats.waveSearch.checkSlices} 段 · {stats.waveSearch.checkNodes} 个节点 · 尚未完成 {stats.waveSearch.checking} 条</div>}
      {proof.hands && !proof.priority && proof.waitMs!=null && <div>快搜与完整证明并行。目标名次已 {Math.floor(proof.idleMs/1000)} 秒未提高。按当前差距，连续 {proof.waitMs/1000} 秒未提高后优先证明。</div>}
      {proof.priority && <div>已{proof.priorityMs!=null?'在第 '+(proof.priorityMs/1000).toFixed(1)+' 秒':''}进入证明优先阶段。已找到的操作仍会分时复核，空闲进程可继续快搜。</div>}
      {!proof.priority && proof.exactShare != null && <div>当前计划用于精确搜索的比例 {percent(100 * proof.exactShare)}</div>}
      <div>已启动 {number(proof.slices)} 段搜索 · {number(proof.nodes)} 个操作节点 · 已穷尽 {number(proof.exhausted)} 个固定配置 · 异常未决 {number(proof.unknown)} 个 · 已完成 {number(proof.closed)} 个前排与培养档组合的检查</div>
      <div class="small">按本次合法首发顺序、允许的礼装及手动锁定、所选培养范围和战斗判定验证。证明限于引擎支持的操作和技能版本，每面一回合，不覆盖换人或补位。未决项仍保留在相应上界中，可能在未证明最优时结束。</div>
    </div> : <p class="small muted">本次未启用战斗模型的进一步验证。</p>}
    <div class="small muted">启动账号 {run.profileName} · {run.account?.rosterMode==="all"?"全图鉴":"持有池"} · 本关己方候选 {stats.pool} 骑 · 可借 {stats.supports} 骑</div>
    <div class="small muted">启动时可借 {locks.supportIds?.map(id => name(data, id)).join('、') ?? '全部合法助战'}
      {locks.supportRow && ' · 助战固定' + (locks.supportRow === 'front' ? '前排' : '后排')}
      {imported && ' · 账号导入时间 ' + new Date(imported).toLocaleString('zh-CN')}</div>
    {locks.supportCEs?.map((ids, i) => ids && <div class="small">助战{i ? '报酬位' : '普通位'}候选 {ids.map(id => ceLabel(data, id)).join('、')}</div>)}
    {run.settings.cells.some(Boolean) && <div class="small">本次锁定 {run.settings.cells.map((c, i) => {
      if (!c) return null;
      const ces = (c.ces ?? []).filter(v => v !== 'auto').map(v => ceLabel(data, v));
      return slot(i) + ' ' + (c.kind === 'support' ? '助战' : name(data, c.id)) + (ces.length ? '（' + ces.join(' / ') + '）' : '');
    }).filter(Boolean).join('、')}</div>}
    <div class="row gap wrap">{Object.entries(result.tiers).map(([k, t]) =>
      <button class={'tab' + (k === tier ? ' on' : '')} onClick={() => setTier(k)}>{t.name}</button>)}</div>
    {params?.fieldReleases&&<p>启动时场地条件 {Object.entries(params.fieldReleases).map(([k,v])=>k+(v?' 满足':' 不满足')).join('、')}</p>}
    <div class="small">敌方版本 {result.quest.enemyHash??'默认'} · {result.quest.actualAppearance?"未锁定者只用实际再临外观":"按允许的外观搜索"} · JP · 数据 {result.source?.version??data.generatedAt} · {result.trainingExpanded?'已展开档内培养':'仅常规培养预设'}</div>
    {result.checkpoint&&<div class="small">本机断点 {result.checkpoint.id} · 恢复 {result.checkpoint.restored} 条见证 · 复用 {result.checkpoint.reused} 次 · 继续 {result.checkpoint.continued} 个战斗输入</div>}
    {stats.requestTiming&&<>
      <div class="small">本次已用 {(stats.ms/1000).toFixed(1)} 秒 · {stats.budgetMs==null?'不限时':'剩余预算 '+(Math.max(0,stats.budgetMs-stats.ms)/1000).toFixed(1)+' 秒'} · {stats.firstPassMs==null?'暂无通过方案':(result.checkpoint?.restored?'恢复首条已保存方案 ':'首条可用方案 ')+(stats.firstPassMs/1000).toFixed(2)+' 秒'}</div>
      <details><summary>战斗请求分项耗时 · 累计 {(stats.requestTiming.totalMs/1000).toFixed(2)} 秒</summary>
        <p class="small">{stats.requestTiming.basis==='worker'?'按本次实际发给战斗进程的请求计时，含通信，不含排队、断点复用和羁绊计算。':'按本次请求响应时间计时，含等待。'}并行请求分别累计，所以总和可超过实际用时。一次请求可只处理一个分片，续算出结论后将先前分片一并归类。请求数不能当作队伍数，快搜耗时也不能预测证明还需多久。</p>
        <table><thead><tr><th>本次请求结果</th><th>次数</th><th>累计秒</th></tr></thead><tbody>
          {Object.entries({probe:'能力探测',bound:'数学约束快速排除',exhausted:'穷尽后排除',pass:'完整复核通过',hint:'找到打法提示',miss:'快搜未找到，仍未决',pending:'已算分片，尚无结论',unknown:'未决或超时',error:'请求出错',active:'进行中或停止时尚未返回'}).map(([k,label])=>{
            const row=stats.requestTiming.byOutcome[k];
            return row&&<tr key={k}><td>{label}</td><td>{number(row.count)}</td><td>{(row.ms/1000).toFixed(3)}</td></tr>;
          })}
        </tbody></table>
      </details>
    </>}
    {result.rearCatalog&&<details><summary>后排影响与本关机制</summary>
      <p>按实际六格结算。清单表示可能涉及的效果，是否改变通关要看具体操作。</p>
      <pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify({questMechanics:result.rearCatalog.questMechanics,examples:result.rearCatalog.examples,reasons:result.rearCatalog.reasons},null,2)}</pre>
    </details>}
    {!!proof?.blockers?.length && <details open={stats.stopReason==='blocked'} class="warn">
      <summary>有 {proof.unknown} 个输入无法判定。相关上界仍保留，下面列出前 {proof.blockers.length} 个。</summary>
      {proof.blockers.map(b=><div>{b.tier} · 羁绊 {number(b.score)} · {b.team.map(id=>name(data,id)).join('、')} · {b.reason}</div>)}
    </details>}
    {!!result.stats.error && <p class="warn">有 {result.stats.error} 次引擎错误，相关分支仍未决。{result.stats.engineErrors?.join('。')}</p>}
    <table><thead><tr><th>查看方案</th><th>纯羁绊最高</th><th>已验证最高</th><th>{proof?.enabled?model:""}上界</th><th>榜首差距</th><th>一般上界已证</th>{proof?.enabled && <th>{model}已证</th>}</tr></thead>
      <tbody>{boards.map(([k, title, board]) => {
        const t = board.tiers[tier], bound = t.rankBounds[0];
        return <tr class={chosen[0] === k ? 'selected' : ''}>
          <td><button class="link" onClick={() => setFocus(k)}>{title}</button></td>
          <td>{number(board.initialUpper)}</td><td>{number(t.results[0]?.bond)}</td><td>{number(proof?.enabled ? (bound?.npUpper ?? t.npRemainingUpper) : (bound?.upper ?? t.remainingUpper))}</td>
          <td>{bound ? proof?.enabled && bound.npUpper!=null
            ? number(bound.npGap)+' 点 · '+percent(bound.npGapPercent)+(bound.npProven?' · 模型内已证':' · 尚未证明')
            : number(bound.gap)+' 点 · '+percent(bound.gapPercent)+' · '+gapStatus(bound)
            : proof?.enabled && board.initialUpper!=null && t.npRemainingUpper===null?'模型内无解':'等待首套通关方案'}</td>
          <td>{t.rankBounds.filter(x => x.proven).length} / {rank}</td>
          {proof?.enabled && <td>{t.rankBounds.filter(x=>x.npProven).length} / {rank}</td>}
        </tr>;
      })}</tbody>
    </table>
    <p class="small muted">上界和证明只适用于本次锁定条件及当前模型。横线表示没有对应数值。未找到通关方案仍可能有解。</p>
    {diff?.lower != null && diff?.upper != null && <p>{p.ownGrand ? '固定己方冠位首发时，' : ''}助战前排减后排的最高羁绊差在 {number(diff.lower)} 到 {number(diff.upper)} 之间。</p>}
    <h3>{chosen[1]} · {current.name}</h3>
    <p>本榜固定分母为首次计算的纯羁绊榜首上界 <b>{number(chosen[2].initialUpper)}</b>。下表记录从搜索启动到首次进入各范围的用时。</p>
    <table>
      <thead><tr><th>差距范围</th><th>榜首</th><th>前 {rank} 名全部</th>
        {proof?.enabled && <th>{model} · 榜首</th>}{proof?.enabled && <th>{model} · 前 {rank} 名全部</th>}</tr></thead>
      <tbody>{thresholds.map(n => <tr><td>≤ {n}%</td><td>{stamp(n, 'first')}</td><td>{stamp(n, 'all')}</td>
        {proof?.enabled && <td>{stamp(n, 'first', true)}</td>}{proof?.enabled && <td>{stamp(n, 'all', true)}</td>}
      </tr>)}</tbody>
    </table>
    <p>已找到 {current.results.length} / {rank} 名。一般上界已证 {current.rankBounds.filter(x=>x.proven).length} 名。
      {proof?.enabled && model+'内已证 '+current.rankBounds.filter(x=>x.npProven).length+' 名。'}同分阵容可能未列全。</p>
    {!!current.results.length && <table>
      <thead><tr><th>名次</th><th>{target ? '本人 / 全队' : '已验证羁绊'}</th><th>该名次上界</th><th>点数差</th><th>百分比</th><th>状态</th>
        {hasNp(current) && <th>{model}上界 / 差距</th>}</tr></thead>
      <tbody>{current.results.map((e, i) => {
        const b = current.rankBounds[i];
        return <tr><td>{i + 1}</td><td>{number(e.bond)}{target && ' / ' + number(e.totalBond)}</td><td>{number(b?.upper)}</td><td>{number(b?.gap)}</td><td>{percent(b?.gapPercent)}</td><td>{gapStatus(b)}{target && b?.totalUpper != null && ' · 全队上界 ' + number(b.totalUpper)}</td>
          {hasNp(current) && <td>{number(b?.npUpper)} / {number(b?.npGap)}{' · ' + percent(b?.npGapPercent)}{b?.npProven ? ' · 模型内已证' : b?.npGap === 0 && ' · 同分排序待定'}{target && b?.npTotalUpper != null && ' · 全队上界 ' + number(b.npTotalUpper)}</td>}</tr>;
      })}</tbody>
    </table>}
    {result.substituteError && <p class="warn">替代助战复核未完成。{result.substituteError}</p>}
    {tier === 'current' && result.substitutes?.filter(x => x.scope === chosen[0]).map(x =>
      <div class="banner">
        <b>榜首已验证助战</b> {x.confirmed.map(id => name(data, id)).join('、') || '暂无'}
        <div class="small">除原助战外尝试了 {x.attempted} 骑。未列出者仍可能用其他打法通关。{x.note}</div>
      </div>)}
    {missing>0 && proof?.enabled && current.npRemainingUpper===null && chosen[2].initialUpper!=null &&
      <p>本榜在{model}内没有更多候选，已验证 {current.results.length} 个名次。</p>}
    {chosen[2].initialUpper==null && <p>尚无纯羁绊上限。若初始化已完成，此站位没有合法编成。</p>}
    {!current.results.length && current.npRemainingUpper!==null && <p>尚无已验证通关方案，缺少可行下界，暂不能计算差距。全局快搜已返回 {stats.completedVerifies} 次，其中 {stats.timeout} 次超时、{stats.notFound} 次未找到。数学检查未能排除时会继续验证。</p>}
    {chosen[2].tiers[tier].results.map((e, i) => <Plan run={run} busy={busy} onFavorite={onFavorite} key={chosen[0] + tier + e.key} data={data} e={e} index={i} params={params} />)}
  </div>;
}

function EventSkills({data,rows}) {
  const [text,setText]=useState('');
  const active=rows.filter(r=>r.skills?.length);
  const term=text.trim().toLowerCase();
  const found=active.filter(r=>[r.svtId,r.name,name(data,r.svtId),...r.skills.map(s=>s.name)].join(' ').toLowerCase().includes(term));
  return <details>
    <summary>自动活动效果 · 已探测记录中 {active.length} 骑列有技能</summary>
    <p class="small muted">仅列出本次引擎已从本地数据探测到的活动技能。列表随进度更新，未列出不代表没有效果。是否生效及数值依具体技能条件判定。</p>
    {!!active.length && <label>筛选 <input type="search" placeholder="从者、编号或技能" value={text} onInput={e=>setText(e.currentTarget.value)} /></label>}
    <div style={{maxHeight:'22rem',overflowY:'auto'}}>
      {found.map(r=><div key={r.svtId} class="card">
        <b>{name(data,r.svtId)} · {r.name}（{r.svtId}）</b>
        {r.skills.map(sk=><div>{sk.name || '活动技能'}（{sk.id}）<div class="small" style={{whiteSpace:'pre-wrap'}}>{sk.detail || '本地数据没有说明文本'}</div></div>)}
      </div>)}
      {!!active.length && !found.length && <p>没有匹配记录。</p>}
    </div>
  </details>;
}

function Plan({data,e:best,index,params,run,busy,onFavorite}){
  const [pick,setPick]=useState(0);
  const choices=[best,...(best.alternatives??[])];
  const e=choices[pick]??best;
  const {alternatives,...entry}=e;
  const support = e.support || e.layout.find(c => c?.kind === 'support')?.id;
  return <details open={index === 0}>
    <summary>第 {index + 1} 名 · 羁绊 {number(best.bond)}{best.totalBond != null && '（全队 ' + number(best.totalBond) + '）'} · {e.supFront ? '借 ' + name(data, support) + ' 首发' : e.supportRole==='verifiedRear'?'助战后排 · '+name(data,support):'助战后排，需匹配礼装'}</summary>
    {choices.length>1&&<label>已验证配置 <select value={pick} onChange={x=>{setPick(+x.currentTarget.value)}}>
      {choices.map((v,j)=><option value={j}>{j?'替代 '+j:'组内最佳'} · {v.bond} · {v.mysticCode?.name??'无礼装'}</option>)}
    </select></label>}
    {onFavorite&&<button onClick={()=>onFavorite({entry,quest:run.result.quest,locks:run.locks,version:data.generatedAt})}>收藏这套阵容和策略</button>}
    <ScoreDetails entry={entry}/>
    <ol class="battle-team">{e.layout.map((c, i) => <li class={c?.kind === 'support' ? 'borrow' : ''}>
      <b>{i + 1} 号 · {c?.kind === 'own' ? name(data, c.id) : c?.kind === 'support' ? '助战' + (support ? ' ' + name(data, support) : '') : '空位'}</b>
      {params && i<3 && c && <div class="small">{params.manualEvent
        ? '旧版手动活动加成 +'+(params.eventBonus?.[c.kind==='support'?support:c.id]??0)+'%'
        : '额外加成 · '+(describeExtra(params.extraBuffs?.[c.kind==='support'?support:c.id]) || '无')}</div>}
      <div class="small">{c?.ces?.filter((id, k) => k === 0 || id != null).map(id => ceLabel(data, id)).join(' / ')}</div>
    </li>)}</ol>
    <AppliedBuild build={e.supportBuild} data={data} />
    <div>魔术礼装 {e.mysticCode?.name ?? '无'} {e.mysticCode && 'Lv.' + e.mysticCode.level}
      {e.ownBondCeNp50 && ' · 己方冠位开局 NP 50%'}{e.supportBondCeNp50 && ' · 助战冠位开局 NP 50%'}</div>
    <p>所选配置属于 {tierNames[e.lowestTier]}{e.lowestTier==='current'?'，无需新增培养。':run.result.trainingExpanded?'，还可单独检查最低投入。':'，常规预设已通过。'}{e.lowestTier!=='current'&&'素材和资格未核对，最低档及档内最低投入请查看精细降配。'}</p>
    {e.training.map(t => <div>培养 {name(data, t.svtId)} · {t.changes.join('，')}</div>)}
    <Trace trace={e.verification.trace}/>
    {!busy&&run.account&&<TrainingRefine runLocal={runLocal} onFavorite={onFavorite} key={pick} data={data} account={run.account} entry={entry} quest={run.result.quest} training={run.settings.training} locks={run.locks}/>}
    {e.verification.kind==='byHand' ? <ReplayHands key={pick} {...{data,entry,runLocal,busy}} account={run.account} quest={run.result.quest} locks={run.locks}/> : (e.verification.plan ?? []).map(w => <p>第 {w.wave} 面 · {w.skills.map(skillLabel).join('，') || '不开技能'}。
      {w.enemyTarget != null && '放宝具前选敌方 ' + (w.enemyTarget + 1) + ' 号。'}
      宝具顺序 {w.nps.map(i => i + 1).join(' → ')} 号。</p>)}
  </details>;
}

