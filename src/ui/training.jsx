import {SimplePlan} from './simple-plan.jsx';
import {weakHandProgram} from '../solver/practicalEntries.js';
import { useState } from 'preact/hooks';
import { codeNames } from '../solver/trainingCatalog.js';
import { createTraining, DEFAULT_LIMITS, FOU_MAX, LIMIT_PRESETS, limitsAllowTraining, normalizeLimits, snapFou, trainingItems } from '../solver/training.js';
import { Field, Help } from './help.jsx';
import { TIERS, TIER_NAMES } from '../solver/tiers.js';
import { ReplayHands, ScoreDetails, Trace } from './battle-details.jsx';
import { canRefine, localJob, startRefine, stopRefine, useRefine } from './refine-store.js';
import { CEName } from './common.jsx';
import { adjustableFront } from '../solver/ceLocks.js';
import { naturalLevels } from '../solver/practicalSettings.js';
import { limitShown } from './multiwave-controls.js';

// 培养上限面板（SPEC 第 10 节 2026-12-07）：每项可勾选“允许培养”，用拖动条或输入框设上限，和 Laplace 的设置方式一样。
// 实际值 = max(账号现有值, 上限)，绝不降级。只出一个榜：按上限培养（每条标明是否需要培养）。
const LIMIT_ROWS = [
  { key: 'lv', label: '等级', min: 1, max: 120, fmt: v => 'Lv ' + v },
  ...[0, 1, 2].map(i => ({ key: 'skillLvs', i, label: '技能 ' + (i + 1), min: 1, max: 10, group: '技能' })),
  ...[0, 1, 2, 3, 4].map(i => ({ key: 'appendLvs', i, label: 'Append ' + (i + 1), help:'0 表示不培养该项。账号已有等级是下限。', min: 0, max: 10, group: 'Append' })),
  { key: 'atkFou', label: 'ATK 芙芙', min: 0, max: FOU_MAX, fou: true, fmt: v => '+' + v, group: '芙芙与指令卡' },
  { key: 'hpFou', label: 'HP 芙芙', min: 0, max: FOU_MAX, fou: true, fmt: v => '+' + v, group: '芙芙与指令卡' },
  { key: 'cardStrengthens', label: '指令卡 ATK', min: 0, max: 500, step: 20, fmt: v => '+' + v, group: '芙芙与指令卡',
    help: '五张卡各自最多强化到这个值。' },
];
const PRESETS = [['none', '全部不培养'], ['t1', 'T1 基础'], ['t1x', 'T1 额外'], ['high', '综合'], ['max', '全部拉满']];
const getLimit = (L, r) => r.i == null ? L[r.key] : L[r.key]?.[r.i];
function setLimit(L, r, v) {
  const next = structuredClone(L);
  if (r.i == null) next[r.key] = v;
  else next[r.key][r.i] = v;
  return next;
}
const snap = (r, v) => {
  if (!Number.isFinite(v)) return null;
  if (r.fou) return snapFou(v);
  const x = Math.max(r.min, Math.min(r.max, Math.round(v)));
  return r.step ? Math.round(x / r.step) * r.step : x;
};

function LimitRow({ row, value, onChange, disabled }) {
  const on = value != null;
  const fmt = row.fmt ?? String;
  return <div class={'limit-row' + (on ? '' : ' off')}>
    <input type="checkbox" checked={on} disabled={disabled} aria-label={'允许培养' + row.label}
      onChange={e => onChange(e.currentTarget.checked ? getLimit(DEFAULT_LIMITS, row) ?? row.max : null)} />
    <span class="limit-name"><b>{row.label}</b>{row.help && <Help>{row.help}</Help>}
      <span class="limit-val">{on ? '上限 ' + fmt(value) : '不培养'}</span></span>
    <input type="range" min={row.min} max={row.max} step={row.step ?? 1} value={value ?? row.min} disabled={disabled || !on}
      aria-label={row.label + '上限'} onInput={e => onChange(snap(row, +e.currentTarget.value))} />
    <input type="number" min={row.min} max={row.max} step={row.step ?? 1} value={value ?? ''} disabled={disabled || !on}
      aria-label={row.label + '上限数值'} onChange={e => { const v = snap(row, +e.currentTarget.value); if (v != null) onChange(v); }} />
  </div>;
}

