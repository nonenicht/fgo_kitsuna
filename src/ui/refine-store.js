// 精细降配的进度和结果，按结果条目保存（SPEC 第 10 节 2026-12-07）：
// 卡片收起、切换榜单后还在；“算完后自动做前 N 名”的排队也用它。
// 这里只是界面状态：精细降配本身的算法在 src/solver/refineTraining.js，这里不改它。
import { useEffect, useState } from 'preact/hooks';
import { boardIdentity, handRosterEntry } from '../solver/refineBoard.js';

const store = new WeakMap();
const running = new Set(),pins=new WeakMap();
let checking = null; // 正在手动核验的那一条（备选榜，见文件末尾）
export const pinned=account=>[...(pins.get(account)??[])];
export function pin(account,e){
  if(!account||!e)return;
  if(!pins.has(account))pins.set(account,new Set());
  if(![...pins.get(account)].some(x=>identity(x)===identity(e)))pins.get(account).add(e);notify();
}
export const updateSide=set;
let summaries=Promise.resolve();
export function queueSummary(fn){
  const p=summaries.then(fn,fn);summaries=p.catch(()=>{});return p;
}
const listeners = new Set();
const notify = () => listeners.forEach((f) => f());
// 进度帧会重建对象。仅在这轮确实有降配结果时比对原卡，避免搜索时逐帧序列化整个榜。
const currentWins = new Map();
export function currentWin(run, original) {
  if(original.verification?.kind==='byHand')return refineOf(original)?.accountEntry??original;
  const rows=currentWins.get(run)?.get(original.key);
  return rows?.get(boardIdentity(run,original))??original;
}
export function saveCurrentWin(run,original,next){
  if(!run||!next||next.lowestTier!=='current'||original.key!==next.key||original.bond!==next.bond)return;
  if(!currentWins.has(run))currentWins.set(run,new Map());
  const wins=currentWins.get(run);
  if(!wins.has(original.key))wins.set(original.key,new Map());
  wins.get(original.key).set(boardIdentity(run,original),next);
  notify();
}
// 同一策略的进度帧、最终榜和任务面板共用经核对的验证对象。
const identity=k=>k?.verification??k;
export const refineOf = key=>key?store.get(identity(key))??null:null;
function set(key, patch) { key=identity(key);store.set(key, { ...store.get(key), ...patch }); notify(); }

/** 直接写入状态。只给开发预览（src/ui/dev-preview.jsx）造样例用 */
export const setRefineState = set;
/** 读某条结果的精细降配状态；状态变了会重画 */
export function useRefine(key) {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((x) => x + 1);
    listeners.add(f);
    return () => listeners.delete(f);
  }, []);
  return refineOf(key);
}
// 降配和打法各自排队，后排核对、路径重放共用普通附加任务队列。
// 备选榜的手动核验和精细降配共用本机服务的 refine 位子，所以也算在里面。
export const refineRunning=()=>running.size>0||checking!=null;
let chain = Promise.resolve();
export function localJob(fn) {
  const run = async () => {
    return fn();
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

const post = (url, input, signal) => fetch('/__kitsuna/' + url, { method: 'POST', credentials: 'omit', redirect: 'error', signal,
  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
const ACCOUNT_KEYS = ['kind', 'region', 'servants', 'ces', 'bond', 'mysticCodes', 'classBoards', 'grands', 'classStats', 'classStatsEstimated', 'training', 'commandCodes'];

/** 能不能做精细降配：要有开战前的现有练度、实际出击配置和手牌策略 */
export const canRefine = (entry) => !!entry?.currentTeam && !!entry?.battleTeam && entry?.verification?.kind === 'byHand';

/** 开始精细降配，结束（算完、停止、到时间或出错）后才返回 */
export async function startRefine(key, opts) {
  if (refineOf(key)?.busy) return;
  if(running.size||checking!=null)return;
  pin(opts.account,key);running.add(key);notify();
  try{return await refineNow(key,opts)}finally{running.delete(key);notify()}
}
async function refineNow(key, { account, data, entry, quest, training, locks, ceiling, minutes }) {
  const job = { runToken: crypto.randomUUID(), controller: new AbortController() };
  set(key, { busy: true, error: '', job, ceiling, minutes });
  try {
    if (!account) throw Error('请先保存账号');
    const snapshot = Object.fromEntries(ACCOUNT_KEYS.map((k) => [k, account[k]]));
    const body = { runToken: job.runToken, account: snapshot, version: data.generatedAt,
      refine: { entry, quest, training, locks, ceiling, minutes } };
    // 原来的完整策略只用来热启动。太大传不过本机通道时，就在同样的模型里重新求解
    if (new Blob([JSON.stringify(body)]).size > 15 * 1024 * 1024)
      body.refine.entry = { ...entry, verification: { kind: 'byHand', plan: entry.verification.plan } };
    const r = await post('solve', body, job.controller.signal);
    if (!r.ok) throw Error(await r.text());
    const reader = r.body.getReader(), decoder = new TextDecoder();
    // 没收完的那一行分块存着，只在新到的这一块里找换行（大结果一行很长，每块都重新扫一遍会越来越慢）
    let pending = [];
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) throw Error('连接中断，保留最后一次结果');
      const part = decoder.decode(chunk.value, { stream: true });
      if (!part.includes('\n')) { pending.push(part); continue; }
      const lines = part.split('\n');
      lines[0] = pending.join('') + lines[0];
      pending = [lines.pop()];
      for (const line of lines) {
        const msg = JSON.parse(line);
        if (msg.type === 'error') throw Error(msg.message);
        if (msg.result) {
          const accountEntry=handRosterEntry(entry,msg.result);
          set(key,{result:msg.result,...(accountEntry&&{accountEntry})});
        }
        if (msg.type === 'done') return;
      }
    }
  } catch (e) {
    if (!job.controller.signal.aborted) set(key, { error: e.message });
  } finally {
    if (refineOf(key)?.job === job) set(key, { busy: false, job: null });
  }
}

/** 停止并保留已经找到的练法 */
export async function stopRefine(key) {
  const job = refineOf(key)?.job;
  if (!job) return;
  try {
    const r = await post('stop', { runToken: job.runToken });
    if (!r.ok) throw Error(await r.text());
  } catch (e) { set(key, { error: e.message }); }
}

// 备选榜的手动核验（SPEC 第 10 节 2026-12-11）：只在点了按钮时做，一次只做一条。
// 状态按“本次计算 # 三人组 | 御主礼装”存在这里，卡片收起、榜单重画都不丢（不能放在 Plan 里，见 AGENTS.md）。
// 不进 localJob 的队列：核验不限时，排在队列里会把后排核对、前排礼装攻击力卡住。
const checks = new Map();
export function recordPlacement(run,entry){
  if(!run)return;
  setCheck(run+'#placement-'+crypto.randomUUID(),{busy:false,result:{ok:true,entry:{...entry,manualCheck:true},score:entry.score}});
}
export const recheckOf = (key) => checks.get(key) ?? null;
export const recheckRunning = () => checking != null;
/** 正在核验的那一条：[key, 状态]（没有返回 null） */
export const runningRecheck = () => (checking != null ? [checking, checks.get(checking)] : null);
/** 这一次计算的全部核验状态（key 以 run + '#' 开头） */
export const rechecksOf = (run) => [...checks].filter(([k]) => k.startsWith(run + '#'));
function setCheck(key, patch) { checks.set(key, { ...checks.get(key), ...patch }); notify(); }
/** 读核验状态；任何一条变了都会重画 */
export function useRechecks() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((x) => x + 1);
    listeners.add(f);
    return () => listeners.delete(f);
  }, []);
}

