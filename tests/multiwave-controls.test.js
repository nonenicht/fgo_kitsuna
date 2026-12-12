// 计算页在普通多面本（新实战计算）上藏起来的旧控件（SPEC 第 10 节 2026-12-11）：
// 哪些关卡算多面本、藏起来的设置确实不影响新算法、停止时的状态行、参考打法挡不挡开算
import { describe, it, expect } from 'vitest';
import { usesNewPractical, limitShown, PRACTICAL_SKIP_LIMITS, supportProfileFor, stopStatus, referenceBlock } from '../src/ui/multiwave-controls.js';
import { supportOptions } from '../src/ui/support-options.js';
import { benchBuild } from '../src/solver/practicalSettings.js';
import { DEFAULT_LIMITS } from '../src/solver/training.js';
import { referenceProblems } from '../src/solver/referenceFront.js';

describe('哪些关卡走新实战计算', () => {
  it('普通本面数不是 1 的都算（不知道几面的也算，和本机服务一样）', () => {
    expect(usesNewPractical({ id: 1 }, 3)).toBe(true);
    expect(usesNewPractical({ id: 1 }, 2)).toBe(true);
    expect(usesNewPractical({ id: 1 }, null)).toBe(true);
  });
  it('单面本、冠位战、没选关卡都不算', () => {
    expect(usesNewPractical({ id: 1 }, 1)).toBe(false);
    expect(usesNewPractical({ id: 1, kind: 'grand' }, null)).toBe(false);
    expect(usesNewPractical({ id: 1, kind: 'grand' }, 3)).toBe(false);
    expect(usesNewPractical(null, 3)).toBe(false);
  });
});

describe('培养面板：多面本上只藏新算法不读的项', () => {
  const have = { lv: 80, tdLv: 1, limitCount: 4, skillLvs: [4, 4, 4], appendLvs: [0, 0, 0, 0, 0], atkFou: 0, hpFou: 0,
    cardStrengthens: [0, 0, 0, 0, 0], commandCodes: [null, null, null, null, null] };
  const build = (training) => benchBuild({ s: { training }, id: 100100, have });
  it('只藏 HP 芙芙；单面本和冠位战全显示', () => {
    expect(PRACTICAL_SKIP_LIMITS).toEqual(['hpFou']);
    for (const k of ['lv', 'skillLvs', 'appendLvs', 'atkFou', 'cardStrengthens']) expect(limitShown(k, true)).toBe(true);
    expect(limitShown('hpFou', true)).toBe(false);
    expect(limitShown('hpFou', false)).toBe(true);
  });
  it('HP 芙芙上限不影响新算法的练度（按账号现有）', () => {
    const on = build({ limits: { ...DEFAULT_LIMITS, hpFou: 2000 } });
    const off = build({ limits: { ...DEFAULT_LIMITS, hpFou: null } });
    expect(on).toEqual(off);
    expect(on.hpFou).toBe(0);
  });
  it('搜索方式、纹章库存不影响新算法的练度', () => {
    const plain = build({ limits: DEFAULT_LIMITS });
    expect(build({ limits: DEFAULT_LIMITS, expanded: true, codeSource: 'custom', codes: { 1: 2 } })).toEqual(plain);
  });
});

describe('助战礼装名单：多面本上不显示、不用', () => {
  const profile = { ces: [[9400340]], defaults: { lv: '90' }, overrides: { 2: { tdLv: '5' } } };
  const eligible = [{ id: 2, cn: '某助战' }];
  it('多面本去掉名单，练度照旧', () => {
    expect(supportProfileFor(profile, true)).toEqual({ defaults: { lv: '90' }, overrides: { 2: { tdLv: '5' } } });
    expect(supportProfileFor(profile, false)).toBe(profile);
    expect(supportProfileFor(null, true)).toEqual({});
    expect(supportProfileFor(undefined, false)).toEqual({});
  });
  it('多面本上名单和编队锁定的助战礼装冲突也不挡开算，也不发名单', () => {
    expect(() => supportOptions(profile, false, eligible, [9400350])).toThrow('候选与六格编队锁定冲突');
    const locks = supportOptions(supportProfileFor(profile, true), false, eligible, [9400350]);
    expect(locks.supportCEs).toBeUndefined();
    expect(locks.supportDefaults).toEqual({ lv: 90 });
    expect(locks.supportOverrides).toEqual({ 2: { tdLv: 5 } });
  });
});