// extra：新算法（普通多面本）多出来的几行（宝具、礼装攻击力、冠位、逐人调整），由实战计算页传进来（用户 2026-12-10 同意合并）
// multiWave：普通多面本（新实战计算）。新算法不读的几项不显示（用户 2026-12-11）：
//   HP 芙芙（不培养，按账号现有）、搜索方式和纹章（只有原来的搜索用）、按原来规则算的预览（新算法 ATK 芙芙至少 1000、宝具按上面设的，和预览不一样）
export function RarityInputs({training={},onChange,np=false}) {
  const key=np?'npByRarity':'levelByRarity';
  return <div class="bench-rarities">
    {[5,4,3,2,1,0].map(r=>{
      const v=training[key]?.[r]??(np?5:naturalLevels[r]);
      return <label>{r}★<input type="number" aria-label={r+'星'+(np?'宝具等级':'培养等级')} min="1" max={np?5:120}
        value={v} onChange={e=>{
          const n=Math.max(1,Math.min(np?5:120,Math.round(+e.currentTarget.value)||v));
          e.currentTarget.value=String(n);
          onChange({[key]:{...training[key],[r]:n}});
        }}/></label>;
    })}
  </div>;
}

export function TrainingOptions({ value = {}, onChange, disabled, preview = [], account, extra = null, multiWave = false }) {
  const v = value ?? {}, patch = x => onChange({ ...v, ...x });
  let limits;
  try { limits = normalizeLimits(v.limits); } catch { limits = normalizeLimits(DEFAULT_LIMITS); }
  const [pick, setPick] = useState(''), [filter, setFilter] = useState('');
  const codes = v.codes ?? {}, source = v.codeSource ?? '';
  const setCode = (id, n) => {
    const next = { ...codes };
    if (n > 0) next[id] = n; else delete next[id];
    patch({ codes: next });
  };
  const groups = [];
  for (const r of LIMIT_ROWS) {
    if (!limitShown(r.key, multiWave)) continue;
    if (multiWave && r.key==='lv' && ['natural','rarity'].includes(v.levelMode)) continue;
    const g = r.group ?? '';
    if (!groups.length || groups.at(-1).name !== g) groups.push({ name: g, rows: [] });
    groups.at(-1).rows.push(r);
  }
  // 预览：编队里锁定的己方从者，按现在的上限常规验证时会练到多少
  let trainer = null;
  if (!multiWave && preview.length) try { trainer = createTraining({ account: account ?? {}, options: { limits } }); } catch { trainer = null; }
  const shown = trainer ? preview.map(p => {
    try { return { ...p, changes: trainer.preset(p.sv, 'custom').changes }; } catch (e) { return { ...p, error: e.message }; }
  }) : [];
  // 多面本上不显示的项（HP 芙芙）勾着也不算“按上限培养”
  const allowed = multiWave && ['natural','rarity'].includes(v.levelMode) || limitsAllowTraining(multiWave ? { ...limits, hpFou: null } : limits);
  return <details class="training-options" open>
    <summary>培养 / 计算基准（己方） · {allowed ? '按上限培养' : '全部不培养'}{v.expanded && !multiWave ? ' · 逐项尝试' : ''}</summary>
    <fieldset disabled={disabled}>
      <div class="row gap wrap preset-row">
        <span class="field-label">一键填入<Help>只是快捷填好下面各项的上限，填完还能再改。“T1 基础”“T1 额外”“综合”对应原来的三档。</Help></span>
        {PRESETS.map(([k, label]) => <button type="button" onClick={() => patch({ limits: normalizeLimits(LIMIT_PRESETS[k]), ...(multiWave&&{levelMode:'uniform'}) })}>{label}</button>)}
      </div>
      <p class="rule-note">只对己方从者。勾选的项目最多培养到右边的值；不勾就保持账号里的现有练度。
        <b>上限低于某骑现有练度时，按现有练度算，不会降级。</b></p>
      {multiWave && <div class="bench-level-mode">
        <Field label="等级方式" help="等级和宝具可以分别按星级指定。自然满级取从者不用圣杯的等级上限，已超过该等级的按账号算。">
          <div class="row gap wrap"><select aria-label="等级方式" value={v.levelMode??'uniform'} onChange={e=>patch({levelMode:e.currentTarget.value})}>
            <option value="uniform">统一指定等级</option><option value="natural">自然满级（不用圣杯）</option>
            <option value="rarity">按稀有度指定等级</option></select>
            {v.levelMode==='natural'&&<span class="small muted">5★ 90 · 4★ 80 · 3★ 70 · 2★ 65 · 1★ 60 · 0★ 65，特殊情况按游戏数据</span>}
            {v.levelMode==='rarity'&&<RarityInputs training={v} onChange={patch}/>}
          </div>
        </Field>
      </div>}
      {groups.map(g => <div class="limit-group">
        {g.name && <div class="limit-group-name">{g.name}</div>}
        {g.rows.map(r => <LimitRow row={r} value={getLimit(limits, r)} disabled={disabled}
          onChange={x => patch({ limits: setLimit(limits, r, x) })} />)}
      </div>)}
      {extra}
      <div class="limit-group">
        <div class="limit-group-name">其他</div>
        <Field label="礼装等级" help="勾选后，没锁定的己方礼装按当前突破次数能升到的最高等级算，没升到的列进培养清单。不改突破次数。账号页给单张礼装设的锁定和等级上限照旧生效。编队里锁定的礼装按格子里填的等级算，不升。">
          <label><input type="checkbox" checked={limits.ce} onChange={e => patch({ limits: { ...limits, ce: e.currentTarget.checked } })} /> 允许升级</label>
        </Field>
        {!multiWave && <><Field label="搜索方式" help="常规：每个勾选的项目直接拉到上限去验证，最快，结果写的是“按上限培养能通关”。逐项尝试：在上限内一项一项地试，先试改动少的，可能慢很多。要看最省的几种练法，用结果下面的精细降配。">
          <select value={v.expanded ? 'each' : 'max'} onChange={e => patch({ expanded: e.currentTarget.value === 'each' })}>
            <option value="max">常规：直接按上限验证</option>
            <option value="each">逐项尝试：先试改动少的</option>
          </select>
        </Field>
        <Field label="纹章" help="只在“逐项尝试”时生效，常规模式不动纹章。纹章随时可以装卸，不算培养：只调整了纹章的结果写“无需培养，只需调整纹章”，精细降配也不把纹章算进代价。装在别的从者身上的纹章也可以拿来调配，只有在从者页锁定的不动。">
          <select value={source} onChange={e => patch({ codeSource: e.currentTarget.value || undefined })}>
            <option value="">沿用账号设置，有库存时允许调配</option>
            <option value="fixed">不动，保持原卡位</option><option value="account">从账号总库存调配</option>
            <option value="custom">从下面填的独立库存调配</option>
          </select>
        </Field>
        {source === 'custom' && <div class="code-stock">
          <span class="field-label">独立库存<Help>填可调配的总数，包括已装备和已锁定的。改动纹章时整队不能超过这个数。</Help></span>
          <input placeholder="按名称或 ID 筛选" value={filter} onInput={e => setFilter(e.currentTarget.value)} />
          <select value={pick} onChange={e => setPick(e.currentTarget.value)}>
            <option value="">选择纹章</option>
            {Object.entries(codeNames).filter(([id, n]) => (id + n).includes(filter)).map(([id, n]) => <option value={id}>{n} · {id}</option>)}
          </select>
          <button type="button" disabled={!pick} onClick={() => setCode(pick, (codes[pick] ?? 0) + 1)}>添加</button>
          {Object.entries(codes).map(([id, n]) => <div key={id}><label>{codeNames[id] ?? id} × <input type="number" min="0" step="1" value={n} onChange={e => setCode(id, +e.currentTarget.value)} /></label>
            <button type="button" onClick={() => setCode(id, 0)}>移除</button></div>)}
        </div>}</>}
      </div>
      {!multiWave && shown.length > 0 && <div class="limit-preview">
        <div class="limit-group-name">预览：编队里锁定的己方从者（常规模式会练到）</div>
        {shown.map(p => <div class="row gap wrap small"><b>{p.name}</b>
          {p.error ? <span class="warn">{p.error}</span> : p.changes.length ? p.changes.map(c => <span class="chip up">{c}</span>) : <span class="muted">无需培养</span>}
        </div>)}
      </div>}
      <p class="small muted">{multiWave ? '宝具和冠位按上面“新算法另外用的”算，HP 芙芙按账号现有。助战配置在“助战”里设。'
        : '宝具等级、冠位资格、突破次数和助战配置不在这里培养。'}素材、QP、圣杯、硬币和开孔条件都没有核对，新增的培养都是假设。</p>
    </fieldset>
  </details>;
}

