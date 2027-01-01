import {ClearRoutes} from './clear-routes.jsx';
import {BondTag} from './bond-filter.jsx';
import { useLinked } from '../planner/useLinked.js';
import { LinkedBoard, LinkedControls, LinkedTabs } from '../planner/LinkedBoard.jsx';
import {SearchHistory} from './search-history.jsx';
import {useBondRanks,RankChip,RankNote} from './bond-ranks.jsx';
import { ManualEditor } from './manual-battle.jsx';
import { ReferenceEditor } from './reference-view.jsx';
import { applyToSnapshot, frontOnly, sendLiveReference, setSearchPause } from './live-reference.js';
import { PointBuffSettings } from './point-buffs.jsx';
import { EventBondLine } from './event-bond.jsx';
import { describePoints,pointEvent } from '../solver/pointBuffs.js';
import { eventChoicesFor } from '../core/input.js';
import { bondWindow } from '../core/campaign-bond.js';
import { DEFAULT_BATTLE_OPTIONS, EXTRA_LABELS, describeExtra, normalizeBattleOptions, parseRandom } from '../solver/battleOptions.js';
import {phaseOf} from '../core/quest.js';
import variants from './enemy-variants.json';
import notices from './phase-notices.json';
import { skillLabel, unpackUpdates } from './hand-strategy.js';
import { ReplayHands } from './battle-details.jsx';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Fragment } from 'preact';
import { placeArchive } from './archive-place.js';
import { createPortal } from 'preact/compat';
import { TIER_NAMES, TIERS } from '../solver/tiers.js';
import { AutoRefineOptions,TrainingOptions,TrainingRefine,CeFloors,refineChip } from './training.jsx';
import { Field,Help } from './help.jsx';
import { pinned,canRefine,refineOf,refineRunning,startRefine,stopRefine,useRefine,recheckRunning,rechecksOf,clearRechecks,useRechecks,currentWin } from './refine-store.js';
import { onlyCodes } from '../solver/training.js';
import { batchRange } from '../account/bondRanks.js';
import { RearSwaps } from './rear-swaps.jsx';
import { SimplePlan } from './simple-plan.jsx';
import { PracticalRefine } from './practical-refine.jsx';
import { coverageLabel } from './hand-strategy.js';
import { AppearanceOptions,Equipment,Trace,ScoreDetails } from './battle-details.jsx';
import { DEFAULT_SETTINGS, svtAllowed, activeGrand } from '../core/input.js';
import { cellsCEProblems, ceStatsOf, ceStatsText } from '../solver/ceStats.js';
import { supportOf, supportRow, supportFields } from '../core/support.js';
import { supportCeLocks } from '../solver/supportConfig.js';
import { ceLabel, CEName, Face, MCName, mcName, Modal, questEvent, ServantList, svtName } from './common.jsx';
import { fieldTeam, NpIcon, SkillActions } from './icons.jsx';
import { AppliedBuild, BorrowSettings } from './borrow.jsx';
import { supportOptions } from './support-options.js';
import { LOCAL_SERVICE } from '../data.js';
import { QuestCandidates, RearRangeField, BenchExtraRows, CodesEditor, StopSpeed, PracticalResults, PracticalBackup, mergeRechecks, ReferenceLine } from './practical-options.jsx';
import { referenceProblems } from '../solver/referenceFront.js';
import { usesNewPractical, supportProfileFor, stopStatus, referenceBlock } from './multiwave-controls.js';
import { stopAndSpeed, supportIds, supportRange, withQuestCandidates, withRearRange, questWaves, waveKey, questParticipants, candidateBattleAccount } from '../solver/practicalSettings.js';
import { questCategory } from '../core/input.js';
import { TIER_NAMES as LAYER_NAMES, tierLists, normalizeRules } from '../solver/servantTiers.js';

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
// “目标榜单”能选的榜。助战首发、助战后排不再单独作为目标（用户 2026-12-09）：
// 限定前后排或固定某一格都由“助战位置”决定。两个分类榜照样显示结果。
const targetChoices = grand => {
  const { supportFront, supportBack, ...rest } = scopeNames(grand);
  return rest;
};
const percent = n => n == null ? '—' : n.toLocaleString('zh-CN', { maximumSignificantDigits: 6 }) + '%';
const thresholds = [10, 5, 1];
const elapsed = m => m ? (m.ms / 1000).toFixed(1) + ' 秒' : '尚未达到';
const gapStatus = b => b?.proven ? '已证最优' : b?.gap === 0 ? '本人已证，同分排序待定' : '尚未证明';
const tierNames = { ...TIER_NAMES, all: '全部' };
const stopNames = {
  memory:'内存压力过高，已停止并保留榜单',
  interrupted:'求解异常，保留最后收到的榜单',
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
  // 没收完的那一行分块存着，只在新到的这一块里找换行（大结果一行很长，每块都把整行重新扫一遍会越来越慢）
  let pending = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw Error('本机连接已中断，最近一次榜单仍可查看');
    const chunk = decoder.decode(value, { stream: true });
    if (!chunk.includes('\n')) { pending.push(chunk); continue; }
    const lines = chunk.split('\n');
    lines[0] = pending.join('') + lines[0];
    pending = [lines.pop()];
    for (const line of lines) {
      const msg = JSON.parse(line);
      if (msg.type === 'error') throw Error(msg.message);
      if (msg.result&&!input.routeReview) msg.result = unpack(msg);
      receive(msg);
      if (msg.type === 'done') return;
    }
  }
}

