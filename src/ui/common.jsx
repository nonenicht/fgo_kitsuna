import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { formCost } from '../core/bond.js';
import { BondFilter, BondTag, useBondFilter } from './bond-filter.jsx';

// ---------------------------------------------------------------- 名字与分类

export const svtName = (sv) => (sv ? sv.mc ?? sv.cn ?? sv.jp : '');
// 未锁形态时列出所有可能费用。排序取其中最低一档，结果只显示实际选择的形态。
function formCosts(sv, form) {
  if (form != null && sv.forms?.[form]) return [formCost(sv, form)];
  if (!sv.forms?.length) return [sv.cost];
  return [...new Set(sv.forms.map((_, i) => formCost(sv, i)))].sort((a, b) => a - b);
}
export const formCostText = (sv, form) => formCosts(sv, form).join('/');
export function formOption(sv, i) {
  const label = sv.forms[i].label;
  return formCosts(sv).length > 1 ? label + ' · Cost ' + formCost(sv, i) : label;
}
export const ceName = (ce) => (ce ? ce.cn ?? ce.jp : '');
// 礼装卡面（Atlas Academy 的图片服务器；生成数据时校验过地址规律，例外的才写在 ce.img 里）
export const ceImage = (ce) => ce.img ?? `https://static.atlasacademy.io/JP/CharaGraph/${ce.id}/${ce.id}a.png`;

// 鼠标移上去（手机上点一下）在名字旁边显示图片。w × h 是图片区大小，窗口太矮时等比缩小
function usePicture(w, h, extra = 0) {
  const [pos, setPos] = useState(null);
  const CAP = 34 + extra; // 图片下面的名字栏
  const open = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const k = Math.min(1, (vh - 8 - CAP) / h);
    const W = Math.round(w * k), H = Math.round(h * k);
    const side = r.right + 8 + W <= vw ? r.right + 8 : r.left - 8 - W;
    const left = Math.max(4, Math.min(side, vw - W - 4));
    const top = Math.min(Math.max(4, r.top - H / 3), vh - H - CAP - 4);
    setPos({ left, top, W, H });
  };
  return [pos, { onMouseEnter: open, onMouseLeave: () => setPos(null), onClick: (e) => (pos ? setPos(null) : open(e)) }];
}

// 礼装名：鼠标移上去显示卡面，方便认出是哪张。卡面 512×875，最大 200 宽
export function CEName({ ce, bold = false }) {
  const [pos, on] = usePicture(200, Math.round(200 * 875 / 512));
  if (!ce) return null;
  const Tag = bold ? 'b' : 'span';
  return (
    <Tag class="ce-name" {...on}>
      {ceName(ce)}
      {pos && (
        <span class="ce-pop" style={{ left: pos.left + 'px', top: pos.top + 'px', width: pos.W + 'px' }}>
          <img src={ceImage(ce)} alt={ceName(ce)} width={pos.W} height={pos.H} />
          <span class="ce-pop-cap">No.{ce.no} {ce.jp}</span>
        </span>
      )}
    </Tag>
  );
}

// 魔术礼装名：和从者礼装一样，鼠标移上去显示图片（男女主角穿这件礼装的立绘，各 1024×1024）
export const mcName = (data, mc) => (mc ? data?.mysticCodes?.[mc.id]?.cn ?? data?.mysticCodes?.[mc.id]?.name ?? mc.name ?? '魔术礼装 ' + mc.id : '');
export function MCName({ mc, data }) {
  const [pos, on] = usePicture(360, 180, 44);
  if (!mc) return null;
  const info = data?.mysticCodes?.[mc.id];
  const name = mcName(data, mc);
  if (!info?.figure?.length && !info?.skills?.length) return <span>{name}</span>;
  return (
    <span class="ce-name" tabIndex={0} {...on} onFocus={on.onMouseEnter} onBlur={on.onMouseLeave}>
      {name}
      {pos && (
        <span class="ce-pop" style={{ left: pos.left + 'px', top: pos.top + 'px', width: pos.W + 'px' }}>
          <span class="mc-figs">{info.figure?.map((u, i) => <img src={u} alt={name + (i ? '（女主角）' : '（男主角）')} width={pos.W / 2} height={pos.H} />)}</span>
          <span class="mc-skills">{info.skills?.map((no,i)=><SkillIcon key={i} no={no} label={'技能 '+(i+1)} size={36}/>)}</span>
          <span class="ce-pop-cap">{name}</span>
        </span>
      )}
    </span>
  );
}

