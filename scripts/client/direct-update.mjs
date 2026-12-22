// GitHub Pages 的发布可能排队。启动时比较两个上游版本，只有确实落后时才运行同一套数据生成器。
// 工作线程只使用客户端自带的代码，数据源固定，不读取账号或凭据。
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { ATLAS_INFO, CHALDEA_VERSION, getJson, decide } from '../check-upstream.mjs';
import { compareVersion, fetchChaldea, readJson } from './data-sync.mjs';

function rebuild(refresh, log) {
  return new Promise((resolve, reject) => {
    const url = new URL(import.meta.url.endsWith('.mjs') ? '../build-data.mjs' : './data-rebuild.js', import.meta.url);
    const worker = new Worker(url, { workerData: { refresh }, stdout: true, stderr: true, execArgv: [] });
    const timer = setTimeout(() => {
      worker.terminate().then(() => reject(Error('补检生成超时')), reject);
    }, 360000);
    for (const stream of [worker.stdout, worker.stderr]) stream.on('data', line => log(String(line).trim()));
    worker.once('error', reject);
    worker.once('exit', code => {
      clearTimeout(timer);
      if (code) reject(Error('本地数据生成失败'));
      else resolve();
    });
  });
}

export async function directUpdate({ cur, siteRoot, engineRoot, engineApp, format, fetchImpl, log = () => {}, generate = rebuild }) {
  const opts = { fetchImpl, retries: 1, timeout: 6500 };
  const [chaldea, info] = await Promise.all([getJson(CHALDEA_VERSION, opts), getJson(ATLAS_INFO, opts)]);
  const atlas = info?.JP, pages = cur.site.version;
  const check = decide({ pages, chaldea, atlas });
  if (check.failed) throw Error(check.reason);
  if (!check.changed) return null;
  if (compareVersion(chaldea.minimalApp, engineApp) > 0) return {
    site: { status: 'held', reason: 'needApp', minimalApp: chaldea.minimalApp },
    engine: { status: 'needApp', minimalApp: chaldea.minimalApp },
  };
  log('启动补检发现新数据，后台生成：' + check.reason);
  await fs.mkdir(siteRoot, { recursive: true });
  const tmp = await fs.mkdtemp(path.join(siteRoot, '.part-'));
  try {
    const fresh = chaldea.timestamp !== cur.engine.manifest?.timestamp;
    const engine = fresh ? path.join(tmp, 'engine') : cur.engine.dir;
    const manifest = fresh ? await fetchChaldea(engine, { fetchImpl, log, reuse: cur.engine.dir }) : cur.engine.manifest;
    if (manifest.timestamp !== chaldea.timestamp || compareVersion(manifest.minimalApp, engineApp) > 0)
      throw Error('更新期间引擎数据版本变化');
    const out = path.join(tmp, 'site');
    await generate({ out, engine, previous: path.join(cur.site.dir, 'data.json'),
      cache: path.join(tmp, 'cache') }, log);
    const version = readJson(path.join(out, 'version.json'));
    const bytes = await fs.readFile(path.join(out, 'data.json'));
    const data = JSON.parse(bytes.toString('utf8'));
    if (version?.format !== format || version.atlas?.hash !== atlas.hash ||
        version.chaldea?.timestamp !== manifest.timestamp || data.chaldea?.timestamp !== manifest.timestamp ||
        data.format !== format || data.version !== version.version || data.generatedAt !== version.generatedAt ||
        !data.quests?.length || !data.servants?.length || (format >= 7 && !data.farming?.length) || !data.eventBond || !Array.isArray(data.bondCampaigns) ||
        version.sha256 !== crypto.createHash('sha256').update(bytes).digest('hex')) throw Error('补检数据不完整或版本不匹配');
    const suffix = '-local-' + crypto.randomBytes(6).toString('hex');
    const siteDir = path.join(siteRoot, String(manifest.timestamp) + suffix);
    const engineDir = fresh ? path.join(engineRoot, String(manifest.timestamp) + suffix) : engine;
    if (fresh) {
      await fs.mkdir(engineRoot, { recursive: true });
      await fs.rename(engine, engineDir);
    }
    await fs.rename(out, siteDir);
    return { site: { status: 'updated', dir: siteDir, version, reason: 'direct' },
      engine: fresh ? { status: 'updated', dir: engineDir, manifest } : { ...cur.engine, status: 'latest' } };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}