const name=(data,id)=>{const s=data.servants.find(x=>x.id===id);return s?.mc||s?.cn||s?.jp||id;};

// “算完后自动做精细降配”的设置（SPEC 第 10 节 2026-12-07）。放在培养上限下面，默认不勾，不多算。
export function AutoRefineOptions({ value, onChange, topN, disabled }) {
  const v = { on: false, count: 5, minutes: 5, ...value };
  const max = Math.max(1, topN || 1);
  const patch = x => onChange({ ...v, ...x });
  return <div class="auto-refine">
    <label><input type="checkbox" checked={v.on} disabled={disabled} onChange={e => patch({ on: e.currentTarget.checked })} /> 算完后自动做精细降配</label>
    <Help>主搜索自己结束后（不是你点了停止），按名次从第 1 名开始，一名一名找最省的几种练法。会额外花时间。不勾就和以前一样：需要时在某一名下面手动点。无需培养的名次直接跳过。</Help>
    {v.on && <span class="row gap wrap">
      <label>前 <input type="number" min="1" max={max} step="1" value={v.count} disabled={disabled}
        onChange={e => patch({ count: Math.max(1, Math.round(+e.currentTarget.value) || 1) })} /> 名</label>
      <label>每名限时 <select value={v.minutes ?? ''} disabled={disabled} onChange={e => patch({ minutes: e.currentTarget.value === '' ? null : +e.currentTarget.value })}>
        <option value="">不限时</option>{[1, 2, 5, 10, 30].map(m => <option value={m}>{m} 分钟</option>)}
      </select></label>
      <Help>名次数不能超过实战前几名，超过时按实战名次处理。某一名到时间就停，保留已经找到的练法，接着做下一名。</Help>
      {v.count > max && <span class="small warn">超过实战前 {max} 名，按 {max} 名处理</span>}
    </span>}
  </div>;
}

