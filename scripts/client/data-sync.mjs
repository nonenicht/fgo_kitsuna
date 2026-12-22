// 桌面版的数据更新（SPEC 第 10 节 2026-12-07）。
// 两份数据：
//   网页数据：data.json + version.json，和网页版同一份（GitHub Pages 的 data/）。
//   引擎数据：Chaldea 的 dist（GitHub Pages 的 data/engine/），给战斗引擎用。
// 都是先下载到临时目录，逐个文件核对 SHA-256，全部通过才改名成正式目录；失败时继续用原来的数据。
// 引擎数据的清单 manifest.json 由我们自己生成：{ timestamp, utc, minimalApp, files: { 文件名: { size, sha256 } } }。
// Chaldea 源文件按原始字节比对其短摘要。Pages 发布后另按清单校验 SHA-256。
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const MANIFEST = 'manifest.json';
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,120}\.json$/;
const HEX64 = /^[0-9a-f]{64}$/;

/** 比较 a.b.c 形式的版本号 */
export function compareVersion(a, b) {
  const pa = String(a ?? '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b ?? '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** 给一个 Chaldea dist 目录生成清单：version.json 列出的文件，加上 version.json 本身 */
export function buildManifest(dir) {
  const ver = JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8'));
  const files = {};
  for (const name of [...Object.keys(ver.files ?? {}), 'version.json']) {
    if (!SAFE_NAME.test(name)) throw Error('Chaldea 文件名异常 ' + name);
    const b = fs.readFileSync(path.join(dir, name));
    files[name] = { size: b.length, sha256: sha256(b) };
  }
  return { timestamp: ver.timestamp, utc: ver.utc, minimalApp: ver.minimalApp, files };
}

export function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function checkManifest(m) {
  if (!m || !Number.isSafeInteger(m.timestamp) || typeof m.minimalApp !== 'string' || !m.files || typeof m.files !== 'object')
    throw Error('引擎数据清单格式不对');
  const names = Object.keys(m.files);
  if (!names.includes('version.json') || names.length > 500) throw Error('引擎数据清单不完整');
  for (const name of names) {
    const f = m.files[name];
    if (!SAFE_NAME.test(name) || !HEX64.test(f?.sha256 ?? '') || !Number.isSafeInteger(f.size) || f.size < 0 || f.size > 512 * 1024 * 1024)
      throw Error('引擎数据清单里的文件不对：' + name);
  }
  return m;
}

async function getBytes(fetchImpl, url, timeoutMs = 120000) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': 'fgo-kitsuna-client', 'Cache-Control': 'no-cache' } });
  if (res.status === 404) return null;
  if (!res.ok) throw Error(`HTTP ${res.status}：${url}`);
  return Buffer.from(await res.arrayBuffer());
}
async function getJson(fetchImpl, url) {
  const b = await getBytes(fetchImpl, url, 30000);
  return b && JSON.parse(b.toString('utf8'));
}

async function mapLimit(items, limit, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}

// 临时目录写完后改名；目标已存在（上次已经下载好）时直接用旧的。
async function commitDir(tmp, dest) {
  try {
    await fsp.rename(tmp, dest);
  } catch (e) {
    await fsp.rm(tmp, { recursive: true, force: true });
    if (!fs.existsSync(dest)) throw e;
  }
}
const tmpName = (root) => path.join(root, '.part-' + crypto.randomBytes(6).toString('hex'));

/**
 * 网页数据。current = 正在用的 version.json（version、generatedAt、chaldea）。
 * 内容版本和配套的 Chaldea 版本都没变就算最新（只有 Chaldea 变了也要更新，引擎数据才会跟着换）。
 * 返回 { status: 'none' | 'latest' | 'format' | 'updated', ... }。只下载，不切换；切换由 data-store 两份一起做。
 */
export function isNewSnapshot(a, b) {
  // 不允许任一数据源倒退。机器时钟不准或本机补检较晚时，以已知上游的进度为准。
  for (const key of ['chaldea', 'atlas']) {
    if (Number.isSafeInteger(b[key]?.timestamp) &&
        (!Number.isSafeInteger(a[key]?.timestamp) || a[key].timestamp < b[key].timestamp)) return false;
  }
  // 旧清单缺少 Atlas 标记时无法证明两个来源都不落后，仍采用原来的生成时间规则。
  const newer = ['chaldea', 'atlas'].every(k => Number.isSafeInteger(b[k]?.timestamp)) &&
    (a.chaldea.timestamp > b.chaldea.timestamp || a.atlas.timestamp > b.atlas.timestamp);
  return newer || String(a.generatedAt ?? '') > String(b.generatedAt ?? '');
}

export async function syncSiteData({ base, current, root, format, fetchImpl = fetch }) {
  const v = await getJson(fetchImpl, base + 'version.json');
  if (!v) return { status: 'none' };
  if (v.format !== format) return { status: 'format', remoteFormat: v.format ?? null };
  const same = v.version === current.version && v.chaldea?.timestamp === current.chaldea?.timestamp && v.atlas?.hash === current.atlas?.hash;
  if (same || !isNewSnapshot(v, current)) return { status: 'latest' };
  if (!/^[0-9a-f]{6,40}$/.test(v.version ?? '') || !HEX64.test(v.sha256 ?? '') || !Number.isSafeInteger(v.chaldea?.timestamp))
    throw Error('网页数据的版本信息不对');
  const bytes = await getBytes(fetchImpl, base + 'data.json');
  if (!bytes) throw Error('网站上缺少 data.json');
  if (sha256(bytes) !== v.sha256) throw Error('下载的 data.json 校验不通过');
  const data = JSON.parse(bytes.toString('utf8'));
  if (data.version !== v.version || data.generatedAt !== v.generatedAt || data.format !== format ||
      data.chaldea?.timestamp !== v.chaldea.timestamp) throw Error('data.json 和版本信息对不上');
  await fsp.mkdir(root, { recursive: true });
  const tmp = tmpName(root), dest = path.join(root, v.version + '-' + v.chaldea.timestamp + (v.atlas?.timestamp > 0 ? '-' + Number(v.atlas.timestamp) + '-' + v.sha256.slice(0, 16) : ''));
  await fsp.mkdir(tmp);
  await fsp.writeFile(path.join(tmp, 'data.json'), bytes);
  await fsp.writeFile(path.join(tmp, 'version.json'), JSON.stringify(v));
  await commitDir(tmp, dest);
  return { status: 'updated', dir: dest, version: v };
}

/**
 * 引擎数据。current = { dir, manifest }（正在用的目录和清单），appVersion = 引擎对应的 Chaldea 版本。
 * want：要和新网页数据配套的 Chaldea 时间戳；网站上的引擎数据不是这一版（比如网站正在更新）就返回 mismatch。
 * 有变化的文件才下载，没变的从当前目录复制。只下载，不切换。
 */
export async function syncEngineData({ base, current, root, appVersion, want, fetchImpl = fetch, onProgress }) {
  const remote = await getJson(fetchImpl, base + 'engine/' + MANIFEST);
  if (!remote) return { status: 'none' };
  checkManifest(remote);
  if (want != null && remote.timestamp !== want) return { status: 'mismatch', timestamp: remote.timestamp, want };
  if (want == null && !(remote.timestamp > (current.manifest?.timestamp ?? 0))) return { status: 'latest' };
  if (compareVersion(remote.minimalApp, appVersion) > 0) return { status: 'needApp', minimalApp: remote.minimalApp };
  await fsp.mkdir(root, { recursive: true });
  const tmp = tmpName(root), dest = path.join(root, String(remote.timestamp));
  await fsp.mkdir(tmp);
  try {
    const names = Object.keys(remote.files);
    let downloaded = 0, bytes = 0, done = 0;
    await mapLimit(names, 4, async (name) => {
      const want = remote.files[name], old = current.manifest?.files?.[name];
      const cached = old?.sha256 === want.sha256 && current.dir ?
        await fsp.readFile(path.join(current.dir, name)).catch(() => null) : null;
      if (cached && cached.length === want.size && sha256(cached) === want.sha256) {
        await fsp.writeFile(path.join(tmp, name), cached);
      } else {
        const b = await getBytes(fetchImpl, base + 'engine/' + name);
        if (!b) throw Error('网站上缺少引擎数据文件 ' + name);
        if (b.length !== want.size || sha256(b) !== want.sha256) throw Error('引擎数据文件校验不通过 ' + name);
        await fsp.writeFile(path.join(tmp, name), b);
        downloaded++;
        bytes += b.length;
      }
      onProgress?.(++done, names.length);
    });
    await fsp.writeFile(path.join(tmp, MANIFEST), JSON.stringify(remote));
    await commitDir(tmp, dest);
    return { status: 'updated', dir: dest, manifest: remote, downloaded, bytes };
  } catch (e) {
    await fsp.rm(tmp, { recursive: true, force: true });
    throw e;
  }
}

/** 从 Chaldea 官方地址下载完整 dist（GitHub Actions 用），按字节原样保存，再写清单 */
export async function fetchChaldea(dest, { base = 'https://data.chaldea.center/', fetchImpl = fetch, log = console.log, reuse } = {}) {
  const verBytes = await getBytes(fetchImpl, base + 'version.json');
  if (!verBytes) throw Error('Chaldea 没有 version.json');
  const ver = JSON.parse(verBytes.toString('utf8'));
  await fsp.mkdir(dest, { recursive: true });
  const names = Object.keys(ver.files);
  if (!names.length || names.length > 499) throw Error('Chaldea 清单异常');
  const old = reuse && readJson(path.join(reuse, 'version.json'));
  let n = 0;
  await mapLimit(names, 6, async (name) => {
    if (!SAFE_NAME.test(name)) throw Error('Chaldea 文件名异常 ' + name);
    const m = ver.files[name];
    const matches = b => {
      const hash = crypto.createHash('md5').update(b).digest('hex');
      return [[m.minSize, m.minHash], [m.size, m.hash]].some(([size, h]) =>
        size === b.length && /^[0-9a-f]{6,32}$/.test(h ?? '') && hash.startsWith(h));
    };
    if (old?.files?.[name]?.minHash === m.minHash && reuse) {
      const b = await fsp.readFile(path.join(reuse, name)).catch(() => null);
      if (b && matches(b)) {
        await fsp.writeFile(path.join(dest, name), b);
        return;
      }
    }
    for (let i = 1; ; i++) {
      try {
        const b = await getBytes(fetchImpl, base + name);
        if (!b) throw Error('缺少文件');
        // Chaldea 服务器给的是精简格式。大小对得上才算下载完整。
        if (!matches(b)) throw Error('文件大小或摘要不符');
        JSON.parse(b.toString('utf8'));
        await fsp.writeFile(path.join(dest, name), b);
        break;
      } catch (e) {
        if (i >= 4) throw Error(`下载 Chaldea 文件失败 ${name}：${e.message}`);
        await new Promise((r) => setTimeout(r, 1500 * i));
      }
    }
    if (++n % 10 === 0) log(`Chaldea 数据 ${n}/${names.length}`);
  });
  await fsp.writeFile(path.join(dest, 'version.json'), verBytes);
  const manifest = buildManifest(dest);
  await fsp.writeFile(path.join(dest, MANIFEST), JSON.stringify(manifest));
  return manifest;
}
