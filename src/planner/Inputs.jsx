import { supportOf, oldSupportRow, setDraftCell, supportDraftPosition } from '../core/support.js';
import { SupportControls } from '../ui/team.jsx';
import { BondTag } from '../ui/bond-filter.jsx';
import { useState } from 'preact/hooks';
import { isOwnedSvt, svtAllowed } from '../core/input.js';
import { Face, svtName, ceLabel, CEName, ServantPickerModal, CEPickerModal, formCostText, formOption } from '../ui/common.jsx';
import { RearRangeField } from '../ui/practical-options.jsx';
import { isPointCE } from './plan.js';
import { CandidateCEs } from './CandidateCEs.jsx';
import './inputs.css';

const numberText = n => Number(n).toLocaleString('zh-CN');

function Icon({ item }) {
  return item?.icon ? <img key={item.icon} class="fp-icon" width="28" height="28" alt=""
    src={item.icon} loading="lazy" referrerPolicy="no-referrer"
    onError={e => { e.currentTarget.hidden = true; }} /> : null;
}

// 保留键入中的空值，换焦点后恢复为合法数字。输入中途不用点保存。
function Count({ label, value = 0, change, min = 0, max = Number.MAX_SAFE_INTEGER, disabled = false }) {
  const [draft, setDraft] = useState(null);
  return <input class="fp-count" aria-label={label} type="number" min={min} max={max} step="1"
    inputMode="numeric" value={draft ?? value} disabled={disabled}
    onInput={e => {
      const raw = e.currentTarget.value;
      const n = Math.max(min, Math.min(max, Math.trunc(Number(raw) || 0)));
      setDraft(raw === '' || Number(raw) < min ? raw : null);
      if (value !== n) change(n);
    }}
    onBlur={e => { setDraft(null); e.currentTarget.value = String(value); }}
    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}

function Balances({ event, p, patch }) {
  return <section class="card fp-balances">
    <h2>当前进度</h2>
    <div class="fp-balance-grid">{[...event.currencies, ...event.points].map(item => {
      const point = item.target != null;
      const n = p.balances?.[item.id] ?? 0;
      return <label class="fp-balance" key={item.id}>
        <span class="fp-label"><Icon item={item} />{item.name}</span>
        <Count label={item.name + (point ? '当前累计点数' : '当前余额')} value={n}
          change={v => patch({ balances: { ...p.balances, [item.id]: v } })} />
        {point && <span class="muted small">目标 {numberText(item.target)} · {n >= item.target ? '已达成' : '还差 ' + numberText(item.target - n)}</span>}
      </label>;
    })}</div>
    <p class="small muted">直接填写游戏里的材料余额和累计点数。已经花掉的材料无需加回。</p>
  </section>;
}

function Bonus({ effect, items }) {
  const details = [];
  for (const [id, amount] of Object.entries(effect?.add ?? {}))
    if (amount) details.push((items[id]?.name ?? id) + ' 每堆 +' + amount);
  for (const [id, pct] of Object.entries(effect?.pct ?? {}))
    if (pct) details.push((items[id]?.name ?? id) + ' +' + Number((100 * pct).toFixed(3)) + '%');
  return <span class="small muted">{details.join('、') || '—'}</span>;
}

