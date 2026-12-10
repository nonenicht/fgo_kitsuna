// 新实战计算（普通多面本）在“实战计算”里的设置块（SPEC 第 10 节 2026-12-10）。
// 候选从者（只对这个关卡）、后排范围、培养面板里多出来的几行、御主礼装、停止条件和速度。助战范围在 joint.jsx 原来的“可借助战”里。
import { useState } from 'preact/hooks';
import { Field } from './help.jsx';
import { Modal, ServantList, ServantPickerModal, svtName } from './common.jsx';
import { UnownedConfigModal } from './tier-editor.jsx';
import { TIER_NAMES, tierLists, normalizeRules } from '../solver/servantTiers.js';
import { benchExtra, codeChoice, defaultCandidates, questCandidates, rearPool, stopAndSpeed } from '../solver/practicalSettings.js';
import { isOwnedSvt, svtAllowed } from '../core/input.js';

const nameOf = (data, id) => svtName(data.servants.find((x) => x.id === id)) || String(id);

// 默认的说明（用户 2026-12-11 确认的样子）
const DEFAULT_WHY = { grand: '冠位战', single: '单面本', multi: '多面本', unknown: '还不知道几面；开算后发现是单面本，会换成三层全选' };
const tiersText = (t) => (t.every(Boolean) ? '三层全选' : TIER_NAMES.filter((_, i) => t[i]).join('、') || '一层都没选');

// waves：这关有几面（joint.jsx 用 questWaves 算好传进来，不知道是 null），定默认用
export function QuestCandidates({ data, s, update, quest, account, waves = null }) {
  const [pick, setPick] = useState(false), [config, setConfig] = useState(null);
  if (!quest) return null;
  const owned = (id) => !!account?.servants?.[id];
  const lists = tierLists({ servants: data.servants, owned, tdLvOf: (id) => account?.servants?.[id]?.tdLv, rules: normalizeRules(s.tierRules), manual: s.tierManual });
  const cur = questCandidates(s, quest, waves);
  const def = defaultCandidates(quest, waves);
  const changed = s.questCandidates?.[quest.id] != null;
  const save = (v) => update({ questCandidates: { ...s.questCandidates, [quest.id]: v } });
  const reset = () => { const o = { ...s.questCandidates }; delete o[quest.id]; update({ questCandidates: o }); };
  const tiersNow = cur.mode === 'tiers' ? cur.tiers : [false, false, false];
  const union = (t) => lists.flatMap((l, i) => (t[i] ? l.map((x) => x.id) : []));
  const ids = cur.mode === 'custom' ? cur.ids : [];
  const add = (more) => save({ mode: 'custom', ids: [...new Set([...ids, ...more])] });
  const total = cur.mode === 'custom' ? ids.length : union(tiersNow).length;
  return <Field wide label="候选从者（前排参与作战）" help="只对这个关卡。新实战计算里只决定前排参与作战的三人，后排看下面一行。没改过时：冠位战、单面本三层全选；多面本和还不知道几面的只用第一层（面数按默认敌方版本，选了别的版本就当不知道）。冠位战、单面本的实战计算还是原来的搜索，六格都按候选从者。按分层：用勾选的几层（分层在“候选从者”页改）。自己指定：只用名单里的从者，可以整层加入，也可以选账号里没有的从者（要填配置）。">
    <div>
      <div class="row gap wrap">
        <label><input type="radio" checked={cur.mode === 'tiers'} onChange={() => save({ mode: 'tiers', tiers: def.tiers })} /> 按分层</label>
        {[0, 1, 2].map((i) => <label><input type="checkbox" disabled={cur.mode !== 'tiers'} checked={tiersNow[i]}
          onChange={(e) => save({ mode: 'tiers', tiers: tiersNow.map((x, j) => (j === i ? e.currentTarget.checked : x)) })} /> {TIER_NAMES[i]} <span class="muted small">{lists[i].length}</span></label>)}
        <label><input type="radio" checked={cur.mode === 'custom'} onChange={() => save({ mode: 'custom', ids: union(tiersNow) })} /> 自己指定</label>
        <span class="muted small">共 {total} 位</span>
      </div>
      <div class="muted small">{changed
        ? <>已改（这关默认是{tiersText(def.tiers)}：{DEFAULT_WHY[def.why]}） <button class="link" onClick={reset}>恢复默认</button></>
        : <>默认：{tiersText(def.tiers)}（{DEFAULT_WHY[def.why]}）</>}</div>
      {cur.mode === 'custom' && <div>
        <div class="row gap wrap">整层加入：{[0, 1, 2].map((i) => <button onClick={() => add(lists[i].map((x) => x.id))}>+ {TIER_NAMES[i]}</button>)}
          <button onClick={() => setPick(true)}>+ 选从者</button><button class="ghost" onClick={() => save({ mode: 'custom', ids: [] })}>清空</button></div>
        <div class="tier-chips">{ids.map((id) => <span class="tier-chip">
          {owned(id) ? nameOf(data, id) : <button class="link" title="改配置" onClick={() => setConfig({ id })}>{nameOf(data, id)}（没有）</button>}
          <button class="link" title="移出" onClick={() => save({ mode: 'custom', ids: ids.filter((x) => x !== id) })}>×</button></span>)}</div>
      </div>}
      {pick && <ServantPickerModal title="加入候选从者（全部从者）" servants={data.servants} onClose={() => setPick(false)}
        onPick={(id) => (owned(id) ? add([id]) : setConfig({ id, adding: true }))} />}
      {config && <UnownedConfigModal data={data} id={config.id} initial={s.tierConfigs?.[config.id]} onClose={() => setConfig(null)}
        onSave={(c) => { update((o) => ({ tierConfigs: { ...o.tierConfigs, [config.id]: c } })); if (config.adding) add([config.id]); setConfig(null); }} />}
    </div>
  </Field>;
}

