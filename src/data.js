// 数据加载与更新。
//   网页版：直接读同一站点的 data/data.json（GitHub Pages 每天重新发布，打开就是最新）。
//   桌面版（scripts/client/）：本机服务启动时到 GitHub Pages 下载新数据（网页数据 + 引擎数据），
//                页面从本机服务读 data/data.json，再问 /__client/update 有没有换新（SPEC 第 10 节 2026-12-07）。
import { summarizeRestrictions } from './core/quest.js';

export const REPO = import.meta.env.VITE_GITHUB_REPO || ''; // 形如 owner/fgo_kitsuna，CI 构建时注入
// 桌面版：本机服务在页面里写入 window.__KITSUNA_CLIENT__（scripts/client/service.mjs）
export const IS_CLIENT = typeof window !== 'undefined' && !!window.__KITSUNA_CLIENT__;
// 有本机服务（账号目录、实战计算）：桌面版，或本机的开发服务器
export const LOCAL_SERVICE = IS_CLIENT || (import.meta.env.DEV && typeof location !== 'undefined' &&
  location.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname));
// 完整功能（实战计算等）：桌面版和开发模式。网页版只做羁绊计算。
export const FULL = import.meta.env.DEV || IS_CLIENT;
const ATLAS = 'https://api.atlasacademy.io';

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// 浏览器里的 IndexedDB（账号存储等用；localStorage 只有 5MB 左右）
export function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('fgo-kitsuna', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function idbGet(key) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const r = db.transaction('kv').objectStore('kv').get(key);
    r.onsuccess = () => resolve(r.result ?? null);
    r.onerror = () => reject(r.error);
  });
}
export async function idbSet(key, value) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
export async function idbDelete(key) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
function newer(a, b) {
  // 用生成时间比较新旧
  return !b || (a && a.generatedAt > b.generatedAt);
}

// 网页版和桌面版都读同一站点的 data/data.json（桌面版由本机服务给出当前在用的那份）
export async function loadInitialData() {
  return fetchJson('./data/data.json');
}

// 桌面版：本机服务启动时已经在后台检查并下载了新数据，这里取结果。网页数据换了就重新读一次。
// 返回 { data: 新数据或 null, notes: 要提示的话 }
export async function checkClientUpdate(current) {
  const res = await fetch('/__client/update', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const { site, engine } = await res.json();
  const notes = [];
  let data = null;
  if (site?.status === 'updated' || (site?.generatedAt && site.generatedAt > current.generatedAt)) {
    const d = await fetchJson('./data/data.json');
    if (newer(d, current)) data = d;
    // 更新比页面先完成时，页面一开始读到的就是新数据，也要告诉用户
    else if (current.version === site.version) notes.push(`数据已自动更新（${String(current.generatedAt).slice(0, 10)}）`);
    if (engine?.status === 'updated') notes.push('引擎数据已一起更新');
  } else if (site?.status === 'format' && site.remoteFormat > (current.format ?? 0)) {
    notes.push('网站上的数据格式更新了，请下载新版客户端');
  } else if (site?.status === 'error') {
    notes.push(`检查数据更新失败：${site.message}（继续使用本地数据）`);
  } else if (site?.status === 'held') {
    // 网页数据和引擎数据要一起换。配套的引擎数据没拿到时两份都不换，继续用原来那一对。
    if (site.reason === 'needApp') notes.push(`有新数据，但配套的引擎数据需要新版客户端（Chaldea ${site.minimalApp}），这次先不更新`);
    else if (site.reason === 'error') notes.push(`引擎数据没下载成功（${site.message}），网页数据也先不换，下次启动再试`);
    else notes.push('网站上的数据正在更新，这次先不换，下次启动再试');
  }
  return { data, notes };
}

// 桌面版：程序本身有没有新版本（只提示，不自动更新）
export async function checkAppUpdate() {
  if (!IS_CLIENT || !REPO) return null;
  const rel = await fetchJson(`https://api.github.com/repos/${REPO}/releases/latest`);
  const latest = String(rel.tag_name || '').replace(/^v/, '');
  if (latest && cmpVersion(latest, __APP_VERSION__) > 0) return { version: latest, url: rel.html_url };
  return null;
}

function cmpVersion(a, b) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}

export function openExternal(url) {
  window.open(url, '_blank', 'noopener');
}

// 关卡编成限制：数据里没有预先取到的，选中时现场向 Atlas 取，结果存在本机
const RESTR_KEY = 'fgo-kitsuna:restr3'; // 简表格式改过就换个键（3：加了面数 waves，2026-12-11）
export function cachedRestr() {
  try { return JSON.parse(localStorage.getItem(RESTR_KEY) ?? '{}'); } catch { return {}; }
}
export async function fetchQuestRestr(id, phase) {
  const res = await fetch(ATLAS+'/nice/JP/quest/'+id+'/'+phase,{signal:AbortSignal.timeout(12000)});
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const row=await res.json();
  if(row.id!==id||row.phase!==phase||!Array.isArray(row.restrictions))throw Error('阶段或限制数据不匹配');
  const r = summarizeRestrictions(row);
  const all = cachedRestr();
  all[`${id}/${phase}`] = r;
  try { localStorage.setItem(RESTR_KEY, JSON.stringify(all)); } catch { /* 忽略 */ }
  return r;
}