describe('点了停止以后的状态行', () => {
  it('刚点停止：说明在整理，带上停止前最后一条状态', () => {
    expect(stopStatus()).toBe('正在停止并整理当前结果…');
    expect(stopStatus('组队算账完毕（30 秒）')).toBe('正在停止并整理当前结果…（停止前：组队算账完毕（30 秒））');
  });
  it('点停止以后后台发来的状态照样显示，看得出在等什么', () => {
    expect(stopStatus('等引擎做完手上的请求', true)).toBe('正在停止：等引擎做完手上的请求');
    expect(stopStatus('', true)).toBe('正在停止并整理当前结果…');
  });
});

describe('参考打法挡不挡开算', () => {
  const on = { enabled: true, cells: [] };
  const never = () => { throw Error('不该查'); };
  it('只在多面本、启用了时查', () => {
    expect(referenceBlock({ multiWave: false, reference: on, check: never })).toBe('');
    expect(referenceBlock({ multiWave: true, reference: { ...on, enabled: false }, check: never })).toBe('');
    expect(referenceBlock({ multiWave: true, reference: null, check: never })).toBe('');
  });
  it('取第一条问题；没有问题不挡', () => {
    expect(referenceBlock({ multiWave: true, reference: on, check: () => ['前排要填三位', '礼装没填等级'] })).toBe('前排要填三位');
    expect(referenceBlock({ multiWave: true, reference: on, check: () => '前排要填三位' })).toBe('前排要填三位');
    expect(referenceBlock({ multiWave: true, reference: on, check: () => ({ message: '礼装没填等级' }) })).toBe('礼装没填等级');
    expect(referenceBlock({ multiWave: true, reference: on, check: () => [] })).toBe('');
    expect(referenceBlock({ multiWave: true, reference: on, check: () => null })).toBe('');
  });
  it('查的时候出错也挡住，写明原因', () => {
    expect(referenceBlock({ multiWave: true, reference: on, check: () => { throw Error('数据不对'); } })).toBe('参考打法有问题：数据不对');
  });
  it('计算页传给 referenceProblems 的范围（助战位置、可借助战、参与的从者）都起作用', () => {
    const data = { servants: [1, 2, 3].map((id) => ({ id, cn: '从者' + id, traits: [] })), ces: [] };
    const ref = { enabled: true, cells: [{ kind: 'own', id: 1, ces: ['auto'] }, { kind: 'own', id: 2, ces: ['auto'] }, { kind: 'support', id: 3, ces: ['auto'] }] };
    const account = { servants: { 1: {}, 2: {} } };
    const cells = [null, null, null, null, null, null];
    // 计算页的写法：可借助战传从者对象，助战位置按编队锁定或“助战位置”，参与的从者传编号
    const block = (ctx) => referenceBlock({ multiWave: true, reference: ref, check: (r) => referenceProblems(data, r, { account, cells, ...ctx }) });
    expect(block({ scope: 'global', supports: [{ id: 3 }], participants: [1, 2] })).toBe('');
    expect(block({ scope: 'back', supports: [{ id: 3 }], participants: [1, 2] })).toContain('后排');
    expect(block({ scope: 'global', supports: [{ id: 9 }], participants: [1, 2] })).toContain('可借助战');
    // 账号里没有的己方从者：在参与的从者里（分层里手动加的、填了配置）就行
    const noTwo = (ctx) => referenceBlock({ multiWave: true, reference: ref,
      check: (r) => referenceProblems(data, r, { account: { servants: { 1: {} } }, cells, scope: 'global', supports: [{ id: 3 }], ...ctx }) });
    expect(noTwo({ participants: [1] })).toContain('账号里没有');
    expect(noTwo({ participants: [1, 2] })).toBe('');
  });
});