function Inventory({ event, data, p, patch, items }) {
  const merge = p.merge !== false, supports = p.supports ?? [];
  const support = supportOf(p);
  const locked = support && support.ces?.[0] !== undefined && support.ces[0] !== 'auto';
  const canBuy = event.shop.some(x => x.ceId && isPointCE(event, x.ceId));
  const write = (id, entry) => patch({ inventory: { ...p.inventory, [id]: entry } });
  return <section class="card fp-inventory">
    <h2>活动礼装</h2>
    <div class="muted small">填实际持有张数，含已兑换、领取和战斗掉落的礼装。助战不占用己方库存。</div>
    {event.ces.map(ce => {
      const id = ce.id;
      const normal = p.inventory?.[id]?.normal ?? 0, mlb = p.inventory?.[id]?.mlb ?? 0;
      const point = isPointCE(event, id);
      const drop = () => {
        const merged = merge ? Math.floor((normal + 1) / 5) : 0;
        write(id, { normal: normal + 1 - merged * 5, mlb: mlb + merged });
      };
      const gameCE = data.ces.find(c => c.id === id);
      return <div class="fp-ce" key={id}>
        <div class="fp-ce-title">
          <div class="fp-label"><Icon item={ce} />{gameCE ? <CEName ce={gameCE} bold /> : <b>{ce.name}</b>}</div>
          {point && <button type="button" class="small" onClick={drop} aria-label={ce.name + ' 掉落一张'}>掉落 +1 张</button>}
          {point && merge && normal >= 5 && <div class="small muted">规划时合成 {Math.floor(normal / 5)} 张满破</div>}
        </div>
        {[false, true].map(full => {
          const title = full ? '满破' : '未满破', key = full ? 'mlb' : 'normal';
          const chosen = x => x.id === id && x.mlb === full;
          return <div class="fp-copy" key={key}>
            <label>{title} <Count label={ce.name + ' ' + title + '张数'} value={full ? mlb : normal}
              change={v => write(id, { normal, mlb, [key]: v })} /></label>
            <label class="small"><input type="checkbox" aria-label={'可借 ' + ce.name + ' ' + title}
              disabled={locked} checked={supports.some(chosen)}
              onChange={e => patch({ supports: e.currentTarget.checked
                ? [...supports, { id, mlb: full }] : supports.filter(x => !chosen(x)) })} />可借</label>
            <Bonus effect={ce[key]} items={items} />
          </div>;
        })}
      </div>;
    })}
    {!event.ces.length && <p class="small muted">本活动没有可自动识别的掉落加成礼装。</p>}
    <div class="row gap wrap fp-policy">
      <label><input type="checkbox" disabled={locked} checked={p.allowBondSupport !== false}
        onChange={e => patch({ allowBondSupport: e.currentTarget.checked })} />可借羁绊礼装</label>
      <span class="small muted">{locked ? '已指定助战礼装，按助战设置计算。' :
        '助战位可留空。活动礼装与可借的羁绊礼装一起参与比较，每次只借一张。'}</span>
    </div>
    {event.ces.some(ce => isPointCE(event, ce.id)) && <div class="row gap wrap">
      {canBuy && <label>点数礼装
        <select value={p.buy ?? 'first'} onChange={e => patch({ buy: e.currentTarget.value })}>
          <option value="first">优先逐张兑换，首张满破后停止</option>
          <option value="all">优先逐张兑换，换到商店目标</option>
          <option value="none">不再兑换</option>
        </select>
      </label>}
      <label><input type="checkbox" checked={merge} onChange={e => patch({ merge: e.currentTarget.checked })} />点数礼装满 5 张自动合并</label>
      {!merge && canBuy && (p.buy ?? 'first') === 'first' &&
        <span class="small muted">关闭合并时，未满破的礼装会继续兑换到商店目标。</span>}
    </div>}
  </section>;
}

