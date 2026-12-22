// GitHub Actions 每小时多次检查 Atlas 日服和 Chaldea 的更新。
// 有更新才重新生成数据并发布；没有就几十秒结束，不生成、不发布。
// 用户（SPEC 第 10 节 2026-12-09）：上游有时下午更新，每天一次不够；改成每小时检查一次。
// 用法：node scripts/check-upstream.mjs [网站数据地址]，结果写进 $GITHUB_OUTPUT 的 changed=true/false。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { compareExports } from './atlas-exports.mjs';
import { DATA_FORMAT, PUBLISHED_FORMATS, channel } from '../src/dataFormat.js';

export const ATLAS_INFO = 'https://api.atlasacademy.io/info';
export const CHALDEA_VERSION = 'https://data.chaldea.center/version.json';

/** 网站数据地址：https://<owner>.github.io/<repo>/data/（和桌面版 client.json 的 updateBase 相同） */
export function pagesBase(repo) {
  if (!repo || !repo.includes('/')) return '';
  const [owner, name] = repo.split('/');
  return `https://${owner.toLowerCase()}.github.io/${name}/data/`;
}

/**
 * 判断要不要重新生成。
 * pages：网站上的 version.json（取不到为 null）；chaldea：Chaldea 的 version.json；atlas：Atlas /info 里的 JP 一项。
 * 取不到上游时不发布。调用方重试后仍失败就报告检查出错。
 */
export function decide({ pages, chaldea, atlas, engine, format }) {
  if (!Number.isSafeInteger(chaldea?.timestamp) || !atlas?.hash) return { changed: false, failed: true, reason: '未能确认上游版本' };
  if (!pages) return { changed: true, reason: '网站上还没有数据' };
  if (chaldea.timestamp < pages.chaldea?.timestamp || (atlas.hash !== pages.atlas?.hash && atlas.timestamp < pages.atlas?.timestamp))
    return { changed: false, failed: true, reason: '上游版本暂时落后，拒绝回退' };
  if (format != null && pages.format !== format) return { changed: true, reason: '数据格式有变化' };
  if (engine !== undefined && (!engine?.files?.['version.json'] || engine.timestamp !== pages.chaldea?.timestamp))
    return { changed: true, reason: '网站引擎清单缺失或不配套' };
  if (pages.chaldea?.timestamp !== chaldea.timestamp) return { changed: true, reason: `Chaldea 更新了（${pages.chaldea?.timestamp ?? '无'} → ${chaldea.timestamp}）` };
  if (pages.atlas?.hash !== atlas.hash) return { changed: true, reason: `Atlas 更新了（${pages.atlas?.hash ?? '无'} → ${atlas.hash}）` };
  return { changed: false, reason: '上游没有更新' };
}

export async function getJson(url, { fetchImpl = fetch, retries = 2, timeout = 15000, optional = false, delay = 1500 } = {}) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeout), headers: { 'User-Agent': 'fgo-kitsuna-data-builder', 'Cache-Control': 'no-cache' } });
      if (optional && res.status === 404) return null;
      if (!res.ok) throw Error('HTTP ' + res.status + ' ' + url);
      return await res.json();
    } catch (e) {
      if (i >= retries) throw e;
      await new Promise(r => setTimeout(r, delay * (i + 1)));
    }
  }
}

// 定时检查也验证旧客户端路径。发布过程中若只缓存到一半，下一轮会再次生成。
export async function checkChannels(base, { build, ...opts } = {}) {
  if (!base) return { changed: true, reason: '缺少站点地址' };
  const rows = await Promise.all(PUBLISHED_FORMATS.map(async format => {
    const root = base + channel(format);
    const [pages, engine] = await Promise.all(['version.json', 'engine/manifest.json'].map(file =>
      getJson(root + file, { ...opts, optional: true })));
    return { format, pages, engine };
  }));
  const cur = rows.find(x => x.format === DATA_FORMAT);
  const bad = rows.find(({ format, pages, engine }) => !pages || pages.format !== format ||
    !/^[a-f0-9]{64}$/.test(pages.sha256) || pages.build !== cur.pages?.build || (build && pages.build !== build) ||
    pages.generatedAt !== cur.pages?.generatedAt || pages.atlas?.hash !== cur.pages?.atlas?.hash ||
    pages.chaldea?.timestamp !== cur.pages?.chaldea?.timestamp || !engine?.files?.['version.json'] ||
    engine.timestamp !== pages.chaldea?.timestamp);
  return { ...cur, changed: !!bad, reason: bad ? '检查兼容数据或网页代码，需补发格式 ' + bad.format : '' };
}

async function main() {
  const base = process.argv[2] || pagesBase(process.env.GITHUB_REPOSITORY);
  const [channels, chaldea, info] = await Promise.all([
    checkChannels(base, { build: process.env.GITHUB_SHA }),
    getJson(CHALDEA_VERSION),
    getJson(ATLAS_INFO),
  ]);
  const upstream = decide({ ...channels, chaldea, atlas: info?.JP, format: DATA_FORMAT });
  if (upstream.failed) throw Error(upstream.reason);
  const r = upstream.changed ? upstream : channels.changed ? channels : await compareExports(channels.pages.atlas?.files);
  console.log((r.changed ? '需要重新生成：' : '不用生成：') + r.reason);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${r.changed}\n`);
}

// 此模块也被打进桌面启动器，SEA 入口使用同步 require，不能在模块顶层 await。
if (import.meta.url.endsWith('/check-upstream.mjs') && import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch(e => { console.error(e); process.exitCode = 1; });
}