/** 一条结果下面的精细降配状态，给结果卡片的头部用 */
export function refineChip(st, queued) {
  if (st?.busy) return { cls: 'info', text: '精细降配进行中' };
  const r = st?.result;
  if (r) {
    const n = r.rows.length, free = n === 1 && !Object.keys(r.rows[0].cost).length;
    const done = r.complete && !r.openUnknown;
    if (!n) return { cls: 'warn-chip', text: done ? '精细降配：范围内无解' : '精细降配没找到练法' };
    return { cls: done ? 'ok' : 'info', text: (done ? '已降配 · ' : '降配没做完 · ') + (free ? '无需培养' : n + ' 种最省练法') };
  }
  if (st?.error) return { cls: 'warn-chip', text: '精细降配出错' };
  if (queued) return { cls: 'info', text: '精细降配排队中' };
  return null;
}

// 精细降配：固定这一条的出击配置，找所有“谁也不比谁省”的练法，用对比表并排显示（SPEC 第 10 节 2026-12-07）。
// “更省”= 每一项都不比别的多（逐项比较）。程序不在它们之间替你挑，排列先后只为方便看。
export function TrainingRefine({ refineKey, runLocal, onFavorite, data, entry, quest, training, locks, account, blocked, searchSettings, restr }) {
  const st = useRefine(refineKey);
  const [minutes, setMinutes] = useState(''), [ceiling, setCeiling] = useState(entry.lowestTier);
  if (!canRefine(entry)) return null;
  const busy = !!st?.busy, result = st?.result;
  const start = () => startRefine(refineKey, { account, data, entry, quest, training, locks, ceiling,
    minutes: minutes === '' ? null : +minutes });
  const bad = minutes !== '' && !(+minutes > 0);
  return <details class="refine" open={busy || !!result}>
    <summary>精细降配：找最省的几种练法{busy ? ' · 计算中' : result ? ' · ' + result.rows.length + ' 种' : ''}</summary>
    <div class="row gap wrap">
      <Field label="培养范围" help="“无需培养”只看现有练度能不能过；“按上限培养”在你设的培养上限之内找。">
        <select disabled={busy} value={ceiling} onChange={e => setCeiling(e.currentTarget.value)}>
          {TIERS.map(t => <option value={t}>{TIER_NAMES[t]}</option>)}
        </select>
      </Field>
      <Field label="限时" help="留空不限时。到时间就停，保留已经找到的练法。">
        <input disabled={busy} type="number" min="0" step="any" placeholder="不限时" value={minutes} onInput={e => setMinutes(e.currentTarget.value)} /> 分钟
      </Field>
      <button type="button" disabled={!busy && (!!blocked || bad)} onClick={busy ? () => stopRefine(refineKey) : start}>{busy ? '停止并保留结果' : '开始精细降配'}</button>
      <Help>固定这一条的队伍、礼装种类、助战和魔术礼装，允许换打法，只比较培养。
        “更省”是指每一项都不比别的方案多。互相比不出谁更省的方案全部列出，由你按手里的素材挑。培养完全相同的只留一套。
        素材、QP 和开孔条件都没有核对。可以与主搜索、打法审核同时运行，分别停止。</Help>
    </div>
    {!busy && blocked && <p class="small muted">{blocked}</p>}
    {bad && <p class="small warn">限时请填正数，或留空不限时。</p>}
    {st?.error && <p class="warn">{st.error}</p>}
    {result && <RefineTable {...{ result, busy, data, entry, quest, locks, training, onFavorite, runLocal, account }} />}
    <CeFloors {...{ data, entry, quest, locks, account, runLocal, blocked, searchSettings, restr }} />
  </details>;
}

