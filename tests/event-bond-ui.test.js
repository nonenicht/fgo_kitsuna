import { describe, expect, it } from 'vitest';
import { EventBondPanel, EventBondLine } from '../src/ui/event-bond.jsx';
import { ScoreDetails } from '../src/ui/battle-details.jsx';
import { BattleTeam } from '../src/ui/joint.jsx';

const quest = { w: 3 };
const data = {
  wars: { 3: { ev: 12 }, 4: { ev: 18 } },
  servants: [{ id: 1, cn: '甲' }, { id: 2, cn: '乙' }, { id: 3, cn: '丙' }],
  eventBond: { 12: {
    1: { self: 250, party: 50, shop: 200, shopSlots: [1, 2] },
    2: { self: 355, limits: [0, 1, 2], shop: 100, shopSlots: [2] },
    3: { unconfirmed: true },
  } },
};

// 只展开不依赖浏览器的节点，直接操作选择框的回调。
function walk(node) {
  if (Array.isArray(node)) return node.flatMap(walk);
  if (node == null || typeof node === 'boolean') return [];
  if (typeof node !== 'object') return [node];
  if (node.type === EventBondLine) return walk(node.type(node.props));
  return [node, ...walk(node.props?.children)];
}
const elements = (node, type) => walk(node).filter(x => x.type === type);
const text = node => walk(node).filter(x => typeof x !== 'object').join('');
const change = (select, value) => select.props.onChange({ currentTarget: { value: String(value) } });

const from = Date.parse('2026-01-01T00:00:00+09:00') / 1000;
const to = from + 86400 - 1;
const liveQuest = { id: 701, w: 9, o: from - 100, c: to + 100 };
const campaign = { id: 23, name: '新年纪念', from, to, rate: 300, ids: [1], group: 7, quests: [{ questId: 0 }] };

describe('同期羁绊加成', () => {
  it('无主活动的关卡也按日服时间生效，起止秒都在范围内', () => {
    const d = { ...data, bondCampaigns: [campaign] };
    const render = now => EventBondPanel({ data: d, quest: liveQuest, s: {}, now });
    expect(render(from - 1)).toBeNull();
    for (const now of [from, to]) {
      const panel = render(now);
      expect(text(panel)).toContain('新年纪念');
      expect(text(panel)).toContain('日服时间');
      expect(text(panel)).toContain('2026-01-01 00:00:00 至 2026-01-01 23:59:59');
      expect(text(panel)).not.toContain('主活动');
      expect(elements(panel, 'dt').map(text)).toEqual(['自身 +30%']);
      expect(elements(panel, 'dd').map(text)).toEqual(['甲']);
      expect(elements(panel, 'select')).toHaveLength(0);
    }
    expect(render(to + 1)).toBeNull();
  });

  it('同组取高、不同组分别计入，并列出重叠的活动名与每骑合计', () => {
    const d = { ...data, bondCampaigns: [campaign,
      { ...campaign, id: 24, name: '庆典', rate: 500 },
      { ...campaign, id: 25, name: '特别奖励', rate: 50, group: 8 },
    ] };
    const panel = EventBondPanel({ data: d, quest: liveQuest, s: {}, now: from });
    for (const label of ['新年纪念', '庆典', '特别奖励', '同组只计最高值，不同组分别计入'])
      expect(text(panel)).toContain(label);
    expect(elements(panel, 'dt').map(text)).toEqual(['自身 +55%']);
  });

  it('未限制从者的同期加成只列一行全体从者', () => {
    const { ids, ...all } = campaign;
    const panel = EventBondPanel({ data: { ...data, bondCampaigns: [all] }, quest: liveQuest, s: {}, now: to });
    expect(elements(panel, 'dd').map(text)).toEqual(['全体从者']);
  });

  it('主活动和同期加成同组时显示较高值，保留其他组的加成', () => {
    const d = { ...data, eventBond: { 12: { 1: { self: 250, maxGroups: { 7: { '*': 250 } } } } },
      bondCampaigns: [campaign, { ...campaign, id: 26, group: 8, rate: 50 }] };
    const panel = EventBondPanel({ data: d, quest: { ...liveQuest, w: 3 }, s: {}, now: from });
    expect(elements(panel, 'dt').map(text)).toEqual(['自身 +35%']);
  });

  it('无主活动且只有未支持的同期条件时仍显示警告，不显示为已计入', () => {
    const d = { ...data, bondCampaigns: [{ ...campaign, unsupported: true }] };
    const panel = EventBondPanel({ data: d, quest: liveQuest, s: {}, now: from });
    expect(text(panel)).toContain('新年纪念');
    expect(text(panel)).toContain('暂未计入');
    expect(text(panel)).not.toContain('自动计入');
    expect(elements(panel, 'dt')).toEqual([]);
  });

  it('关卡结束后只显示主活动，保留赠礼，不提供历史时段切换', () => {
    const d = { ...data, wars: { 3: { ev: 12, cn: '冬日祭', jp: '冬祭り' } }, bondCampaigns: [campaign] };
    const q = { ...liveQuest, w: 3, c: from + 100 };
    const render = now => EventBondPanel({ data: d, quest: q, s: { eventBondChoices: { 12: [1] } }, now });
    const live = render(from);
    for (const label of ['主活动', '冬日祭', '冬祭り', '新年纪念', '商店已选 1/2'])
      expect(text(live)).toContain(label);
    const closed = render(to);
    expect(text(closed)).toContain('关卡已结束');
    expect(text(closed)).toContain('冬日祭');
    expect(text(closed)).not.toContain('新年纪念');
    expect(elements(closed, 'select').map(x => x.props.value)).toEqual([1, 0]);
    expect(elements(closed, 'dt').map(text)).toContain('自身 +25%');
  });
});