// 后排（只拿羁绊、不参与作战）的范围（用户 2026-12-11 确认的样子）。和“可借助战”一样：从“账号已有角色”或“全角色”开始，
// 可以再加、再去掉；也可以“只用我选的”。普通本共用一份（s.rearRange）。选人窗口和可借助战的一样，能按层看、整层加入。
export function RearRangeField({ data, s, update, quest, restr, account }) {
  const [pick, setPick] = useState(false), [layer, setLayer] = useState(-1);
  if (!quest) return null;
  const owned = (id) => isOwnedSvt(s, id);
  const p = rearPool({ s, data, quest, restr, owned });
  const r = p.range, allowed = new Set(p.ids);
  const save = (patch) => update({ rearRange: { ...r, ...patch } });
  const legal = data.servants.filter((x) => svtAllowed(quest, x, restr));
  const layers = tierLists({ servants: legal, owned: (id) => !!account?.servants?.[id], tdLvOf: (id) => account?.servants?.[id]?.tdLv,
    rules: normalizeRules(s.tierRules), manual: s.tierManual });
  const layerOf = new Map(layers.flatMap((l, i) => l.map((x) => [x.id, i])));
  // 点一下：只用我选的就增删名单；从账号已有 / 全角色开始的，记成“加入”或“去掉”
  const toggle = (id) => {
    if (r.base === 'custom') return save({ ids: r.ids.includes(id) ? r.ids.filter((x) => x !== id) : [...r.ids, id] });
    const inBase = r.base === 'all' || owned(id);
    const add = r.add.filter((x) => x !== id), remove = r.remove.filter((x) => x !== id);
    if (allowed.has(id)) { if (inBase) remove.push(id); } else if (!inBase) add.push(id);
    save({ add, remove });
  };
  const addLayer = (i) => {
    const more = layers[i].map((x) => x.id);
    if (r.base === 'custom') return save({ ids: [...new Set([...r.ids, ...more])] });
    save({ remove: r.remove.filter((x) => !more.includes(x)), add: [...new Set([...r.add, ...more.filter((x) => !(r.base === 'all' || owned(x)))])] });
  };
  const chip = (id, sign, onX, title) => <button class="borrow" title={title} onClick={onX}>{sign}{nameOf(data, id)}{owned(id) ? '' : '（没有）'} ×</button>;
  return <Field wide label="后排（只拿羁绊，不参与作战）" help="前排三人从上面的候选从者里选；后排从这一行定的范围里挑，“只算羁绊”六格都从这里挑。和可借助战一样：从“账号已有角色”或“全角色”开始，可以再加、再去掉；也可以“只用我选的”。后排不作战，练度不影响结果；礼装照旧由羁绊计算从账号的礼装里分配。绊 15 的从者还是按“允许程序加入绊15从者”的设置。普通本共用一份。冠位战、单面本的实战计算还是原来的搜索，不用这一行。">
    <div>
      <div class="row gap wrap">
        <label><input type="radio" checked={r.base === 'own'} onChange={() => save({ base: 'own' })} /> 账号已有角色</label>
        <label><input type="radio" checked={r.base === 'all'} onChange={() => save({ base: 'all' })} /> 全角色</label>
        <label><input type="radio" checked={r.base === 'custom'} onChange={() => save({ base: 'custom' })} /> 只用我选的</label>
        <span class="muted small">共 {p.ids.length} 位</span>
      </div>
      <div>
        {r.base === 'custom' ? (r.ids.length ? r.ids.map((id) => chip(id, '', () => toggle(id), '移出')) : <span class="muted">还没选</span>)
          : <>{r.add.map((id) => chip(id, '+ ', () => save({ add: r.add.filter((x) => x !== id) }), '取消加入'))}
            {r.remove.map((id) => chip(id, '− ', () => save({ remove: r.remove.filter((x) => x !== id) }), '取消去掉'))}</>}
        <button onClick={() => setPick(true)}>{r.base === 'custom' ? '选择后排名单' : '加入或去掉…'}</button>
        {(r.base === 'custom' ? r.ids.length > 0 : r.add.length > 0 || r.remove.length > 0) && <button class="ghost" onClick={() => save(r.base === 'custom' ? { ids: [] } : { add: [], remove: [] })}>清空调整</button>}
      </div>
    </div>
    {pick && <Modal title="选择后排能放的从者" wide onClose={() => setPick(false)}>
      <div class="row gap wrap">
        <b>{'现在共 ' + p.ids.length + ' 位（点一下加入或去掉）'}</b>
        <span>看：<select value={layer} onChange={(e) => setLayer(+e.currentTarget.value)}>
          <option value={-1}>全部</option>{TIER_NAMES.map((n, i) => <option value={i}>{n}（{layers[i].length}）</option>)}</select></span>
        {TIER_NAMES.map((n, i) => <button onClick={() => addLayer(i)}>整层加入{n}</button>)}
        <button class="primary" onClick={() => setPick(false)}>完成</button>
      </div>
      <ServantList servants={layer < 0 ? legal : legal.filter((x) => layerOf.get(x.id) === layer)} isSelected={(id) => allowed.has(id)} onToggle={toggle} onPick={toggle} />
    </Modal>}
  </Field>;
}

