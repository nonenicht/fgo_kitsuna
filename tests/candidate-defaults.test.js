// 候选从者的默认按面数定（SPEC 第 10 节 2026-12-11：冠位战、单面本三层全选；多面本和不知道几面的第一层；随时可改）
import { describe, it, expect } from 'vitest';
import { questCandidates, defaultCandidates, questWaves, waveKey, withQuestCandidates } from '../src/solver/practicalSettings.js';
import { summarizeRestrictions } from '../src/core/quest.js';

const all = [true, true, true], first = [true, false, false];
describe('简表里的面数', () => {
  it('每一面都有敌人才记面数，和引擎读关卡时一样；没有 stages 或某一面没有敌人就不记', () => {
    const stage = (n) => ({ enemies: Array.from({ length: n }, () => ({})) });
    expect(summarizeRestrictions({ restrictions: [], stages: [stage(3), stage(1), stage(2)] }).waves).toBe(3);
    expect(summarizeRestrictions({ restrictions: [], stages: [stage(1)] }).waves).toBe(1);
    expect(summarizeRestrictions({ restrictions: [], stages: [stage(1), stage(0)] }).waves).toBeUndefined();
    expect(summarizeRestrictions({ restrictions: [], stages: [] }).waves).toBeUndefined();
    expect(summarizeRestrictions({ restrictions: [] }).waves).toBeUndefined();
  });
});
describe('这关有几面', () => {
  const q = { id: 7, r: { 1: { v: 2, waves: 3 }, 2: { v: 2 } } };
  it('数据里的简表、页面读到的简表；都没有就不知道', () => {
    expect(questWaves({ s: {}, quest: q, phase: 1 })).toBe(3);
    expect(questWaves({ s: {}, quest: q, phase: 2 })).toBeNull();
    expect(questWaves({ s: {}, quest: { id: 8 }, phase: 1, restr: { v: 2, waves: 1 } })).toBe(1);
    expect(questWaves({ s: {}, quest: null, phase: 1 })).toBeNull();
  });
  it('选了别的敌方版本：简表的面数不算（那是默认版本的）；开算时发现的按版本记', () => {
    expect(questWaves({ s: {}, quest: q, phase: 1, enemyHash: 'abc' })).toBeNull();
    const s = { questWaves: { [waveKey(7, 1, 'abc')]: 1, [waveKey(7, 2, null)]: 1 } };
    expect(questWaves({ s, quest: q, phase: 1, enemyHash: 'abc' })).toBe(1);
    expect(questWaves({ s, quest: q, phase: 2 })).toBe(1);
    expect(waveKey(7, 2, null)).toBe('7/2/default');
  });
});
describe('没设过时的默认', () => {
  it('冠位战、单面本三层全选；多面本、不知道几面（包括多面的白纸化地球）只用第一层', () => {
    expect(defaultCandidates({ id: 1, kind: 'grand' }, 3)).toEqual({ tiers: all, why: 'grand' });
    expect(defaultCandidates({ id: 1 }, 1)).toEqual({ tiers: all, why: 'single' });
    expect(defaultCandidates({ id: 1, kind: 'ordeal' }, 1)).toEqual({ tiers: all, why: 'single' });
    expect(defaultCandidates({ id: 1, kind: 'ordeal' }, 3)).toEqual({ tiers: first, why: 'multi' });
    expect(defaultCandidates({ id: 1 }, null)).toEqual({ tiers: first, why: 'unknown' });
    expect(questCandidates({}, { id: 1 }, 1)).toEqual({ mode: 'tiers', tiers: all });
    expect(questCandidates({}, { id: 1 })).toEqual({ mode: 'tiers', tiers: first });
  });
  it('设过就按设的，不看面数（随时可改）', () => {
    const s = { questCandidates: { 1: { mode: 'tiers', tiers: [true, true, false] } } };
    expect(questCandidates(s, { id: 1 }, 1)).toEqual({ mode: 'tiers', tiers: [true, true, false] });
  });
  it('原来的搜索：单面本没设过时不限制候选（三层全选等于账号全部）', () => {
    const data = { servants: [] };
    expect(withQuestCandidates({}, { data, account: null, quest: { id: 1 }, questCategory: () => 'other', waves: 1 }).candidates).toEqual({});
    expect(withQuestCandidates({}, { data, account: null, quest: { id: 1 }, questCategory: () => 'other', waves: 3 }).candidates).toEqual({ other: [] });
  });
});
