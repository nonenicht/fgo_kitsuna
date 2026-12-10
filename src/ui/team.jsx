import { grandLabel } from '../core/input.js';
import { useState } from 'preact/hooks';
import { Face, svtName, ceLabel, CEPickerModal, ServantPickerModal, className, questEvent } from './common.jsx';
import { isOwnedSvt, svtAllowed, activeGrand, isExGrand } from '../core/input.js';
import { phaseOf } from '../core/quest.js';
import { QuestBrowser, questStatus, questName, warName, warLabel, spotName } from './quests.jsx';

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

  function copyPicker(c,i,k){
    const id=c.ces?.[k],copies=account?.ces?.[id]?.copies;
    if(!copies?.length || (copies.length===1 && c.copyIndex?.[k]==null))return null;
    const value=c.copyIndex?.[k]??'';
    const reserved=new Set();
    cells.forEach((other,j)=>{
      if(other?.kind!=='own')return;
      other.ces?.forEach((ce,t)=>{
        if((i===j&&k===t)||ce!==id||other.copyIndex?.[t]==null)return;
        if(t===0||(grandQuest&&other.id===grandId))reserved.add(other.copyIndex[t]);
      });
    });
    return <label class="small">实战副本
      <select style={{maxWidth:'100%'}} value={value} onChange={e=>{
        const index=e.currentTarget.value,copyIndex=[...(c.copyIndex??[])];
        copyIndex[k]=index===''?null:+index;
        setCell(i,{...c,copyIndex});
      }}>
        <option value="">按库存分配</option>
        {value!==''&&!copies[value]&&<option value={value}>原副本已不存在，请重选</option>}
        {copies.map((x,n)=><option value={n} disabled={reserved.has(n)}>第 {n+1} 张 · Lv.{x.lv} · 突破 {x.limitCount}{reserved.has(n)?' · 已锁定':''}</option>)}
      </select>
      {reserved.has(value)&&<span class="warn">这张已被其他位置锁定，请重选</span>}
    </label>;
  }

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
              <div><b>{svtName(sv)}</b><div class="muted small">{className(sv.cls)} · cost {sv.cost}{sv.id === grandId ? ' · 冠位' : ''}</div></div>
            </div>
            {sv.forms.length > 1 && (
              <label class="small">形态
                <select value={c.form ?? ''} onChange={(e) => setCell(i, { ...c, form: e.currentTarget.value === '' ? null : +e.currentTarget.value })}>
                  <option value="">自动（取收益最高）</option>
                  {sv.forms.map((f, k) => <option value={k}>{f.label}</option>)}
                </select>
              </label>
            )}
            <button class="slot" onClick={() => setPicker({ type: 'ce', cell: i, slot: 0 })}>礼装：{ceLabel(data, c.ces?.[0])}</button>
            {copyPicker(c,i,0)}
            {grandQuest && sv.id === grandId && (
              <button class="slot" onClick={() => setPicker({ type: 'ce', cell: i, slot: 1 })}>报酬提升位：{ceLabel(data, c.ces?.[1])}</button>
            )}
            {grandQuest && sv.id===grandId && copyPicker(c,i,1)}
          </div>
        )}
        {mode === 'ownAny' && (
          <div class="cell-body">
            <div class="muted small">程序从己方从者里选一位站这一格，带下面这张礼装</div>
            <button class="slot" onClick={() => setPicker({ type: 'ce', cell: i, slot: 0, any: true })}>礼装：{ceLabel(data, c.ces?.[0])}</button>
          </div>
        )}
        {mode === 'support' && (
          <div class="cell-body">
            <div class="muted small">好友助战（本人不获得羁绊）</div>
            {Array.from({ length: supSlots }, (_, k) => (
              <button class="slot" onClick={() => setPicker({ type: 'ce', cell: i, slot: k, support: true })}>助战礼装{supSlots > 1 ? k + 1 : ''}：{ceLabel(data, c.ces?.[k])}</button>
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
          onPick={(id) => setCell(picker.cell, { kind: 'own', id, form: null, ces: ['auto', 'auto'] })}
          onClose={() => setPicker(null)} />
      )}
      {picker?.type === 'ce' && (
        <CEPickerModal data={data} title={picker.support ? '助战礼装' : picker.slot === 1 ? '报酬提升位礼装' : picker.any ? '这一格的礼装（从者由程序选）' : '礼装'} owned={picker.support ? null : account?.ces ?? null} eventId={questEvent(data, quest)}
          allowAuto={!picker.any}
          onPick={v=>{
            // 程序选从者的格子：只记礼装，从者留给程序
            if(picker.any){setCell(picker.cell,{kind:'ownAny',ces:[v,null]});return;}
            const c=cells[picker.cell],ces=[...(c.ces??['auto','auto'])],copyIndex=[...(c.copyIndex??[])];
            if(ces[picker.slot]!==v)copyIndex[picker.slot]=null;
            ces[picker.slot]=v;
            setCell(picker.cell,{...c,ces,...(c.kind==='own'?{copyIndex}:{})});
          }}
          onClose={() => setPicker(null)} />
      )}
    </div>
  );
}
