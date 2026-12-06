import { useMemo, useState } from 'preact/hooks';

// ---------------------------------------------------------------- 名字与分类

export const svtName = (sv) => (sv ? sv.mc ?? sv.cn ?? sv.jp : '');
export const ceName = (ce) => (ce ? ce.cn ?? ce.jp : '');
// 礼装卡面（Atlas Academy 的图片服务器；生成数据时校验过地址规律，例外的才写在 ce.img 里）
export const ceImage = (ce) => ce.img ?? `https://static.atlasacademy.io/JP/CharaGraph/${ce.id}/${ce.id}a.png`;

// 礼装名：鼠标移上去（手机上点一下）显示卡面，方便认出是哪张
export function CEName({ ce, bold = false }) {
  const [pos, setPos] = useState(null);
  if (!ce) return null;
  const CAP = 34; // 卡面下面的名字栏
  const open = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    // 卡面 512×875，按窗口大小缩放，最大 200 宽
    const H = Math.min(Math.round(200 * 875 / 512), vh - 8 - CAP);
    const W = Math.round(H * 512 / 875);
    const left = r.right + 8 + W <= vw ? r.right + 8 : Math.max(4, r.left - 8 - W);
    const top = Math.min(Math.max(4, r.top - H / 3), vh - H - CAP - 4);
    setPos({ left, top, W, H });
  };
  const Tag = bold ? 'b' : 'span';
  return (
    <Tag class="ce-name" onMouseEnter={open} onMouseLeave={() => setPos(null)}
      onClick={(e) => (pos ? setPos(null) : open(e))}>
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
  if (!sv?.face) return <div class="face" style={{ width: size, height: size }} />;
  return <img class="face" src={sv.face} width={size} height={size} loading="lazy" alt="" referrerpolicy="no-referrer" />;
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
export function ServantList({ servants, isSelected, onToggle, onPick, extra, initialSort = 'no' }) {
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
      (!cls.length || cls.includes(s.cls)) &&
      (!rar.length || rar.includes(s.r)) &&
      (!attr.length || attr.includes(s.attr)) &&
      (!align.length || align.every((a) => s.align.includes(a))) &&
      (!kw || [s.mc, s.cn, s.jp, String(s.no)].some((x) => x && x.toLowerCase().includes(kw))));
    const key = {
      no: (s) => s.no,
      cls: (s) => CLASS_ORDER.indexOf(s.cls) * 10000 + (6 - s.r) * 1000 + s.no / 1000,
      r: (s) => (6 - s.r) * 10000 + CLASS_ORDER.indexOf(s.cls) * 1000 + s.no / 1000,
      cost: (s) => s.cost * 10000 + s.no / 1000,
    }[sort];
    l = l.slice().sort((a, b) => key(a) - key(b));
    if (desc) l.reverse();
    return l;
  }, [servants, q, cls, rar, attr, align, sort, desc]);
  return (
    <div class="svt-list">
      <div class="filters">
        <input type="search" placeholder="搜索中文名 / 日文名 / 图鉴号" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
        <Chips options={classesPresent.map((c) => [c, className(c)])} value={cls} onChange={setCls} />
        <Chips options={[5, 4, 3, 2, 1, 0].map((r) => [r, r ? `${r}★` : '0★'])} value={rar} onChange={setRar} />
        <Chips options={Object.entries(ATTR_CN).map(([k, v]) => [k, v])} value={attr} onChange={setAttr} />
        <Chips options={[...Object.entries(ALIGN_A), ...Object.entries(ALIGN_B)].map(([k, v]) => [+k, v])} value={align} onChange={setAlign} />
        <div class="row gap">
          <label>排序
            <select value={sort} onChange={(e) => setSort(e.currentTarget.value)}>
              <option value="no">图鉴号</option><option value="cls">职阶</option><option value="r">稀有度</option><option value="cost">Cost</option>
            </select>
          </label>
          <label><input type="checkbox" checked={desc} onChange={(e) => setDesc(e.currentTarget.checked)} /> 倒序</label>
          <span class="muted">{list.length} 骑</span>
        </div>
      </div>
      <div class="svt-rows">
        {list.map((s) => (
          <div class={'svt-row' + (isSelected?.(s.id) ? ' sel' : '') + (onPick ? ' clickable' : '')} key={s.id}
            onClick={onPick ? () => onPick(s.id) : undefined}>
            {onToggle && <input type="checkbox" checked={isSelected(s.id)} onClick={(e) => e.stopPropagation()} onChange={() => onToggle(s.id)} aria-label="选择" />}
            <Face sv={s} size={36} />
            <span class="no">No.{s.no}</span>
            <span class="name"><b>{svtName(s)}</b><small>{s.jp}</small></span>
            <span class="cls">{className(s.cls)}</span>
            <span class="rar">{stars(s.r)}</span>
            <span class="cost">cost {s.cost}</span>
            <span class="attr muted">{ATTR_CN[s.attr] ?? s.attr} · {alignText(s)}</span>
            {extra && <span class="extra" onClick={(e) => e.stopPropagation()}>{extra(s)}</span>}
          </div>
        ))}
        {!list.length && <p class="muted">没有符合条件的从者</p>}
      </div>
    </div>
  );
}

export function ServantPickerModal({ title, servants, onPick, onClose }) {
  return (
    <Modal title={title} onClose={onClose} wide>
      <ServantList servants={servants} onPick={(id) => { onPick(id); onClose(); }} />
    </Modal>
  );
}

// ---------------------------------------------------------------- 礼装选择

export function CEPickerModal({ data, title, allowAuto = true, allowNone = true, onPick, onClose }) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const list = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return data.ces
      .filter((c) => (all || c.bond) && (!kw || [c.cn, c.jp, String(c.no)].some((x) => x && x.toLowerCase().includes(kw))))
      .slice(0, 300);
  }, [data, q, all]);
  const pick = (v) => { onPick(v); onClose(); };
  return (
    <Modal title={title} onClose={onClose} wide>
      <div class="row gap wrap">
        {allowAuto && <button onClick={() => pick('auto')}>交给程序选</button>}
        {allowNone && <button onClick={() => pick(null)}>不带礼装</button>}
        <input type="search" placeholder="搜索礼装名 / 图鉴号" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
        <label><input type="checkbox" checked={all} onChange={(e) => setAll(e.currentTarget.checked)} /> 显示全部礼装（含非羁绊礼装，如黑杯）</label>
      </div>
      <div class="ce-rows">
        {list.map((c) => (
          <div class="ce-row clickable" key={c.id} onClick={() => pick(c.id)}>
            <span class="no">No.{c.no}</span>
            <span class="name"><CEName ce={c} bold /><small>{c.jp}</small></span>
            <span class="cost">cost {c.cost}</span>
            <span class="muted">{ceEffectText(data, c)}</span>
          </div>
        ))}
      </div>
    </Modal>
  );
}

export function ceLabel(data, v) {
  if (v === 'auto' || v === undefined) return '程序选';
  if (v == null) return '不带';
  const ce = data.ces.find((c) => c.id === v);
  return ce ? ceName(ce) : String(v);
}
