// 后排“可换成”（SPEC 第 10 节 2026-12-07）：点开时请本机服务算出后排每一格单独换、羁绊完全不变的从者和礼装
// （src/solver/rearSwaps.js）。固定前排模式可沿用战斗策略，旧结果保留核对入口。
// 点哪个就核对哪个，也可以一格全部核对。只影响这里的显示，不改变这条结果的名次和结论。
// 定义在模块里，不放进 Plan，避免重建丢状态（见 AGENTS.md）。
import { useState } from 'preact/hooks';
import { CEName, svtName } from './common.jsx';
import { Help } from './help.jsx';
import { localJob } from './refine-store.js';
import { BondFilter, BondTag, useBondFilter } from './bond-filter.jsx';

const SHOW = 12;

export function RearSwaps({ data, e, run, runLocal, blocked, preview = null }) {
  const bond=useBondFilter();
  // preview：开发预览用的现成结果（#preview-result），正式界面不传
  const [rear, setRear] = useState(preview), [error, setError] = useState(''), [loading, setLoading] = useState(false);
  const [checks, setChecks] = useState({}), [more, setMore] = useState({});
  const sv = (id) => data.servants.find((x) => x.id === id);
  const ce = (id) => data.ces.find((x) => x.id === id);
  const { alternatives, ...entry } = e;
  const base = () => ({ runToken: crypto.randomUUID(), version: data.generatedAt, account: run.account });
  async function load() {
    if (rear || loading) return;
    if (!run.searchSettings) { setError('这份结果是旧版算的，缺少计算条件。请重新计算后再看。'); return; }
    if (blocked && !blocked.startsWith('本机服务')) { setError(blocked); return; }
    setLoading(true); setError('');
    try {
      let got = null;
      await localJob(() => runLocal({ ...base(), rearRequest: { entry, quest: run.result.quest, locks: run.locks, settings: run.searchSettings, restr: run.restr } },
        new AbortController().signal, (msg) => { if (msg.result?.rear) got = msg.result.rear; }));
      if (!got) throw Error('本机服务没有返回结果');
      setRear(got);
    } catch (err) { setError(err.message); } finally { setLoading(false); }
  }
  const keyOf = (swap) => JSON.stringify([swap.index, swap.svt ?? null, swap.ce ? [swap.ce.k, swap.ce.id] : null]);
  async function check(swap) {
    const key = keyOf(swap);
    if (checks[key]?.status === 'run' || checks[key]?.status === 'ok') return;
    setChecks((c) => ({ ...c, [key]: { status: 'run' } }));
    try {
      let got = null;
      await localJob(() => runLocal({ ...base(), rearCheck: { entry, quest: run.result.quest, locks: run.locks, swap } },
        new AbortController().signal, (msg) => { if (msg.result?.rearCheck) got = msg.result.rearCheck; }));
      if (!got) throw Error('本机服务没有返回结果');
      setChecks((c) => ({ ...c, [key]: got.ok ? { status: 'ok' } : { status: 'fail', reason: got.reason } }));
    } catch (err) {
      setChecks((c) => ({ ...c, [key]: { status: 'error', reason: err.message } }));
    }
  }
  async function checkAll(swaps) { for (const s of swaps) await check(s); }
  const mark = (swap) => {
    const c = checks[keyOf(swap)];
    return !c ? null : c.status === 'run' ? <span class="muted"> 核对中…</span> : c.status === 'ok' ? <span class="ok-mark"> ✓</span>
      : <span class="warn" title={c.reason}> ✗</span>;
  };
  const frontOnly=run?.result?.rearCatalog?.frontOnly===true;
  const chip = (swap, label) => {
    if(frontOnly)return <span class="chip swap ok">{label} ✓</span>;
    const c = checks[keyOf(swap)];
    return <button type="button" class={'chip swap' + (c?.status === 'ok' ? ' ok' : c?.status === 'fail' || c?.status === 'error' ? ' bad' : '')}
      disabled={!!blocked && !c && !blocked.startsWith('本机服务')} title={c?.reason ?? (c?.status === 'ok' ? '同一套打法重放通过' : '点一下：用同一套打法重放核对')}
      onClick={() => check(swap)}>{label}{mark(swap)}</button>;
  };
  const list = (key, swaps, label) => {
    const shown = more[key] ? swaps : swaps.slice(0, SHOW);
    return <span class="swap-list">
      {shown.map((s) => <>{chip(s, label(s))}{s.svt&&<BondTag id={s.svt} name={label(s)} assist={e.layout[s.index]?.kind==='support'}/>}</>)}
      {swaps.length > SHOW && <button type="button" class="link" onClick={() => setMore((m) => ({ ...m, [key]: !m[key] }))}>{more[key] ? '收起' : '共 ' + swaps.length + ' 种，全部显示'}</button>}
      {!frontOnly && swaps.length > 1 && <button type="button" class="ghost" disabled={!!blocked} onClick={() => checkAll(swaps)}>这一行全部核对</button>}
    </span>;
  };
  const failed = Object.values(checks).some((c) => c.status === 'error');
  return <details class="rear-swaps" open={!!preview} onToggle={(ev) => { if (ev.currentTarget.open) load(); }}>
    <summary>后排可换成（羁绊不变）</summary>
    <p class="small muted">每次只换一格，羁绊和原来完全一样。{frontOnly?'前排不变，以下单格替换可沿用原打法。':'旧版结果请点击重放核对。'}
      <Help>羁绊用搜索核对分数的同一套计算，只列出换这一格以后总羁绊完全不变、cost 不超上限、不违反编成规则的。
        两格同时换没有核对：可能超 cost，或者同一骑、同一张礼装用了两次。
        后排的从者也拿羁绊，所以不是随便换都行。会因再临或灵衣改变特性的从者，只在每种形态羁绊都不变时才列出。
        固定前排模式忽略全部后排战斗效果。旧版六格结果如需按新规则重新排名，请重新计算。
        助战本人不拿羁绊，换成礼装突破相同的助战，羁绊都不变。</Help></p>
    {blocked && !rear && <p class="small muted">{blocked}</p>}
    {loading && <p class="small muted">正在计算……</p>}
    {error && <p class="warn">{error}</p>}
    {failed && <p class="small warn">有的核对出错了（✗），把鼠标移到上面看原因。</p>}
    {rear&&<BondFilter state={bond}/>}
    {rear && rear.slots.map((slot) => {
      const who = sv(slot.svt);
      const svtSwaps = (slot.svtAlts ?? []).filter(bond.includes).map((id) => ({ index: slot.index, svt: id }));
      return <div class="rear-slot">
        <div class="rear-who"><b>后排 {slot.index - 2}</b> · {who ? svtName(who) : slot.svt}{slot.kind === 'support' && '（助战）'}</div>
        <div class="pb-line"><span class="pb-tag">{slot.kind === 'support' ? '换助战' : '换从者'}</span>
          {svtSwaps.length ? list('s' + slot.index, svtSwaps, (s) => svtName(sv(s.svt)) || String(s.svt))
            : <span class="muted small">{bond.active?'筛选范围内没有等分换法':'没有羁绊不变的换法'}{slot.kind === 'own' ? '（或这一格在编队里锁定了）' : ''}</span>}</div>
        {slot.ces.map((c) => {
          const swaps = c.alts.map((a) => ({ index: slot.index, ce: { k: c.k, id: a.id, build: a.build ?? null } }));
          return <div class="pb-line"><span class="pb-tag">{c.k ? '报酬位礼装' : '礼装'}</span>
            <span>{c.id != null && ce(c.id) ? <CEName ce={ce(c.id)} /> : <span class="muted">不带</span>}
              <span class="muted">　可换成：</span>
              {swaps.length ? list('c' + slot.index + ':' + c.k, swaps, (s) => (s.ce.id == null ? '不带礼装' : ce(s.ce.id)?.cn ?? ce(s.ce.id)?.jp ?? String(s.ce.id)))
                : <span class="muted small">没有</span>}</span></div>;
        })}
      </div>;
    })}
  </details>;
}