// 培养面板里新算法多出来的几行（用户 2026-12-10 同意把计算基准并进培养面板）：宝具、礼装攻击力、冠位、逐人调整
export function BenchExtraRows({ data, s, update, account }) {
  const [pick, setPick] = useState(false), [edit, setEdit] = useState(null);
  const x = benchExtra(s), over = s.benchOverrides ?? {};
  const set = (patch) => update({ training: { ...s.training, bench: { ...x, ...patch } } });
  const grands = new Set((account?.grands ?? []).map((g) => g.svtId));
  return <div class="limit-group">
    <div class="limit-group-name">新算法（普通多面本）另外用的</div>
    <Field label="宝具" help="勾上：按右边的值算，账号更高就用账号的。不勾：按账号。">
      <label><input type="checkbox" checked={x.tdLv != null} onChange={(e) => set({ tdLv: e.currentTarget.checked ? 5 : null })} /> 按上限</label>
      {x.tdLv != null && <><input type="range" min="1" max="5" value={x.tdLv} onInput={(e) => set({ tdLv: +e.currentTarget.value })} />
        <input type="number" min="1" max="5" value={x.tdLv} onChange={(e) => set({ tdLv: +e.currentTarget.value })} /></>}
    </Field>
    <Field label="礼装攻击力" help="找打法时每位前排从者假设带这么高攻击力的礼装（0–2400）。找到以后换成实际礼装照搬核对。">
      <input type="range" min="0" max="2400" step="100" value={x.ceAtk} onInput={(e) => set({ ceAtk: +e.currentTarget.value })} />
      <input type="number" min="0" max="2400" value={x.ceAtk} onChange={(e) => set({ ceAtk: +e.currentTarget.value })} />
    </Field>
    <Field label="冠位" help="按账号：账号里的冠位从者算冠位（引擎加基础加成，+1000 ATK），其余不算。要改某一位，在下面逐人调整里勾或取消“冠位”。">
      <span class="muted small">按账号{grands.size ? '：' + [...grands].map((id) => nameOf(data, id)).join('、') : '（账号里没有冠位从者）'}</span>
    </Field>
    <Field label="逐人调整" help="直接用这些值，不和账号比。账号里没有的从者在分层或候选从者里加入时填配置。">
      <span>{Object.keys(over).map((id) => <span class="tier-chip">
        <button class="link" onClick={() => setEdit(+id)}>{nameOf(data, +id)}</button>
        <button class="link" title="去掉逐人调整" onClick={() => { const o = { ...over }; delete o[id]; update({ benchOverrides: o }); }}>×</button></span>)}
        <button type="button" onClick={() => setPick(true)}>+ 选从者调整</button></span>
    </Field>
    {pick && <ServantPickerModal title="逐人调整（全部从者）" servants={data.servants} onClose={() => setPick(false)} onPick={(id) => setEdit(id)} />}
    {edit != null && <UnownedConfigModal data={data} id={edit}
      initial={over[edit] ?? (account?.servants?.[edit] ? { ...account.servants[edit], grand: grands.has(edit) } : s.tierConfigs?.[edit])}
      title={'逐人调整：' + nameOf(data, edit) + '（直接用这些值，不和账号比）'} onClose={() => setEdit(null)}
      onSave={(c) => { update({ benchOverrides: { ...over, [edit]: c } }); setEdit(null); }} />}
  </div>;
}

