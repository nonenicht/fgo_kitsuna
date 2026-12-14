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
