// 精细降配的进度和结果，按结果条目保存（SPEC 第 10 节 2026-12-07）：
// 卡片收起、切换榜单后还在；“算完后自动做前 N 名”的排队也用它。
// 这里只是界面状态：精细降配本身的算法在 src/solver/refineTraining.js，这里不改它。
import { useEffect, useState } from 'preact/hooks';

const store = new WeakMap();
const running = new Set(),pins=new WeakMap();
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
export const refineRunning=()=>running.size>0;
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
  if(running.size)return;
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
    let text = '';
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) throw Error('连接中断，保留最后一次结果');
      const lines = (text + decoder.decode(chunk.value, { stream: true })).split('\n');
      text = lines.pop();
      for (const line of lines) {
        const msg = JSON.parse(line);
        if (msg.type === 'error') throw Error(msg.message);
        if (msg.result) set(key, { result: msg.result });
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