export function CodesEditor({ data, s, update, account }) {
  const c = codeChoice(s);
  const save = (patch) => update({ practicalCodes: { ...c, ...patch } });
  const all = Object.entries(data.mysticCodes ?? {}).map(([id, m]) => ({ id: +id, name: m.cn ?? m.name }));
  const ownedCode = (id) => account?.mysticCodes?.[id] != null;
  return <Field label="御主礼装" help="自动：按能力分层挑出关键几件（每种颜色伤害最高、充能最多的，减冷却、全队充能等），开算时确定。自己选：只用勾选的。">
    <div>
      <div class="row gap wrap">
        <label><input type="radio" checked={c.mode === 'auto'} onChange={() => save({ mode: 'auto' })} /> 自动挑关键几件</label>
        <label><input type="radio" checked={c.mode === 'custom'} onChange={() => save({ mode: 'custom', ids: c.ids.length ? c.ids : [] })} /> 自己选</label>
        <label><input type="checkbox" checked={c.ownedOnly} onChange={(e) => save({ ownedOnly: e.currentTarget.checked })} /> 只用账号已有的</label>
      </div>
      {c.mode === 'custom' && <div class="tier-chips">{all.map((m) => <label class="tier-chip"><input type="checkbox" checked={c.ids.includes(m.id)}
        onChange={(e) => save({ ids: e.currentTarget.checked ? [...c.ids, m.id] : c.ids.filter((x) => x !== m.id) })} /> {m.name}{account && !ownedCode(m.id) ? '（没有）' : ''}</label>)}</div>}
    </div>
  </Field>;
}

