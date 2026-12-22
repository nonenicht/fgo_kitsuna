import { describe, it, expect } from 'vitest';
import { buildServants } from '../scripts/build-data.mjs';

function fixture(overwriteCost, restricted = false) {
  const servant = {
    id: 441, type: 'normal', name: '示例', collectionNo: 71, cost: 12, traits: [],
    ascensionAdd: { overwriteCost, individuality: { ascension: { 4: [{id: 202}] } } },
  };
  // 战斗形象编号和灵衣编号特意不同。同名不意味着相同 Cost，反之亦然。
  const basic = [{id: 441, costume: {
    980001: {id: 35, shortName: '甲'},
    980002: {id: 36, shortName: '乙'},
    980003: {id: 37, shortName: '甲'},
  }}];
  const farming = restricted ? [{servantEffects:[{id:441,limits:[1,2]}]}] : [];
  return buildServants([servant],basic,[],{},{},{},new Set([202]),{},farming);
}

describe('从者数据中的形态费用', () => {
  it('按灵衣编号读费用，外观仍按战斗形象编号保存，等价形态合并而不新增从者', () => {
    const rows = fixture({costume:{35:16,36:16,37:12}});
    expect(rows).toHaveLength(1);
    const [s] = rows;
    expect(s.id).toBe(441);
    expect(s.cost).toBe(12);
    expect(s.forms).toHaveLength(3);
    expect(s.forms[0].cost).toBeUndefined();
    expect(s.forms[0].appearances).toContainEqual({costume:980003});
    expect(s.forms[2]).toMatchObject({cost:16,appearances:[{costume:980001},{costume:980002}]});
  });
  it('0 也是有效费用。分拆后，旧特性组和活动限定组都保留首个外观及原索引', () => {
    const before = fixture(undefined,true)[0].forms;
    const after = fixture({ascension:{0:0,1:6,2:8},costume:{35:6}},true)[0].forms;
    expect(before.length).toBe(3);
    for (const [i, group] of before.entries()) expect(after[i].appearances[0]).toEqual(group.appearances[0]);
    expect(after[0]).toMatchObject({cost:0,appearances:[{lc:0}]});
    expect(after[1].cost).toBeUndefined();
    expect(after[2]).toMatchObject({cost:6,appearances:[{lc:1}]});
    expect(after.find(x => x.cost===8)?.appearances).toEqual([{lc:2}]);
    // 灵衣甲和再临 1 虽然都是 6，却只对再临 1 有活动加成。
    expect(after.find(x => x.cost===6 && x.appearances[0]?.costume)?.appearances).toEqual([{costume:980001}]);
    expect(after.flatMap(x=>x.appearances)).toHaveLength(8);
  });
  it('没有覆盖值时继续使用从者原始费用，错误的覆盖值中止更新', () => {
    expect(fixture({})[0].forms.every(x=>x.cost===undefined)).toBe(true);
    expect(() => fixture({costume:{37:-1}})).toThrow('Cost');
  });
});