function costLabel(data, base, key) {
  if (key === 'moves') return '纹章挪动';
  if (key.startsWith('code/')) return '纹章 ' + (codeNames[key.slice(5)] ?? key.slice(5));
  const [p, path] = key.split('/'), [k, i] = path.split('.');
  const item = { lv: '等级', atkFou: 'ATK 芙芙', hpFou: 'HP 芙芙', skillLvs: '技能', appendLvs: 'Append', cardStrengthens: '卡 ATK',
    ce: '礼装等级', equip3: '报酬礼装等级' }[k] ?? k;
  return name(data, base[+p]?.svtId) + ' ' + item + (i != null && i !== 'lv' ? ' ' + (+i + 1) : '');
}

function RefineTable({ result, busy, data, entry, quest, locks, training, onFavorite, runLocal, account }) {
  const [sel, setSel] = useState(null);
  const rows = result.rows;
  const state = busy ? '计算中' : result.stopped === 'cancelled' ? '已停止' : result.stopped === 'budget' ? '到时间了' : '已结束';
  const done = result.complete && !result.openUnknown;
  const base = entry.currentTeam;
  const head = <p class="refine-head"><b>{rows.length ? '找到 ' + rows.length + ' 种最省的练法' : done ? '允许范围内没有能通关的练法' : '还没有验证出能通关的练法'}</b>
    <span class={'chip ' + (done ? 'ok' : 'info')}>{done ? '已核对整个允许范围' : '范围没核对完，列表可能不全'}</span>
    <span class="small muted">{state} · 已试 {result.stats.started} 套 · 排除 {result.stats.excluded} 套{result.pending ? ' · 待续 ' + result.pending : ''}{result.openUnknown ? ' · 未判定 ' + result.openUnknown : ''}</span>
    <Help>列出的每一套都能通关，并且没有别的通关方案在每一项上都比它省。几套之间互相比不出谁更省（各有一项比别人少），按你手里的素材挑一套即可。
      核对完整个范围时，任何没列出来的练法，列表里都有一套在每一项上都不比它多。没核对完时，列表可能不全。</Help></p>;
  if (!rows.length) return <div class="refine-out">{head}{result.openUnknown > 0 && <p class="warn">{result.reason}</p>}</div>;
  const items = rows.map(r => new Map(trainingItems(base, r.team).map(x => [x.key, x])));
  // 纹章不算培养：照样列出怎么装，但不计入改动项数，也不参与“省在哪里”
  const isCode = k => k.includes('/commandCodes.');
  const keys = [];
  for (const m of items) for (const k of m.keys()) if (!keys.includes(k)) keys.push(k);
  const order = k => { const [p, path] = k.split('/'); return +p * 1000 + PATH_ORDER.indexOf(path); };
  keys.sort((a, b) => Number(isCode(a)) - Number(isCode(b)) || order(a) - order(b));
  // 每套“省在哪里”：这一项是几套里最少的，并且比别的某一套少
  const costKeys = [...new Set(rows.flatMap(r => Object.keys(r.cost)))];
  const saves = rows.map(r => costKeys.filter(k => {
    const vals = rows.map(x => x.cost[k] ?? 0), v = r.cost[k] ?? 0;
    return v === Math.min(...vals) && v < Math.max(...vals);
  }).map(k => costLabel(data, base, k) + ((r.cost[k] ?? 0) === 0 ? ' 不用动' : ' 少一些')));
  const pick = sel != null && rows[sel] ? rows[sel] : null;
  const pickEntry = pick && { ...entry, battleTeam: pick.team, training: pick.changes, lowestTier: pick.tier, lowestTierProven: false, verification: pick.verification };
  return <div class="refine-out">
    {head}
    {result.openUnknown > 0 && <p class="warn">{result.reason}</p>}
    <div class="refine-scroll"><table class="refine-table">
      <thead><tr><th>需要提升</th>{rows.map((r, i) => <th class="c">练法 {i + 1}</th>)}</tr></thead>
      <tbody>
        {keys.map(k => { const any = items.find(m => m.has(k)).get(k); return <tr>
          <td>{name(data, any.svtId)} · {any.item}{isCode(k) && <span class="small muted">（不算培养）</span>}</td>
          {items.map(m => m.has(k) ? <td class="c up">{m.get(k).from}→{m.get(k).to}</td> : <td class="c muted">不变</td>)}
        </tr>; })}
        {!keys.length && <tr><td>—</td>{rows.map(() => <td class="c muted">无需培养</td>)}</tr>}
        <tr><td>培养项数</td>{items.map(m => <td class="c">{[...m.keys()].filter(k => !isCode(k)).length}</td>)}</tr>
        {rows.length > 1 && <tr><td>省在哪里</td>{saves.map(list => <td>{list.slice(0, 4).map(t => <span class="chip ok">{t}</span>)}{list.length > 4 && <span class="small muted">等 {list.length} 项</span>}</td>)}</tr>}
        <tr><td></td>{rows.map((r, i) => <td class="c"><button type="button" class={sel === i ? 'on' : ''} onClick={() => setSel(sel === i ? null : i)}>{sel === i ? '收起' : '看这套的打法'}</button></td>)}</tr>
      </tbody>
    </table></div>
    <p class="small muted">排列先后只为方便看（先放改动少的），不代表更省。</p>
    {pick && <div class="refine-pick">
      <b>练法 {sel + 1}</b>
      <ScoreDetails entry={pickEntry} />
      <ReplayHands {...{ data, quest, locks, runLocal, busy }} account={account} entry={pickEntry} />
      <Trace trace={pick.verification.trace} />
      <div class="row gap wrap">
        {onFavorite && <button type="button" onClick={() => onFavorite({ quest, locks, version: data.generatedAt, entry: pickEntry })}>收藏这套练法和打法</button>}
        <button type="button" onClick={() => {
          const url = URL.createObjectURL(new Blob([JSON.stringify({ quest, locks, training, entry: pickEntry })], { type: 'application/json' }));
          const a = document.createElement('a'); a.href = url; a.download = 'kitsuna-training-' + (sel + 1) + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        }}>保存这套配置和打法</button>
      </div>
    </div>}
  </div>;
}
const PATH_ORDER = ['lv', 'skillLvs.0', 'skillLvs.1', 'skillLvs.2', ...[0, 1, 2, 3, 4].map(i => 'appendLvs.' + i), 'atkFou', 'hpFou',
  ...[0, 1, 2, 3, 4].map(i => 'cardStrengthens.' + i), ...[0, 1, 2, 3, 4].map(i => 'commandCodes.' + i), 'ce.lv', 'equip3.lv'];

