import { useState } from 'preact/hooks';
import { BondFilter, BondTag, useBondFilter } from './bond-filter.jsx';
import { evaluateLayout, formCost } from '../core/bond.js';
import { Face, svtName, CEName, pct } from './common.jsx';
import { ceStatsText } from '../solver/ceStats.js';
import { EventBondLine } from './event-bond.jsx';

export function Results({ data, run }) {
  if (!run) return null;
  const { inp, res, teapot, quest, bond, phase, notes } = run;
  if (!res.results.length) {
    return <div class="card warn">没有找到满足条件的编队。请检查 cost 上限、锁定的格子、持有从者和“后排（只拿羁绊）”的范围。{res.error ? `（${res.error}）` : ''}</div>;
  }
  return (
    <div>
      <div class="muted small">
        {quest.cn ?? quest.jp}{quest.ph?.length > 1 ? ` 第 ${phase} 阶段` : ''} · 基础羁绊 {bond}{teapot ? ' · 茶壶 ×2' : ''} · 用时 {(res.stats.ms / 1000).toFixed(2)} 秒
        {res.stats.timedOut ? ' · 超时，结果可能不是最优' : ''}
      </div>
      {notes?.length > 0 && <div class="small restr">{notes.map((n) => <div>· {n}</div>)}</div>}
      {res.results.map((r, k) => <Plan key={k+'|'+r.layout.cells.map(c=>c?.kind==='support'?'S':c?.id).join('/')} data={data} inp={inp} support={run.support} r={r} rank={k + 1} teapot={teapot} />)}
    </div>
  );
}

