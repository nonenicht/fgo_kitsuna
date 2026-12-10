// 已验证但没占名次的方案按羁绊插在名次之间（src/ui/archive-place.js，SPEC 第 10 节 2026-12-07）
import { describe, expect, it } from 'vitest';
import { placeArchive } from '../src/ui/archive-place.js';

const e = (id, bond, extra = {}) => ({ archiveId: id, bond, scopes: ['global'], lowestTier: 'custom', ...extra });

describe('已验证方案插在名次之间', () => {
  it('按羁绊放进对应的空当：和某一名同分的放在同分那几名的最后一名下面，比最后一名低的放到最下面', () => {
    const ranked = [e('r1', 100), e('r2', 90), e('r3', 90), e('r4', 80)];
    const archive = [e('a', 95), e('b', 90), e('c', 85), e('d', 80), e('e', 79), e('r2', 90), e('top', 101)];
    const { between, above, below } = placeArchive(ranked, archive, 'global', 'custom');
    expect(between.map((g) => g.map((x) => x.archiveId))).toEqual([['a'], [], ['b', 'c'], ['d']]);
    expect(above.map((x) => x.archiveId)).toEqual(['top']);
    expect(below.map((x) => x.archiveId)).toEqual(['e']);
  });
  it('榜上已经显示的（含组内替代）、别的榜、高于当前培养档的都不放', () => {
    const ranked = [e('r1', 100, { alternatives: [e('alt', 99)] }), e('r2', 50)];
    const archive = [e('alt', 99), e('other', 70, { scopes: ['supportBack'] }), e('ok', 70)];
    const { between } = placeArchive(ranked, archive, 'global', 'custom');
    expect(between[0].map((x) => x.archiveId)).toEqual(['ok']);
    expect(placeArchive(ranked, [e('x', 70, { lowestTier: 'custom' })], 'global', 'current').between.flat()).toEqual([]);
  });
  it('特定从者模式：本人羁绊相同时按全队羁绊排', () => {
    const ranked = [e('r1', 100, { totalBond: 300 }), e('r2', 100, { totalBond: 200 })];
    const { between } = placeArchive(ranked, [e('m', 100, { totalBond: 250 })], 'global', 'custom');
    expect(between.map((g) => g.map((x) => x.archiveId))).toEqual([['m'], []]);
  });
});
