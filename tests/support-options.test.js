import { describe, expect, it } from 'vitest';
import { parseBuild, supportOptions } from '../src/ui/support-options.js';

describe('实战助战表单', () => {
  it('助战单卡强化和纹章独立于己方库存',()=>{
    expect(parseBuild({cardStrengthens:'0/20/40/0/500',commandCodes:'0/1/0/0/2'},false))
      .toEqual({cardStrengthens:[0,20,40,0,500],commandCodes:[null,1,null,null,2]});
    expect(()=>parseBuild({cardStrengthens:'0/1/0/0/0'},true)).toThrow();
  });
  it('空设置沿用预设，选择单骑配置不收窄名单', () => {
    expect(supportOptions({}, true, [])).toEqual({});
    const profile = {
      defaults: { lv: '100', tdLv: '2', skillLvs: '10/9/10', ceMlb: '01' },
      overrides: { 1: { tdLv: '1', lv: '', atkFou: '0' }, 2: { skillLvs: '尚未填完' } },
    };
    expect(supportOptions(profile, true, [{ id: 1 }])).toEqual({
      supportDefaults: { lv: 100, tdLv: 2, skillLvs: [10, 9, 10], ceMlb: [false, true] },
      supportOverrides: { 1: { tdLv: 1, atkFou: 0 } },
    });
  });
  it('普通本只使用一格，冠位可分别限定两格，拒绝与原锁定冲突', () => {
    const profile = { ces: [[10, 11], [20]] };
    expect(supportOptions(profile, false, []).supportCEs).toEqual([[10, 11]]);
    expect(supportOptions(profile, true, [], [11, 'auto']).supportCEs).toEqual(profile.ces);
    expect(supportOptions({ ces: [null, [20]] }, true, []).supportCEs).toEqual([null, [20]]);
    expect(() => supportOptions(profile, true, [], [null, 20])).toThrow(/冲突/);
    expect(() => supportOptions(profile, true, [], [12, 20])).toThrow(/冲突/);
  });
  it('忽略旧的技能盘和统计草稿，保留零值并阻止错误的技能数和等级', () => {
    expect(parseBuild({
      classBoard: 'none', grandBoard: 'custom', grandBoardIds: '11，12',
      grandStats: 'custom', statsText: '{"byClass":{"1":{"2":0}}}', bondMode: 'np50',
      appendLvs: '0/10/0/0/0', ceLevels: '100/15',
    }, true)).toEqual({
      bondMode: 'np50', appendLvs: [0, 10, 0, 0, 0], ceLevels: [100, 15],
    });
    expect(() => parseBuild({ skillLvs: '10/10' }, false)).toThrow();
    expect(() => parseBuild({ ceLevels: '101' }, false)).toThrow();
    expect(parseBuild({ grandStats: 'custom', statsText: '旧草稿' }, true)).toEqual({});
  });
});