export function StopSpeed({ s, update }) {
  const v = stopAndSpeed(s);
  return <>
    <Field label="凑够几个解就停" help="确认打得过的结果（实际礼装照搬通过）凑够这么多个就停。留空不限，算到时间上限或全部试完。">
      <input type="number" min="1" placeholder="不限" value={s.stopAfter ?? ''} onChange={(e) => update({ stopAfter: e.currentTarget.value === '' ? null : +e.currentTarget.value })} /> 个</Field>
    <Field label="计算速度" help="引擎越多找打法越快，后台线程越多羁绊上限算得越快，都会多占 CPU 和内存。引擎选“自动”时最多开到 CPU 允许的个数；填了数字就最多开到这个数。实际开几个按下面“给电脑留的空闲内存”增减。">
      <span>引擎 <select value={String(v.engines)} onChange={(e) => update({ practicalEngines: e.currentTarget.value === 'auto' ? null : +e.currentTarget.value })}>
        <option value="auto">自动</option>
        {Array.from({ length: 16 }, (_, i) => <option value={String(i + 1)}>{i + 1}</option>)}
      </select> 个</span>{' '}
      <span>算羁绊的后台线程 <input type="number" min="1" max="16" value={v.bondThreads} onChange={(e) => update({ bondThreads: +e.currentTarget.value })} /> 个</span>
      {typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? <span class="muted small"> · 本机 {navigator.hardwareConcurrency} 线程</span> : null}
    </Field>
    <Field label={<>给电脑留的<wbr />空闲内存</>} help="程序按这个数增减引擎：空闲内存少于它就关掉一个引擎，多出一个引擎（约 0.7 GB）就再开一个；一次只增减一个，间隔至少 30 秒。一边算一边用电脑时，开程序它会自动少开，关程序它会自动多开。">
      <input type="number" min="0.5" max="64" step="0.5" value={v.keepFreeGB} onChange={(e) => update({ keepFreeGB: e.currentTarget.value === '' ? null : +e.currentTarget.value })} /> GB
    </Field>
  </>;
}

// 新实战计算的结果（SPEC 第 10 节 2026-12-10）：进度、备选榜、打法方案（勾掉的下次不试）。
// 羁绊榜每一条用原来的结果区显示（joint.jsx 的 PracticalBoard），这里不再列表。
const SUP = 1e9;
export function PracticalResults({ data, s, update, quest, run }) {
  if (!run) return null;
  const name = (id) => (id >= SUP ? '借 ' + nameOf(data, id - SUP) : nameOf(data, id));
  const team = (x) => x.ids.map(name).join(' + ');
  const p = run.progress;
  const off = new Set(s.practicalPlansOff?.[quest?.id] ?? []);
  const toggle = (key, on) => update({ practicalPlansOff: { ...s.practicalPlansOff, [quest.id]: on ? [...off].filter((k) => k !== key) : [...off, key] } });
  return <div class="battle-output practical-output">
    {p && <p class="small">进度 {p.seconds?.toFixed(0)} 秒：三人组已列出 {p.generated}（{p.complete ? '已列完' : '还在列'}），引擎试过 {p.tried}（找到打法 {p.found}），
      按羁绊剪掉 {p.pruned}，还在排队 {p.waiting}{p.engines != null ? `；引擎 ${p.engines} 个` : ''}{p.free != null ? `，空闲内存 ${(p.free / 2 ** 30).toFixed(1)} GB` : ''}</p>}
    {run.seconds != null && <p class="small">一共 {run.seconds.toFixed(0)} 秒{run.stats?.stoppedBy === 'count' ? '，凑够设定的解数停下' : ''}。
      引擎试过 {run.stats?.tried} 组，找到打法 {run.stats?.found} 组，按羁绊剪掉 {run.stats?.pruned} 组。{run.engineNote ? run.engineNote + '。' : ''}
      {run.engineChanges?.closed || run.engineChanges?.added ? `按空闲内存中途关掉 ${run.engineChanges.closed} 次、加开 ${run.engineChanges.added} 次，最后 ${run.engines} 个引擎。` : ''}</p>}
    {run.backup && <details class="fold"><summary>备选榜（{run.backup.length} 条）<span class="fold-note">被挤出榜的、排不进的、找到打法但实际编成没过的</span></summary>
      {run.backup.length ? <ul>{run.backup.map((x) => <li>{team(x)} · {x.bond ?? '—'} · {x.reason}</li>)}</ul> : <p class="muted">没有</p>}
    </details>}
    {run.plans?.length > 0 && <details class="fold"><summary>打法方案（{run.plans.length} 套，勾掉的下次开算不试）</summary>
      {run.plans.map((x) => <label class="tier-chip"><input type="checkbox" checked={!off.has(x.key)} onChange={(e) => toggle(x.key, e.currentTarget.checked)} /> {x.label}</label>)}
    </details>}
  </div>;
}
