// GitHub Actions 每小时跑一次（pages.yml）：上游（Atlas 日服、Chaldea）有没有比网站上的数据新。
// 有更新才重新生成数据并发布；没有就几十秒结束，不生成、不发布。
// 用户（SPEC 第 10 节 2026-12-09）：上游有时下午更新，每天一次不够；改成每小时检查一次。
// 用法：node scripts/check-upstream.mjs [网站数据地址]，结果写进 $GITHUB_OUTPUT 的 changed=true/false。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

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
 * 上游取不到时不生成（下个小时再查），免得上游出故障时每小时都跑失败。
 */
export function decide({ pages, chaldea, atlas }) {
  if (!chaldea?.timestamp || !atlas?.hash) return { changed: false, reason: '上游取不到，下个小时再查' };
  if (!pages) return { changed: true, reason: '网站上还没有数据' };
  if (pages.chaldea?.timestamp !== chaldea.timestamp) return { changed: true, reason: `Chaldea 更新了（${pages.chaldea?.timestamp ?? '无'} → ${chaldea.timestamp}）` };
  if (pages.atlas?.hash !== atlas.hash) return { changed: true, reason: `Atlas 更新了（${pages.atlas?.hash ?? '无'} → ${atlas.hash}）` };
  return { changed: false, reason: '上游没有更新' };
}

async function getJson(url) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'fgo-kitsuna-data-builder', 'Cache-Control': 'no-cache' } });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function main() {
  const base = process.argv[2] || pagesBase(process.env.GITHUB_REPOSITORY);
  const [pages, chaldea, info] = await Promise.all([
    base ? getJson(base + 'version.json') : null,
    getJson(CHALDEA_VERSION),
    getJson(ATLAS_INFO),
  ]);
  const r = decide({ pages, chaldea, atlas: info?.JP });
  console.log((r.changed ? '需要重新生成：' : '不用生成：') + r.reason);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${r.changed}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