export const skillIconUrl = (no) => (no == null ? null : `https://static.atlasacademy.io/JP/SkillIcons/skill_${String(no).padStart(5, '0')}.png`);
export function SkillIcon({ no, label, size = 30 }) {
  const url = skillIconUrl(no);
  const [failed,fail]=useState(null);
  if (!url) return <span class="chip small">{label}</span>;
  if (failed===url) return <span class="skill-icon art-placeholder" style={{width:size,height:size}} title={label} aria-label={label}>技</span>;
  return <img key={url} class="skill-icon" src={url} width={size} height={size} alt={label} title={label}
    onError={()=>fail(url)} loading="lazy" referrerpolicy="no-referrer" />;
}

export function MysticPicker({data,value,onChange,empty}){
  const box=useRef(null);
  const pick=id=>{onChange(id);box.current.open=false;box.current.querySelector('summary').focus();};
  return <details class="fold" ref={box}><summary>御主礼装 · {value?<><MCName data={data} mc={{id:value}}/> Lv.10</>:empty}</summary>
    <div class="tier-chips"><button type="button" onClick={()=>pick(0)}>{empty}</button>
      {Object.keys(data.mysticCodes??{}).map(Number).map(id=><button type="button" key={id} aria-pressed={id===value} onClick={()=>pick(id)}>
        <MCName data={data} mc={{id}}/>
      </button>)}</div></details>;
}

// 职阶顺序参照 Mooncell 英灵图鉴：七骑士在前，其余按图鉴习惯
export const CLASS_ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 10, 23, 25, 28, 33, 38, 40];
export const CLASS_CN = {
  1: 'Saber', 2: 'Archer', 3: 'Lancer', 4: 'Rider', 5: 'Caster', 6: 'Assassin', 7: 'Berserker',
  8: 'Shielder', 9: 'Ruler', 10: 'Alter Ego', 11: 'Avenger', 23: 'Moon Cancer', 25: 'Foreigner',
  28: 'Pretender', 33: 'Beast', 38: 'Beast', 40: 'Beast',
};
export const className = (id) => CLASS_CN[id] ?? `职阶${id}`;
export const ATTR_CN = { human: '人', sky: '天', earth: '地', star: '星', beast: '兽' };
export const ALIGN_A = { 300: '秩序', 301: '混沌', 302: '中立' };
export const ALIGN_B = { 303: '善', 304: '恶', 305: '中庸', 306: '狂', 307: '花嫁', 308: '夏' };
export const alignText = (sv) => {
  const a = sv.align.filter((x) => ALIGN_A[x]).map((x) => ALIGN_A[x]).join('/');
  const b = sv.align.filter((x) => ALIGN_B[x]).map((x) => ALIGN_B[x]).join('/');
  return [a, b].filter(Boolean).join('·');
};
export const stars = (r) => '★'.repeat(r || 0) || '—';
export const pct = (v) => `${(v / 10).toFixed(v % 10 ? 1 : 0)}%`;

// 羁绊礼装效果的一句话说明
export function ceEffectText(data, ce, mlb = true) {
  const e = ce?.bond && (mlb ? ce.bond.mlb : ce.bond.base);
  if (!e) return '无羁绊效果';
  const val = e.kind === 'pct' ? `+${pct(e.v)}` : `+${e.v}`;
  const who = e.to === 'self' ? '仅装备者' : '全队';
  let cond = '';
  if (e.cond) cond = e.cond.map((g) => g.map((t) => String(data.traitNames[t] ?? `特性${t}`).replace(/^(职阶|属性|副属性|性别):/, '')).join('且')).join(' 或 ');
  const tea = ce.bond.supportMul ? `（助战时 ×${ce.bond.supportMul}）` : '';
  return `${who}${cond ? `【${cond}】` : ''} ${val}${tea}`;
}

export function Face({ sv, size = 40 }) {
  const [failed,fail]=useState(null);
  if (!sv?.face||failed===sv.face) {
    const title=svtName(sv)??'';
    return <span class="face art-placeholder" title={title} style={{width:size,height:size}}
      aria-hidden="true">{Array.from(title).slice(0,size>=30?2:1).join('')}</span>;
  }
  return <img key={sv.face} class="face" src={sv.face} width={size} height={size} loading="lazy" alt=""
    onError={()=>fail(sv.face)} referrerpolicy="no-referrer" />;
}

