// 新实战计算的设置（SPEC 第 10 节 2026-12-10）
import { describe, it, expect } from 'vitest';
import { benchBuild, benchExtra, questCandidates, supportIds, supportRange, stopAndSpeed, engineLimits, moreEngines, memoryShort, memoryRoomy } from '../src/solver/practicalSettings.js';

const have = { svtId: 1, lv: 100, tdLv: 2, limitCount: 4, skillLvs: [10, 9, 10], appendLvs: [0, 10, 0, 0, 0], atkFou: 3000, cardStrengthens: [0, 0, 0, 0, 500] };
describe('己方计算基准（培养面板）', () => {
  it('默认“综合”档：上限和账号现有值取高的，不降级；宝具默认 5；单卡强化默认不加', () => {
    const b = benchBuild({ s: {}, id: 1, have });
    expect(b).toMatchObject({ lv: 120, tdLv: 5, skillLvs: [10, 10, 10], appendLvs: [10, 10, 10, 10, 10], atkFou: 3000, cardStrengthens: [0, 0, 0, 0, 500], limitCount: 4, grand: false });
  });
  it('HP 芙芙不培养，按账号；ATK 芙芙最低 1000（用户 2026-12-10）', () => {
    const b = benchBuild({ s: { training: { limits: { lv: 90 } } }, id: 1, have: { ...have, atkFou: 200, hpFou: 1780 } });
    expect(b).toMatchObject({ atkFou: 1000, hpFou: 1780 });
  });
  it('不勾的项按账号；宝具不勾也按账号', () => {
    const b = benchBuild({ s: { training: { limits: { lv: 90 }, bench: { tdLv: null } } }, id: 1, have });
    expect(b).toMatchObject({ lv: 100, tdLv: 2, skillLvs: [10, 9, 10], atkFou: 3000, cardStrengthens: [0, 0, 0, 0, 500] });
  });
  it('冠位按账号；逐人调整直接用，不和账号比，也能改冠位', () => {
    expect(benchBuild({ s: {}, id: 1, have, isGrand: true }).grand).toBe(true);
    const b = benchBuild({ s: { benchOverrides: { 1: { lv: 90, tdLv: 1, grand: false } } }, id: 1, have, isGrand: true });
    expect(b).toMatchObject({ lv: 90, tdLv: 1, limitCount: 4, grand: false });
  });
  it('账号里没有的用加入时填的配置', () => {
    const b = benchBuild({ s: { tierConfigs: { 9: { lv: 100, tdLv: 3, grand: true } } }, id: 9, have: null });
    expect(b).toMatchObject({ lv: 100, tdLv: 3, skillLvs: [10, 10, 10], grand: true });
  });
  it('礼装攻击力限在 0–2400', () => {
    expect(benchExtra({ training: { bench: { ceAtk: 3000 } } }).ceAtk).toBe(2400);
    expect(benchExtra({}).ceAtk).toBe(2000);
  });
});
describe('候选从者和助战范围', () => {
  it('没设过：普通本只用第一层，冠位战三层全选', () => {
    expect(questCandidates({}, { id: 1 })).toEqual({ mode: 'tiers', tiers: [true, false, false] });
    expect(questCandidates({}, { id: 2, kind: 'grand' })).toEqual({ mode: 'tiers', tiers: [true, true, true] });
    expect(questCandidates({ questCandidates: { 1: { mode: 'custom', ids: [3, 3, 4] } } }, { id: 1 })).toEqual({ mode: 'custom', ids: [3, 4] });
  });
  it('助战：账号已有 / 全角色 再加减，或只用我选的；旧设置有名单就是只用我选的', () => {
    const legal = [1, 2, 3, 4].map((id) => ({ id })), owned = (id) => id <= 2;
    expect(supportIds({ base: 'own', add: [4], remove: [1] }, legal, owned).sort()).toEqual([2, 4]);
    expect(supportIds({ base: 'all', remove: [3] }, legal, owned).sort()).toEqual([1, 2, 4]);
    expect(supportIds({ base: 'custom', ids: [3, 9] }, legal, owned)).toEqual([3]);
    expect(supportRange({ ids: [3] }).base).toBe('custom');
    expect(supportRange({}).base).toBe('all');
  });
  it('停止条件和速度有默认值和范围；引擎默认自动', () => {
    expect(stopAndSpeed({})).toEqual({ stopAfter: null, engines: 'auto', bondThreads: 6, keepFreeGB: 2 });
    expect(stopAndSpeed({ practicalEngines: 'auto' }).engines).toBe('auto');
    expect(stopAndSpeed({ stopAfter: '5', practicalEngines: 40, bondThreads: 0 })).toEqual({ stopAfter: 5, engines: 16, bondThreads: 1, keepFreeGB: 2 });
  });
});
describe('按“给电脑留的空闲内存”定引擎个数（用户 2026-12-10，默认 2 GB）', () => {
  const GB = 2 ** 30;
  it('默认留 2 GB；可以改，限在 0.5–64', () => {
    expect(stopAndSpeed({}).keepFreeGB).toBe(2);
    expect(stopAndSpeed({ keepFreeGB: 3.5 }).keepFreeGB).toBe(3.5);
    expect(stopAndSpeed({ keepFreeGB: 0 }).keepFreeGB).toBe(0.5);
  });
  it('开算时：（空闲 − 留的 − 后台线程）÷ 700 MB，不超过 CPU 允许的个数', () => {
    // 16 线程、6 个后台线程：CPU 允许 8 个；空闲 6.5 GB：(6656 − 2048 − 780) ÷ 700 = 5
    expect(engineLimits({ free: 6.5 * GB, cpus: 16, bondThreads: 6 })).toEqual({ count: 5, max: 8, cpu: 8, mem: 5 });
    expect(engineLimits({ free: 12 * GB, cpus: 16, bondThreads: 6 })).toEqual({ count: 8, max: 8, cpu: 8, mem: 13 });
    expect(engineLimits({ free: 6.5 * GB, cpus: 16, bondThreads: 6, keepFreeGB: 4 }).count).toBe(2);
  });
  it('内存不够也至少 1 个；填了数字就最多开到这个数；最多 16 个', () => {
    expect(engineLimits({ free: 0.5 * GB, cpus: 16, bondThreads: 6 })).toEqual({ count: 1, max: 8, cpu: 8, mem: 0 });
    expect(engineLimits({ want: 3, free: 12 * GB, cpus: 16, bondThreads: 6 })).toMatchObject({ count: 3, max: 3 });
    expect(engineLimits({ want: 3, free: 0.5 * GB, cpus: 16, bondThreads: 6 }).count).toBe(1);
    expect(engineLimits({ free: 64 * GB, cpus: 64, bondThreads: 6 }).count).toBe(16);
    expect(engineLimits({ free: 8 * GB, cpus: 4, bondThreads: 6 }).count).toBe(1);
  });
  it('少于留的要关；多出一个引擎（700 MB）可以再开', () => {
    expect(moreEngines({ free: 5 * GB, bondThreads: 6 })).toBe(3);
    expect(memoryShort(1.9 * GB)).toBe(true);
    expect(memoryShort(2.1 * GB)).toBe(false);
    expect(memoryRoomy(2.6 * GB)).toBe(false);
    expect(memoryRoomy(2.8 * GB)).toBe(true);
    expect(memoryShort(2.9 * GB, 3)).toBe(true);
  });
});