function Shop({ event, p, patch, items }) {
  const [currency, setCurrency] = useState('');
  const [search, setSearch] = useState('');
  const [remaining, setRemaining] = useState(false);
  const rows = event.shop.map(x => {
    const paid = Math.min(x.limit, p.shop?.[x.id]?.paid ?? 0);
    const target = Math.max(paid, Math.min(x.limit, p.shop?.[x.id]?.target ?? x.limit));
    return { ...x, paid, target, left: target - paid };
  });
  const visible = rows.filter(x => (!currency || x.cost[currency]) && (!remaining || x.left > 0) &&
    x.name.toLowerCase().includes(search.trim().toLowerCase()));
  const all = select => {
    const shop = { ...p.shop };
    for (const x of rows) shop[x.id] = { paid: x.paid, target: select ? x.limit : x.paid };
    patch({ shop });
  };
  const set = (x, paid, target) => patch({ shop: { ...p.shop, [x.id]: { paid, target: Math.max(paid, target) } } });
  // 选择“首张满破即停”时，还不知道会从哪些材料购买，也不能提前算入奖励。
  // 这里按每项勾选上限汇总，实际花费由周回计划决定。
  const ces = new Set(event.ces.filter(c => isPointCE(event, c.id)).map(c => c.id));
  const skip = row => {
    if (!ces.has(row.ceId)) return false;
    const stock = p.inventory?.[row.ceId];
    return p.buy === 'none' || (p.buy !== 'all' && (stock?.mlb > 0 || (p.merge !== false && stock?.normal >= 5)));
  };
  const active = rows.filter(x => x.left > 0 && !skip(x));
  const upper = p.merge !== false && p.buy !== 'all' && active.some(x => ces.has(x.ceId));
  const budgets = event.currencies.map(c => {
    const need = active.reduce((a, x) => a + x.left * (x.cost[c.id] ?? 0), 0);
    return { ...c, need, missing: Math.max(0, need - (p.balances?.[c.id] ?? 0)) };
  }).filter(x => x.need > 0);
  return <details class="card fp-shop">
    <summary>商店兑换清单 <span class="muted small">选中待兑换 {active.length} 项 · 限购 {rows.length} 项</span></summary>
    {!!budgets.length && <div class="fp-budgets">
      {budgets.map(c => <div key={c.id} class="fp-label"><Icon item={c} /><span>{c.name} · 需 {numberText(c.need)}
        <b>{c.missing ? ' · 还差 ' + numberText(c.missing) : ' · 余额充足'}</b></span></div>)}
    </div>}
    {upper && <p class="small muted">材料按勾选的兑换上限估算。提前凑齐点数礼装后停止购买，实际需求可能降低。</p>}
    <p class="small muted">按兑换次数填写。目标包含已兑换的次数，已兑换只更新商店记录，不改变礼装库存或当前余额。无限兑换不计入目标。</p>
    <div class="row gap wrap">
      <button type="button" onClick={() => all(true)}>全选限购商品</button>
      <button type="button" onClick={() => all(false)}>全部取消</button>
      <select aria-label="按兑换材料筛选" value={currency} onChange={e => setCurrency(e.currentTarget.value)}>
        <option value="">全部材料</option>
        {event.currencies.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}
      </select>
      <input type="search" aria-label="搜索兑换商品" placeholder="搜索兑换商品" value={search} onInput={e => setSearch(e.currentTarget.value)} />
      <label><input type="checkbox" checked={remaining} onChange={e => setRemaining(e.currentTarget.checked)} />只看待兑换</label>
    </div>
    <div class="fp-shop-body">
      <div class="fp-shop-row fp-shop-head">
        <span>商品 · 每次获得</span><span>每次消耗</span><span>限购</span><span>已兑换</span><span>目标总数</span><span>待换</span><span />
      </div>
      {visible.map(x => {
        const special = ces.has(x.ceId) && p.buy !== 'all';
        const label = x.name + ' ' + Object.keys(x.cost).map(id => items[id]?.name ?? id).join('、');
        return <div class={'fp-shop-row' + (x.left === 0 ? ' fp-done' : '')} key={x.id}>
          <label class="fp-label">
            <input type="checkbox" checked={x.left > 0} disabled={x.paid >= x.limit}
              onChange={e => set(x, x.paid, e.currentTarget.checked ? x.limit : x.paid)} />
            <Icon item={x} /><span>{x.name}{x.unit > 1 && ' ×' + x.unit}</span>
          </label>
          <span class="small">{Object.entries(x.cost).map(([id, v]) =>
            <span key={id} class="fp-label"><Icon item={items[id]} />{items[id]?.name ?? id} ×{numberText(v)}</span>)}</span>
          <span><span class="fp-mobile">限购 </span>{x.limit}</span>
          <label><span class="fp-mobile">已兑换 </span><Count label={label + ' 已兑换'} value={x.paid} max={x.limit}
            change={v => set(x, v, x.target)} /></label>
          <label><span class="fp-mobile">目标总数 </span><Count label={label + ' 目标总数'} value={x.target} min={x.paid} max={x.limit}
            change={v => set(x, x.paid, v)} /></label>
          <span class="small"><span class="fp-mobile">待换 </span>{special && x.left && (skip(x) || upper) ? (skip(x) ? '已暂停' : '至多 ' + x.left) : x.left}</span>
          <button type="button" disabled={x.paid === x.limit} class="small" onClick={() => set(x, x.limit, x.limit)}>已换完</button>
        </div>;
      })}
      {!visible.length && <p class="small muted">没有符合条件的商品。</p>}
    </div>
  </details>;
}