describe('活动羁绊显示', () => {
  it('按倍率列出姓名、适用再临和待确认效果，非活动关卡不显示', () => {
    const panel = EventBondPanel({ data, quest, s: {} });
    expect(elements(panel, 'dt').map(text)).toEqual(['自身 +35.5% · 仅再临 0、1、2', '自身 +25%', '全队 +5%']);
    expect(elements(panel, 'dd').map(text)).toEqual(['乙', '甲', '甲']);
    expect(text(panel)).toContain('暂不计入这些效果。丙');
    expect(EventBondPanel({ data, quest: { w: 4 }, s: {} })).toBeNull();
    expect(EventBondPanel({ data, quest: null, s: {} })).toBeNull();
  });

  it('商店只列本名额可选的从者，不能重复选择，清空不影响其他活动', () => {
    let s = { eventBondChoices: { 18: [3] } };
    const render = () => EventBondPanel({ data, quest, s, update: patch => { s = { ...s, ...patch }; } });
    const slots = () => elements(render(), 'select');
    const options = i => elements(slots()[i], 'option');
    expect(options(0).map(x => x.props.value)).toEqual([0, 1]);
    expect(options(1).map(x => x.props.value)).toEqual([0, 1, 2]);
    change(slots()[1], 1);
    expect(s.eventBondChoices[12]).toEqual([0, 1]);
    expect(options(0)[1].props.disabled).toBe(true);
    change(slots()[0], 1);
    expect(s.eventBondChoices[12]).toEqual([0, 1]);
    change(slots()[1], 2);
    change(slots()[0], 1);
    expect(s.eventBondChoices[12]).toEqual([1, 2]);
    change(slots()[0], 0);
    expect(s.eventBondChoices[12]).toEqual([0, 2]);
    elements(render(), 'button')[0].props.onClick();
    expect(s.eventBondChoices).toEqual({ 18: [3] });
  });

  it('赠礼使用当前活动的原始名额标签，缺少名称时保留编号', () => {
    const d = { ...data, eventBondShopNames: { 12: { 1: '技能甲 · Quick' }, 18: { 2: '技能乙 · Arts' } } };
    const panel = EventBondPanel({ data: d, quest, s: {} });
    expect(elements(panel, 'label').map(text)).toEqual([expect.stringMatching(/^技能甲 · Quick/), expect.stringMatching(/^名额 2/)]);
    expect(text(panel)).toContain('伤害或初始 NP');
  });

  it('战斗手填和羁绊分开标注，借来的同名助战不重复显示己方加成', () => {
    const entry = {
      layout: [{ kind: 'own', id: 1 }, { kind: 'support', id: 1 }],
      scoreDetails: { total: 1500, cost: 2, rows: [{ id: 1, bond: 1500, eventSelf: 250, eventParty: 50, providesParty: 50 }] },
    };
    const team = BattleTeam({ data, e: entry, support: 1, params: { extraBuffs: { 1: { atk: 30 } } } });
    expect(text(team)).toContain('手动战斗加成 · 攻击力 +30%');
    for (const node of [team, ScoreDetails({ entry })]) {
      expect(text(node).match(/活动羁绊/g)).toHaveLength(1);
      expect(text(node)).toContain('自身 +25% · 全队 +5%（含本骑提供的 +5%）');
    }
    expect(text(EventBondLine({ row: { earns: false, providesParty: 50 } }))).toContain('仍为全队提供 +5%');
  });
});
