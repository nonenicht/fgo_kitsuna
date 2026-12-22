import { expect, it, describe } from 'vitest';
import { PUBLISHED_FORMATS, channel, DATA_FORMAT } from '../src/dataFormat.js';
import { legacyView } from '../scripts/data-compat.mjs';
import { checkChannels } from '../scripts/check-upstream.mjs';
import { isNewSnapshot } from '../scripts/client/data-sync.mjs';

const ids = arr => arr.map(x => x.id);
const original = {
  servants: [{ id: 1, forms: [{ t: [5] }, { t: [5], cost: 16 }] }],
  quests: [{ id: 910, source: 'fingerprint', r: { 1: { v: 2, waves: 3, allow: [[5]] } } }, { id: 911 }],
  wars: { 14: { jp: 'a', ev: 1, groups: [7] } }, ces: [{ id: 99, ev: 1 }],
  farming: [{id: 1}], eventBond: {1: {}}, eventBondShopNames: {}, bondCampaigns: [], mysticCodes: {1:{}},
};
describe('旧程序持续接收新内容', () => {
  it('稳定地址不跟随应用版本，原路径留给 0.1.x 和 1.3.1', () => {
    expect(PUBLISHED_FORMATS.map(channel)).toEqual(['compat/2/', 'compat/3/', 'compat/4/', 'compat/5/', '', 'compat/7/']);
    expect(() => channel(1)).toThrow();
    expect(() => legacyView(original, DATA_FORMAT, [])).toThrow();
  });
  for (const format of PUBLISHED_FORMATS.filter(x => x !== DATA_FORMAT)) {
    it('格式 ' + format + ' 保留 ID、限制和旧形态分组，不污染主数据', () => {
      const input = structuredClone(original), old = [{id:1, forms:[{t:[5]}]}];
      const view = legacyView(input, format, old);
      expect(view.servants).toEqual(old);
      for (const k of ['servants','quests','ces']) expect(ids(view[k])).toEqual(ids(input[k]));
      expect(view.quests[0].r[1]).toMatchObject({ v: 2, allow: [[5]] });
      expect('waves' in view.quests[0].r[1]).toBe(format >= 4);
      expect('source' in view.quests[0]).toBe(format >= 5);
      expect('ev' in view.wars[14]).toBe(format >= 3);
      expect('ev' in view.ces[0]).toBe(format >= 3);
      expect('mysticCodes' in view).toBe(format >= 3);
      expect('eventBond' in view).toBe(format >= 5);
      expect('bondCampaigns' in view).toBe(format >= 6);
      expect('groups' in view.wars[14]).toBe(format >= 6);
      expect('farming' in view).toBe(false);
      expect(input).toEqual(original);
    });
  }
  it('兼容目录缺失、错批、错引擎或代码更新都需要重新发布', async () => {
    const site = new Map();
    for (const format of PUBLISHED_FORMATS) {
      const base = 'site/' + channel(format);
      site.set(base+'version.json', { format, sha256:'d'.repeat(64), generatedAt: 'day', build:'commit', chaldea:{timestamp:1}, atlas:{hash:'a'} });
      site.set(base+'engine/manifest.json', { timestamp:1, files:{'version.json':{}} });
    }
    const check = (build='commit') => checkChannels('site/', { build, fetchImpl: async url =>
      site.has(url) ? Response.json(site.get(url)) : new Response(null,{status:404}) });
    expect((await check()).changed).toBe(false);
    expect((await check('updated')).changed).toBe(true);
    const old = site.get('site/compat/3/version.json');
    old.generatedAt = 'yesterday';
    expect((await check()).changed).toBe(true);
    old.generatedAt = 'day';
    site.get('site/compat/2/engine/manifest.json').timestamp = 2;
    expect((await check()).changed).toBe(true);
    site.delete('site/compat/7/version.json');
    expect((await check()).changed).toBe(true);
  });
  it('交叉更新时不降级任一来源，机器时间靠后不会挡住上游新数据', () => {
    const v = (a,c,g) => ({atlas:{timestamp:a},chaldea:{timestamp:c},generatedAt:g});
    const prev = v(100,150,'2027');
    expect(isNewSnapshot(v(101,150,'2026'),prev)).toBe(true);
    expect(isNewSnapshot(v(99,151,'2028'),prev)).toBe(false);
    expect(isNewSnapshot(v(101,149,'2028'),prev)).toBe(false);
    expect(isNewSnapshot(v(100,150,'2026'),prev)).toBe(false);
    expect(isNewSnapshot(v(100,150,'2028'),prev)).toBe(true);
  });
});
