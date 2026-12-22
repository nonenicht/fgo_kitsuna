import { grandLabel } from '../core/input.js';
import { useState } from 'preact/hooks';
import { Face, svtName, ceLabel, CEPickerModal, ServantPickerModal, className, questEvent, formCostText, formOption } from './common.jsx';
import { isOwnedSvt, svtAllowed, activeGrand, isExGrand } from '../core/input.js';
import { phaseOf } from '../core/quest.js';
import { QuestBrowser, questStatus, questName, warName, warLabel, spotName } from './quests.jsx';
import { ceLevelCap, ceStatsError, lockedCESlots } from '../solver/ceStats.js';

// ---------------------------------------------------------------- 关卡选择
// 常用的（白纸化地球、冠位战）用下拉框；其余的用搜索框或“浏览全部关卡”

export function QuestPicker({ data, value, phase, onChange }) {
  const [browse, setBrowse] = useState(null); // null 关着；字符串 = 打开时带的关键词
  const ordeal = data.quests.filter((q) => q.kind === 'ordeal');
  const grand = data.quests.filter((q) => q.kind === 'grand');
  const lvOrder = (lv) => ['90++', '90★', '90★★', '90★★★'].indexOf(lv);
  const ordealLvs = [...new Set(ordeal.map((q) => q.lv))].sort((a, b) => lvOrder(a) - lvOrder(b));
  const grandGroups = [...new Set(grand.map((q) => q.group))].sort((a, b) => grandOrder(a) - grandOrder(b));
  const q = data.quests.find((x) => x.id === value);
  const ph = q ? phaseOf(q, phase) : null;
  const st = q ? questStatus(q) : null;
  return (
    <div class="quest-picker">
      <div class="row gap wrap">
        <select value={value ?? ''} onChange={(e) => onChange(e.currentTarget.value ? +e.currentTarget.value : null, null)}>
          <option value="">— 常用关卡 —</option>
          {q && !q.kind && (
            <optgroup label="当前选择"><option value={q.id}>{questName(q)}</option></optgroup>
          )}
          {ordealLvs.map((lv) => {
            const qs = ordeal.filter((x) => x.lv === lv);
            return (
              <optgroup label={`白纸化地球 · Lv${lv}（基础羁绊 ${qs[0].bond}）`}>
                {qs.map((x) => <option value={x.id}>{x.group} · {x.cn ?? x.jp}</option>)}
              </optgroup>
            );
          })}
          {grandGroups.map((g) => {
            const qs = grand.filter((x) => x.group === g);
            return (
              <optgroup label={`冠位研鑽戦 · ${grandLabel(g)}`}>
                {qs.map((x) => <option value={x.id}>{shortGrandName(x)} · Lv{x.lv}（基础羁绊 {x.bond}）{x.needsItem?' · 消耗道具':''} · #{x.id}</option>)}
              </optgroup>
            );
          })}
        </select>
        {/* 点一下打开搜索窗口，在窗口里输入（这样中文、日文输入法也能正常用） */}
        <input type="search" class="quest-search" placeholder="🔍 搜索全部关卡（日文 / 中文）" value="" readOnly
          onFocus={(e) => { e.currentTarget.blur(); setBrowse(''); }} onClick={() => setBrowse('')} />
        <button onClick={() => setBrowse('')}>浏览全部关卡</button>
      </div>
      {q && (
        <div class="muted small">
          #{q.id} · {q.cn ?? q.jp}{q.cn && `（${q.jp}）`} · {warLabel(data, q.w)}{spotName(data, q.s) && ` · ${spotName(data, q.s)}`}
          {' · '}基础羁绊 <b>{ph[1]}</b>{q.ap ? ` · ${q.ap} AP` : ''} · <span class={st.open ? '' : 'warn'}>{st.text}</span>
          {q.kind === 'grand' && ' · 冠位戴冠戦：己方冠位从者多一个报酬提升位'}
          {q.ph.length > 1 && (
            <label class="ml">阶段 <select value={ph[0]} onChange={(e) => onChange(q.id, +e.currentTarget.value)}>
              {q.ph.map(([p, b]) => <option value={p}>第 {p} 阶段（羁绊 {b}）</option>)}
            </select></label>
          )}
        </div>
      )}
      {browse !== null && (
        <QuestBrowser data={data} initialQuery={browse} onClose={() => setBrowse(null)}
          onPick={(id, p) => { onChange(id, p); setBrowse(null); }} />
      )}
    </div>
  );
}

export { grandLabel } from '../core/input.js';
function shortGrandName(q) {
  const m = q.jp.match(/〕\s*(.+)$/);
  return (m ? m[1] : q.jp).replace('風', '风');
}
// 冠位职阶按游戏里的顺序排
const GRAND_ORDER = ['セイバー', 'アーチャー', 'ランサー', 'ライダー', 'キャスター', 'アサシン', 'バーサーカー', 'エクストラⅠ', 'エクストラⅡ'];
const grandOrder = (jp) => { const i = GRAND_ORDER.indexOf(jp); return i < 0 ? 99 : i; };

// 冠位职阶键 → 显示名（从关卡数据里取）
export function grandKeys(data) {
  const m = new Map();
  for (const q of data.quests) if (q.grand) m.set(q.grand.key, { key: q.grand.key, jp: q.grand.label, label: grandLabel(q.grand.label), allow: q.allow, ex: isExGrand(q.grand.label) });
  return [...m.values()].sort((a, b) => grandOrder(a.jp) - grandOrder(b.jp));
}

// ---------------------------------------------------------------- 锁定礼装的突破和等级
// SPEC 第 10 节 2026-12-11：锁定的礼装必须填突破次数和等级，填多少按多少算，和账号有没有这张无关。
// 没填完不能开始计算（cellsCEProblems）。放在 TeamGrid 外面，输入到一半的数字不会因为重新渲染丢掉。
// copies：账号里这种礼装的各张（没有就不显示“照账号里的某张填”），只拿来抄数，不记是哪一张。
// own：己方格（显示账号有几张、锁定占不占）
// onChange(patch)：只交改了的项（undefined = 清空这一项），由上层按最新的设置合并（mergeCEStats）
export function CEStatsField({ data, id, value, copies = null, own = false, onChange }) {
  const [draft, setDraft] = useState(null);
  const lc = Number.isInteger(value?.limitCount) ? value.limitCount : null;
  const cap = lc == null ? null : ceLevelCap(data, id, lc);
  const err = ceStatsError(data, id, value);
  const set = onChange;
  const pickLimit = (v) => {
    if (v === '') return set({ limitCount: undefined });
    const n = +v, top = ceLevelCap(data, id, n);
    // 这个突破次数只能是 1 级的礼装，等级直接填 1
    set(top === 1 ? { limitCount: n, lv: 1 } : { limitCount: n });
  };
  return (
    <div class="ce-stats">
      <div class="row gap wrap">
        <label>突破
          <select value={lc ?? ''} onChange={(e) => pickLimit(e.currentTarget.value)}>
            <option value="">请选</option>
            {[0, 1, 2, 3].map((n) => <option value={n}>{n}</option>)}
            <option value={4}>4（满破）</option>
          </select>
        </label>
        <label>等级
          <input type="number" min="1" max={cap ?? undefined} step="1" value={draft ?? value?.lv ?? ''}
            onInput={(e) => {
              const t = e.currentTarget.value;
              setDraft(t);
              if (t === '') set({ lv: undefined });
              else if (/^\d+$/.test(t)) set({ lv: +t });
            }}
            onBlur={() => setDraft(null)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          <span class="muted">/ {cap ?? '上限'}</span>
        </label>
        <button type="button" disabled={cap == null} title={cap == null ? '先选突破次数' : '等级填 ' + cap}
          onClick={() => { setDraft(null); set({ lv: cap }); }}>满级</button>
      </div>
      {copies?.length > 0 && (
        <select value="" onChange={(e) => {
          const x = copies[+e.currentTarget.value];
          if (!x) return;
          setDraft(null);
          set({ limitCount: x.limitCount ?? 4, lv: x.lv ?? 1 });
        }}>
          <option value="">照账号里的某张填…</option>
          {copies.map((x, n) => <option value={n}>第 {n + 1} 张 · 突破 {x.limitCount ?? 4} · Lv.{x.lv ?? 1}</option>)}
        </select>
      )}
      {own && copies && <span class="muted">{copies.length ? '账号有 ' + copies.length + ' 张，锁定占用其中 1 张' : '账号里没有这张，只按填的算'}</span>}
      {err && <span class="warn">{err}</span>}
    </div>
  );
}

/** 把改了的项合进原来填的值；两项都空就记成 null（等于没填） */
export function mergeCEStats(old, patch) {
  const all = { ...old, ...patch }, next = {};
  for (const k of ['limitCount', 'lv']) if (Number.isInteger(all[k])) next[k] = all[k];
  return Object.keys(next).length ? next : null;
}

// ---------------------------------------------------------------- 6 格编队

export function TeamGrid({ data, s, update, quest, restr, account }) {
  const [picker, setPicker] = useState(null); // {type:'svt'|'ce', cell, slot}
  const grandQuest = quest?.kind === 'grand';
  const grandId = grandQuest ? activeGrand(s, quest) : null;
  const cells = s.cells.slice(0, 6);
  while (cells.length < 6) cells.push(null);
  const setCell = (i, c) => update((o) => { const cs = o.cells.slice(); while (cs.length < 6) cs.push(null); cs[i] = c; return { cells: cs }; });
  const hasSupport = cells.some((c) => c?.kind === 'support');
  const supSlots = grandQuest && s.grandSupport2 ? 2 : 1;
  const eligible = data.servants.filter((sv) => isOwnedSvt(s, sv.id) && (!quest || svtAllowed(quest, sv, restr)) && !cells.some((c) => c?.kind === 'own' && c.id === sv.id));
  // 哪几张礼装算锁定、要填突破和等级（和开算前的检查同一条规则）
  const lockCtx = { grandQuest, grandId, supportSlots: supSlots, npcSupport: !!restr?.npcSupport };

  // 写回第 i 格第 k 张的突破和等级。按最新的设置合并（函数式更新），礼装已经换掉就不写
  const setStats = (i, k, id, patch) => update((o) => {
    const cs = o.cells.slice();
    while (cs.length < 6) cs.push(null);
    const c = cs[i];
    if (!c || c.ces?.[k] !== id) return { cells: cs };
    const { ceStats, ...rest } = c;
    const st = [...(ceStats ?? [null, null])];
    st[k] = mergeCEStats(st[k], patch);
    cs[i] = st.some(Boolean) ? { ...rest, ceStats: st } : rest;
    return { cells: cs };
  });
  // 换礼装：这一张填的突破和等级清掉（旧的 copyIndex 一并去掉）。“程序选人”格重选同一张时保留
  const pickCE = (i, k, v, any) => update((o) => {
    const cs = o.cells.slice();
    while (cs.length < 6) cs.push(null);
    const c = cs[i];
    if (any) {
      const keep = c?.kind === 'ownAny' && c.ces?.[0] === v && c.ceStats?.[0];
      cs[i] = { kind: 'ownAny', ces: [v, null], ...(keep ? { ceStats: [c.ceStats[0], null] } : {}) };
      return { cells: cs };
    }
    if (!c) return { cells: cs };
    const { ceStats, copyIndex, ...rest } = c;
    const ces = [...(c.ces ?? ['auto', 'auto'])], st = [...(ceStats ?? [null, null])];
    if (ces[k] !== v) st[k] = null;
    ces[k] = v;
    cs[i] = { ...rest, ces, ...(st.some(Boolean) ? { ceStats: st } : {}) };
    return { cells: cs };
  });
  // 锁定的礼装下面的“突破 / 等级”框；这一张不算锁定（程序选、不带、NPC 助战）时不显示
  const statsField = (c, i, k) => {
    if (!lockedCESlots(c, lockCtx).includes(k)) return null;
    const id = c.ces[k];
    return <CEStatsField key={i + '-' + k + '-' + id} data={data} id={id} value={c.ceStats?.[k] ?? null}
      copies={account ? account.ces?.[id]?.copies ?? [] : null} own={c.kind !== 'support'}
      onChange={(patch) => setStats(i, k, id, patch)} />;
  };

  const renderCell = (c, i) => {
    const mode = c ? c.kind : 'empty';
    const sv = c?.kind === 'own' ? data.servants.find((x) => x.id === c.id) : null;
    return (
      <div class={'cell ' + mode}>
        <div class="cell-head">
          <span class="muted small">{i < 3 ? '前排' : '后排'} {i % 3 + 1}</span>
          <select value={mode} onChange={(e) => {
            const v = e.currentTarget.value;
            if (v === 'empty') setCell(i, null);
            else if (v === 'support') setCell(i, { kind: 'support', ces: ['auto', 'auto'] });
            else if (v === 'ownAny') setPicker({ type: 'ce', cell: i, slot: 0, any: true });
            else setPicker({ type: 'svt', cell: i });
          }}>
            <option value="empty">留空（程序填）</option>
            <option value="own">指定己方从者</option>
            <option value="ownAny">己方从者（程序选）+ 指定礼装</option>
            <option value="support" disabled={hasSupport && mode !== 'support'}>助战位</option>
          </select>
        </div>
        {mode === 'empty' && <div class="cell-body muted small">由程序决定</div>}
        {mode === 'own' && sv && (
          <div class="cell-body">
            <div class="row gap clickable" onClick={() => setPicker({ type: 'svt', cell: i })} title="更换从者">
              <Face sv={sv} size={44} />
              <div><b>{svtName(sv)}</b><div class="muted small">{className(sv.cls)} · cost {formCostText(sv, c.form ?? s.forms?.[sv.id])}{sv.id === grandId ? ' · 冠位' : ''}</div></div>
            </div>
            {sv.forms.length > 1 && (
              <label class="small">形态
                <select value={c.form ?? ''} onChange={(e) => setCell(i, { ...c, form: e.currentTarget.value === '' ? null : +e.currentTarget.value })}>
                  <option value="">{sv.forms[s.forms?.[sv.id]] ? '沿用 ' + sv.forms[s.forms[sv.id]].label : '自动（取收益最高）'}</option>
                  {sv.forms.map((f, k) => <option value={k}>{formOption(sv, k)}</option>)}
                </select>
              </label>
            )}
            <button class="slot" onClick={() => setPicker({ type: 'ce', cell: i, slot: 0 })}>礼装：{ceLabel(data, c.ces?.[0])}</button>
            {statsField(c, i, 0)}
            {grandQuest && sv.id === grandId && (
              <button class="slot" onClick={() => setPicker({ type: 'ce', cell: i, slot: 1 })}>报酬提升位：{ceLabel(data, c.ces?.[1])}</button>
            )}
            {statsField(c, i, 1)}
          </div>
        )}
        {mode === 'ownAny' && (
          <div class="cell-body">
            <div class="muted small">程序从己方从者里选一位站这一格，带下面这张礼装</div>
            <button class="slot" onClick={() => setPicker({ type: 'ce', cell: i, slot: 0, any: true })}>礼装：{ceLabel(data, c.ces?.[0])}</button>
            {statsField(c, i, 0)}
          </div>
        )}
        {mode === 'support' && (
          <div class="cell-body">
            <div class="muted small">好友助战（本人不获得羁绊）</div>
            {Array.from({ length: supSlots }, (_, k) => (
              <>
                <button class="slot" onClick={() => setPicker({ type: 'ce', cell: i, slot: k, support: true })}>助战礼装{supSlots > 1 ? k + 1 : ''}：{ceLabel(data, c.ces?.[k])}</button>
                {statsField(c, i, k)}
              </>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      <div class="grid6">
        <div class="row-label">前排</div>
        {cells.slice(0, 3).map((c, i) => renderCell(c, i))}
        <div class="row-label">后排</div>
        {cells.slice(3, 6).map((c, i) => renderCell(c, i + 3))}
      </div>
      <div class="row gap wrap small muted">
        {!hasSupport && <span>没有设助战位：程序会比较助战站前排和后排，取羁绊更高的。</span>}
        <button class="ghost" onClick={() => update({ cells: [null, null, null, null, null, null] })}>清空编队</button>
      </div>
      {picker?.type === 'svt' && (
        <ServantPickerModal title={`第 ${picker.cell + 1} 格：选择己方从者`} servants={eligible}
          selectedForms={s.forms} onPick={(id) => setCell(picker.cell, { kind: 'own', id, form: null, ces: ['auto', 'auto'] })}
          onClose={() => setPicker(null)} />
      )}
      {picker?.type === 'ce' && (
        // 列出全部礼装（锁定的礼装可以是账号里没有的，SPEC 第 10 节 2026-12-11）；owned 只用来标“持有 ×n”。
        // 程序选从者的格子：只记礼装，从者留给程序
        <CEPickerModal data={data} title={picker.support ? '助战礼装' : picker.slot === 1 ? '报酬提升位礼装' : picker.any ? '这一格的礼装（从者由程序选）' : '礼装'} owned={picker.support ? null : account?.ces ?? null} eventId={questEvent(data, quest)}
          allowAuto={!picker.any}
          onPick={(v) => pickCE(picker.cell, picker.slot, v, !!picker.any)}
          onClose={() => setPicker(null)} />
      )}
    </div>
  );
}
