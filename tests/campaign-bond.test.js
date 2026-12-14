import { describe, expect, it } from 'vitest';
import { buildBondCampaigns, buildEventBondFromParts } from '../scripts/event-bond.mjs';
import { bondWindow, resolveEventBond } from '../src/core/campaign-bond.js';
import { questStatus } from '../src/ui/quests.jsx';

const campaign = { idx: 1, target: 'questFriendship', targetIds: [10, 11], value: 1250, calcType: 'multiplication' };
const bonus = { id: 70, name: '同期', startedAt: 20, endedAt: 25,
  campaignQuests: [{ questId: 0 }], campaigns: [campaign] };
const q = { id: 33, o: 12, c: 30, w: 9, ph: [[1, 22], [2, 34]] };
function build(e = bonus) {
  return { servants: [10,11,12].map(id => ({ id })), wars: { 9: { ev: 71 } },
    eventBond: { 71: { 10: { self: 200, party: 50, shop: 500 } } },
    bondCampaigns: buildBondCampaigns([e]) };
}
const get = (data, t, phase) => resolveEventBond(data,q,{questPhase:phase},t);
describe('同期羁绊时段、作用域和重复来源', () => {
  it('到点切换，历史记录只用主活动，正在计算的同一轮保持同一时间段', () => {
    const d = build();
    expect(bondWindow(d,q,19)).toEqual({from:12,next:20});
    expect(bondWindow(d,q,20)).toEqual({from:20,next:26});
    expect(bondWindow(d,q,25)).toEqual({from:20,next:26});
    expect(bondWindow(d,q,26)).toEqual({from:26,next:31});
    for (const t of [19,26,31]) expect(get(d,t).rates).toBe(d.eventBond[71]);
    for (const t of [20,25]) {
      expect(get(d,t).rates).toMatchObject({ 10:{self:450,party:50,shop:500}, 11:{self:250} });
      expect(get(d,t).rates[12]).toBeUndefined();
    }
    expect(resolveEventBond(d,q,{bondAsOf:20}).rates[10].self).toBe(450);
    expect(d.eventBond[71][10].self).toBe(200);
    expect(questStatus(q,30.9).open).toBe(true);
    expect(questStatus(q,31).open).toBe(false);
    const long = build({ ...bonus, startedAt:1,endedAt:100 });
    for(const t of [10,31]) expect(get(long,t).active).toEqual([]);
  });
  it('指定阶段、整关排除、战役和全体条件分别匹配', () => {
    const d = build({ ...bonus, campaignQuests:[{questId:33, phase:1},{questId:0},{questId:33,isExcepted:true}],
      campaigns:[{...campaign,targetIds:[],warIds:[9],calcType:'addition',value:150}, {...campaign,idx:2,warIds:[10]}] });
    expect(get(d,22,1).rates[12].self).toBe(150);
    expect(get(d,22,2).active).toEqual([]);
    expect(get(build({...bonus,campaignQuests:[{questId:34}]}),23).active).toEqual([]);
    expect(get(build({...bonus,campaigns:[{...campaign,target:'exchangeSvt'}]}),23).active).toEqual([]);
  });
  it('全新的同组倍率逐形态取高，独立项只加一次，赠礼和全队项保留', () => {
    const c = {...campaign,script:{OnlyMaxFuncGroupId:28}};
    const d = build({...bonus,campaigns:[c,c,{...c,idx:2,value:1220},{...campaign,idx:3,value:1100}]});
    Object.assign(d.eventBond[71][10],{maxGroups:{28:{'*':150,4:500}},additional:[{self:350,limits:[4]}]});
    const z = get(d,21);
    expect(z.active).toHaveLength(3);
    expect(z.rates[10]).toMatchObject({self:400,additional:[{self:250,limits:[4]}],party:50,shop:500});
    expect(z.rates[11].self).toBe(350);
  });
  it('只有同期名单、同活动同名同说明的有效函数相互印证才还原零倍率，历史不带入其他人', () => {
    const e = { id:71, startedAt:12, endedAt:30, warIds:[9] };
    const skill = (id,rate,suffix='') => ({ id, name:'共同技能', unmodifiedDetail:'正文'+suffix,
      functions:[{funcId:2,svals:[{EventId:71,RateCount:rate}]}] });
    const data = build();
    data.eventBond = buildEventBondFromParts({
      servants: [10,12].map(id=>({id, extraPassive:[{id:5,extraPassive:[{eventId:71}]}]})),
      events:[e,bonus], baseFunctions:[{funcId:2,funcType:'servantFriendshipUp',funcTargetType:'self'}],
      baseSkills:[skill(5,0,'(別スキルと同時発動する場合、効果量の高い方のみ有効)'),skill(6,250)] });
    expect(get(data,20).rates).toMatchObject({10:{self:250},11:{self:250},12:{unconfirmed:true}});
    expect(get(data,32).rates[10].self).toBe(250);
    expect(get(data,32).rates[11]).toBeUndefined();
    expect(get(data,32).rates[12]).toEqual({unconfirmed:true});
  });
  it('独立活动内嵌完整名单的临时补发不重复加分，新受益人保留，并提示存疑',()=>{
    const d = build();
    d.bondCampaigns.push({...d.bondCampaigns[0],id:72,from:21,to:24,ids:[10,11,12]});
    const r = get(d,21);
    expect(r.warnings).toHaveLength(1);
    expect(r.rates[10].self).toBe(450);
    expect(r.rates[12].self).toBe(250);
  });
  it('未识别脚本不能变成无条件收益',()=>{
    const d = build({...bonus,campaigns:[{...campaign,script:{requiresLogin:1}}]});
    expect(get(d,21).warnings).toHaveLength(1);
    expect(get(d,21).rates).toBe(d.eventBond[71]);
  });
});