/**
 * 开始手动核验，结束（通过、没通过、停止或出错）后才返回。
 * call(job, receive)：发请求，进度和结果交给 receive（runLocal 的消息）；job.runToken 是停止凭据。
 */
// row：点核验时的那一行备选。主计算之后可能把这一行换掉或移走，页面靠它继续显示进度和“停止”
export async function startRecheck(key, call, row = null) {
  if (checking != null || running.size) return;
  const job = { runToken: crypto.randomUUID(), controller: new AbortController() };
  checking = key;
  setCheck(key, { busy: true, stopping: false, job, error: '', progress: null, result: null, startedAt: Date.now(), row });
  // 开始新的计算时这条状态会被清掉（clearRechecks），之后收到的消息都不要再写回去
  const mine = () => checks.get(key)?.job === job;
  const put = (patch) => { if (mine()) setCheck(key, patch); };
  try {
    let got = null;
    await call(job, (msg) => {
      const r = msg.result?.practicalRecheck;
      if (!r) return;
      if (r.partial) put({ progress: r }); else got = r;
    });
    if (!got && !job.controller.signal.aborted) throw Error('本机服务没有返回结果');
    // 通过的结果标上“手动核验通过”，只建一次，榜单和结果卡用同一个对象
    put({ result: !got ? { ok: false, stopped: true } : got.ok && got.entry ? { ...got, entry: { ...got.entry, manualCheck: true } } : got });
  } catch (e) {
    if (job.controller.signal.aborted) put({ result: { ok: false, stopped: true } });
    else put({ error: /同类任务/.test(e.message) ? '本机服务正在做精细降配或另一项核验，请等它结束再点。' : e.message });
  } finally {
    if (checking === key) checking = null;
    put({ busy: false, stopping: false, job: null });
    notify();
  }
}

// 页面不回传任何战斗结论、编成或分数。用户点确认时，取回同一轮本机保存的结果。
export async function decideManual(key, runToken, accept) {
  const st=checks.get(key);
  if (!st?.result?.ticket || st.deciding || st.busy) return;
  const {ticket}=st.result;
  const current=()=>checks.get(key)?.result?.ticket===ticket;
  setCheck(key,{deciding:true,decisionError:''});
  try {
    const reply=await post('manual-choice',{runToken,ticket,accept});
    if(!reply.ok)throw Error(await reply.text());
    const chosen=await reply.json();
    if(!current())return;
    if(!accept){
      const {ticket:discard,...old}=st.result;
      setCheck(key,{deciding:false,result:{...old,declined:true}});
      return;
    }
    if(!chosen.ok||!chosen.entry)throw Error('没有收到确认后的核验结果，请重新核验。');
    setCheck(key,{deciding:false,result:{...chosen,accepted:true,entry:{...chosen.entry,manualCheck:true}}});
  } catch(e) {
    if(current())setCheck(key,{deciding:false,decisionError:e.message});
  }
}

/** 停止手动核验：先请后台停（会带回已核到哪里），请求送不到就直接断开 */
export async function stopRecheck(key) {
  const job = recheckOf(key)?.job;
  if (!job) return;
  setCheck(key, { stopping: true });
  try {
    const r = await post('stop', { runToken: job.runToken });
    if (!r.ok) throw Error(await r.text());
  } catch { job.controller.abort(); }
}

/** 开始新的计算或关掉页面时：断开正在做的核验，清掉旧的核验状态 */
export function clearRechecks() {
  currentWins.clear();
  const job = checking != null ? checks.get(checking)?.job : null;
  checks.clear();
  checking = null;
  job?.controller.abort();
  notify();
}