export function Modal({ title, onClose, children, wide }) {
  return (
    <div class="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class={'modal' + (wide ? ' wide' : '')} role="dialog" aria-label={title}>
        <div class="modal-head">
          <h3>{title}</h3>
          <button class="ghost" onClick={onClose} aria-label="关闭">✕</button>
        </div>
        <div class="modal-body">{children}</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 从者列表（像 Mooncell 英灵图鉴）

function Chips({ options, value, onChange }) {
  return (
    <div class="chips">
      {options.map(([v, label]) => (
        <button class={'chip' + (value.includes(v) ? ' on' : '')} onClick={() => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v])}>{label}</button>
      ))}
    </div>
  );
}

// props:
//   servants   要列出的从者
//   isSelected(id) / onToggle(id)   多选
//   onPick(id)                      单选（点击即选）
//   extra(sv)                       每行右侧附加控件
export function ServantList({ servants, isSelected, isDisabled, onToggle, onPick, extra, initialSort = 'no', focusSearch = false, selectedForms, freeSupport = false, assist = freeSupport, onBatch }) {
  const bond=useBondFilter();
  const search = useRef(null);
  const composing = useRef(false);
  useEffect(() => { if (focusSearch) search.current?.focus(); }, [focusSearch]);
  const [q, setQ] = useState('');
  const [cls, setCls] = useState([]);
  const [rar, setRar] = useState([]);
  const [attr, setAttr] = useState([]);
  const [align, setAlign] = useState([]);
  const [sort, setSort] = useState(initialSort);
  const [desc, setDesc] = useState(false);
  const classesPresent = useMemo(() => CLASS_ORDER.filter((c) => servants.some((s) => s.cls === c)), [servants]);
  const list = useMemo(() => {
    const kw = q.trim().toLowerCase();
    let l = servants.filter((s) =>
      bond.includes(s.id) &&
      (!cls.length || cls.includes(s.cls)) &&
      (!rar.length || rar.includes(s.r)) &&
      (!attr.length || attr.includes(s.attr)) &&
      (!align.length || align.every((a) => s.align.includes(a))) &&
      (!kw || [s.mc, s.cn, s.jp, String(s.no)].some((x) => x && x.toLowerCase().includes(kw))));
    const key = {
      no: (s) => s.no,
      cls: (s) => CLASS_ORDER.indexOf(s.cls) * 10000 + (6 - s.r) * 1000 + s.no / 1000,
      r: (s) => (6 - s.r) * 10000 + CLASS_ORDER.indexOf(s.cls) * 1000 + s.no / 1000,
      cost: (s) => formCosts(s, selectedForms?.[s.id])[0] * 10000 + s.no / 1000,
    }[sort];
    if(sort==='bond'){
      const rank=x=>bond.rank(x.id)??(desc?-1:Infinity);
      return l.slice().sort((x,y)=>(desc?rank(y)-rank(x):rank(x)-rank(y))||x.no-y.no);
    }
    l = l.slice().sort((a, b) => key(a) - key(b));
    if (desc) l.reverse();
    return l;
  }, [servants, q, cls, rar, attr, align, sort, desc, selectedForms,bond]);
  const ids=onBatch?list.filter(s=>!isDisabled?.(s.id)).map(s=>s.id):[];
  return (
    <div class="svt-list">
      <div class="filters">
        <input ref={search} type="search" aria-label="搜索从者" placeholder="搜索中文名 / 日文名 / 图鉴号"
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(e) => { composing.current = false; setQ(e.currentTarget.value); }}
          onInput={(e) => { if (!composing.current && !e.isComposing) setQ(e.currentTarget.value); }} />
        <Chips options={classesPresent.map((c) => [c, className(c)])} value={cls} onChange={setCls} />
        <BondFilter state={bond} assist={assist}/>
        <Chips options={[5, 4, 3, 2, 1, 0].map((r) => [r, r ? `${r}★` : '0★'])} value={rar} onChange={setRar} />
        <Chips options={Object.entries(ATTR_CN).map(([k, v]) => [k, v])} value={attr} onChange={setAttr} />
        <Chips options={[...Object.entries(ALIGN_A), ...Object.entries(ALIGN_B)].map(([k, v]) => [+k, v])} value={align} onChange={setAlign} />
        <div class="row gap wrap">
          <label>排序
            <select value={sort} onChange={(e) => setSort(e.currentTarget.value)}>
              <option value="no">图鉴号</option><option value="cls">职阶</option><option value="r">稀有度</option>{!freeSupport && <option value="cost">Cost</option>}
              {bond.view&&<option value="bond">羁绊等级</option>}
            </select>
          </label>
          <label><input type="checkbox" checked={desc} onChange={(e) => setDesc(e.currentTarget.checked)} /> 倒序</label>
          <span class="muted">{list.length} 骑</span>
          {onBatch&&<div class="row gap wrap rank-batch">
            <button type="button" disabled={!ids.some(id=>!isSelected(id))} onClick={()=>onBatch(ids,'add')}>追加筛选结果</button>
            <button type="button" disabled={!ids.length} onClick={()=>onBatch(ids,'only')}>只选筛选结果</button>
            <button type="button" class="ghost" disabled={!ids.some(id=>isSelected(id))} onClick={()=>onBatch(ids,'remove')}>取消筛选内勾选</button>
          </div>}
        </div>
      </div>
      <div class="svt-rows">
        {list.map((s) => (
          <div class={'svt-row' + (isSelected?.(s.id) ? ' sel' : '') + (onPick ? ' clickable' : '')} key={s.id}
            onClick={onPick ? () => onPick(s.id) : undefined}>
            {onToggle && <input type="checkbox" disabled={isDisabled?.(s.id)} checked={isSelected(s.id)} onClick={(e) => e.stopPropagation()} onChange={() => onToggle(s.id)} aria-label="选择" />}
            <Face sv={s} size={36} />
            <span class="no">No.{s.no}</span>
            <span class="name"><span class="row gap wrap"><b>{svtName(s)}</b><BondTag id={s.id} name={svtName(s)} assist={assist}/></span><small>{s.jp}</small></span>
            <span class="cls">{className(s.cls)}</span>
            <span class="rar">{stars(s.r)}</span>
            <span class="cost" title={freeSupport ? '助战不计 Cost' : '多种 Cost 按形态区分，按最低值排序'}>cost {freeSupport ? 0 : formCostText(s, selectedForms?.[s.id])}</span>
            <span class="attr muted">{ATTR_CN[s.attr] ?? s.attr} · {alignText(s)}</span>
            {extra && <span class="extra" onClick={(e) => e.stopPropagation()}>{extra(s)}</span>}
          </div>
        ))}
        {!list.length && <p class="muted">没有符合条件的从者</p>}
      </div>
    </div>
  );
}