// 复用配队页的从者、礼装选择器。周回只看礼装是否满破，不需要战斗等级。
function Team({ event, data, settings, p, patch, quest, restr, account }) {
  const [picker, show] = useState(null);
  const cells = Array.from({ length: 6 }, (_, i) => p.cells?.[i] ?? null);
  const hasSupport = cells.some(c => c?.kind === 'support');
  const setCell = (i, c) => patch(setDraftCell(p, i, c));
  // 冠位战的第二张报酬礼装不能占用普通活动的库存。
  const copyCell = c => !c ? null : {
    ...c, ces: [c.ces?.[0] === undefined ? 'auto' : c.ces[0], null],
    ceStats: c.ceStats?.[0]?.limitCount != null ? [{ limitCount: c.ceStats[0].limitCount, lv: 1 }, null] : null,
    copyIndex: null,
  };
  const copy = () => patch({ cells: settings.cells.map(copyCell), supportLock: copyCell(settings.supportLock),
    supportPosition: supportDraftPosition(settings, oldSupportRow(settings, data.quests?.find(q => q.id === settings.questId))) });
  const slotName = i => (i < 3 ? '前排 ' : '后排 ') + (1 + i % 3);
  const pickMode = (i, kind) => {
    if (kind === 'empty') setCell(i, null);
    if (kind === 'own') show({ i, kind, type: 'svt' });
    if (kind === 'ownAny') show({ i, kind, type: 'ce' });
    if (kind === 'support') setCell(i, { kind, ces: ['auto', null] });
  };
  const pickSvt = id => {
    const { i, kind } = picker;
    const old = cells[i]?.kind === kind ? cells[i] : { kind, ces: ['auto', null] };
    setCell(i, { ...old, id, form: null });
  };
  const pickCE = id => {
    const { i, kind } = picker;
    const c = cells[i]?.kind === kind ? cells[i] : { kind };
    if (c.ces?.[0] === id) return;
    setCell(i, { ...c, ces: [id, null], ceStats: null, copyIndex: null });
  };
  const makeCell = (c, i) => {
    const sv = c?.id && data.servants.find(x => x.id === c.id);
    const kind = c?.kind ?? 'empty';
    const ceId = c?.ces?.[0];
    const lc = c?.ceStats?.[0]?.limitCount;
    return <div class={'cell ' + kind} key={i}>
      <div class="cell-head">
        <span class="small muted">{slotName(i)}</span>
        <select value={kind} aria-label={slotName(i) + ' 编队方式'} onChange={e => pickMode(i, e.currentTarget.value)}>
          <option value="empty">留空（程序填）</option>
          <option value="own">指定己方从者</option>
          <option value="ownAny">只指定己方礼装</option>
          <option value="support" disabled={hasSupport && kind !== 'support'}>助战位</option>
        </select>
      </div>
      {c && <div class="cell-body">
        {kind !== 'ownAny' && <div class="fp-label">
          <button type="button" class="fp-svt" onClick={() => show({ i, kind, type: 'svt' })}>
            {sv ? <><Face sv={sv} size={36} /><b>{svtName(sv)}</b>{kind === 'own' && <span class="small muted">Cost {formCostText(sv, c.form ?? settings.forms?.[sv.id])}</span>}</>
              : '指定助战从者（可选）'}
          </button>
          {sv&&<BondTag id={sv.id} name={svtName(sv)} assist={kind==='support'}/>}
          {kind === 'support' && sv && <button type="button" class="ghost" aria-label="取消指定助战从者"
            onClick={() => setCell(i, { ...c, id: null, form: null })}>×</button>}
        </div>}
        {sv?.forms.length > 1 && <select value={c.form ?? ''} aria-label={slotName(i) + ' 再临形态'}
          onChange={e => setCell(i, { ...c, form: e.currentTarget.value === '' ? null : +e.currentTarget.value })}>
          <option value="">{sv.forms[settings.forms?.[sv.id]] ? '沿用 ' + sv.forms[settings.forms[sv.id]].label : kind === 'support' ? '默认形态' : '形态自动选择'}</option>
          {sv.forms.map((f, idx) => <option key={idx} value={idx}>{kind === 'support' ? f.label : formOption(sv, idx)}</option>)}
        </select>}
        <button type="button" class="slot" onClick={() => show({ i, kind, type: 'ce' })}>
          {kind === 'support' ? '助战礼装' : '礼装'} · {ceLabel(data, ceId)}
        </button>
        {Number.isInteger(ceId) && <select aria-label={slotName(i) + ' 礼装满破状态'}
          value={lc == null ? '' : lc === 4 ? 4 : 0} onChange={e => {
            const v = e.currentTarget.value;
            setCell(i, { ...c, ceStats: v === '' ? null : [{ limitCount: +v, lv: 1 }, null], copyIndex: null });
          }}>
          <option value="">{kind === 'support' ? '默认借满破' : '按库存确定满破状态'}</option>
          <option value="0">未满破</option><option value="4">满破</option>
        </select>}
      </div>}
    </div>;
  };
  // 活动库存来自本页，其他礼装沿用账号。弹窗打开时才准备筛选数据。
  const owned = () => {
    if (!account || picker?.kind === 'support') return null;
    const counts = { ...account.ces };
    for (const { id } of event.ces) {
      const inv = p.inventory?.[id];
      counts[id] = { count: (inv?.normal ?? 0) + (inv?.mlb ?? 0) };
    }
    return counts;
  };
  return <details class="card fp-team">
    <summary>队伍与羁绊 <span class="muted small">{cells.some(Boolean) ? '已编辑 ' + cells.filter(Boolean).length + ' 格' : p.supportLock || p.supportPosition ? '已设置助战' : '自动选人和礼装'} · Cost 上限 {p.costLimit ?? settings.costLimit}</span></summary>
    <div class="row gap wrap">
      <label>Cost 上限 <Count label="周回 Cost 上限" value={p.costLimit ?? settings.costLimit}
        change={costLimit => patch({ costLimit })} /></label>
      <button type="button" onClick={copy}>复制「配队计算」的六格</button>
      <button type="button" class="ghost" onClick={() => patch({ cells: Array(6).fill(null), supportPosition:'', supportLock:null })}>清空编队</button>
    </div>
    <div class="small muted">只计算掉落和羁绊，不检验战斗。请锁定通关必需的从者和礼装。{!hasSupport && '助战从空位中自动安排，可借范围见「候选礼装」。'}</div>
    <SupportControls planner data={data} s={p} update={patch} quest={quest} restr={restr} eventId={event.id} />
    <div class="grid6">
      <div class="row-label">前排</div>{cells.slice(0, 3).map(makeCell)}
      <div class="row-label">后排</div>{cells.slice(3).map((c, i) => makeCell(c, i + 3))}
    </div>
    <section class="fp-rear" aria-label="周回后排候选">
      <div class="row gap wrap">
        <b>后排候选</b>
        {p.rearRange == null ? <span class="muted small">沿用配队计算</span> : <>
          <span class="small">本活动单独设置</span>
          <button type="button" class="link" onClick={() => patch({ rearRange: null })}>恢复沿用</button>
        </>}
      </div>
      <div class="small muted">仅限制己方自动补位，包括前排空位。手动锁定的从者和助战不受影响。调整只保存到本活动。</div>
      {/* 混刷时显示完整名单，避免第一关的限制挡住另一关的合法人选。计算时逐关筛选。 */}
      <RearRangeField planner data={data} account={account} s={{ ...settings, rearRange: p.rearRange ?? settings.rearRange }}
        quest={p.quests?.length > 1 ? null : quest} restr={restr} update={patch} />
    </section>
    {picker?.type === 'svt' && <ServantPickerModal title={slotName(picker.i) + (picker.kind === 'support' ? ' · 选择助战' : ' · 选择己方从者')}
      servants={data.servants.filter(sv => svtAllowed(quest, sv, restr) && (picker.kind === 'support' ||
        (isOwnedSvt(settings, sv.id) && !cells.some((c, j) => j !== picker.i && c?.kind === 'own' && c.id === sv.id))))}
      selectedForms={settings.forms} freeSupport={picker.kind === 'support'} onPick={pickSvt} onClose={() => show(null)} />}
    {picker?.type === 'ce' && <CEPickerModal data={data} title={slotName(picker.i) + ' · 选择礼装'} eventId={event.id}
      allowAuto={picker.kind !== 'ownAny'} owned={owned()} onPick={pickCE} onClose={() => show(null)} />}
  </details>;
}

export function PlannerInputs(props) {
  const { event } = props;
  const items = Object.fromEntries([...event.currencies, ...event.points].map(x => [x.id, x]));
  return <div class="fp-inputs">
    <Balances {...props} />
    <Inventory {...props} items={items} />
    <CandidateCEs {...props} key={'pool-' + event.id} />
    <Shop {...props} items={items} key={event.id} />
    <Team {...props} key={'team-' + event.id} />
  </div>;
}
