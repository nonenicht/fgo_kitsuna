import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { orderQuests } from './quest-order.js';
import { Modal } from './common.jsx';
import { makeNormalizer, matchAll } from '../core/search.js';

// ---------------------------------------------------------------- 关卡的分类、状态、名字

export const QUEST_CATS = [
  ['all', '全部'], ['free', 'Free 本'], ['main', '主线'], ['event', '活动'], ['friendship', '幕间'], ['other', '其他'],
];
export function questCat(q, data) {
  if (q.t === 'free') return 'free';
  if (q.t === 'friendship') return 'friendship';
  const c = data.wars[q.w]?.cat;
  return c === 'main' || c === 'event' ? c : 'other';
}
export function questStatus(q, now = Date.now() / 1000) {
  if (q.o != null && now < q.o) return { text: '未开放', open: false };
  if (q.c != null && Math.floor(now) > q.c) return { text: '已关闭', open: false };
  const rep = { repeatLast: '可反复打', resetInterval: '定期重置' }[q.ac] ?? '一次性';
  return { text: rep, open: true };
}
export const warName = (data, id) => { const w = data.wars?.[id]; return w ? w.cn ?? w.jp : ''; };
// 活动（章节）名带日文：中文名后面跟日文原名，两者一样或没有中文名时只写一个（SPEC 第 10 节 2026-12-07）
export const warJp = (data, id) => { const w = data.wars?.[id]; return w?.cn && w.jp && w.jp !== w.cn ? w.jp : ''; };
export const warLabel = (data, id) => { const jp = warJp(data, id); return warName(data, id) + (jp ? '（' + jp + '）' : ''); };
export const spotName = (data, id) => { const x = data.spots?.[id]; return x ? x.cn ?? x.jp : ''; };
export const questName = (q) => q.cn ?? q.jp;

// ---------------------------------------------------------------- 浏览 / 搜索全部关卡

export function QuestBrowser({ data, initialQuery = '', onPick, onClose }) {
  const [text, setText] = useState(initialQuery);
  const [cat, setCat] = useState('all');
  const [level,setLevel]=useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const [expanded, setExpanded] = useState({});
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []); // 打开就能直接输入
  const now = Date.now() / 1000;
  const norm = useMemo(() => makeNormalizer(data.charMap), [data]);
  // 每个关卡一份归一化过的搜索文本：关卡名（日/中）、章节名、地点名、编号
  const minute = Math.floor(now / 60);
  const order = useMemo(() => orderQuests(data, Math.floor(now)), [data, minute]);
  const index = useMemo(() => order.quests.map((q) => {
    const w = data.wars[q.w] ?? {}, sp = data.spots[q.s] ?? {};
    return { q, cat: questCat(q, data), text: norm([q.jp, q.cn, w.jp, w.cn, w.ev, sp.jp, sp.cn, q.lv, q.id, ...(q.searchAlso??[])].filter(Boolean).join('|')) };
  }), [data, norm, order]);

  const words = text.trim().split(/\s+/).map(norm).filter(Boolean);
  const list = index.filter((x) => (cat === 'all' || x.cat === cat || (cat==='event' && data.wars[x.q.w]?.cat==='event'))
    && (!level || String(x.q.lv)===level)
    && (!openOnly || questStatus(x.q, now).open)
    && (!words.length || matchAll(x.text, words)));

  // 没有关键词时按章节/活动分组；活动新的在前
  const groups = useMemo(() => {
    if (words.length) return null;
    const m = new Map();
    for (const x of list) {
      if (!m.has(x.q.w)) m.set(x.q.w, []);
      m.get(x.q.w).push(x.q);
    }
    return [...m.entries()];
  }, [list, words.length]);

  const LIMIT = 200;
  return (
    <Modal title="选择关卡" onClose={onClose} wide>
      <div class="quest-browser">
        <div class="row gap wrap">
          <input type="search" ref={inputRef} placeholder="关键词：关卡名、章节、活动、地点（日文或中文都可以），空格分开多个词"
            value={text} onInput={(e) => setText(e.currentTarget.value)} style={{ flex: 1, minWidth: '280px' }} />
          <label>推荐等级 <select value={level} onChange={e=>setLevel(e.currentTarget.value)}><option value="">全部</option>{[...new Set(data.quests.filter(q=>q.lv).map(q=>String(q.lv)))].sort((a,b)=>a.localeCompare(b,'ja',{numeric:true})).map(v=><option value={v}>{v}</option>)}</select></label>
          <label class="small"><input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.currentTarget.checked)} /> 只看现在能打的</label>
        </div>
        <div class="chips">
          {QUEST_CATS.map(([k, label]) => (
            <button class={'chip' + (cat === k ? ' on' : '')} onClick={() => setCat(k)}>{label}</button>
          ))}
          <span class="muted small">{list.length} 个关卡</span>
        </div>
        <div class="quest-list">
          {groups ? groups.map(([w, qs]) => (
            <div class="war-group" key={w}>
              <button class="war-head" onClick={() => setExpanded((o) => ({ ...o, [w]: !o[w] }))}>
                <span>{expanded[w] ? '▾' : '▸'} {order.featured.has(w) && <small class="war-latest">最新活动</small>}{warName(data, w) || `章节 ${w}`}{warJp(data, w) && <small class="war-jp">{warJp(data, w)}</small>}</span>
                <span class="muted small">{qs.length}</span>
              </button>
              {expanded[w] && qs.map((q) => <QuestRow data={data} q={q} now={now} onPick={onPick} showWar={false} />)}
            </div>
          )) : (
            <>
              {list.slice(0, LIMIT).map((x) => <QuestRow data={data} q={x.q} now={now} onPick={onPick} showWar />)}
              {list.length > LIMIT && <div class="muted small">只显示前 {LIMIT} 个，请再加关键词缩小范围</div>}
              {list.length === 0 && <div class="muted">没有找到。试试换个关键词，或者把分类换成“全部”。</div>}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

// 只有一个阶段的关卡（例如活动的 90++），点整行就选中；有好几个阶段的，点下面对应阶段的按钮（SPEC 第 10 节 2026-12-07）
function QuestRow({ data, q, now, onPick, showWar }) {
  const st = questStatus(q, now);
  const single = q.ph.length === 1;
  const pick = () => onPick(q.id, q.ph[0][0]);
  return (
    <div class={'quest-row' + (st.open ? '' : ' closed') + (single ? ' pickable' : '')}
      {...(single && { role: 'button', tabIndex: 0, title: '点一下选这个关卡', onClick: pick,
        onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } } })}>
      <div class="qname">
        <b>{questName(q)}</b> <small>#{q.id}{q.needsItem?' · 消耗道具':''}</small>
        {q.cn && <small>{q.jp}</small>}
        {q.noSample && <small class="warn">暂无掉落样本</small>}
      </div>
      <div class="muted small">
        {[showWar && warLabel(data, q.w), spotName(data, q.s), q.ap && `${q.ap} AP`, q.lv && `Lv${q.lv}`].filter(Boolean).join(' · ')}
        {' · '}<span class={st.open ? '' : 'warn'}>{st.text}</span>
      </div>
      <div class="qphases">
        {q.ph.map(([p, b]) => (
          <button onClick={(e) => { e.stopPropagation(); onPick(q.id, p); }}>{q.ph.length > 1 ? `第 ${p} 阶段 · ` : ''}羁绊 {b}</button>
        ))}
      </div>
    </div>
  );
}