// 前排礼装攻击力（SPEC 第 10 节 2026-12-08）：按这条结果的打法找每位前排礼装攻击力的下限，
// 再按下限让羁绊计算器分配前排礼装和后排，用最终编成重放确认（src/solver/ceFloors.js）。
// 只在这里显示，不改变这条结果的名次和结论。定义在模块里，不放进 Plan（见 AGENTS.md）。
export function CeFloors({ data, entry, quest, locks, account, runLocal, blocked, searchSettings, restr }) {
  const [st, setSt] = useState(null);
  const busy = !!st?.busy;
  const ce = (id) => data.ces.find((x) => x.id === id);
  const svt = (id) => name(data, id);
  async function start() {
    if (!searchSettings) { setSt({ error: '这份结果是旧版算的，缺少计算条件。请重新计算后再做。' }); return; }
    const ctrl = new AbortController();
    setSt({ busy: true, ctrl });
    try {
      let got = null;
      await localJob(() => runLocal({ runToken: crypto.randomUUID(), version: data.generatedAt, account,
        ceRequest: { entry, quest, locks, settings: searchSettings, restr } }, ctrl.signal, (msg) => {
        if (msg.result?.ceFloors) got = msg.result.ceFloors;
        else if (msg.result?.ceProgress) setSt((s) => (s?.busy ? { ...s, progress: msg.result.ceProgress } : s));
      }));
      if (ctrl.signal.aborted) { setSt({ error: '已停止' }); return; }
      if (!got) throw Error('本机服务没有返回结果');
      setSt({ result: got });
    } catch (err) { setSt({ error: err.message }); }
  }
  const r = st?.result, p = st?.progress;
  // 可选功能：前排己方从者的礼装都在编队里锁定了，就没有可调整的，不能点
  const none = !adjustableFront(entry, searchSettings?.cells).length;
  const ceLabel = (c) => (c?.id != null && ce(c.id) ? <CEName ce={ce(c.id)} /> : <span class="muted">不带</span>);
  const ceText = (id) => ce(id)?.cn ?? ce(id)?.jp ?? String(id);
  return <div class="refine-ce">
    <p class="refine-head"><b>前排礼装攻击力</b>
      <Help>逐档试换前排礼装。攻击力仅用于安排检查顺序。在羁绊候选中按实际配置复核，保留技能、选敌和宝具位置。以换装后显示的出牌为准。</Help></p>
    <div class="row gap wrap">
      <button type="button" disabled={!busy && (none || (!!blocked && !blocked.startsWith('本机服务')))}
        onClick={busy ? () => st.ctrl.abort() : start}>{busy ? '停止' : r ? '重新计算' : '按这套打法重新分配礼装'}</button>
      {busy && <span class="small muted">{p?.stage === 'bond' ? '正在按下限分配礼装' : '正在找礼装攻击力下限'}{p ? ' · 已重放 ' + p.replays + ' 次' : ''}</span>}
    </div>
    {none && <p class="small muted">前排己方从者的礼装都在编队里锁定了，不需要这一项。</p>}
    {!none && !busy && blocked && !r && <p class="small muted">{blocked}</p>}
    {st?.error && <p class="warn">{st.error}</p>}
    {r && <>
      <table class="refine-table"><tbody>
        {r.floors.map((f) => <tr>
          <td>{f.kind === 'own' ? svt(f.svtId) : f.kind === 'support' ? '助战' : svt(entry.layout[f.index]?.id)}</td>
          <td>{f.kind === 'own' ? <>现在 {ceLabel(f.current)}（攻击力 {f.currentAtk}）</> : f.kind === 'support' ? '不调整' : '编队里锁定了礼装，不调整'}</td>
          <td class="c">{f.kind !== 'own' ? '—' : f.floor === 0 ? '不带礼装也能过' : '试得 ' + f.floor + ' 攻击力'}</td>
        </tr>)}
      </tbody></table>
      {r.best ? <div class="refine-pick">
        {r.best.hint&&<SimplePlan data={data} entry={entry} verification={{kind:"practical",coverageModel:"cards-v2",coveragePercent:100,strategy:weakHandProgram(r.best.hint)}}/>}<b>本次已核对的最高羁绊 · {r.best.bond}</b>
        <span class={'chip ' + (r.best.gain > 0 ? 'ok' : 'info')}>{r.best.gain > 0 ? '比现在高 ' + r.best.gain : '和现在一样'}</span>
        <span class="chip ok">同一套打法重放通过 ✓</span>
        <ol class="small">{r.best.layout.map((c, i) => <li>{i < 3 ? '前排' : '后排'}：{c?.kind === 'own' ? <>{svt(c.id)} · {ceLabel(c.ceBuilds?.[0])}</>
          : c?.kind === 'support' ? '助战（不变）' : <span class="muted">空</span>}</li>)}</ol>
        {/* 没锁定的礼装按能升到的最高等级算时，没升到的要培养（SPEC 第 10 节 2026-12-11） */}
        {r.best.ceTraining?.length > 0 && <div class="row gap wrap small">需要培养
          {r.best.ceTraining.map((t) => <span class="chip up">{t.svtId != null ? svt(t.svtId) + ' · ' : ''}礼装 {ceText(t.ceId ?? t.id)} Lv{t.from}→{t.to}</span>)}</div>}
      </div> : <p class="warn">{r.note}</p>}
      <p class="small muted">实际考察 {r.candidates} 个，其中满足参考下限 {r.aboveFloor ?? "—"} 个（共列出 {r.ranked} 个）· 重放 {r.replays} 次。只在这里显示，不改变这条结果的名次。</p>
    </>}
  </div>;
}
