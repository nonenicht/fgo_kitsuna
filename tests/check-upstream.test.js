// GitHub 每小时检查上游（scripts/check-upstream.mjs，用户 2026-12-09）：只有上游比网站新才重新生成。
import { it, expect } from 'vitest';
import { decide, pagesBase } from '../scripts/check-upstream.mjs';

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

it('上游取不到时不生成，下个小时再查（免得上游故障时每小时都跑失败）', () => {
  expect(decide({ pages, chaldea: null, atlas }).changed).toBe(false);
  expect(decide({ pages, chaldea, atlas: null }).changed).toBe(false);
});

it('网站数据地址和桌面版 client.json 的 updateBase 相同', () => {
  expect(pagesBase('NoneNicht/fgo_kitsuna')).toBe('https://nonenicht.github.io/fgo_kitsuna/data/');
  expect(pagesBase('')).toBe('');
  expect(pagesBase(undefined)).toBe('');
});