export function ServantPickerModal({ title, servants, onPick, onClose, selectedForms, freeSupport }) {
  return (
    <Modal title={title} onClose={onClose} wide>
      <ServantList focusSearch servants={servants} selectedForms={selectedForms} freeSupport={freeSupport} onPick={(id) => { onPick(id); onClose(); }} />
    </Modal>
  );
}

// ---------------------------------------------------------------- 礼装选择

// 选礼装（SPEC 第 10 节 2026-12-07）：默认列出全部礼装，新的在前，分页显示；可按羁绊、星级筛选，己方从者还能只看持有的。
// 关键词按中文名、日文名、图鉴号找，空格分开多个词；字不连着也能找到（例如“黑杯”能找到“黑之圣杯”），连着的排前面。
// 不列概念礼装 EXP 卡（不能装备）。选的是活动关卡时（eventId），这个活动的加成礼装排在最前面，标“本活动加成”。
const CE_PAGE = 100;
const CE_FILTERS = [['all', '全部'], ['bond', '羁绊礼装'], ['r5', '★5'], ['r4', '★4'], ['r3', '★3 及以下']];
const isExpCard = (c) => /EXP(カード|卡)/.test(c.jp ?? '') || /EXP(カード|卡)/.test(c.cn ?? '');
function ceMatch(c, words) {
  const names = [c.cn, c.jp, String(c.no), String(c.id)].filter(Boolean).map((x) => x.toLowerCase());
  let score = 2;
  for (const w of words) {
    if (names.some((x) => x.includes(w))) continue;
    const inOrder = (x) => { let i = 0; for (const ch of x) if (ch === w[i] && ++i === w.length) return true; return false; };
    if (!names.some(inOrder)) return 0;
    score = 1;
  }
  return score;
}
/** 这个关卡所属活动的编号（没有就是 null） */
export const questEvent = (data, quest) => (quest ? data.wars?.[quest.w]?.ev ?? null : null);
export const eventBonus = (c, eventId) => eventId != null && !!c.ev?.includes(eventId);
// 两处手填入口共用图鉴。候选和已选礼装使用相同的悬停卡面。
export function CEChoice({data,id,owned,eventId,title,auto='自动选礼装',onPick}){
  const [open,setOpen]=useState(false);
  const ce=Number.isInteger(id)&&data.ces.find(c=>c.id===id);
  return <>
    <button type="button" aria-label={title} onClick={()=>setOpen(true)}>
      {ce?<CEName ce={ce}/>:id===null?'不带礼装':Number.isInteger(id)?'#'+id:auto} ▾
    </button>
    {open&&<CEPickerModal data={data} title={title} autoLabel={auto} owned={owned} eventId={eventId}
      onPick={onPick} onClose={()=>setOpen(false)}/>}
  </>;
}
export function CEPickerModal({ data, title, allowAuto = true, allowNone = true, autoLabel='交给程序选', owned = null, eventId = null, onPick, onClose }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const bonusCount = useMemo(() => (eventId == null ? 0 : data.ces.filter((c) => eventBonus(c, eventId)).length), [data, eventId]);
  const [mine, setMine] = useState(false);
  const [pages, setPages] = useState(1);
  const list = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const keep = (c) => !isExpCard(c) && (filter === 'all' || (filter === 'event' ? eventBonus(c, eventId) : filter === 'bond' ? c.bond : filter === 'r5' ? c.r === 5 : filter === 'r4' ? c.r === 4 : (c.r ?? 0) <= 3)) &&
      (!mine || owned?.[c.id]?.count > 0);
    return data.ces.filter(keep).map((c) => ({ c, m: words.length ? ceMatch(c, words) : 2 })).filter((x) => x.m > 0)
      .sort((a, b) => b.m - a.m || Number(eventBonus(b.c, eventId)) - Number(eventBonus(a.c, eventId)) || b.c.no - a.c.no).map((x) => x.c);
  }, [data, q, filter, mine, owned, eventId]);
  const shown = list.slice(0, pages * CE_PAGE);
  const pick = (v) => { onPick(v); onClose(); };
  return (
    <Modal title={title} onClose={onClose} wide>
      <div class="row gap wrap">
        {allowAuto && <button type="button" onClick={() => pick('auto')}>{autoLabel}</button>}
        {allowNone && <button onClick={() => pick(null)}>不带礼装</button>}
        <input type="search" placeholder="礼装名（中文或日文）或图鉴号，空格分开多个词" value={q} style={{ flex: 1, minWidth: '240px' }}
          onInput={(e) => { setQ(e.currentTarget.value); setPages(1); }} />
      </div>
      <div class="chips">
        {[...(bonusCount ? [['event', '本活动加成']] : []), ...CE_FILTERS].map(([k, label]) => <button class={'chip' + (filter === k ? ' on' : '')} onClick={() => { setFilter(k); setPages(1); }}>{label}</button>)}
        {owned && <label class="small"><input type="checkbox" checked={mine} onChange={(e) => { setMine(e.currentTarget.checked); setPages(1); }} /> 只看持有的</label>}
        <span class="muted small">{list.length} 种，{bonusCount ? '本活动加成的排在最前，其余' : ''}新的在前</span>
      </div>
      <div class="ce-rows">
        {shown.map((c) => (
          <div class="ce-row clickable" key={c.id} onClick={() => pick(c.id)}>
            <span class="no">No.{c.no}</span>
            <span class="name"><CEName ce={c} bold />{eventBonus(c, eventId) && <span class="chip ok ev-tag">本活动加成</span>}<small>{c.jp}</small></span>
            <span class="cost">{c.r ? '★' + c.r + ' · ' : ''}cost {c.cost}{owned?.[c.id]?.count > 0 ? <small class="owned"> 持有 ×{owned[c.id].count}</small> : null}</span>
            <span class="muted">{ceEffectText(data, c)}</span>
          </div>
        ))}
        {!list.length && <div class="muted small" style={{ padding: '8px' }}>没有找到。试试换个关键词，或者把筛选换成“全部”。</div>}
      </div>
      {list.length > shown.length && <button class="ghost" onClick={() => setPages(pages + 1)}>再显示 {Math.min(CE_PAGE, list.length - shown.length)} 种（还有 {list.length - shown.length} 种）</button>}
    </Modal>
  );
}

export function ceLabel(data, v) {
  if (v === 'auto' || v === undefined) return '程序选';
  if (v == null) return '不带';
  const ce = data.ces.find((c) => c.id === v);
  return ce ? ceName(ce) : String(v);
}
