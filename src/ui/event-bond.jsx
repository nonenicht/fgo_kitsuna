import { className, pct, questEvent, svtName } from './common.jsx';
import { eventChoicesFor } from '../core/input.js';
import { resolveEventBond } from '../core/campaign-bond.js';
import './event-bond.css';

// 只读这次计算的明细。不能用当前设置重算旧结果，也不能把己方同名从者的加成显示在助战身上。
export function EventBondLine({ row }) {
  if (!row || !(row.eventSelf || row.eventParty || row.providesParty)) return null;
  const parts = [];
  if (row.earns === false) {
    parts.push('已达上限');
    if (row.providesParty) parts.push('仍为全队提供 +' + pct(row.providesParty));
  } else {
    if (row.eventSelf) parts.push('自身 +' + pct(row.eventSelf));
    if (row.eventParty) parts.push('全队 +' + pct(row.eventParty) +
      (row.providesParty ? '（含本骑提供的 +' + pct(row.providesParty) + '）' : ''));
  }
  return <div class="small event-bond-line">活动羁绊 · {parts.join(' · ')}</div>;
}

// 按加成和适用条件分组。图鉴号区分同名从者。
function describeRates(data, rates) {
  const groups = new Map(), slots = new Map(), unknown = [];
  const add = (label, value, name) => {
    if (!groups.has(label)) groups.set(label, { label, value, names: [] });
    groups.get(label).names.push(name);
  };
  const members = data.servants.filter(sv => rates[sv.id]).sort((a, b) => (a.no ?? a.id) - (b.no ?? b.id));
  for (const sv of members) {
    const { self, party, limits, shop, shopSlots, unconfirmed } = rates[sv.id];
    const name = svtName(sv) || '#' + sv.id;
    const label = name + (sv.no ? ' No.' + sv.no : '');
    if (self) add('自身 +' + pct(self) + (limits ? ' · 仅再临 ' + limits.join('、') : ''), self, label);
    if (party) add('全队 +' + pct(party), party, label);
    for (const part of rates[sv.id].additional ?? [])
      add('再临 ' + part.limits.join('、') + ' 额外 +' + pct(part.self), part.self, label);
    if (unconfirmed) unknown.push(label);
    if (shop) for (const slot of shopSlots ?? []) {
      if (!slots.has(slot)) slots.set(slot, []);
      slots.get(slot).push({ id: sv.id, name: label + (sv.cls ? ' · ' + className(sv.cls) : ''), shop });
    }
  }
  return {
    groups: [...groups.values()].sort((a, b) => b.value - a.value),
    automatic: members.filter(sv => rates[sv.id].self || rates[sv.id].party || rates[sv.id].additional?.length).length,
    slots: [...slots.entries()].sort(([a], [b]) => a - b),
    unknown,
  };
}

// 日服时间固定为 UTC+9。保留最后一秒，避免把结束日期显示成隔天。
const jst = seconds => new Date((seconds + 9 * 3600) * 1000).toISOString().slice(0, 19).replace('T', ' ');

export function EventBondPanel({ data, quest, s, update, now }) {
  if (!quest) return null;
  const eventId = questEvent(data, quest);
  const { rates, active, historical, warnings } = resolveEventBond(data, quest, s, now);
  const { groups, automatic, slots, unknown } = describeRates(data, rates ?? {});
  if (!groups.length && !slots.length && !unknown.length && !active.length && !warnings.length) return null;
  const war = data.wars?.[quest.w];
  const primary = Boolean(eventId && data.eventBond?.[eventId]);
  const labels = data.eventBondShopNames?.[eventId];
  const choices = eventChoicesFor(data, quest, s)[eventId] ?? [];
  const count = choices.filter(Boolean).length;
  const save = next => {
    const eventBondChoices = { ...s.eventBondChoices };
    if (next.some(Boolean)) eventBondChoices[eventId] = next;
    else delete eventBondChoices[eventId];
    update({ eventBondChoices });
  };
  const choose = (slot, id) => {
    if (id && (choices.includes(id) || !rates[id]?.shopSlots?.includes(slot))) return;
    const next = [...choices];
    while (next.length < slot) next.push(0);
    next[slot - 1] = id;
    save(next);
  };
  return <details key={quest.id ?? eventId} class="fold event-bond">
    <summary>活动羁绊
      <span class="fold-note">
        {automatic > 0 && <span>按编队自动计入 · {automatic} 骑适用</span>}
        {active.length > 0 && <span>同期生效 {active.length} 项</span>}
        {historical && primary && <span>已结束 · 仅主活动</span>}
        {slots.length > 0 && <span>商店已选 {count}/{slots.length}</span>}
        {unknown.length > 0 && <span class="warn">另有 {unknown.length} 骑待确认</span>}
        {warnings.length > 0 && <span class="warn">有条件待核对</span>}
      </span>
    </summary>
    {primary && <div class="event-bond-primary">
      <b>主活动</b> {war.cn || war.jp || eventId}
      {war.cn && war.jp && war.cn !== war.jp && <span class="muted small">（{war.jp}）</span>}
    </div>}
    {active.length > 0 && <div class="event-bond-campaigns">
      <b>同期羁绊加成</b> <span class="small muted">日服时间</span>
      <ul>
        {active.map(({ id, name, rate, from, to }, i) => <li key={id + '/' + i}>
          <span><strong>+{pct(rate)}</strong> {name || '活动 ' + id}</span>
          <span class="small muted">{jst(from)} 至 {jst(to)}</span>
        </li>)}
      </ul>
      {(primary || active.length > 1) && <div class="small">
        同一从者符合多项加成时，同组只计最高值，不同组分别计入。下方显示每骑的合计加成。
      </div>}
    </div>}
    {historical && primary && <div class="small muted">关卡已结束，只计算主活动的羁绊加成。</div>}
    {warnings.map((message, i) => <div key={i} class="small warn">{message}</div>)}
    <div class="small muted">只计算入队的己方从者，含后排。助战不提供活动羁绊加成。战斗加成不影响羁绊。</div>
    {slots.length > 0 && <div class="event-bond-shop">
      <b>商店解锁</b> <span class="small">只选已兑换的从者，每骑最多一次。留空不计入该项。</span>
      {count > 0 && <button type="button" class="link small" onClick={() => save([])}>清空本活动选择</button>}
      <div class="small">赠礼也会影响实战中的伤害或初始 NP，具体效果取决于活动。请勿重复填写手动战斗加成。</div>
      <div class="row gap wrap">
        {slots.map(([slot, options]) => <label key={slot}>{labels?.[slot] || '名额 ' + slot}
          <select value={choices[slot - 1] || 0} onChange={e => choose(slot, Number(e.currentTarget.value))}>
            <option value={0}>未兑换</option>
            {options.map(({ id, name, shop }) => <option key={id} value={id}
              disabled={id !== choices[slot - 1] && choices.includes(id)}>{name} · 自身 +{pct(shop)}</option>)}
          </select>
        </label>)}
      </div>
    </div>}
    {groups.length > 0 && <dl class="event-bond-rates">
      {groups.map(({ label, names }) => <div key={label}><dt>{label}</dt><dd>{names.length === data.servants.length ? '全体从者' : names.join('、')}</dd></div>)}
    </dl>}
    {unknown.length > 0 && <div class="small warn">
      以下从者另有生效条件或倍率待确认的效果，暂不计入这些效果。{unknown.join('、')}
    </div>}
  </details>;
}
