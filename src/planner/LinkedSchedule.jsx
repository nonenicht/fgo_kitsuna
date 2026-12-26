import { useState } from 'preact/hooks';
import { CEName, Face, MCName, svtName } from '../ui/common.jsx';
import { BondTag } from '../ui/bond-filter.jsx';
import { SimplePlan } from '../ui/simple-plan.jsx';
import { weakHandProgram } from '../solver/practicalEntries.js';
import './planner.css';

export const fmt = n => Number.isFinite(n) ? n.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) : '—';
const names = rows => Object.fromEntries((rows ?? []).map(x => [x.id, x.name]));
const slot = i => (i < 3 ? '前排' : '后排') + (i % 3 + 1);
const unit = c => [c?.kind, c?.id, c?.form ?? 0, c?.battleForm].join('/');
const equip = c => [c?.ces?.[0], c?.ceBuilds?.[0]?.limitBreak, c?.ceBuilds?.[0]?.lv].join('/');

// 只用对应阶段的核验结果。换过礼装后，原榜的打法只可作为待试方案。
export function stageEntry(entry, o) {
  const cert = o.cert;
  const request = cert?.request;
  const layout = o.layout.cells;
  const battleTeam = request?.team ?? entry.battleTeam.slice(0, 3).map((m, i) => {
    const c = layout[i], build = c.ceBuilds?.[0], id = c.ces?.[0];
    return { ...m, ce: id == null ? null : { id, lv: build?.lv, limitBreak: build?.limitBreak } };
  });
  const verification = cert?.hint ? {
    kind: 'practical', coverageModel: 'cards-v2', coveragePercent: 100,
    strategy: weakHandProgram(cert.hint), fixedPlan: cert.fixedPlan, request,
  } : entry.verification;
  return { layout, battleTeam, verification, support: entry.support,
    mysticCode: request ? request.mysticCode : entry.mysticCode };
}

function differences(previous, s) {
  if (!previous) return [];
  const parts = [];
  const cells = s.o.layout.cells;
  const before = previous.o.layout.cells;
  cells.forEach((c, i) => {
    const name = unit(c) !== unit(before[i]), ce = equip(c) !== equip(before[i]);
    if (name || ce) parts.push(slot(i) + (name && ce ? '换人和礼装' : name ? '换人' : '换礼装'));
  });
  if (!previous.o.cert || !s.o.cert) parts.push('打法待核验');
  else {
    if (previous.mc !== s.mc) parts.push('换御主礼装');
    if (previous.route !== s.route) parts.push('调整打法');
  }
  return parts;
}

// 只合并连续、整队和操作都相同的区间。兑换、领取和合并的时点必须原样保留。
export function segments(row) {
  const steps = [];
  let n = 0, last;
  for (const step of row.steps ?? []) {
    if (step.type !== 'run') {
      steps.push({ ...step, after: n });
      continue;
    }
    const { o } = step;
    const source = stageEntry(row.entry, o);
    const s = { ...step, source, start: n + 1, end: n + step.n,
      mc: JSON.stringify([source.mysticCode?.id, source.mysticCode?.level]),
      route: JSON.stringify(source.verification?.strategy?.program) };
    n = s.end;
    const changed = differences(last, s);
    s.diff = changed.length ? changed.join('、') : last ? '沿用上一段编成和打法' : '';
    if (last && last === steps.at(-1) && !changed.length &&
        last.o.questId === o.questId && last.o.bond === o.bond && last.o.cost === o.cost &&
        JSON.stringify(last.o.gain) === JSON.stringify(o.gain)) {
      last.end = s.end;
      last.n += s.n;
    } else {
      steps.push(s);
      last = s;
    }
  }
  return steps;
}

