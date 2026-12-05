// 数据加载与更新。
//   网页版：直接读同一站点的 data/data.json（GitHub Pages 每天重新发布，打开就是最新）。
//   Tauri 客户端：先用本地缓存（或安装包里自带的数据）启动，再到 GitHub Pages 检查 version.json，
//                有新版本就下载、缓存并切换（SPEC 第 2 节、10.6）。
export const REPO = import.meta.env.VITE_GITHUB_REPO || ''; // 形如 owner/fgo_kitsuna，CI 构建时注入
export const IS_TAURI = typeof window !== 'undefined' && !!(window.__TAURI_INTERNALS__ || window.__TAURI__);
export const REMOTE_BASE = REPO ? `https://${REPO.split('/')[0].toLowerCase()}.github.io/${REPO.split('/')[1]}/data/` : '';
const CACHE_KEY = 'fgo-kitsuna:data';

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function readCache() {
  try { const t = localStorage.getItem(CACHE_KEY); return t ? JSON.parse(t) : null; } catch { return null; }
}

function newer(a, b) {
  // 用生成时间比较新旧
  return !b || (a && a.generatedAt > b.generatedAt);
}

export async function loadInitialData() {
  const bundled = await fetchJson('./data/data.json');
  if (!IS_TAURI) return bundled;
  const cached = readCache();
  return newer(cached, bundled) ? cached : bundled;
}

// 只有 Tauri 客户端需要：检查并下载新数据。返回新数据或 null。
export async function checkDataUpdate(current) {
  if (!IS_TAURI || !REMOTE_BASE) return null;
  const v = await fetchJson(REMOTE_BASE + 'version.json');
  if (v.version === current.version) return null;
  const data = await fetchJson(REMOTE_BASE + 'data.json');
  if (!newer(data, current)) return null;
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch { /* 空间不够就只用这一次 */ }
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
