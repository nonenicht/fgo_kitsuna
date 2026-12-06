// 数据加载与更新。
//   网页版：直接读同一站点的 data/data.json（GitHub Pages 每天重新发布，打开就是最新）。
//   Tauri 客户端：先用本地缓存（或安装包里自带的数据）启动，再到 GitHub Pages 检查 version.json，
//                有新版本就下载、缓存并切换（SPEC 第 2 节、10.6）。
import { summarizeRestrictions } from './core/quest.js';

export const REPO = import.meta.env.VITE_GITHUB_REPO || ''; // 形如 owner/fgo_kitsuna，CI 构建时注入
export const IS_TAURI = typeof window !== 'undefined' && !!(window.__TAURI_INTERNALS__ || window.__TAURI__);
export const REMOTE_BASE = REPO ? `https://${REPO.split('/')[0].toLowerCase()}.github.io/${REPO.split('/')[1]}/data/` : '';
const CACHE_KEY = 'fgo-kitsuna:data';
const ATLAS = 'https://api.atlasacademy.io';

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// 客户端缓存的数据有好几 MB，放 IndexedDB（localStorage 只有 5MB 左右）
function idb() {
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
async function readCache() {
  try { return await idbGet(CACHE_KEY); } catch { return null; }
}

function newer(a, b) {
  // 用生成时间比较新旧
  return !b || (a && a.generatedAt > b.generatedAt);
}

export async function loadInitialData() {
  const bundled = await fetchJson('./data/data.json');
  if (!IS_TAURI) return bundled;
  localStorage.removeItem(CACHE_KEY); // 旧版本放在 localStorage 里的缓存
  const cached = await readCache();
  return newer(cached, bundled) ? cached : bundled;
}

// 只有 Tauri 客户端需要：检查并下载新数据。返回新数据或 null。
export async function checkDataUpdate(current) {
  if (!IS_TAURI || !REMOTE_BASE) return null;
  const v = await fetchJson(REMOTE_BASE + 'version.json');
  if (v.version === current.version) return null;
  const data = await fetchJson(REMOTE_BASE + 'data.json');
  if (!newer(data, current)) return null;
  try { await idbSet(CACHE_KEY, data); } catch { /* 存不下就只用这一次 */ }
  return data;
}

// 只有 Tauri 客户端需要：程序本身有没有新版本（只提示，不自动更新）
export async function checkAppUpdate() {
  if (!IS_TAURI || !REPO) return null;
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
  const opener = window.__TAURI__?.opener;
  if (opener?.openUrl) opener.openUrl(url);
  else window.open(url, '_blank', 'noopener');
}

// 关卡编成限制：数据里没有预先取到的，选中时现场向 Atlas 取，结果存在本机
const RESTR_KEY = 'fgo-kitsuna:restr2'; // 简表格式改过就换个键
export function cachedRestr() {
  try { return JSON.parse(localStorage.getItem(RESTR_KEY) ?? '{}'); } catch { return {}; }
}
export async function fetchQuestRestr(id, phase) {
  const res = await fetch(`${ATLAS}/nice/JP/quest/${id}/${phase}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const r = summarizeRestrictions(await res.json());
  const all = cachedRestr();
  all[`${id}/${phase}`] = r;
  try { localStorage.setItem(RESTR_KEY, JSON.stringify(all)); } catch { /* 忽略 */ }
  return r;
}
