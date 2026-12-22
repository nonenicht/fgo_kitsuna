import { describe, expect, it } from 'vitest';
import { buildFarming } from '../scripts/planner-data.mjs';

// 使用不相邻的测试编号。关卡多阶段、商店单价和一组领取数、同一活动的不同点数线独立变化。
function sample() {
  return {
    quests: [
      { id: 123, w: 51, ac: 'repeatLast', t: 'event', ap: 35, lv: '90+', ph: [[1, 200], [3, 500]] },
      { id: 130, w: 51, ac: 'repeatLast', t: 'event', ap: 40, lv: '90++' },
      { id: 150, w: 51, ac: 'repeatLast', t: 'event', ap: 40, lv: '90+++' },
      { id: 160, w: 51, ac: 'close', t: 'event', ap: 40, lv: '90++' },
    ],
    wars: { 51: { ev: 72 } },
    events: [{ id: 72, name: '活动', startedAt: 3000,
      shop: [
        { id: 1, name: '道具', purchaseType: 'item', targetIds: [410], payType: 'eventItem', cost: {itemId: 61, amount: 13}, setNum: 5, limitNum: 3 },
        { id: 2, name: '兑换', purchaseType: 'item', targetIds: [82], payType: 'eventItem', cost: {itemId: 61, amount: 7}, limitNum: 0 },
        { id: 3, name: '无限', purchaseType: 'item', targetIds: [1], payType: 'eventItem', cost: {itemId: 82, amount: 2}, setNum: 10000, limitNum: 0 },
        { id: 4, name: '礼装', purchaseType: 'servant', targetIds: [630], payType: 'eventItem', cost: {itemId: 82, amount: 50}, limitNum: 2 },
      ],
      rewards: [
        { groupId: 4, point: 123, gifts: [{type:'servant',objectId:630,num:1}] },
        { groupId: 5, point: 456, gifts: [{objectId:61,num:25}] },
        { groupId: 4, point: 90, gifts: [{objectId:1,num:1}] },
      ] }],
    items: [
      { id: 61, name: '币一', type: 'eventItem', individuality: [{ id: 9 }] },
      { id: 82, name: '币二', type: 'eventItem', individuality: [{ id: 10 }] },
      { id: 76, name: '分数', type: 'eventPoint', individuality: [{ id: 11 }], eventGroupId: 4 },
      { id: 91, name: '分数二', type: 'eventPoint', individuality: [{ id: 12 }], eventGroupId: 5 },
      { id: 410, name: '道具', type: 'normal' },
    ],
    dropData: { freeDrops: {
      12301: {runs: 999, items: {61:999}, groups: {61:999}},
      12303: {runs: 50, items: {61:300,82:600,76:24000,91:40000,410:5}, groups: {61:100,82:150,76:80,91:120,410:5}},
    }},
    ces: [{ id: 630, jp: '礼装' }],
    craftEssences: [{ id: 630, skills: [{id:77},{id:78,condLimitCount:4}] }],
    servants: [{ id: 7, traitAdd: [{eventId:72,limitCount:2,trait:[{id:3}]},{eventId:73,limitCount:3,trait:[{id:3}]}],
      extraPassive: [{id:79,extraPassive:[{eventId:72}]}, {id:80,extraPassive:[{eventId:73}]}] }],
    baseSkills: [
      { id: 77, functions: [{funcId:84,svals:[{EventId:72,Individuality:11,RateCount:250}]}] },
      { id: 78, functions: [{funcId:84,svals:[{EventId:72,Individuality:11,RateCount:650}]},{funcId:83,svals:[{EventId:72,Individuality:10,AddCount:3}]}] },
      { id: 79, functions: [{funcId:85,svals:[{EventId:72,Individuality:9,AddCount:1}]}] },
      { id: 80, functions: [{funcId:85,svals:[{EventId:73,Individuality:9,AddCount:2}]}] },
    ],
    baseFunctions: [{funcId:83,funcType:'eventDropUp'},{funcId:84,funcType:'eventPointUp'},
      {funcId:85,funcType:'eventDropUp',functvals:[{id:3}]}],
  };
}

describe('周回数据生成', () => {
  it('末阶段实测数量和堆数分别除以样本数；不混入首通、90+++、培养材料', () => {
    const [event] = buildFarming(sample());
    expect(event.quests.map(q => q.id)).toEqual([123,130]);
    expect(event.quests[0]).toMatchObject({phase:3,ap:35,runs:50,items:[
      {id:61,amount:6,stacks:2}, {id:82,amount:12,stacks:3}, {id:76,amount:480,stacks:1.6}, {id:91,amount:800,stacks:2.4},
    ]});
    expect(event.quests[1]).toMatchObject({runs:0,items:[]});
    expect(event.quests[1].warnings.length).toBeGreaterThan(0);
  });
  it('限购数量按次，礼装、货币兑换和无限商品分开；保留非十进制兑换', () => {
    const [event] = buildFarming(sample());
    expect(event.shop).toHaveLength(2);
    expect(event.shop[0]).toMatchObject({unit:5,limit:3,cost:{61:13}});
    expect(event.shop[1]).toMatchObject({unit:1,ceId:630,cost:{82:50}});
    expect(event.trades).toEqual([{from:61,to:82,pay:7,get:1}]);
  });
  it('分别提取各点数轨道的目标，点数档奖励只计该档的实物', () => {
    const [event] = buildFarming(sample());
    expect(event.points.map(x=>x.target)).toEqual([123,456]);
    expect(event.rewards).toEqual([{pointId:76,at:123,ceId:630,qty:1},{pointId:91,at:456,itemId:61,qty:25}]);
  });
  it('支持不同满破效果、多种材料、再临限制；不读取其他活动同名特性', () => {
    const [event] = buildFarming(sample());
    expect(event.ces[0]).toMatchObject({id:630,normal:{add:{},pct:{76:0.25}},mlb:{add:{82:3},pct:{76:0.65}}});
    expect(event.servantEffects).toEqual([{id:7,limits:[2],add:{61:1},pct:{}}]);
  });
  it('不猜测额外掉落率、未知条件、不直接掉落的点数或缺失堆数', () => {
    const s = sample();
    s.baseFunctions[0].funcType='eventDropRateUp';
    s.servants[0].extraPassive[0].extraPassive[0].script={requiresMission:1};
    delete s.dropData.freeDrops[12303].items[91];
    delete s.dropData.freeDrops[12303].groups[61];
    const [event] = buildFarming(s);
    expect(event.ces[0].mlb.add).toEqual({});
    expect(event.servantEffects).toHaveLength(0);
    expect(event.points).toHaveLength(1);
    expect(event.quests[0].items.some(i=>i.id===61)).toBe(false);
    expect(event.quests[0].warnings.join('')).toContain('堆数');
    expect(event.warnings.join('')).toContain('额外掉落');
    expect(event.warnings.join('')).toContain('点数');
    expect(event.warnings.join('')).toContain('生效条件');
  });
  it('更新时不沿用旧样本；缺掉落分片时不发布', () => {
    const s = sample(), before = buildFarming(s);
    s.dropData.freeDrops[12303].items[61] += 50;
    expect(buildFarming(s)[0].quests[0].items[0].amount).toBe(before[0].quests[0].items[0].amount+1);
    expect(() => buildFarming({...s,dropData:undefined})).toThrow('分片缺失');
  });
});
