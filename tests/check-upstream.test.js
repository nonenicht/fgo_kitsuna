// GitHub 每小时检查上游（scripts/check-upstream.mjs，用户 2026-12-09）：只有上游比网站新才重新生成。
import { it, expect } from 'vitest';
import { decide, pagesBase, getJson } from '../scripts/check-upstream.mjs';

const chaldea = { timestamp: 200 };
const atlas = { hash: 'abc', timestamp: 300 };
const pages = { chaldea: { timestamp: 200 }, atlas: { hash: 'abc', timestamp: 300 } };

it('上游和网站一样就不生成', () => {
  expect(decide({ pages, chaldea, atlas }).changed).toBe(false);
});

it('Chaldea 或 Atlas 任一更新就生成；网站上还没有数据或没有记 Atlas 版本也生成', () => {
  expect(decide({ pages, chaldea: { timestamp: 201 }, atlas }).changed).toBe(true);
  expect(decide({ pages, chaldea, atlas: { hash: 'abd', timestamp: 301 } }).changed).toBe(true);
  expect(decide({ pages: null, chaldea, atlas }).changed).toBe(true);
  expect(decide({ pages: { chaldea: { timestamp: 200 } }, chaldea, atlas }).changed).toBe(true);
});

it('上游取不到时不生成，不能声称检查成功', () => {
  expect(decide({ pages, chaldea: null, atlas }).failed).toBe(true);
  expect(decide({ pages, chaldea: null, atlas }).changed).toBe(false);
  expect(decide({ pages, chaldea, atlas: null }).changed).toBe(false);
});

it('引擎没有配套、格式变更时重建，旧上游不覆盖网站', () => {
  expect(decide({ pages, chaldea, atlas, engine: null }).changed).toBe(true);
  expect(decide({ pages, chaldea, atlas, engine: { timestamp: 100, files: { 'version.json': {} } } }).changed).toBe(true);
  expect(decide({ pages, chaldea, atlas, format: 9 }).changed).toBe(true);
  expect(decide({ pages, chaldea: { timestamp: 199 }, atlas }).failed).toBe(true);
});

it('重试临时故障，但不会把持续失败当作没有更新', async () => {
  let n = 0;
  const fetchImpl = async () => ++n === 3 ? Response.json(chaldea) : new Response(null, { status: 503 });
  await expect(getJson('mock', { fetchImpl, delay: 0 })).resolves.toEqual(chaldea);
  await expect(getJson('mock', { fetchImpl, delay: 0 })).rejects.toThrow(/503/);
  expect(n).toBe(6);
});

it('网站数据地址和桌面版 client.json 的 updateBase 相同', () => {
  expect(pagesBase('NoneNicht/fgo_kitsuna')).toBe('https://nonenicht.github.io/fgo_kitsuna/data/');
  expect(pagesBase('')).toBe('');
  expect(pagesBase(undefined)).toBe('');
});