function Team({ data, source }) {
  return <div class="farm-lineup">{source.layout.map((c, i) => {
    const aid = c?.kind === 'support';
    const member = i < 3 ? source.battleTeam[i] : null;
    const id = member?.svtId ?? c?.id;
    const sv = data.servants.find(x => x.id === id);
    const ce = data.ces.find(x => x.id === c?.ces?.[0]);
    const build = member?.ce ?? c?.ceBuilds?.[0];
    const look = member?.battleForm ?? c?.battleForm ?? member?.limitCount;
    const form = sv?.forms?.[c?.form ?? 0];
    return <div key={i} class={'farm-slot' + (aid ? ' borrowed' : '')}>
      <div class="small muted">{slot(i)} {aid ? '· 助战' : sv && '· Cost ' + (form?.cost ?? sv.cost)}
        {look != null ? (look <= 4 ? ' · 再临 ' : ' · 灵衣 ') + look : sv?.forms?.length > 1 && form?.label && ' · ' + form.label}</div>
      <div class="row gap wrap">{sv && <Face sv={sv} size={36}/>}<b>{sv ? svtName(sv) : aid ? '助战' : '空位'}</b>
        {sv&&<BondTag id={sv.id} name={svtName(sv)} assist={aid}/>}</div>
      {member && <div class="small">Lv.{member.lv} · 宝具 {member.tdLv} · ATK 芙芙 {member.atkFou ?? 0}
        <br/>技能 {member.skillLvs?.join('/')} · 追加 {member.appendLvs?.join('/') ?? '未开启'}</div>}
      {ce ? <div><CEName ce={ce}/> <span class="muted small">
        {build?.limitBreak != null && (build.limitBreak ? '满破' : '未满破')}{build?.lv != null && ' Lv.' + build.lv}
      </span></div> : <span class="muted small">未装备礼装</span>}
    </div>;
  })}</div>;
}

function Phase({ s, data, cost, onManual, first }) {
  const [open, setOpen] = useState(first);
  const e = s.source;
  return <details class="farm-block" open={open} onToggle={ev => setOpen(ev.currentTarget.open)}>
    <summary><b>第 {s.start}{s.end > s.start && '–' + s.end} 局</b>
      <span class={'chip ' + (s.o.cert ? 'ok' : 'warn-chip')}>{s.o.cert ? '通过核验' : '待核验'}</span>
      每局羁绊 {fmt(s.o.bond)} · 本段 {fmt(s.o.bond * s.n)} · Cost {s.o.cost}
      {s.diff && <span class="farm-diff">{s.diff}</span>}
    </summary>
    {open && <>
      <div class="muted small">每局预计获得 {cost(s.o.gain)}</div>
      <Team data={data} source={e}/>
      <div class="row gap wrap">御主礼装 {e.mysticCode?.id
        ? <><MCName mc={e.mysticCode} data={data}/> Lv.{e.mysticCode.level ?? 10}</> : '不带'}
        {onManual && <button type="button" onClick={() => onManual(e)}>模拟作战</button>}
      </div>
      {!s.o.cert && <p class="small muted">下方沿用战斗榜的操作，本段换装后还需要核验。</p>}
      {e.verification?.strategy?.program && <SimplePlan preview={!s.o.cert} verification={e.verification} entry={e} data={data}/>}
    </>}
  </details>;
}

export function LinkedSchedule({ data, event, row, onManual }) {
  const label = names([...event.currencies, ...event.points]), ce = names(event.ces);
  const cost = o => Object.entries(o ?? {}).map(([id, n]) => fmt(n) + ' ' + label[id]).join('、');
  const tip = s => {
    if (s.type === 'buy') return '兑换「' + ce[s.id] + '」× ' + s.qty + '，支付 ' + cost(s.cost);
    if (s.type === 'merge') return '合并为满破「' + ce[s.id] + '」× ' + s.qty;
    if (s.type === 'trade') return '用 ' + fmt(s.pay * s.n) + ' ' + label[s.from] + ' 换 ' + fmt(s.get * s.n) + ' ' + label[s.to];
    return label[s.pointId] + ' 达到 ' + fmt(s.at) + ' 时领取 ' + (s.ceId ? ce[s.ceId] : label[s.itemId]) + ' × ' + s.qty;
  };
  return <div class="linked-schedule">
    {segments(row).map((s, i) => s.type === 'run'
      ? <Phase key={s.start} first={s.start === 1} {...{ s, data, cost, onManual }}/>
      : <div key={'action' + i} class="farm-action">{s.after ? '第 ' + s.after + ' 局后' : '开刷前'} · {tip(s)}</div>)}
    {!!row.shopping?.length && <details class="farm-list"><summary>最后兑换的商品 · {row.shopping.length} 项</summary>
      {row.shopping.map(({ id, n }) => {
        const item = event.shop.find(r => r.id === id);
        return item && <div key={id}>{item.name} × {fmt(n * item.unit)}（兑换 {n} 次）</div>;
      })}
    </details>}
  </div>;
}