function Plan({ data, inp, support, r, rank, teapot }) {
  const bond = useBondFilter();
  // 用户可以把等价从者换上去（cost 放得下就行）：swaps = { 格子: 从者 id }
  const [swaps, setSwaps] = useState({});
  // 展开状态放在这里（下面的小组件每次渲染都是新函数，自己的 state 会被重置）
  const [openAlts, setOpenAlts] = useState({});
  const [openCE, setOpenCE] = useState({});
  const swapForm = (i, id) => r.alts[i].altForms?.[id] ?? r.layout.cells[i].form ?? 0;
  const layout = {
    cells: r.layout.cells.map((c, i) => {
      const id = swaps[i];
      if (id == null || c?.kind !== 'own') return c;
      return { ...c, id, form: swapForm(i, id) };
    }),
  };
  const ev = evaluateLayout(inp, layout);
  const used = new Set(layout.cells.filter((c) => c?.kind === 'own').map((c) => c.id));
  const mul = teapot ? 2 : 1;
  const rowOf = new Map(ev.rows.map((x) => [x.id, x]));
  const svById = (id) => data.servants.find((x) => x.id === id);
  const ceById = (id) => data.ces.find((x) => x.id === (inp.ceCopies?.[id]?.id ?? id));
  const target = inp.mode === 'target' ? svById(inp.targetId) : null;
  return (
    <div class="card plan">
      <div class="plan-head">
        <span class="rank">第 {rank} 名</span>
        <span class="chip info">{layout.cells.slice(0, 3).some(c => c?.kind === 'support') ? '助战前排' : '助战后排'}</span>
        {target ? (
          <span>目标 {svtName(target)}：<b class="big">{ev.target * mul}</b>　其余合计：<b>{ev.others * mul}</b>　全队：{ev.total * mul}</span>
        ) : (
          <span>全队羁绊合计：<b class="big">{ev.total * mul}</b></span>
        )}
        <span class="muted">cost {ev.cost} / {inp.costLimit}</span>
        {Object.keys(swaps).length > 0 && <button class="link" onClick={() => setSwaps({})}>还原</button>}
        {ev.problems.length > 0 && <span class="warn">⚠ {ev.problems.join('；')}</span>}
      </div>
      {Object.values(r.alts??{}).some(a => a?.svtAlts?.length) && <div class="row gap wrap">
        <span class="muted small">筛选等价从者</span><BondFilter state={bond}/>
      </div>}
      <div class="grid6 result">
        <div class="row-label">前排</div>
        {layout.cells.slice(0, 3).map((c, i) => <ResultCell c={c} i={i} alt={r.alts[i]} row={c?.kind === 'own' ? rowOf.get(c.id) : null} />)}
        <div class="row-label">后排</div>
        {layout.cells.slice(3, 6).map((c, i) => <ResultCell c={c} i={i + 3} alt={r.alts[i + 3]} row={c?.kind === 'own' ? rowOf.get(c.id) : null} />)}
      </div>
    </div>
  );

  function ResultCell({ c, i, alt, row }) {
    if (!c) return <div class="cell empty"><span class="muted small">空</span></div>;
    if (c.kind === 'npc') return <div class="cell npc"><span class="muted small">NPC（关卡固定）</span><b>{c.label}</b></div>;
    if (c.kind === 'support') {
      return (
        <div class="cell support">
          <div class="muted small">助战</div>
          {c.id != null && svById(c.id) && <div class="row gap"><Face sv={svById(c.id)} size={44} /><b>{svtName(svById(c.id))}</b><BondTag id={c.id} name={svtName(svById(c.id))} assist/></div>}
          {c.ces.map((id, k) => <CELine id={id} alts={null} stats={Number.isInteger(id) && support?.ces?.[k] === id ? support.ceStats?.[k] : null} />)}
          {alt?.ceAlts?.some((a) => a?.length) && <AltCEs lists={alt.ceAlts} />}
        </div>
      );
    }
    const sv = svById(c.id);
    const forms = inp.servants[c.id].forms;
    const form = forms[c.form ?? 0];
    return (
      <div class="cell own">
        <div class="row gap">
          <Face sv={sv} size={44} />
          <div>
            <b>{svtName(sv)}</b> <BondTag id={sv.id} name={svtName(sv)}/>
            <div class="muted small">cost {formCost(inp.servants[c.id], c.form ?? 0)}{inp.grandQuest && c.id === inp.grandId ? ' · 冠位' : ''}{inp.servants[c.id].b15 === 1 ? ' · 绊15（已到上限）' : inp.servants[c.id].b15 === 2 ? ' · 绊15' : ''}</div>
          </div>
        </div>
        {sv.forms.length > 1 && <div class="form-note">形态：{form?.label}</div>}
        <CELine id={c.ces[0]} own label="礼装" alts={alt?.ceAlts?.[0]} />
        {inp.grandQuest && c.id === inp.grandId && <CELine id={c.ces[1]} own label="报酬位" alts={alt?.ceAlts?.[1]} />}
        {row && (
          <div class="bond">
            <b>{row.bond * mul}</b>
            <span class="muted small">位置 +{pct(row.pos)} · 百分比 +{pct(row.pct)} · 固定 +{row.flat}{teapot ? ' · ×2' : ''}</span>
            <EventBondLine row={row} />
          </div>
        )}
        {alt?.svtAlts?.length > 0 && <AltSvts i={i} orig={r.layout.cells[i].id} ids={alt.svtAlts} cur={c.id} />}
      </div>
    );
  }

  function CELine({ id, label, alts, own, stats = own ? inp.ceCopies?.[id] : null }) {
    const ce = id != null ? ceById(id) : null;
    return (
      <div class="ce-line small">
        {label && <span class="muted">{label}：</span>}
        {ce ? <CEName ce={ce} /> : <span class="muted">无</span>}
        {stats && <span class="muted small"> · {ceStatsText(stats)}</span>}
        {alts?.length > 0 && <span class="muted">（可换成：<CEList ids={alts} n={3} />）</span>}
      </div>
    );
  }

  function AltCEs({ lists }) {
    const all = [...new Set(lists.flat().filter((x) => x != null))];
    return <div class="muted small">可换成：<CEList ids={all} n={4} /></div>;
  }

  // 等价从者：羁绊完全相同，只要 cost 放得下就能换（点一下换上，再点原来的换回）
  function AltSvts({ i, orig, ids, cur }) {
    const open = openAlts[i] ?? ids.length <= 6;
    const setOpen = (v) => setOpenAlts((o) => ({ ...o, [i]: v }));
    const all = [orig, ...ids].filter(bond.includes);
    const curCost = formCost(inp.servants[cur], layout.cells[i].form ?? 0);
    return (
      <div class="alts small">
        <button class="link" onClick={() => setOpen(!open)}>等价从者 {bond.active?all.filter(id=>id!==cur).length+'/':''}{ids.length} 骑{open ? '（收起）' : '（展开）'}</button>
        {open && (
          <div class="alt-chips">
            {!all.length&&<span class="muted">没有符合筛选条件的从者</span>}
            {all.map((id) => {
              const sv = svById(id);
              const isCur = id === cur;
              const idx = swapForm(i, id);
              const cost = formCost(inp.servants[id], idx);
              const label = sv.forms.some((_, k) => formCost(sv, k) !== cost) && inp.servants[id].forms[idx]?.label;
              const fits = ev.cost - curCost + cost <= inp.costLimit;
              const taken = !isCur && used.has(id);
              return (
                <span class="row gap" key={id}>
                <button class={'chip' + (isCur ? ' on' : '')} disabled={!isCur && (!fits || taken)}
                  title={taken ? '已在队里' : !fits ? 'cost 超出上限' : '换上这骑'}
                  onClick={() => setSwaps((o) => { const n = { ...o }; if (id === orig) delete n[i]; else n[i] = id; return n; })}>
                  {svtName(sv)} <span class="muted">{label && label + ' · '}c{cost}</span>
                </button>
                <BondTag id={id} name={svtName(sv)}/></span>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  function CEList({ ids, n }) {
    const key = ids.join(',');
    const all = openCE[key];
    const shown = all ? ids : ids.slice(0, n);
    return (
      <>
        {shown.map((x, k) => <>{k > 0 && '、'}<CEName ce={ceById(x)} /></>)}
        {ids.length > n && <button class="link" onClick={() => setOpenCE((o) => ({ ...o, [key]: !all }))}>{all ? '收起' : `等 ${ids.length} 张`}</button>}
      </>
    );
  }
}
