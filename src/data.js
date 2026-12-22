// 数据加载与更新。
//   网页版：直接读同一站点的 data/data.json（GitHub Pages 按上游变动发布）。
//   桌面版（scripts/client/）：本机服务启动时到 GitHub Pages 下载新数据（网页数据 + 引擎数据），
//                页面从本机服务读 data/data.json，再问 /__client/update 有没有换新（SPEC 第 10 节 2026-12-07）。
import { channel, DATA_FORMAT } from './dataFormat.js';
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

async function fetchJson(url, signal) {
  const res = await fetch(url, { cache: 'no-cache', signal });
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
// 网页版和桌面版都读同一站点的 data/data.json（桌面版由本机服务给出当前在用的那份）
export async function loadInitialData() {
  // 本地和打包的客户端用随包路径，Pages 根地址则留给固定访问它的历史客户端。
  const dir = !IS_CLIENT && import.meta.env.VITE_KITSUNA_PAGES === '1' ? channel(DATA_FORMAT) : '';
  return fetchJson('./data/' + dir + 'data.json');
}

// 桌面版：本机服务启动时已经在后台检查并下载了新数据，这里取结果。网页数据换了就重新读一次。
// 返回 { data: 新数据或 null, notes: 要提示的话 }
export async function checkClientUpdate(current, force = false) {
  const res = await fetch('/__client/update', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ force }) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const { site, engine, checkedAt, nextCheckAt, githubStatus, fallbackFailed } = await res.json();
  const notes = [];
  let data = null;
  // 本机服务已做配套与防回退检查。重新打开、后台更新或手动补检后只在实际版本变化时读大文件。
  if (site?.version && (site.version !== current.version || site.generatedAt !== current.generatedAt || current.unavailable)) {
    const loaded = await fetchJson('./data/data.json');
    if (loaded.version !== site.version || loaded.generatedAt !== site.generatedAt) throw Error('数据正在切换，请稍后重试');
    data = loaded;
  }
  switch (site?.status) {
    case 'updated':
      notes.push(site.reason === 'direct' ? '已从游戏数据源补齐更新' : '已从 GitHub 更新游戏数据');
      if (githubStatus && githubStatus !== 'latest') notes.push('本次 GitHub 未提供可用的新数据');
      if (engine?.status === 'updated') notes.push('配套引擎数据已更新');
      break;
    case 'latest':
      if (force) notes.push('游戏数据与 GitHub 一致或本地更新');
      break;
    case 'off': notes.push('此客户端未配置更新地址'); break;
    case 'none': notes.push('GitHub 数据暂不可用，保留本地数据'); break;
    case 'format': notes.push('GitHub 数据格式不匹配，保留本地数据'); break;
    case 'error': notes.push('检查 GitHub 数据失败，保留本地数据（' + site.message + '）'); break;
    case 'held':
      if (site.reason === 'needApp') notes.push('配套引擎要求 Chaldea ' + site.minimalApp + '，请升级客户端');
      else if (site.reason === 'error') notes.push('引擎数据下载失败，保留原有数据（' + site.message + '）');
      else notes.push('GitHub 数据尚未配套，保留原有数据');
      break;
    default: throw Error('本机服务未返回检查结果');
  }
  if (fallbackFailed) notes.push('独立数据源补检未完成');
  if (nextCheckAt - checkedAt === 300000) notes.push('5 分钟后自动重试');
  return { data, notes, checkedAt, nextCheckAt };
}

// 桌面版：程序本身有没有新版本（只提示，不自动更新）
export async function checkAppUpdate() {
  if (!IS_CLIENT || !REPO) return null;
  const rel = await fetchJson(`https://api.github.com/repos/${REPO}/releases/latest`, AbortSignal.timeout(12000));
  const latest = String(rel.tag_name || '').replace(/^v/, '');
  if (!latest) throw Error('GitHub 未返回版本信息');
  if (cmpVersion(latest, __APP_VERSION__) > 0) return { version: latest, url: rel.html_url };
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