export function JointPanel({ data, s, update, quest, restr, goTab, account, consumeAll, onFavorite }) {
  const [picker, setPicker] = useState(false), [pickerLayer, setPickerLayer] = useState(-1);
  const [bonusPicker, setBonusPicker] = useState(false);
  const [manual,setManual]=useState(null);
  const ranks=useBondRanks();
  const [boardView,setBoardView]=useState('battle');
  const [run, setRun] = useState(null), [practicalRun, setPracticalRun] = useState(null);
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');
  const [start, setStart] = useState(null);
  const [seconds, setSeconds] = useState(0);
  const controller = useRef(null);
  const [stopping, setStopping] = useState(false);
  const [paused,setPaused]=useState(false), [pausing,setPausing]=useState(false);
  const [refState,setRefState]=useState({});
  const phaseKey=quest?quest.id+'/'+phaseOf(quest,s.questPhase)[0]:'';
  const enemyHash=s.enemyChoices?.[phaseKey]||null;
  const fieldKey=phaseKey+'/'+(enemyHash||'default');
  // 这关有几面（不知道是 null），定候选从者的默认用（用户 2026-12-11：单面本三层全选）
  const waves=quest?questWaves({s,quest,phase:phaseOf(quest,s.questPhase)[0],enemyHash,restr}):null;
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
  // 助战范围（用户 2026-12-10）：账号已有角色 / 全角色，再加减；或只用我选的（原来的名单）
  const range = supportRange(roster);
  const ids = range.ids;
  const saveRoster = patch => update({ borrowRosters: { ...s.borrowRosters, [rosterKey]: { ...roster, ...patch } } });
  const ownedSvt = id => !!account?.servants?.[id];
  const legal = data.servants.filter(x => !quest || svtAllowed(quest, x, restr));
  const friend = supportOf(s);
  const restricted = friend?.id != null || range.base !== 'all' || range.add.length > 0 || range.remove.length > 0;
  const allowed = new Set(friend?.id != null ? [friend.id] : supportIds({ ...roster, base: range.base }, legal, ownedSvt));
  const eligible = restricted ? legal.filter(x => allowed.has(x.id)) : legal;
  // 分层（账号里有的按规则，加上手动放进来的）：选助战名单时可以按层看、整层加入
  const layers = tierLists({ servants: legal, owned: ownedSvt, tdLvOf: id => account?.servants?.[id]?.tdLv, rules: normalizeRules(s.tierRules), manual: s.tierManual });
  const layerOf = new Map(layers.flatMap((l, i) => l.map(x => [x.id, i])));
  const addLayer = i => {
    const more = layers[i].map(x => x.id);
    if (range.base === 'custom') return saveRoster({ base: 'custom', ids: [...new Set([...ids, ...more])] });
    const remove = range.remove.filter(x => !more.includes(x));
    const add = [...new Set([...range.add, ...more.filter(x => !(range.base === 'all' || ownedSvt(x)))])];
    saveRoster({ base: range.base, add, remove });
  };
  // 名单里点一下：只用我选的就增删名单；从账号已有 / 全角色开始的，记成“加入”或“去掉”
  const toggle = id => {
    if (range.base === 'custom') return saveRoster({ base: 'custom', ids: ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id] });
    const inBase = range.base === 'all' || ownedSvt(id);
    const add = range.add.filter(x => x !== id), remove = range.remove.filter(x => x !== id);
    if (allowed.has(id)) { if (inBase) remove.push(id); } else if (!inBase) add.push(id);
    saveRoster({ base: range.base, add, remove });
  };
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
  // 普通多面本走新实战计算（不知道几面的也算，和本机服务一样）。新算法不读的旧控件在这种关卡上不显示（用户 2026-12-11）。
  // 不显示的设置也不生效：发给本机服务时按默认（目标榜单“全部适用”、发牌覆盖 100%、不复核替代助战、不限助战礼装名单），
  // 万一开算后发现是单面本、退回原来的搜索，也不会用到看不见的旧值。
  const practicalQuest = usesNewPractical(quest, waves);
  const targets = targetChoices(grand);
  // 以前存下的“助战首发”“助战后排”已不能选，按“全部适用榜单”算；要限定站位请用“助战位置”。
  const savedTarget = s.battleTargets?.[scope];
  const targetScope = !practicalQuest && savedTarget in targets ? savedTarget : 'all';
  // 只出一个榜：按上限培养（SPEC 第 10 节 2026-12-07）。每条结果标明是否需要培养。
  const targetTier = 'custom';
  // 替代助战只给旧搜索用；普通多面本上不显示，也不传
  const substitutes = s.checkSupports && !practicalQuest ? +(s.supportChecks ?? 5) : 0;
  const fixedSlot = s.cells.findIndex(c => c?.kind === 'support');
  const row = supportRow(s, roster.row);
  const busy = start != null;
  // 备选榜的手动核验状态在 refine-store.js；变了要重画羁绊榜
  useRechecks();
  useEffect(() => () => { controller.current?.connection.abort(); clearRechecks(); }, []);
  useEffect(() => {
    if (!busy||paused) return;
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(id);
  }, [start,paused]);
  if (!local) return null;

  let options, battleOptions, optionError;
  try {
    if (friend?.id != null && !eligible.length) throw Error('指定助战不能编入这个关卡，请重新选择');
    if (friend?.id == null && ids.some(id => !legal.some(x => x.id === id))) throw Error('可借名单含当前关卡不能编入的角色，请移除后重试');
    battleOptions = normalizeBattleOptions({
      fieldReleases:choices,pointBuffs:s.questPointBuffs?.[quest?.id],
      eventBondChoices:eventChoicesFor(data,quest,s),
      extraBuffs:Object.fromEntries(Object.entries(bonusDraft).map(([id,row])=>[id,
        Object.fromEntries(Object.entries(row).map(([key,v])=>[key,Number(v)]))])),
      probability:params.probability===""?NaN:+params.probability,random:parseRandom(params.random),coverage:practicalQuest?100:+params.coverage,
      critAll:params.critAll==='' ? NaN : +params.critAll,critFocus:params.critFocus==='' ? NaN : +params.critFocus,
    },quest?.id);
    // 多面本上助战礼装名单不显示，也不用（multiwave-controls.js 的 supportProfileFor）
    options = supportOptions(supportProfileFor(profile, practicalQuest), grand, eligible, friend?.ces);
  } catch (e) {
    optionError = e.message;
  }

  // 保持原连接打开，等后台发回停止时的榜单。启动回执到达前的停止请求先记下来。
  async function requestStop(job) {
    if (!job || job.sent) return;
    job.requested = true;
    setStopping(true);
    // 停止期间照样显示后台的最新状态，看得出在等什么（用户 2026-12-11）
    setStatus(stopStatus(job.lastStatus));
    if(job.preparing){linked.newBattle();return}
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

  // 暂停继续沿用原连接。计时以主搜索进程的回执为准，避免请求失败后误报已停。
  function syncPause(job, stop) {
    if(controller.current!==job||job.requested||job.paused===stop)return;
    const now=Date.now();
    if(stop){
      job.frozen=now;
      setSeconds(Math.floor((now-job.started)/1000));
    }else{
      job.started+=now-job.frozen;
      setStart(job.started);
    }
    job.paused=stop;
    setPaused(stop);
  }
  async function pauseOrResume(job) {
    if(!job?.live||job.requested||job.switching)return;
    const pause=!job.paused;
    job.switching=true;
    setPausing(true);setErr('');
    try{
      await setSearchPause(job.runToken,pause,job.connection.signal);
      if(job.live)syncPause(job,pause);
    }catch(e){
      if(controller.current===job&&!job.connection.signal.aborted)setErr(e.message);
    }finally{
      job.switching=false;
      if(controller.current===job)setPausing(false);
    }
  }
  async function applyReference(value) {
    const job=controller.current;
    if(!job?.live||job.live.fieldKey!==fieldKey||job.requested||job.applying)return;
    job.applying=true;
    setRefState({pending:true});
    try{
      const row=await sendLiveReference(job.runToken,value,job.connection.signal);
      if(job.connection.signal.aborted)return;
      job.applied={row,input:frontOnly(value)};
      setPracticalRun(p=>applyToSnapshot(p,job.runToken,job.applied));
      if(controller.current===job)setRefState({});
    }catch(e){
      if(controller.current===job&&!job.connection.signal.aborted)setRefState({error:e.message});
    }finally{job.applying=false;}
  }

  function battleContext(){
      // 助战格锁定的礼装按格子里填的突破和等级（SPEC 第 10 节 2026-12-11）；回放、换后排时据此重建助战配置
      const locks = { ...options, ...(restricted && { supportIds: [...allowed] }), ...(row && { supportRow: row }), ...supportCeLocks(supportFields(s), grand && s.grandSupport2 ? 2 : 1) };
      // 求解只用本次生效的设置。其他职阶和未启用的草稿不传给后台线程。
      // 候选从者按“这个关卡”的设置（SPEC 第 10 节 2026-12-10）；没设过时按面数定默认（2026-12-11）
      const sq = withQuestCandidates(s, { data, account, quest, questCategory, waves });
      const settings = Object.fromEntries(Object.keys(DEFAULT_SETTINGS).map(k => [k, sq[k]]));
      settings.bondAsOf = bondWindow(data, quest).from;
      settings.bondVersion = data.generatedAt;
      Object.assign(settings,{practicalCodes:s.practicalCodes,actualAppearance:!!s.actualAppearance,topN:s.battleTopN??s.topN,enemyHash,costumes:s.costumes??[],battleForms:s.battleForms??{},rankMode:'party',battleCEs:s.battleCEs??[],training:s.training??{}});
      
      const reference=s.referenceByQuest?.[fieldKey];
      if(reference?.enabled)settings.reference=reference;
      const src=battleAccount(account);
      const snapshot=grand||waves===1?candidateBattleAccount({data,account:src,s,quest}):src;
      // 新实战计算（普通多面本）要的设置：候选从者、分层、培养 / 计算基准、可借助战、御主礼装、打法方案、停止条件和速度
      // 羁绊计算（后排和礼装）用的设置：候选只放“后排（只拿羁绊）”的范围，前排参与作战的三人由组队决定（用户 2026-12-11）。
      // 开算时算一次，交给本机服务，也留给结果区的“后排可换成”“前排礼装攻击力”，保证都按同一个范围算
      const bondSettings = grand ? null : withRearRange(settings, { s, data, quest, restr, questCategory });
      const practical = grand ? null : { s: Object.fromEntries(['questCandidates','tierRules','tierManual','tierConfigs','training','benchOverrides',
        'borrowRosters','borrowProfiles','practicalCodes','practicalPlansOff','stopAfter','practicalEngines','bondThreads','keepFreeGB','battleTopN','topN'].map(k => [k, s[k]])), bondSettings,
        waves, waveKey: waveKey(quest.id, phaseOf(quest, s.questPhase)[0], enemyHash) };
      return {locks,settings,snapshot,bondSettings,practical};
  }
  function openManual(source=null,previous=null){
    if(previous){setManual({p:previous,source});return;}
    if(!account||!quest)return;
    if(practicalRun?.quest?.id===quest.id && practicalRun.quest.phase===phaseOf(quest,s.questPhase)[0] &&
       practicalRun.ctx?.request?.settings?.bondAsOf===bondWindow(data,quest).from &&
       practicalRun.ctx?.request?.settings?.bondVersion===data.generatedAt &&
       (practicalRun.quest.enemyHash??null)===(enemyHash??null)){
      setManual({p:practicalRun,source});return;
    }
    if(busy)return;
    const {locks,settings,snapshot,bondSettings,practical}=battleContext();
    const p={standalone:true,board:[],backup:[],boardSize:settings.topN,quest:{id:quest.id,name:quest.cn||quest.jp,
      phase:phaseOf(quest,s.questPhase)[0],enemyHash,battleOptions,activeGrandIds:[]},
      ctx:{account:snapshot,profileName:account.profileName,settings:s,searchSettings:bondSettings,restr,locks,
        runToken:crypto.randomUUID(),request:{settings,practical,battleOptions,restr}}};
    setPracticalRun(p);setManual({p,source});
  }
  async function calculate(resume=false) {
    const c = new AbortController();
    const job = { connection: c, runToken: crypto.randomUUID(), ready: false, requested: false, sent: false };
    controller.current = job;
    ranks.stop();
    setStopping(false);
    let received = false;
    setRun(null);
    setErr('');
    setStatus('正在读取已保存的账号…');
    setSeconds(0);
    job.started=Date.now();
    job.paused=false;
    setPaused(false);setPausing(false);setRefState({});
    setStart(job.started);
    try {
      const checkpointId=resume?s.checkpointId:crypto.randomUUID();
      if (job.requested) { setStatus('已停止，尚未启动求解'); return; }
      if (!account) throw Error('请先在账号页导入并保存日服账号，建议同时更新设置');
      const {locks,settings,snapshot,bondSettings,practical}=battleContext();
      linked.newBattle();
      const priority=practicalQuest&&linked.priority;
      setBoardView(priority?'linked':'battle');
      // 上一次新实战计算的结果换掉时，它的手动核验一起作废：还在做的断开
      clearRechecks(); setPracticalRun(null);
      if(priority){
        if(linked.unavailable)throw Error(linked.unavailable);
        job.preparing=true;
        setStatus('正在计算活动最低局数，确认后再启动战斗搜索');
        const session=linked.startPriority(settings,snapshot);
        const plan=await session.whenReady;
        job.preparing=false;
        if(job.requested||c.signal.aborted||plan.cancelled){setStatus('已停止，尚未启动战斗搜索');return}
        if(plan.error)throw Error(plan.error);
        if(!plan.floor){setStatus('活动目标已完成，无需继续周回');return}
        // 活动目标不能使用普通参考线，哪怕这次恰好能复用普通搜索。
        delete settings.reference;
        delete bondSettings.reference;
        // 只调整本轮快照，普通模式仍保留用户的个人目标。
        for(const cfg of [settings,bondSettings]){
          cfg.mode='team';cfg.targetId=null;
        }
        if(!plan.ordinary){
          practical.activityOnly=true;
          practical.activityCells=plan.cells;
          if (plan.supportLock) for (const cfg of [settings,bondSettings]) {
            const at = cfg.cells.findIndex(c => c?.kind === 'support');
            if (at < 0) cfg.supportLock = plan.supportLock;
            else cfg.cells = cfg.cells.map((c,i) => i === at ? plan.supportLock : c);
          }
          job.activity=session;
          job.activityStop=stopAndSpeed(s).stopAfter;
        }
      }
      if(practicalQuest)job.live={fieldKey,account:snapshot,legal,eligible,quest,restr,row,s,waves,priority};
      const input = { checkpointId,resume,compactStrategies:true, battleOptions, practical, runToken: job.runToken, account:snapshot, settings, locks, minutes: unlimited ? null : +minutes, unlimited, targetScope, targetTier, substitutes, restr, version: data.generatedAt };
      consumeAll?.();
      // 不等对照榜算完。活动优先只排活动累计羁绊，不与单局羁绊混排。
      if (!priority) ranks.start(job.runToken,{data,s,settings,quest,restr,account});
      await runLocal(input, c.signal, msg => {
        if (controller.current !== job || c.signal.aborted) return;
        if(msg.type==="fields")setFields(old=>({...old,[fieldKey]:{...old[fieldKey],groups:msg.groups,mechanics:msg.mechanics}}));
        // 开算后发现是单面本（本机服务已按单面本的默认重算候选）：记下来，页面的默认跟着换；这关没设过时，留给结果区的设置也换成一样的候选
        if(msg.type==='practicalPause'){
          syncPause(job,msg.paused);
          return;
        }
        if (msg.type === 'questWaves') {
          if(msg.waves===1){
            syncPause(job,false);
            job.live=null;
          }
          update(o => ({ questWaves: { ...o.questWaves, [msg.key]: msg.waves } }));
          if (!s.questCandidates?.[quest.id]) settings.candidates = withQuestCandidates(s, { data, account, quest, questCategory, waves: msg.waves }).candidates;
          if(msg.waves===1 && waves!==1)Object.assign(snapshot,candidateBattleAccount({data,account:battleAccount(account),s,quest}));
          return;
        }
        job.ready = true;
        if (job.requested && msg.type !== 'done') void requestStop(job);
        // 点了停止以后后台还会发状态（例如在等引擎做完手上的请求），照样显示，前面写“正在停止”（用户 2026-12-11）
        if (msg.type === 'status') { job.lastStatus = msg.message; setStatus(job.requested ? stopStatus(msg.message, true) : msg.message); }
        // 新实战计算：羁绊榜每一条用原来的结果区显示（PracticalBoard → Plan）；进度、备选榜、打法方案另外显示
        if (msg.result?.practical) {
          const {activityDraft,...progress}=msg.result.practical;
          if(activityDraft)job.activity?.draft(activityDraft);
          // request：开算时发给本机服务的原样输入，备选榜的“手动核验”按它重建同样的计算（SPEC 第 10 节 2026-12-11）；
          // runToken 区分这一次计算，核验状态按它存
          setPracticalRun(old => applyToSnapshot({ ...old, ...progress, ctx: { profileName: account.profileName, account: snapshot, settings: s, locks,
            imported: account.importedAt, searchSettings: bondSettings ?? settings, restr, unlimited, minutes: +minutes,
            request: { settings, practical, battleOptions, restr }, runToken: job.runToken } },job.runToken,job.applied));
          if (msg.type === 'done') setStatus(job.hitActivityLimit?'已达到活动通过队数，停止搜索并保留已提交的核验':c.signal.aborted || job.requested ? '已停止，保留当前榜单' : '本次计算已结束');
          return;
        }
        if (msg.result) {
          if(!received&&!resume)update({checkpointId,checkpointHistory:[...new Set([checkpointId,s.checkpointId,...(s.checkpointHistory??[])].filter(Boolean))]});
          received = true;
          setRun({ runToken:job.runToken,profileName:account.profileName,account:snapshot,result: msg.result, settings: { ...s, bondAsOf:settings.bondAsOf, bondVersion:settings.bondVersion }, locks, imported: account.importedAt, targetTier, unlimited, minutes: +minutes,
            searchSettings: settings, restr });
        }
        if (msg.type === 'done') setStatus(msg.result.substitutesCancelled ? '已停止替代助战复核，保留搜索结果' :
          msg.result.stats.stopReason==='interrupted' ? '求解异常，已保留最近榜单。'+msg.result.stats.failure+'。详情见数据目录 logs/solver.log' :
          msg.result.stats.stopReason==='memory' ? stopNames.memory :
          msg.result.stats.stopReason === 'cancelled' ? '已停止，当前榜单可保存' : '本次搜索已结束');
      });
    } catch (e) {
      setStatus(c.signal.aborted ? (received ? '已停止，保留最近一次收到的榜单' : '已停止，本次还没有收到榜单') : '');
      if (received) setRun(previous => previous && { ...previous, interrupted: true });
      if (!c.signal.aborted) setErr(e.message);
    } finally {
      controller.current = null;
      setStopping(false);setPaused(false);setPausing(false);setRefState({});
      setStart(null);
    }
  }

  // 编队里锁定的礼装要填好突破和等级才能开算（SPEC 第 10 节 2026-12-11）
  const ceProblem = cellsCEProblems(data, supportFields(s), { grandQuest: grand, grandId: grand ? activeGrand(s, quest) : null,
    supportSlots: grand && s.grandSupport2 ? 2 : 1, npcSupport: !!restr?.npcSupport })[0] ?? '';
  // 参考打法（普通多面本只填前排三人和礼装，用户 2026-12-11）：启用了、又有问题（例如人没填齐、礼装没填突破和等级）时不能开算。
  // 冠位战和单面本照旧用原来的编辑器，不在这里查
  // 查的范围和开算时一样：助战位置（只有明确固定才锁格）、可借助战、这关参与的从者（账号里没有、填了配置的也算）
  const reference = s.referenceByQuest?.[fieldKey];
  const current=controller.current;
  const canPause=busy&&!!current?.live;
  const editing=canPause&&current.live.fieldKey===fieldKey&&practicalQuest;
  const cfg=editing?current.live:{account,quest,restr,s,row,waves,eligible,legal};
  const referenceProblem = referenceBlock({ multiWave: practicalQuest, reference,
    check: r => referenceProblems(data, r, { account:cfg.account, quest:cfg.quest, restr:cfg.restr, cells:cfg.s.cells, supportLock:cfg.s.supportLock, supports:cfg.eligible,
      scope: cfg.row === 'front' ? 'front' : cfg.row === 'back' ? 'back' : 'global',
      participants: questParticipants({ data, account:cfg.account, s:cfg.s, quest:cfg.quest, waves:cfg.waves }) }) });
  const baseDisabled = (reading?'正在读取场地条件':'') || (!account?'请先在账号页选择日服资料或明确启用全图鉴':'') || optionError || (!quest ? '请先选择关卡' : ceProblem ? ceProblem :
    restr?.npcSupport ? '本关限定 NPC 助战，当前实战搜索无法构造该 NPC。可继续计算纯羁绊。' :
    restr?.notes?.length ? '本关含未支持的编成条件。'+restr.notes.join('、') :
    grand && !s.grandSupport2 ? '冠位战实战计算目前只支持双礼装冠位助战' :
    !practicalQuest && s.checkSupports && (!Number.isSafeInteger(substitutes) || substitutes <= 0) ? '请输入正整数复核数量' :
    (!Number.isSafeInteger(s.battleTopN??s.topN)||(s.battleTopN??s.topN)<1)?'请输入正整数名次数量' :
    !(targetScope in targets) ? '请重新选择目标榜单' :
    !unlimited && !(+minutes > 0) ? '请输入正数分钟' : !quest.kind && !restr ? '需要先读取关卡编成限制' : '');
  const extraCount = Object.keys(bonusDraft).length;
  const pointCount = Object.keys(s.questPointBuffs?.[quest?.id] ?? {}).length;
  // 备选榜手动核验通过的结果并进羁绊榜（用户 2026-12-11：羁绊够高就进榜，挤出去的进备选榜；不够高的留在备选榜显示结果卡）
  const recheckRun = practicalRun?.ctx?.runToken;
  const passed = recheckRun ? rechecksOf(recheckRun).filter(([, st]) => st.result?.ok && st.result.entry)
    .map(([key, st]) => ({ key, entry: st.result.entry, score: st.result.score ?? null })) : [];
  const shown = practicalRun?.board ? mergeRechecks(practicalRun, passed) : null;
  const standaloneReady=!!(practicalRun?.standalone&&shown?.board.length);
  useEffect(()=>{
    if (!standaloneReady) return;
    const {ctx}=practicalRun, settings=ctx.request.settings;
    if (settings.bondVersion!==data.generatedAt) return;
    const q=data.quests.find(q=>q.id===settings.questId);
    if (q) ranks.start(recheckRun,{data,s:ctx.settings,settings,quest:q,restr:ctx.restr,account:ctx.account});
  },[standaloneReady,recheckRun]);
  const linked = useLinked({ board: shown?.board, practicalRun, busy, paused, account, quest, s, data, update, settings:s,
    restr, runToken: recheckRun });
  const showLink = practicalQuest && (linked.available || ['90+', '90++'].includes(quest?.lv));
  const activity = linked.state;
  const priority=practicalQuest&&linked.priority;
  const targetProblem=s.mode==='target'&&!s.targetId?'请先选择目标从者':'';
  const disabled=baseDisabled||(priority?linked.unavailable:targetProblem||referenceProblem);
  useEffect(()=>{
    if(current?.activityStop&&activity.teams>=current.activityStop&&!current.requested){
      current.hitActivityLimit=true;
      void requestStop(current);
    }
  },[current,activity.teams]);
  const combined = showLink && linked.available && (linked.enabled || activity.status !== 'idle');
  const panel = combined ? activity.priority?'linked':boardView : 'battle';
  function editActivity() {
    const id = linked.event.id;
    update(old => ({ planner: { ...old.planner, id } }));
    goTab('farm', { id, questName: quest.cn || quest.jp });
  }
  function pauseBoth() {
    if (!paused) void pauseOrResume(current);
    linked.stop();
  }
  function resumeBoth() {
    if (paused) void pauseOrResume(current);
    linked.resume();
  }
  return <section class="card joint">
    <div class="sec-title"><h2>4. 实战计算</h2><span class="small muted">用本机 Laplace 引擎找能通关、羁绊最高的打法</span>
      <Help>沿用上面的计算目标、关卡和六格编队。编队里留空的位置由程序安排；选定的从者或助战位可以分别锁定礼装。
        {account?.rosterMode === 'all' ? '本次已选择全图鉴。' : '己方用当前本机账号的持有和练度。'}候选从者和礼装还受上面的筛选限制。
        按固定首发计算，带入真实后排，不换人、不补位。羁绊按不用茶壶显示。</Help></div>
    {!practicalQuest && <p class="small">新搜索只收录已独立验证的简明打法。每面每条路线至多判断一次。普通卡只看从者、颜色、数量和位置。标为任意的卡可以自由选。最优差距按此范围计算。</p>}
    {notices[phaseKey]?.map(line=><p class="warn">{line}</p>)}
    <p class="small">{priority?'按完成活动目标所需的最少局数，优先提高全队累计羁绊。':s.mode === 'target' ? '优先提高' + (s.targetId ? name(data, s.targetId) : '指定己方从者') + '的羁绊，同分时比全队总和。' : '优先提高全队羁绊总和。'}</p>

    <div class="grp"><p class="grp-title">算什么</p>
      {!practicalQuest && <Field label="目标榜单" help="按哪个榜判断什么时候算完。其他榜照样显示。“全部允许编队”包含所有站位。只想算助战在前排或后排，用“助战位置”选择。六格中的助战只有选了固定格才会锁位。">
        <select value={targetScope} onChange={e => update({ battleTargets: { ...s.battleTargets, [scope]: e.currentTarget.value } })}>
          {Object.entries(targets).map(([value, label]) => <option value={value}>{label}</option>)}
        </select></Field>}
      <Field label="名次" help="单面本按所选名次证明。普通三面本先找高羁绊队，再补足这里的名额。满榜后按末位分数剪枝，同分保留。达到时间上限或提前停止时只展示已核验的队伍。">
        <input type="number" min="1" step="1" value={s.battleTopN??s.topN} onChange={e=>update({battleTopN:e.currentTarget.value===''?null:+e.currentTarget.value})}/> 名
        <button class="ghost" onClick={()=>update({battleTopN:null})}>跟随纯羁绊榜</button></Field>
      <Field label="时间上限" help="到时间就停，返回已验证的方案和剩余差距。不限时可能算很久，有些名次也可能证明不了。任何时候都可以点停止，保留当前结果。">
        <select value={unlimited ? '' : 'cap'} onChange={e => update({ battleTimeCap: e.currentTarget.value === 'cap' })}>
          <option value="">不限时</option><option value="cap">设上限</option></select>
        {!unlimited && <><input type="number" min="0.01" step="any" value={minutes} onInput={e => update({ battleMinutes: e.currentTarget.value })} /> 分钟</>}</Field>
      <p class="small muted">相同前排从者只占一个名次。同名人数计入组合，站位和助战身份不拆分。不同配置分别验算，保留羁绊最高的合格配置。</p>
      {!grand && <StopSpeed s={s} update={update} priority={priority} />}
    </div>

    <div class="grp"><p class="grp-title">参与的从者</p>
      <QuestCandidates data={data} s={s} update={update} quest={quest} account={account} waves={waves} />
      {!practicalQuest&&<div class="small muted">单独配置和未持有从者按试算值出击，其他从者沿用原培养规则。试算不会修改账号。</div>}
      <RearRangeField data={data} s={s} update={update} quest={quest} restr={restr} account={account} />
    </div>

    <div class="grp"><p class="grp-title">助战</p>
      {friend?.id != null ? <p>已指定助战从者 · {name(data,friend.id)}。取消指定后恢复可借名单。</p> : <Field label="可借助战" help="从“账号已有角色”或“全角色”开始，可以再加、再去掉；也可以“只用我选的”（选一骑就固定借这骑）。名单里的每一骑不一定都能替换上场。冠位战按职阶分别保存。">
        <label><input type="radio" checked={range.base === 'own'} onChange={() => saveRoster({ base: 'own' })} /> 账号已有角色</label>{' '}
        <label><input type="radio" checked={range.base === 'all'} onChange={() => saveRoster({ base: 'all' })} /> 全角色</label>{' '}
        <label><input type="radio" checked={range.base === 'custom'} onChange={() => saveRoster({ base: 'custom' })} /> 只用我选的</label>{' '}
        <span class="muted small">现在可借 {eligible.length} 骑</span>
        <div>
          {range.base === 'custom' ? (ids.length ? ids.map(id => <button class="borrow" title="移出" onClick={() => toggle(id)}>{name(data, id)} ×</button>) : <span class="muted">还没选</span>)
            : <>{range.add.map(id => <button class="borrow" title="取消加入" onClick={() => saveRoster({ add: range.add.filter(x => x !== id) })}>+ {name(data, id)} ×</button>)}
              {range.remove.map(id => <button class="borrow" title="取消去掉" onClick={() => saveRoster({ remove: range.remove.filter(x => x !== id) })}>− {name(data, id)} ×</button>)}</>}
          <button onClick={() => setPicker(true)}>{range.base === 'custom' ? '选择可借名单' : '加入或去掉…'}</button>
          {(range.add.length > 0 || range.remove.length > 0 || ids.length > 0) && <button class="ghost" onClick={() => saveRoster(range.base === 'custom' ? { ids: [] } : { add: [], remove: [] })}>清空调整</button>}
        </div></Field>}
      <Field label="助战位置" help="与编队上方的助战位置同步。选择两排时，程序比较合法的前排和后排。">
        {fixedSlot >= 0 ? <span>已固定在{slot(fixedSlot)}，可在编队上方解除</span> : <select value={row} onChange={e => update({ supportPosition: e.currentTarget.value })}>
          <option value="">前后排都算</option><option value="front">只在前排</option><option value="back">只在后排</option>
        </select>}</Field>
      {!practicalQuest && <Field label="替代助战" help="搜索后，用原队伍和原打法另试几骑助战，看换成谁也能过。只复核“无需培养”的榜首。额外耗时不算在时间上限里。">
        <label><input type="checkbox" checked={!!s.checkSupports} onChange={e => update({ checkSupports: e.currentTarget.checked })} /> 搜索后复核</label>
        {s.checkSupports && <label>每套最多另试 <input type="number" min="1" value={s.supportChecks ?? 5} onInput={e => update({ supportChecks: e.currentTarget.value })} /> 骑</label>}</Field>}
      <BorrowSettings key={rosterKey} data={data} eligible={eligible} grand={grand} fixedCEs={friend?.ces} fixedStats={friend?.ceStats} eventId={questEvent(data, quest)}
        multiWave={practicalQuest} profile={profile} save={v => update({ borrowProfiles: { ...s.borrowProfiles, [scope]: v } })} />
    </div>

    <div class="grp"><p class="grp-title">御主礼装和打法</p>
      <CodesEditor data={data} s={s} update={update} />
      {!grand&&<p class="small muted">打法方案：开算时先读本，列出这个关卡的几套方案并全部试。要关掉某几套，读本后在这里勾掉（下次开算生效）。</p>}
    </div>

    <div class="grp"><p class="grp-title">培养</p>
      {/* 多面本上不显示新算法不读的几项（HP 芙芙、搜索方式、纹章、按原来规则算的预览），见 training.jsx */}
      <TrainingOptions data={data} account={account} value={s.training} onChange={training=>update({training})} disabled={busy} multiWave={practicalQuest}
        preview={practicalQuest?[]:s.cells.filter(c=>c?.kind==='own'&&c.id&&account?.servants?.[c.id]).map(c=>({name:name(data,c.id),sv:{...account.servants[c.id],svtId:c.id}}))}
        extra={!grand&&<BenchExtraRows data={data} s={s} update={update} account={account}/>}/>
      {!practicalQuest && <AutoRefineOptions value={s.autoRefine} onChange={autoRefine => update({ autoRefine })} topN={s.battleTopN ?? s.topN} disabled={busy} />}
    </div>

    <details class="fold"><summary>额外战斗加成<span class="fold-note">{extraCount ? extraCount + ' 骑已填' : '未设置'}{pointCount ? ' · 活动点数 ' + pointCount + ' 组' : ''}</span></summary>
      <div class="row gap wrap">
        <button disabled={!quest} onClick={()=>setBonusPicker(true)}>添加从者</button>
        <Help>活动、场地和礼装的效果程序会自动算，这里只填额外的加成，避免重复。按关卡保存，同一骑的己方和助战共用。
          各项可以留空，填百分数，最多一位小数。全色卡和单色加成相加。宝具特攻倍率填额外的百分点，例如原本 100% 时填 50，按 150% 算。
          己方和助战都按满职阶技能盘算；冠位战里生效的冠位，还按满冠位技能盘和最大冠位统计算。{!practicalQuest && '开始计算后，可以在结果里看到探测到的活动技能。'}</Help>
      </div>
      {Object.keys(s.battleEventBonus?.[quest?.id]??{}).length>0 && <p class="warn">本关保留了旧版手动活动设置。新版已恢复自动活动效果，旧值不会叠加。请核对后只填额外部分。</p>}
      {Object.entries(bonusDraft).map(([id,values])=><div key={id} class="card">
        <div class="row gap"><b>{name(data,+id)}</b><button class="ghost" onClick={()=>setBonus(id,null)}>移除</button></div>
        <div class="row gap wrap">{Object.entries(EXTRA_LABELS).map(([key,label])=><label key={key}>
          {label} <input type="number" min="0" max="1000" step="0.1" placeholder="0" value={values[key]??''}
            onInput={e=>setBonus(id,{...values,[key]:e.currentTarget.validity.badInput?'无效':e.currentTarget.value})} />
          {key==='npSpecial'?' 个百分点':'%'}
        </label>)}</div>
      </div>)}
      <PointBuffSettings questId={quest?.id} saved={s.questPointBuffs} disabled={busy} onChange={questPointBuffs=>update({questPointBuffs})}/>
    </details>

    <details class="fold"><summary>发牌与概率<span class="fold-note">{practicalQuest ? '' : '覆盖 ' + params.coverage + '% · '}乱数 {params.random} · 概率门槛 {params.probability}% · 暴击 {params.critAll}/{params.critFocus} 星</span></summary>
      {/* 新实战计算固定按全部合法发牌（100%）核对，普通多面本上不显示这一项 */}
      {!practicalQuest && <Field label="整场发牌覆盖" help="按整场所有合法发牌和洗牌路径的概率算。每一步只看当时能看到的信息。选 100% 时，有一手打不过这套打法就不算过关。覆盖率只描述这里设的模拟条件，不能保证实战胜率。">
        <select value={params.coverage} onChange={e=>setParam('coverage',+e.currentTarget.value)}>
          <option value={100}>100% · 全部合法发牌</option>
          <option value={95}>至少 95%</option>
        </select></Field>}
      <Field label="固定伤害乱数" help="一次搜索里固定不变。游戏里的范围是 0.900 到 1.099。1.100 只用来手动测试。">
        <input type="number" min="0.900" max="1.100" step="0.001" value={params.random} onInput={e=>setParam('random',e.currentTarget.value)} /></Field>
      <Field label="概率效果门槛" help="有概率的效果，触发率达到这个值才算触发（按引擎修正后的触发率，双方一样）。填 0 时按最小的正门槛 0.1% 算。">
        <input type="number" min="0" max="100" step="1" value={params.probability} onInput={e=>setParam('probability',e.currentTarget.value)}/> %</Field>
      <Field label="暴击所需星数" help="星数达到“全体”门槛时，所有能暴击的普通卡都按暴击算；低于“集星”门槛时都不暴击；在两者之间时，只算这手牌里集星有优势的卡，每 10 颗星最多一张，跨过名额的并列卡都不算。">
        <label>全体 <input type="number" min="0" max="50" step="1" value={params.critAll} onInput={e=>setParam('critAll',e.currentTarget.value)} /></label>
        <label>集星 <input type="number" min="0" max="50" step="1" value={params.critFocus} onInput={e=>setParam('critFocus',e.currentTarget.value)} /></label></Field>
      {battleOptions?.random===1100 && <p class="warn">现在用的是手动测试值 1.100，超出游戏里的范围。</p>}
    </details>

    <details class="fold" open={!!variants[phaseKey]||!!enemyHash}><summary>敌方版本与场地条件<span class="fold-note">{enemyHash||'默认版本'}{Object.keys(choices).length ? ' · 已假设 ' + Object.keys(choices).length + ' 组场地条件' : ''}</span></summary>
      <Field label="敌方版本" help={'填这个阶段的 Atlas enemyHash，留空按默认版本。覆盖率只针对所选版本的敌人。第一次用某个版本可能要联网下载。' + (variants[phaseKey] ? '本地目录列出 ' + variants[phaseKey].hashes.length + ' 个版本，默认 ' + variants[phaseKey].current + '。' : '')}>
        <input disabled={busy} list="enemy-versions" value={enemyHash??''} placeholder="留空按默认版本" onChange={e=>update({enemyChoices:{...s.enemyChoices,[phaseKey]:e.currentTarget.value.trim()}})}/>
        <datalist id="enemy-versions">{variants[phaseKey]?.hashes.map(h=><option value={h}/>)}</datalist></Field>
      <Field label="场地条件" help="通常不用管。缺数据时可能联网。和任务或商店进度有关的关卡，开算时会提示补填。">
        <button disabled={busy||reading||!quest} onClick={inspect}>{reading?'正在读取场地…':'读取本关场地进度条件'}</button></Field>
      {fields[fieldKey]?.mechanics?.fieldAi&&<p class="small">本版本有场地脚本。{fields[fieldKey].mechanics.fieldAiIds?.map((ids,i)=>ids.length?' 第 '+(i+1)+' 面 '+ids.join('、')+'。':'')} 进度填了也可能遇到判断不了的动态效果，这时相关上界照样保留。</p>}
      {groups?.length===0&&<p class="small">本版本没有需要手填的场地进度条件。</p>}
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
      {Object.keys(choices).length>0&&<p class="small">本次假设 {Object.entries(choices).map(([k,v])=>k+(v?' 满足':' 不满足')).join('、')} <button disabled={busy} onClick={()=>saveChoices({})}>清除本关进度假设</button></p>}
    </details>
    <AppearanceOptions data={data} s={s} update={update} disabled={busy}/>
    <Equipment data={data} account={account} s={s} update={update} disabled={busy} eventId={questEvent(data, quest)}/>

    {/* simple：普通多面本只填前排三人和礼装，新算法当作已知解、按它定羁绊下限（用户 2026-12-11）；冠位战和单面本照旧能填技能和出卡 */}
    {priority?<p class="small muted">活动优先按全程累计羁绊排名，保留普通参考打法设置，本轮不使用它剪枝。</p>:<ReferenceEditor key={fieldKey} eventId={questEvent(data,quest)} supports={cfg.eligible} data={{...data,servants:cfg.legal}} account={cfg.account} grand={quest?.kind==='grand'} original={cfg.s.cells}
      simple={practicalQuest} value={reference} disabled={busy&&(!editing||stopping||!current?.ready)}
      problem={practicalQuest?referenceProblem:undefined}
      live={editing?{...refState,apply:applyReference,reference:practicalRun?.ctx?.runToken===current.runToken?practicalRun.reference:null}:null}
      onChange={value=>{setRefState({});update(old=>({referenceByQuest:{...old.referenceByQuest,[fieldKey]:value}}));}}/>}
    {practicalQuest&&<button type="button" disabled={!quest||!account||(busy&&!practicalRun)} onClick={()=>openManual()}>简易战斗计算器</button>}
    {manual&&<ManualEditor data={data}
        initialEnemies={fields[[manual.p.quest.id,manual.p.quest.phase,manual.p.quest.enemyHash||'default'].join('/')]?.mechanics?.initialEnemies}
        placed={manual.p.ctx.runToken===recheckRun?shown?.placed:null} p={manual.p} source={manual.source} runLocal={runLocal} onClose={()=>setManual(null)}/>}
    {showLink && <LinkedControls linked={linked} busy={busy} count={shown?.board.length ?? 0}
      edit={editActivity} show={()=>setBoardView('linked')}/>}
    <div class="run-row">
      {!busy && disabled && <p class="banner warn-banner">{disabled}</p>}
      <div class="row gap wrap">
        {canPause&&!stopping ? <>
          <button class={paused?'primary':''} disabled={pausing||!current.ready} onClick={()=>pauseOrResume(current)}>
            {pausing?'正在切换…':combined?(paused?'继续战斗搜索':'停止战斗搜索'):paused?'继续计算':'停止并保留进度'}（{seconds} 秒）</button>
          {combined && (paused && activity.paused
            ? <button class="primary" disabled={pausing||!current.ready} onClick={resumeBoth}>继续全部计算</button>
            : <button disabled={pausing||!current.ready} onClick={pauseBoth}>停止全部计算</button>)}
          <button class="ghost" onClick={()=>requestStop(current)}>结束本轮并保留结果</button>
        </> : busy ? <button disabled={stopping} onClick={() => requestStop(controller.current)}>{stopping ? '正在停止' : '停止并保留结果'}（{seconds} 秒）</button> :
          <button class="primary" disabled={!!disabled} onClick={()=>calculate(false)}>{priority?'计算活动周回方案':'计算通关方案'}</button>}
        {/* 单面和冠位的磁盘断点沿用原入口。多面本在原任务内停止和继续。 */}
        {!busy&&!practicalQuest&&s.checkpointId&&<button disabled={!!disabled} onClick={()=>calculate(true)}>继续上次计算</button>}
        <button class="link" onClick={() => goTab('account')}>管理本机账号</button>
        <Help>某一关第一次实战计算时，要从 Atlas Academy 下载这一关的敌人数据（有场地效果的还有场地 AI），之后存在本机，没网也能算。
          没下载过又没网时，这一关会显示无法加载，按未验证处理。</Help>
      </div>
      {!busy&&!practicalQuest&&<details class="fold"><summary>断点续算<span class="fold-note">{s.checkpointId ? '编号 ' + s.checkpointId.slice(0, 8) + '…' : '没有记录'}</span></summary>
        <Field label="本机断点编号" help="本机加密保存已验证的方案和战斗分片。继续时要用原来的账号、关卡、数据和配置，可以改本次的时间。羁绊队列会重建，上界可能暂时放宽。开始新的计算会换一个编号。">
          <input list="recent-checkpoints" value={s.checkpointId??''} onChange={e=>update({checkpointId:e.currentTarget.value.trim()})}/>
          <datalist id="recent-checkpoints">{(s.checkpointHistory??[]).map(id=><option value={id}/>)}</datalist></Field>
      </details>}
    </div>
    {!practicalQuest && <ClearRoutes data={data} id={s.checkpointId} ids={s.checkpointHistory} runLocal={runLocal} busy={busy}/>}
    {!practicalQuest && <SearchHistory key={s.checkpointId??'old'} data={data} initial={s.checkpointId}/>}
    {canPause&&!stopping&&<p class="small muted">{paused?'已暂停派发，已发出的请求会收尾。计时暂停，仍可应用参考打法。':'停止后可在本页继续。'}
      {combined && '只停止战斗搜索时，已导入队伍的活动核验会继续。'}
      进度保存在内存中，结束本轮或关闭页面后不能继续。</p>}
    <div role="status">{paused&&!stopping?'已保留本轮搜索进度':status}</div>
    {(practicalRun?.ctx?.request?.settings ?? run?.settings)?.bondAsOf != null && (() => {
      const saved = practicalRun?.ctx?.request?.settings ?? run.settings;
      const oldQuest = data.quests.find(q => q.id === saved.questId);
      return (saved.bondVersion !== data.generatedAt || saved.bondAsOf !== bondWindow(data, oldQuest).from) &&
        <p class="warn">游戏数据或羁绊加成时段已更新。本轮排行和剪枝仍按开算时的条件，请重新开算查看当前排名。</p>;
    })()}
    {run?.result?.stats?.history&&<SearchHistory key={run.result.stats.history.id+'-live'} data={data} live={run.result.stats.history}/>}
    {err && <p class="warn" role="alert">{err}</p>}
    <PracticalResults data={data} s={s} update={update} quest={quest} run={practicalRun} />
    {combined && !activity.priority && <LinkedTabs active={panel} change={setBoardView} state={activity}
      combat={shown?.board.length ?? 0} backup={shown?.backup.length ?? 0}/>}
    {combined && (panel==='linked'||activity.total>0) && <div hidden={panel!=='linked'}><LinkedBoard visible={panel==='linked'} data={data} event={linked.event} state={activity} retry={linked.retry}
      disabled={activity.paused || !!linked.issue || refineRunning() || recheckRunning()}
      refine={practicalRun?.ctx?.account?{account:practicalRun.ctx.account,quest:practicalRun.quest,runLocal,
        codes:s.practicalCodes??{mode:'auto'},updateCodes:practicalCodes=>update({practicalCodes}),keepFreeGB:s.keepFreeGB,
        blocked:linked.issue||(recheckRunning()?'备选榜正在手动核验，请等它结束。':refineRunning()?'另一项降配进行中，请等它结束。':'')}:null}
      onManual={practicalRun ? e=>openManual(e,practicalRun) : null}/></div>}
    <div hidden={panel !== 'battle'}>
    {/* 参考打法（未验证）单独一行放在榜上方；榜上只列比它高、验证过的结果（用户 2026-12-11） */}
    {practicalRun?.reference && <ReferenceLine data={data} reference={practicalRun.reference} />}
    {shown && <PracticalBoard ranks={ranks.forRun(recheckRun)} onManual={e=>openManual(e,practicalRun)} liveCodes={s.practicalCodes??{mode:"auto"}} updateCodes={practicalCodes=>update({practicalCodes})} data={data} p={{ ...practicalRun, board: shown.board }} busy={busy} onFavorite={onFavorite} />}
    </div>
    <div hidden={combined && panel !== 'backup'}>
    {shown && practicalRun.backup && <PracticalBackup onManual={e=>openManual(e,practicalRun)} data={data} p={practicalRun} rows={shown.backup} extra={shown.extra} placed={shown.placed}
      runLocal={runLocal} renderPlan={(e, rank, open=true) => <Plan onManual={e=>openManual(e,practicalRun)} key={e.key} run={practicalPlanRun(practicalRun)} busy={busy} onFavorite={onFavorite} data={data}
        e={e} index={(rank ?? 1) - 1} params={practicalRun.quest?.battleOptions} label={rank ? '羁绊排第 ' + rank + ' 名' : '同组已有更高结果'} open={open} />} />}
    </div>
    {run && <>
      <p class="muted small">下面的结果用的是开始计算时的设置。改了条件请重新计算。</p>
      <Boards ranks={ranks.forRun(run.runToken)} onFavorite={onFavorite} data={data} run={run} busy={busy} stopping={stopping} stop={() => requestStop(controller.current)} />
    </>}
    {bonusPicker && <Modal title="选择需要额外加成的从者" wide onClose={()=>setBonusPicker(false)}>
      <ServantList servants={legal} isSelected={id=>Object.hasOwn(bonusDraft,id)}
        onPick={id=>{setBonus(id,bonusDraft[id]??{});setBonusPicker(false);}} />
    </Modal>}
    {picker && <Modal title="选择能借到的助战" wide onClose={() => setPicker(false)}>
      <div class="row gap wrap">
        <b>{'现在可借 ' + eligible.length + ' 骑（点一下加入或去掉）'}</b>
        {/* 自己设名单时能直接按层看、整层加入（用户 2026-12-10） */}
        <span>看：<select value={pickerLayer} onChange={e => setPickerLayer(+e.currentTarget.value)}>
          <option value={-1}>全部</option>{LAYER_NAMES.map((n, i) => <option value={i}>{n}（{layers[i].length}）</option>)}</select></span>
        {LAYER_NAMES.map((n, i) => <button onClick={() => addLayer(i)}>整层加入{n}</button>)}
        <button class="primary" onClick={() => setPicker(false)}>完成</button>
      </div>
      <ServantList servants={pickerLayer < 0 ? legal : legal.filter(x => layerOf.get(x.id) === pickerLayer)} isSelected={id => (restricted ? allowed.has(id) : true)}
        assist onBatch={(more,action)=>saveRoster(batchRange(range,more,action,ownedSvt))} onToggle={toggle} onPick={toggle} />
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

export function Boards({ ranks,onFavorite,data, run, busy, stopping, stop }) {
  const { result, locks, imported } = run;
  const p = result.preferred ?? {};
  const boards = [
    ['ownGrand', '己方冠位首发', p.ownGrand],
    ['supportBack', p.ownGrand ? '己方冠位首发 · 助战后排' : '助战后排', p.supportBack],
    ['supportFront', p.ownGrand ? '双冠首发' : '助战首发', p.supportFront],
    ['global', '全部允许编队', result],
  ].filter(([, , b]) => b);
  const targetTier = result.stats.targetTier ?? run.targetTier;
  // 只显示一个榜：按上限培养。旧版保存的结果可能还是四档，取最高的那一档。
  const tier = result.tiers.custom ? 'custom' : Object.keys(result.tiers).at(-1);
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
  const requested = boards.find(([k]) => k === (focus ?? scope)) ?? boards.find(([k]) => k === preferred);
  const globalBest = result.tiers[tier]?.results[0];
  // A selected sub-board may still be empty. Show the verified global result
  // immediately, without attributing it to that scope or overriding a manual tab.
  const fallback = focus == null && !!globalBest && !requested[2].tiers[tier].results.length;
  const chosen = fallback ? boards.find(([k])=>k==='global') : requested;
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
  // 算完后自动做精细降配（SPEC 第 10 节 2026-12-07）。只在主搜索自己结束后开始；你点了停止的不自动开始，给一个按钮。
  // 自动降配按名次串行，手动降配和打法审核可以与主搜索并行。
  const autoCfg = run.settings.autoRefine;
  const [auto, setAuto] = useState(null);
  const autoRef = useRef(null);
  const autoBusy = !!auto && !auto.done && !auto.stopped;
  const finished = !busy && !run.interrupted && stats.stopReason !== 'running';
  const autoCount = Math.max(1, Math.min(autoCfg?.count ?? 5, rank));
  async function runAuto() {
    const token = {};
    autoRef.current = token;
    const home = boards.find(([k]) => k === scope) ?? chosen;
    const list = home[2].tiers[tier].results.slice(0, autoCount);
    for (let i = 0; i < list.length; i++) {
      if (autoRef.current !== token) return;
      const e = list[i];
      setAuto({ list, at: i });
      if (e.lowestTier === 'current' || !canRefine(e) || refineOf(e)?.result) continue;
      const { alternatives, ...entry } = e;
      await startRefine(e, { account: run.account, data, entry, quest: result.quest, training: run.settings.training,
        locks, ceiling: e.lowestTier, minutes: autoCfg?.minutes ?? null });
    }
    if (autoRef.current === token) { autoRef.current = null; setAuto({ list, at: list.length, done: true }); }
  }
  function stopAuto() {
    const cur = auto?.list?.[auto.at];
    autoRef.current = null;
    setAuto(a => a && { ...a, stopped: true });
    if (cur) stopRefine(cur);
  }
  useEffect(() => {
    if (finished && !refineRunning() && autoCfg?.on && run.account && !auto && !['cancelled','interrupted','memory'].includes(stats.stopReason)) runAuto();
  }, [finished,refineRunning()]);
  // 开始新的计算时（这块结果被换掉）停掉还在做的自动降配
  const placed = placeArchive(current.results, result.verifiedArchive, chosen[0], tier,result.rankMode==='party');
  useRefine(null);
  const extraProps = { run, busy, onFavorite, data, params, autoBusy };
  const attached=pinned(run.account);
  const autoNow = useRef(null);
  autoNow.current = autoBusy ? auto.list[auto.at] : null;
  useEffect(() => () => { autoRef.current = null; if (autoNow.current) stopRefine(autoNow.current); }, []);
  const provenCount = current.rankBounds.filter(x => x.proven).length, npProvenCount = current.rankBounds.filter(x => x.npProven).length;
  return <div class="battle-output">
    {proof?.reference && <p role="status" class={proof.reference.state==='miss'?'warn':'small'}>{proof.reference.message}</p>}
    {globalBest && <div class="res-summary" role="status">
      <b>已验证通关 · 全部允许编队第 1 名 {number(globalBest.bond)}</b>
      {stats.firstPassMs!=null && ' · 首解 '+(stats.firstPassMs/1000).toFixed(2)+' 秒'}
      {busy && ' · 搜索继续，排名会更新'}
      {fallback && <p>目标分榜暂时没有通关方案，先展示全局榜。搜索目标未改变。</p>}
      <button onClick={()=>{setFocus('global');requestAnimationFrame(()=>document.querySelector('.battle-output details[data-first]')?.scrollIntoView({block:'start'}));}}>查看全局第 1 名</button>
    </div>}
    <MilestoneNotice result={result} busy={busy} stopping={stopping} stop={stop} />
    <div class="res-head">
      <b>{result.quest.name} · 阶段 {result.quest.phase}</b>
      {reason && <span class={'chip ' + (busy ? 'info' : 'ok')}>{reason}</span>}
      <span class="muted small">已搜索 {Math.round(result.stats.ms / 1000)} 秒 · {result.stats.fronts} 种前排 · {run.unlimited ? '不限时' : '上限 ' + run.minutes + ' 分钟'}</span>
      <button onClick={() => download(result)}>保存榜单 JSON</button>
    </div>
    <p class="res-summary"><b>{goal}</b> · 前 {rank} 名 · 已找到 {current.results.length} 名 · 已证明 {provenCount} 名{proof?.enabled && !proof.practical && '（' + model + '内 ' + npProvenCount + ' 名）'} ·{' '}
      {proof?.practical?'实用搜索 · 仅列独立复核通过的打法。差距按纯羁绊上界计算，不承诺全局最优。':stats.stopReason === 'npProven' ? '已完成所选模型的名次证明' : stats.goalProven ? '目标分数已证最优' : '目标还没全部证明'}
      <Help>“已证明”是指上界已经降到和这一名的羁绊相同，范围内不可能有更高的方案。只在模型内证明时，结论只适用于引擎支持的操作：每面一回合，不换人、不补位。
        同分的阵容可能没有全部列出。没找到通关方案不代表一定无解。</Help></p>
    {!!(proof?.waiting || proof?.rechecks || proof?.superseded) && <p class="small">
      {stats.stopReason!=='running'?'未决项处理记录':proof.repairing?'常规搜索已结束，复查记录':'未决项保留上界，优先继续常规搜索'} · 待复查 {proof.waiting} · 已判定 {proof.recovered} · 已被排名排除 {proof.superseded} · 复查片数 {proof.rechecks}
      {proof.lastDeferred && <><br/>最近未决 · {number(proof.lastDeferred.score)} · {proof.lastDeferred.team.map(id=>name(data,id)).join('、')} · {proof.lastDeferred.reason}</>}
      <br/>{Object.entries(proof.causes??{}).map(([k,v])=>k+' '+v).join(' · ')}
    </p>}
    {!!proof?.blockers?.length && <details open={stats.stopReason==='blocked'} class="warn">
      <summary>有 {proof.unknown} 个输入无法判定。相关上界仍保留，下面列出前 {proof.blockers.length} 个。</summary>
      {proof.blockers.map(b=><div>{b.tier} · 羁绊 {number(b.score)} · {b.team.map(id=>name(data,id)).join('、')} · {b.reason}</div>)}
    </details>}
    {!!result.stats.error && <p class="warn">有 {result.stats.error} 次引擎错误，相关分支仍未决。{result.stats.engineErrors?.join('。')}</p>}
    <table><thead><tr><th>榜单<Help>点榜名切换下面显示的方案。</Help></th><th>纯羁绊最高</th><th>已验证最高</th><th>{proof?.enabled?model:""}上界</th>
      <th>榜首差距<Help>点数差 = 上界 − 已验证羁绊。百分比 = 点数差 ÷ 本榜开始时的纯羁绊最高值 × 100，这个分母在搜索中不变。</Help></th><th>已证名次</th>{proof?.enabled && <th>{model}内已证</th>}</tr></thead>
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
    {diff?.lower != null && diff?.upper != null && <p class="small">{p.ownGrand ? '固定己方冠位首发时，' : ''}助战前排减后排的最高羁绊差在 {number(diff.lower)} 到 {number(diff.upper)} 之间。</p>}
    <h3>{chosen[1]} · 纯羁绊最高 {number(chosen[2].initialUpper)} · 已验证最高 {number(current.results[0]?.bond)}</h3>
    {!!current.results.length && <table>
      <thead><tr><th>名次</th><th>{target ? '本人 / 全队' : '已验证羁绊'}</th><th>该名次上界</th><th>点数差</th><th>百分比</th><th>状态</th>
        {hasNp(current) && <th>{model}上界 / 差距</th>}</tr></thead>
      <tbody>{current.results.map((e, i) => {
        const b = current.rankBounds[i];
        return <tr><td>{i + 1}</td><td>{number(e.bond)}{target && ' / ' + number(e.totalBond)}</td><td>{number(b?.upper)}</td><td>{number(b?.gap)}</td><td>{percent(b?.gapPercent)}</td><td>{gapStatus(b)}{target && b?.totalUpper != null && ' · 全队上界 ' + number(b.totalUpper)}</td>
          {hasNp(current) && <td>{number(b?.npUpper)} / {number(b?.npGap)}{' · ' + percent(b?.npGapPercent)}{b?.npProven ? ' · 模型内已证' : b?.npGap === 0 && ' · 同分排序待定'}{target && b?.npTotalUpper != null && ' · 全队上界 ' + number(b.npTotalUpper)}</td>}</tr>;
      })}</tbody>
    </table>}
    {target && <p class="small muted">上界和进度按本人羁绊算。本人差距为零后再比全队总和，两个都确定才算已证最优。</p>}
    {missing>0 && !proof?.practical && proof?.enabled && current.npRemainingUpper===null && chosen[2].initialUpper!=null &&
      <p>本榜在{model}内没有更多候选，已验证 {current.results.length} 个名次。</p>}
    {chosen[2].initialUpper==null && <p>还没有纯羁绊上限。如果初始化已经完成，说明这个站位没有合法编成。</p>}
    {!current.results.length && current.npRemainingUpper!==null && <p>还没有验证通过的方案，暂时算不出差距。快搜已返回 {stats.completedVerifies} 次，其中 {stats.timeout} 次超时、{stats.notFound} 次没找到。未确认的路线可在清场记录中查看。</p>}
    {result.substituteError && <p class="warn">替代助战复核没有完成。{result.substituteError}</p>}
    {tier === 'current' && result.substitutes?.filter(x => x.scope === chosen[0]).map(x =>
      <div class="banner">
        <b>榜首已验证的助战</b> {x.confirmed.map(id => name(data, id)).join('、') || '暂无'}
        <div class="small">除了原助战，另试了 {x.attempted} 骑。没列出的也可能用别的打法通关。{x.note}</div>
      </div>)}
    <details class="fold"><summary>本次计算条件<span class="fold-note">{params ? '覆盖 ' + params.coverage + '% · 乱数 ' + (params.random/1000).toFixed(3) : ''} · {run.profileName}</span></summary>
      <div><b>{target ? name(data, result.objective.targetId) + '个人羁绊' : '全队羁绊'}</b> · 全部允许编队的纯羁绊最高值 {number(result.initialUpper)}</div>
      {params && <div>整场发牌覆盖 {params.coverage}% · 伤害乱数 {(params.random/1000).toFixed(3)}
        {params.random===1100 && '（手动测试）'} · 概率门槛 {params.probability??100}% · 全体 / 集星暴击门槛 {params.critAll} / {params.critFocus} 星</div>}
      {params?.fullBoards && <div>职阶盘全开。冠位战中生效的冠位按满冠位盘、最大统计计算。</div>}
      {pointEvent(result.quest.id)&&<div>活动点数 · {describePoints(result.quest.id,params?.pointBuffs)}</div>}
      {params && !params.manualEvent && <>
        <div>额外战斗加成 · {Object.entries(params.extraBuffs??{}).map(([id,v])=>name(data,+id)+' '+describeExtra(v)).join('；') || '未填写'}</div>
        <EventSkills data={data} rows={result.eventSkills??[]} />
      </>}
      {params?.manualEvent && <div>本关手动活动攻击加成 · {Object.entries(params.eventBonus).map(([id,n])=>name(data,+id)+' +'+n+'%').join('、') || '全部 0%'}。场地及礼装另计。</div>}
      <div>培养 · {tierNames[tier] ?? tier} · {result.trainingExpanded?'逐项尝试':'按上限直接验证'}</div>
      <div>账号 {run.profileName} · {run.account?.rosterMode==="all"?"全图鉴":"持有池"} · 本关己方候选 {stats.pool} 骑 · 可借 {stats.supports} 骑
        {imported && ' · 账号导入时间 ' + new Date(imported).toLocaleString('zh-CN')}</div>
      <div>可借助战 {locks.supportIds?.map(id => name(data, id)).join('、') ?? '全部合法助战'}{locks.supportRow && ' · 助战固定' + (locks.supportRow === 'front' ? '前排' : '后排')}</div>
      {locks.supportCEs?.map((ids, i) => ids && <div>助战{i ? '报酬位' : '普通位'}候选 {ids.map(id => ceLabel(data, id)).join('、')}</div>)}
      {run.settings.supportLock?.ces?.slice(0,run.settings.grandSupport2 && result.quest.kind==='grand' ? 2 : 1).map((id,k) =>
        id !== 'auto' && id !== undefined && <div>指定助战{k ? '报酬位' : '礼装'} · {ceLabel(data, id)}
          {Number.isInteger(id) && ceStatsOf(run.settings.supportLock, k) ? ' · ' + ceStatsText(ceStatsOf(run.settings.supportLock, k)) : ''}</div>)}
      {run.settings.cells.some(Boolean) && <div>本次锁定 {run.settings.cells.map((c, i) => {
        if (!c) return null;
        // 锁定的礼装带上填的突破和等级，例如“黑杯 · 满破 · Lv.100”
        const ces = (c.ces ?? []).map((v, k) => v === 'auto' ? null : ceLabel(data, v) + (Number.isInteger(v) && ceStatsOf(c, k) ? ' · ' + ceStatsText(ceStatsOf(c, k)) : '')).filter(Boolean);
        return slot(i) + ' ' + (c.kind === 'support' ? '助战' : c.kind === 'ownAny' ? '己方（程序选）' : name(data, c.id)) + (ces.length ? '（' + ces.join(' / ') + '）' : '');
      }).filter(Boolean).join('、')}</div>}
      {params?.fieldReleases&&<div>场地条件 {Object.entries(params.fieldReleases).map(([k,v])=>k+(v?' 满足':' 不满足')).join('、') || '无'}</div>}
      <div>敌方版本 {result.quest.enemyHash??'默认'} · {result.quest.actualAppearance?"未锁定者只用实际再临外观":"按允许的外观搜索"} · JP · 数据 {result.source?.version??data.generatedAt}</div>
    </details>
    <details class="fold"><summary>搜索详情<span class="fold-note">{proof?.enabled ? model + '验证' : '没有启用战斗模型验证'}</span></summary>
      {proof?.enabled ? <div>
        <b>{model}验证</b> · {proof.active ? '已进入逐项验证阶段' : '尚未进入逐项验证阶段'}
        {proof.boundChecks != null && <div>数学约束检查 {number(proof.boundChecks)} 次 · 排除 {number(proof.boundRejected)} 次 · 未能判断 {number(proof.boundUnknown)} 次</div>}
        {proof.layouts != null && <div>额外布局 {number(proof.layouts)} 个</div>}
        {/* 旧搜索的多面分支删了（用户 2026-12-11），只给它用的统计（批次、转手动、移交组数、复核积压、引擎分时等）一起去掉 */}
        {stats.waveSearch?.cardTrials>0&&<div>无宝具分面试跑 {stats.waveSearch.cardTrials} 次，清场候选 {stats.waveSearch.cardHints??0} 条。</div>}
        {Object.entries(stats.waveSearch?.bondChanges??{}).map(([tier,rows])=><details class="fold"><summary>本轮羁绊变化 · {tier}</summary>
          <p>各组按首次通过及后续严格提高记录。榜首增量不含首解。耗时为该组三人自上次提升以来的引擎时间，含探索和失败尝试。</p>
          {Object.entries(rows).map(([kind,x])=><div>{kind} · {x.count} 次 · 组内累计 +{x.delta} · 榜首累计 +{x.topDelta} · 首次 {Math.round(x.firstMs/1000)} 秒 · 累计 {(x.engineMs/1000).toFixed(1)} 引擎秒</div>)}
        </details>)}
        {stats.waveSearch?.attempts>0 && <div>逐面快搜 {stats.waveSearch.attempts} 次 · 最远通过 {stats.waveSearch.cleared} 面 · 找到 {stats.waveSearch.hints} 条操作建议 · 整场手牌复核通过 {stats.waveSearch.certified} 次</div>}
        {stats.waveSearch && <div>合并重复复核 {stats.waveSearch.mergedReviews??0} 次</div>}
        {stats.waveSearch?.lastDeficit && <div>最近一次资源反馈 · 第 {stats.waveSearch.lastDeficit.wave} 面
          {stats.waveSearch.lastDeficit.reason==='np'?' · 缺 '+(stats.waveSearch.lastDeficit.gap/100)+'% NP':''}
          {stats.waveSearch.lastDeficit.remainingHp?' · 敌方剩余 HP '+stats.waveSearch.lastDeficit.remainingHp.join(' / '):''}
          {stats.waveSearch.lastDeficit.stars!=null?' · 出卡前 '+stats.waveSearch.lastDeficit.stars+' 星':''}</div>}
        {stats.waveSearch?.lastCheck && <div>最近复核 #{stats.waveSearch.lastCheck.route} · 累计调用 {(stats.waveSearch.lastCheck.serviceMs/1000).toFixed(1)} 秒 · 等待 {(stats.waveSearch.lastCheck.waitMs/1000).toFixed(1)} 秒 · {({pending:'待续算',unknown:'未确认'})[stats.waveSearch.lastCheck.status]??stats.waveSearch.lastCheck.status}</div>}
        {stats.waveSearch?.checkSlices>0 && <div>操作复核累计 {stats.waveSearch.checkSlices} 段 · {stats.waveSearch.checkNodes} 个节点 · 复核中的战斗配置 {stats.waveSearch.checking} 组</div>}
        {proof.experience?.groups && <div>关底优先试队次数 · 克制且宝具特攻 {proof.experience.groups.both} · 仅克制 {proof.experience.groups.advantage} · 仅宝具特攻 {proof.experience.groups.special} · 其他 {proof.experience.groups.other}（按试伤分类，可重复）</div>}
        {proof.leaderTurns>0 && <div>优先挑战榜首 {number(proof.leaderTurns)} 次。低分分支保留用于后续名次。</div>}
        {proof.rearBondHits>0 && <div>复用相同后排羁绊子问题 {number(proof.rearBondHits)} 次。{result.rearCatalog?.frontOnly ? "相同前排共享战斗结论。" : "后排变化仍核对战斗。"}</div>}
        {proof.doubleHelperTurns>0 && <div>双重命中且队友实际帮得上忙的调度 {number(proof.doubleHelperTurns)} 次。</div>}
        {proof.matchupTurns>0 && <div>完整搜索按关底相性调度 {proof.matchupTurns} 次，其中前排可选克制且宝具特攻的有 {proof.doubleTurns??0} 次。调度次数不代表已排除的队伍数。</div>}
        {!proof.practical && proof.hands && !proof.priority && proof.waitMs!=null && <div>快搜与完整证明并行。目标名次已 {Math.floor(proof.idleMs/1000)} 秒未提高。按当前差距，连续 {proof.waitMs/1000} 秒未提高后优先证明。</div>}
        {proof.priority && <div>已{proof.priorityMs!=null?'在第 '+(proof.priorityMs/1000).toFixed(1)+' 秒':''}进入证明优先阶段。仍会分时快搜和复核操作。</div>}
        {proof.exactShare != null && <div>当前计划用于精确搜索的比例 {percent(100 * proof.exactShare)}</div>}
        <div>已启动 {number(proof.slices)} 段搜索 · {number(proof.nodes)} 个操作节点 · 已穷尽 {number(proof.exhausted)} 个固定配置 · 异常未决 {number(proof.unknown)} 个 · 已完成 {number(proof.closed)} 个前排与培养组合的检查</div>
        <div class="small muted">按本次合法首发顺序、允许的礼装及手动锁定、所选培养范围和战斗判定验证。证明限于引擎支持的操作和技能版本，每面一回合，不覆盖换人或补位。未决项仍保留在相应上界中，可能在未证明最优时结束。</div>
      </div> : <p class="small muted">本次没有启用战斗模型的进一步验证。</p>}
      <p class="small">{chosen[1]}的差距用时：分母是本榜开始时的纯羁绊最高值 {number(chosen[2].initialUpper)}。下表是从开始到第一次进入各范围的用时。</p>
      <table>
        <thead><tr><th>差距范围</th><th>榜首</th><th>前 {rank} 名全部</th>
          {proof?.enabled && <th>{model} · 榜首</th>}{proof?.enabled && <th>{model} · 前 {rank} 名全部</th>}</tr></thead>
        <tbody>{thresholds.map(n => <tr><td>≤ {n}%</td><td>{stamp(n, 'first')}</td><td>{stamp(n, 'all')}</td>
          {proof?.enabled && <td>{stamp(n, 'first', true)}</td>}{proof?.enabled && <td>{stamp(n, 'all', true)}</td>}
        </tr>)}</tbody>
      </table>
      <div>一般上界 {number(firstBound?.upper ?? current.remainingUpper)} · 差距 {number(firstBound?.gap)} 点（{percent(firstBound?.gapPercent)}）
        {proof?.enabled && !proof.practical && <> · {model}上界 {number(firstBound?.npUpper ?? current.npRemainingUpper)} · 差距 {number(firstBound?.npGap)} 点（{percent(firstBound?.npGapPercent)}）</>}</div>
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
      {proof.recent?.length>0&&<details><summary>搜索记录 · 最近 {proof.recent.length} 条</summary>
        <p>待派发经验任务 {proof.expertPending}。提名不代表已验证。以下分项按工作进程累计秒数，可能超过实际经过时间。</p>
        <p>{['新组合','换搭档','手牌复核','证明'].map((k,i)=>k+' '+Math.round((proof.workerMs?.[i]??0)/1000)).join(' · ')}</p>
        {[...proof.recent].reverse().map(x=><div class="small">{Math.floor(x.ms/1000)} 秒 · {x.stage} {x.why} {(x.ids??[]).filter(Boolean).map(id=>name(data,id)).join(' / ')} {x.support?'助战 '+name(data,x.support):''} {x.mc?'御主礼装 '+(data.mysticCodes?.[x.mc]?.cn??x.mc):''} {x.cleared!=null?'通过 '+x.cleared+' 面':''} {x.status} {x.count!=null?'新增 '+x.count+' 组':''}</div>)}
      </details>}
      {result.rearCatalog&&<details><summary>后排影响与本关机制</summary>
        <p>{result.rearCatalog.frontOnly?'只模拟前三格。后排从者和礼装参与编队与羁绊计算，所有战斗效果均忽略。':'这份旧结果按实际六格模拟。'}</p>
        <pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify({questMechanics:result.rearCatalog.questMechanics,examples:result.rearCatalog.examples,reasons:result.rearCatalog.reasons},null,2)}</pre>
      </details>}
    </details>
    {autoCfg?.on && run.account && <div class="auto-status row gap wrap">
      <b>自动精细降配</b>
      <span>{auto ? (auto.done ? '前 ' + auto.list.length + ' 名已做完' : auto.stopped ? '已停止，做完的保留' : '正在做第 ' + (auto.at + 1) + ' 名（共 ' + auto.list.length + ' 名）')
        : busy ? '主搜索结束后开始' : stats.stopReason === 'cancelled' || run.interrupted ? '主搜索是中途停止的，没有自动开始' : ''}</span>
      {autoBusy && <button onClick={stopAuto}>停止自动降配</button>}
      {!auto && !busy && <button onClick={runAuto}>现在开始（前 {autoCount} 名）</button>}
    </div>}
    {attached.length>0&&<details class="side-results"><summary>本次搜索的降配与打法任务（{attached.length}）</summary>
      <p>按启动时的队伍保留。名次变化或停止主搜索后仍可查看。开始另一轮搜索或关闭窗口前，请先保存需要的结果。</p>
      {attached.map((e,i)=><Plan {...extraProps} key={'side'+i} e={e} index={i} archived attached/>)}
    </details>}
    {placed.above.length > 0 && <ExtraPlans key={chosen[0] + tier + 'above'} title="比第 1 名羁绊还高、但没占名次的" list={placed.above} {...extraProps} />}
    <RankNote ranks={ranks}/>
    {current.results.map((e, i) => <Fragment key={chosen[0] + tier + e.key}>
      <Plan ranks={ranks} run={run} busy={busy} onFavorite={onFavorite} key={chosen[0] + tier + e.key} data={data} e={e} index={i} params={params}
        bound={current.rankBounds[i]} autoBusy={autoBusy} queued={autoBusy && auto.list.indexOf(e) > auto.at} />
      {placed.between[i].length > 0 && <ExtraPlans key={chosen[0] + tier + 'gap' + i}
        title={i + 1 < current.results.length ? '第 ' + (i + 1) + ' 名和第 ' + (i + 2) + ' 名之间' : '第 ' + (i + 1) + ' 名之后（羁绊不低于第 ' + (i + 1) + ' 名）'}
        list={placed.between[i]} {...extraProps} />}
    </Fragment>)}
    {result.verifiedArchive ? (placed.below.length > 0
      ? <ExtraPlans key={chosen[0] + tier + 'below'} title={'比第 ' + current.results.length + ' 名更低的'} list={placed.below} {...extraProps} />
      : null)
      : !!result.verifiedCount && <p class="small muted">各榜合计已记录 {result.verifiedCount} 套已验证配置。停止或完成后按前排组合归档，同组不重复占名次。</p>}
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

// 搜索途中已经验证过、但没占名次的方案：羁绊不低于榜上最后一名的，按羁绊插在名次之间（placeArchive），
// 每个空当一个可以展开的框；比最后一名还低的放在最下面。只是显示，不改名次和证明。搜索结束或停止后才有。
function ExtraPlans({title,list,open:initial=false,...props}){
  const [open,setOpen]=useState(initial),[page,setPage]=useState(0);
  const size=10, last=Math.max(0,Math.ceil(list.length/size)-1), p=Math.min(last,page);
  const range=list.length?number(list.at(-1).bond)+(list.at(-1).bond===list[0].bond?'':' – '+number(list[0].bond)):'';
  return <details class="between" open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{title} · 另外 {list.length} 组已验证记录（羁绊 {range}）
      <Help>搜索途中已经打仗验证过、能过关的方案，但没有占名次：多半是和某个名次属于同一套前排（同一组）的其他后排、礼装、魔术礼装或打法。
        序号不是名次，也没有证明它们之间的先后。同分的方案只列出搜索中验证过的，不保证列全。</Help></summary>
    {open&&<>
      {last>0&&<div class="row gap"><button disabled={!p} onClick={()=>setPage(p-1)}>上一页</button> {p+1} / {last+1} <button disabled={p===last} onClick={()=>setPage(p+1)}>下一页</button></div>}
      {list.slice(p*size,p*size+size).map((e,i)=><Plan {...props} key={e.archiveId} e={e} index={p*size+i} archived/>)}
    </>}
  </details>;
}

// 新算法只模拟前排三人：后排换人、换礼装不影响战斗（“后排可换成”按只模拟前排的方式显示）
const practicalPlanRun = (p) => ({ ...p.ctx, result: { quest: p.quest, rearCatalog: { frontOnly: true } } });

// 新实战计算的羁绊榜（SPEC 第 10 节 2026-12-10）：每一条用原来的结果区（Plan）显示，队伍、打法、培养、羁绊明细都和原来一样。
// 手动核验通过、羁绊够高的已经并进 p.board（practical-options.jsx 的 mergeRechecks）。
function PracticalBoard({ ranks,onManual,data, p, busy, onFavorite, liveCodes, updateCodes }) {
  const run = practicalPlanRun(p);
  return <div class="battle-output">
    <h3>羁绊榜（前 {p.boardSize} 名）{busy ? ' · 计算中，名次会更新' : ''}</h3>
    <p class="muted small">下面的结果用的是开始计算时的设置。改了条件请重新计算。</p>
    <RankNote ranks={ranks}/>
    {p.board.length ? p.board.map((e, i) => <Plan ranks={ranks} onManual={onManual} liveCodes={liveCodes} updateCodes={updateCodes} key={e.key} run={run} busy={busy} onFavorite={onFavorite} data={data} e={e} index={i}
      params={p.quest?.battleOptions} />) : <p class="muted">还没有通过发牌核对的编成</p>}
  </div>;
}

// 一条实战结果（SPEC 第 10 节 2026-12-07 的改版）：头部一行看名次、羁绊和状态；
// 下面依次是队伍、打法、培养；羁绊明细、助战配置和战斗记录收在最后。
// label、open：备选榜里手动核验通过的结果卡用，换掉头部的名次写法、默认展开
function Plan({ranks,onManual,liveCodes,updateCodes,data,e:best,index,params,run,busy,onFavorite,archived=false,bound,queued=false,autoBusy=false,attached=false,label=null,open=null}){
  const [pick,setPick]=useState(0);
  const choices=[best,...(best.alternatives??[])];
  const raw=choices[pick]??best;
  const e=currentWin(run.runToken,raw);
  const {alternatives,...entry}=e;
  const support = e.support || e.layout.find(c => c?.kind === 'support')?.id;
  const st=useRefine(raw);
  const chip=refineChip(st,queued);
  const byHand=e.verification.kind==='byHand';
  // 新实战计算的结果：打法按最弱牌规则写成简明打法（SPEC 第 10 节 2026-12-10）。最弱的牌都能打过，就是覆盖 100%
  const weakHand=e.verification.kind==='practical';
  // 纹章不算培养（SPEC 第 10 节 2026-12-07）：只调整了纹章的，写“无需培养，只需调整纹章”
  const codesOnly=e.lowestTier!=='current'&&(e.currentTeam&&e.battleTeam?onlyCodes(e.currentTeam,e.battleTeam):
    e.training.length>0&&e.training.every(t=>t.changes.every(c=>c.startsWith('纹章'))));
  const proven=bound?.proven?'名次已证明':bound?.npProven?'名次在手牌模型内已证明':'';
  // 备选榜的手动核验和降配共用本机服务的位子，核验时也先停用（AGENTS.md）
  const blocked=!run.account?'需要本机账号。':recheckRunning()?'备选榜正在手动核验，请等它结束。':refineRunning()&&!st?.busy?'另一项降配进行中，请等该项结束。':'';
  return <details class="plan" data-first={index===0&&!archived&&label==null?"yes":undefined} open={open ?? (index === 0 && !archived)}>
    <summary class="plan-head">
      <span class="plan-rank">{label ?? (attached ? '任务 '+(index+1) : archived ? '其他方案 '+(index+1) : '第 '+(index+1)+' 名')}</span>
      <span class="plan-bond">{number(best.bond)}</span>
      <span class="small muted">羁绊{best.totalBond != null && ' · 全队 ' + number(best.totalBond)}</span>
      <RankChip ranks={ranks} entry={best}/>
      {e.manualCheck && <span class="chip ok">手动核验通过</span>}
      {e.manualExceptions?.length>0&&<span class="chip warn-chip">本条按手填配置</span>}
      {e.fromReference && <span class="chip info">我的参考打法</span>}
      {proven && <span class="chip ok">{proven}</span>}
      {e.lowestTier==='current' ? <span class="chip ok">无需培养</span> : codesOnly ? <span class="chip ok">无需培养，只需调整纹章</span> : <span class="chip warn-chip">需要培养</span>}
      {(byHand || weakHand) && <span class="chip info">{weakHand&&e.verification.coverageModel!=='cards-v2'?'旧版结果待复核':'发牌覆盖 '+coverageLabel(e.verification)}</span>}
      {!e.supFront && e.supportRole!=='verifiedRear' && <span class="chip warn-chip">助战在后排，需要匹配礼装</span>}
      {st?.auditing&&<span class="chip info">打法审核中</span>}
      {e.verification.playbook&&<span class="chip info">已有审核结果</span>}
      {chip && <span class={'chip '+chip.cls}>{chip.text}</span>}
    </summary>
    {e.manualExceptions?.length>0&&<details class="fold"><summary>已确认的手动调整（仅本条）</summary>
      <ul>{e.manualExceptions.map(text=><li key={text}>{text}</li>)}</ul></details>}
    {choices.length>1&&<Field label="已验证配置" help="同一套队伍还有别的魔术礼装或配置也验证通过，可以切换查看。">
      <select value={pick} onChange={x=>{setPick(+x.currentTarget.value)}}>
        {choices.map((v,j)=><option value={j}>{j?'替代 '+j:'组内最佳'} · {v.bond} · {mcName(data,currentWin(run.runToken,v).mysticCode)||'无礼装'}</option>)}
      </select></Field>}
    <section class="plan-sec">
      <h4>队伍</h4>
      <BattleTeam data={data} e={e} support={support} params={params} />
      <div class="plan-mc"><span class="muted">魔术礼装</span> {e.mysticCode ? <><MCName mc={e.mysticCode} data={data} /> Lv.{e.mysticCode.level}</> : '不带'}
        {e.ownBondCeNp50 && <span class="chip info">己方冠位开局 NP 50%</span>}{e.supportBondCeNp50 && <span class="chip info">助战冠位开局 NP 50%</span>}</div>
      {e.layout.slice(3).some(Boolean) && <RearSwaps key={pick} data={data} e={e} run={run} runLocal={runLocal} blocked={blocked} />}
    </section>
    <section class="plan-sec">
      <h4>打法</h4>
      {onManual&&<button onClick={()=>onManual(e)}>在计算器中调整打法</button>}
      {byHand ? <ReplayHands key={e.archiveId??pick} {...{data,entry,runLocal,busy}} taskEntry={e} account={run.account} quest={run.result.quest} locks={run.locks}/>
        : weakHand ? <SimplePlan verification={e.verification} data={data} entry={e}/> : (e.verification.plan ?? []).map(w => <div class="playbook-rule">
        <b>第 {w.wave} 面</b>
        <SkillActions list={w.skills} team={fieldTeam(data, e)} mc={e.mysticCode} data={data} />
        {w.enemyTarget != null && <span class="enemy-target" title={'放宝具前选敌方 ' + (w.enemyTarget + 1) + ' 号'}>敌{w.enemyTarget + 1}</span>}
        <span class="cards">{w.nps.map((i, k) => <>{k > 0 && <span class="sep">→</span>}<NpIcon sv={fieldTeam(data, e)[i]} /></>)}</span>
      </div>)}
    </section>
    <section class="plan-sec">
      <h4>培养</h4>
      <div class="row gap wrap">{e.lowestTier==='current' ? <span class="chip ok">无需培养：按账号现有练度就能过</span> : codesOnly ? <><span class="chip ok">无需培养，只需调整纹章</span>
        <Help>纹章随时可以装卸，不算培养。下面列出要把哪个纹章装到哪张卡上。</Help></> : <><span class="chip warn-chip">需要培养</span>
        <Help>这里写的是“按上限培养能通关”，不一定是最省的练法。要看最省的几种练法，用下面的精细降配。素材和开孔条件没有核对。</Help></>}</div>
      {e.training.map(t => <div class="row gap wrap small"><b>{name(data, t.svtId)}</b>{t.changes.map(c=><span class="chip up">{c}</span>)}</div>)}
      {run.account&&(weakHand
        // 新实战计算的结果：新的精细降配（只降 ATK 和追加技能，SPEC 第 10 节 2026-12-10）
        ? <PracticalRefine runToken={run.runToken} updateCodes={updateCodes} codes={liveCodes??run.settings?.practicalCodes} key={run.runToken+'|'+raw.key} data={data} entry={raw} quest={run.result.quest} account={run.account} runLocal={runLocal} blocked={blocked} keepFreeGB={run.settings?.keepFreeGB}
            extra={<CeFloors data={data} entry={entry} quest={run.result.quest} locks={run.locks} account={run.account} runLocal={runLocal} blocked={blocked} searchSettings={run.searchSettings} restr={run.restr}/>}/>
        : <TrainingRefine refineKey={raw} runLocal={runLocal} onFavorite={onFavorite} key={e.archiveId??pick} data={data} account={run.account} entry={entry} quest={run.result.quest} training={run.settings.training} locks={run.locks} blocked={blocked} searchSettings={run.searchSettings} restr={run.restr}/>)}
    </section>
    <div class="plan-folds">
      <ScoreDetails entry={entry}/>
      <AppliedBuild build={e.supportBuild} data={data} />
      <Trace trace={e.verification.trace} title="战斗记录（代表发牌的逐面结算）"/>
    </div>
    {onFavorite&&<div class="row gap"><button onClick={()=>onFavorite({entry,quest:run.result.quest,locks:run.locks,version:data.generatedAt})}>收藏这套队伍和打法</button></div>}
  </details>;
}

// 实战结果的六格：和仅羁绊结果一样显示头像，礼装名可以悬停看卡面（SPEC 第 10 节 2026-12-07）。
// 定义在 Plan 外面，避免每次渲染重建（见 AGENTS.md）。
export function BattleTeam({ data, e, support, params }) {
  const svById = (id) => data.servants.find((s) => s.id === id);
  const ceById = (id) => data.ces.find((c) => c.id === id);
  const cell = (c, i) => {
    if (!c) return <div class="cell empty"><span class="muted small">空</span></div>;
    const isSup = c.kind === 'support';
    const id = isSup ? support : c.id;
    const sv = svById(id);
    const row = c.kind === 'own' && e.scoreDetails?.rows?.find(r => r.id === id);
    const shape = sv?.forms?.find(f=>c.battleForm!=null&&f.appearances?.some(a=>(a.lc??a.costume)===c.battleForm))
      ?? sv?.forms?.[c.form??0];
    return <div class={'cell ' + (isSup ? 'support' : 'own')}>
      <div class="row gap">
        <Face sv={sv} size={44} />
        <div>
          <b>{sv ? svtName(sv) : isSup ? '助战' : '—'}</b> {sv&&<BondTag id={sv.id} name={svtName(sv)} assist={isSup}/>}
          <div class="muted small">{isSup ? '助战' : 'cost ' + (row?.cost ?? shape?.cost ?? sv?.cost ?? '?')}
            {!isSup&&row?.formLabel&&' · '+row.formLabel}
            {c.battleForm!=null && ' · '+(c.battleForm<=4?'再临 ':'灵衣 ')+c.battleForm}</div>
        </div>
      </div>
      {(c.ces ?? []).map((ce, k) => (k === 0 || ce != null) && <div class="ce-line small">
        {k === 1 && <span class="muted">报酬位：</span>}
        {ce != null && ceById(ce) ? <CEName ce={ceById(ce)} /> : <span class="muted">{ce != null ? ceLabel(data, ce) : '不带礼装'}</span>}
        {c.ceBuilds?.[k]?.locked && <span class="muted"> · 锁定 · {ceStatsText(c.ceBuilds[k])}</span>}
      </div>)}
      {row && <div class="small">羁绊 {row.bond}<EventBondLine row={row} /></div>}
      {params && i < 3 && <div class="muted small">{params.manualEvent
        ? '旧版手动攻击加成 +' + (params.eventBonus?.[id] ?? 0) + '%'
        : '手动战斗加成 · ' + (describeExtra(params.extraBuffs?.[id]) || '无')}</div>}
    </div>;
  };
  return <div class="grid6 result">
    <div class="row-label">前排</div>
    {e.layout.slice(0, 3).map((c, i) => cell(c, i))}
    <div class="row-label">后排</div>
    {e.layout.slice(3, 6).map((c, i) => cell(c, i + 3))}
  </div>;
}

