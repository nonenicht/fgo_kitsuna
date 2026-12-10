// 新实战计算的精细降配（SPEC 第 10 节 2026-12-10，界面按用户确认的草图）：
//   先定每位的追加技能（只列影响这关的），剩下的只有 ATK：等级和 ATK 芙芙用拖动条和输入框联动，
//   填或拖等级就给出最少要的芙芙，填或拖芙芙就给出最少要的等级（换算按从者数据，不用等）。
//   三位联动时，定下一位，程序按它重算还没定的几位最少要多少；最后核对整套。
//   判断都在本机服务里做（src/solver/practicalRefine.js）：技能、宝具照原打法，普通卡按最弱牌规则当场判断。
import { useEffect, useState } from 'preact/hooks';
import { Face, svtName } from './common.jsx';
import { Help } from './help.jsx';
import { localJob } from './refine-store.js';

const APPEND_NAMES = ['追加 1', '追加 2', '追加 3', '追加 4', '追加 5'];
/** 芙芙往上取到能练出来的值：1000–2000 每档 20，2000 以上每档 100 */
export function fouUp(x, min = 1000) {
  const v = Math.max(min, Math.ceil(x));
  return v <= 2000 ? Math.ceil(v / 20) * 20 : 2000 + Math.ceil((v - 2000) / 100) * 100;
}
/** 等级 L 时 ATK 芙芙最少要多少（够不着返回 null） */
export function fouFor(m, need, L) {
  const f = fouUp(need - m.atk[L - 1], m.fouMin);
  return f <= m.fouMax ? f : null;
}
/** ATK 芙芙是 F 时最少要几级（够不着返回 null） */
export function lvFor(m, need, F) {
  for (let L = m.lvMin; L <= m.lvMax; L++) if (m.atk[L - 1] + F >= need) return L;
  return null;
}

// 输入框：打字时不动，按回车或点开别处才生效（这个页面装了 preact/compat，onChange 每按一个键都会触发，
// 打“110”打到“1”就会被夹到最低等级）。拖动条照常边拖边算。定义在组件外面，状态不会丢（AGENTS.md）。
function NumBox({ value, onCommit, ...rest }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => { const v = +text; if (text !== '' && Number.isFinite(v) && v !== value) onCommit(v); else setText(String(value)); };
  return <input type="number" {...rest} value={text} onInput={(e) => setText(e.currentTarget.value)} onBlur={commit}
    onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />;
}

// 只把判断要用的几项送给本机服务
const slim = (e) => ({ layout: e.layout, battleTeam: e.battleTeam, currentTeam: e.currentTeam,
  verification: { fixedPlan: e.verification.fixedPlan, request: e.verification.request } });

export function PracticalRefine({ data, entry, quest, account, runLocal, blocked, keepFreeGB = null, extra = null }) {
  const [res, setRes] = useState(null), [sel, setSel] = useState(null), [mode, setMode] = useState('atkFirst');
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [prog, setProg] = useState(null), [verdict, setVerdict] = useState(null);
  const [ctrl, setCtrl] = useState(null);
  const sv = (id) => data.servants.find((x) => x.id === id);

  async function call(req, label) {
    const c = new AbortController();
    setCtrl(c); setBusy(label); setErr(''); setProg(null);
    let got = null;
    try {
      await localJob(() => runLocal({ runToken: crypto.randomUUID(), version: data.generatedAt, account,
        practicalRefine: { entry: slim(entry), quest, ...(keepFreeGB != null && { keepFreeGB }), ...req } }, c.signal, (msg) => {
        const r = msg.result?.practicalRefine;
        if (!r) return;
        if (r.partial) setProg(r); else got = r;
      }));
      if (!got && !c.signal.aborted) throw Error('本机服务没有返回结果');
      return got;
    } catch (e) { if (!c.signal.aborted) setErr(e.message); return null; }
    finally { setBusy(''); setCtrl(null); }
  }
  // 一个起点 → 每位的选择（出手位默认按计算基准的等级，芙芙取刚好够的）
  function from(r, key) {
    return r.model.map((m, i) => {
      if (!m.own) return null;
      const st = r.starts[key][i];
      if (r.roles[i] === 'none') return { lv: m.lvMin, fou: m.fouMin, app: [...st.app], need: st.s, locked: false };
      const lv = m.lvMax, fou = fouFor(m, st.s, lv) ?? m.fouMax;
      return { lv, fou, app: [...st.app], need: st.s, locked: false };
    });
  }
  async function start() {
    const r = await call({ mode: 'start' }, '正在找最省的练法');
    if (!r) return;
    setRes(r); setSel(from(r, mode)); setVerdict(null);
  }
  const pick = (key) => { setMode(key); if (res) { setSel(from(res, key)); setVerdict(null); } };
  const state = (s) => s.map((x) => x && { lv: x.lv, fou: x.fou, app: x.app });
  const put = (i, patch) => { setSel((s) => s.map((x, k) => (k === i ? { ...x, ...patch } : x))); setVerdict(null); };
  function setLv(i, L) {
    const m = res.model[i], x = sel[i];
    const lv = Math.min(m.lvMax, Math.max(m.lvMin, Math.round(L) || m.lvMin));
    put(i, { lv, fou: fouFor(m, x.need, lv) ?? m.fouMax });
  }
  function setFou(i, F) {
    const m = res.model[i], x = sel[i];
    const fou = Math.min(m.fouMax, fouUp(F || m.fouMin, m.fouMin));
    put(i, { fou, lv: lvFor(m, x.need, fou) ?? m.lvMax });
  }
  const others = (i) => (res.links ?? []).filter((p) => p.includes(i)).map((p) => (p[0] === i ? p[1] : p[0]));
  // 重算几位最少要的 ATK（按页面上现在的选择）
  async function renew(next, which, label) {
    if (!which.length) { setSel(next); return; }
    const r = await call({ mode: 'need', state: state(next), which }, label);
    if (!r) return;
    setSel(next.map((x, k) => {
      if (!which.includes(k) || r.needs[k] == null) return x;
      const m = res.model[k], need = r.needs[k];
      return { ...x, need, fou: fouFor(m, need, x.lv) ?? m.fouMax };
    }));
  }
  function setApp(i, j, v) {
    const next = sel.map((x, k) => (k === i ? { ...x, app: x.app.map((a, q) => (q === j ? v : a)) } : x));
    setVerdict(null);
    renew(next, [i], '正在按新的追加技能算 ATK');
  }
  function lock(i) {
    const x = sel[i];
    if (x.locked) { put(i, { locked: false }); return; }
    const next = sel.map((y, k) => (k === i ? { ...y, locked: true } : y));
    renew(next, others(i).filter((k) => !next[k]?.locked && res.roles[k] === 'attack'), '正在按定下的值重算其他人');
  }
  async function checkAll() {
    const r = await call({ mode: 'check', state: state(sel) }, '正在核对整套');
    if (r) setVerdict(r.ok);
  }

  const free = !busy && !(blocked && !blocked.startsWith('本机服务'));
  const linkNote = res?.links?.length ? res.links.map(([a, b]) => svtName(sv(res.model[a].svtId)) + ' 和 ' + svtName(sv(res.model[b].svtId))).join('、') + ' 的 ATK 互相牵连：一位少了，另一位要多。先定下一位，程序会重算另一位。'
    : '三位的 ATK 互不影响，各自拖到够就行。';
  return <details class="refine" open={!!busy || !!res}>
    <summary>精细降配：找最省的练法{busy ? ' · ' + busy : res ? ' · 已算好' : ''}</summary>
    <p class="small muted">只降 ATK（等级 + ATK 芙芙）和追加技能；普通技能 10、ATK 芙芙不低于 1000、单卡强化和 HP 芙芙不动。
      <Help>判断能不能过：技能、目标、宝具的先后照原来的打法；普通卡按最弱牌规则当场判断（只放宝具、宝具加最弱的几张、最差一手里挑最强的几张，都算能过），不重新找打法。
        等级和 ATK 芙芙在战斗里只加 ATK，所以每位只算“从者本身 ATK（等级给的 + 芙芙）最少要多少”，换算成等级和芙芙按从者数据算，礼装和冠位的 ATK 另算。</Help></p>
    <div class="row gap wrap">
      <button type="button" disabled={!free} onClick={start}>{res ? '重新计算' : '开始精细降配'}</button>
      {busy && ctrl && <button type="button" class="ghost" onClick={() => ctrl.abort()}>停止</button>}
      {busy && <span class="small muted">{busy}{prog ? ' · ' + (prog.stage ? prog.stage + ' · ' : '') + '已判断 ' + prog.checks + ' 套' : ''}</span>}
    </div>
    {!busy && blocked && !res && <p class="small muted">{blocked}</p>}
    {err && <p class="warn">{err}</p>}
    {res && sel && <div class="prf">
      <div class="row gap wrap">
        <span class="small muted">从这个起点开始</span>
        <button type="button" class={mode === 'atkFirst' ? 'on' : ''} disabled={!!busy} onClick={() => pick('atkFirst')}>先降 ATK</button>
        <button type="button" class={mode === 'appendFirst' ? 'on' : ''} disabled={!!busy} onClick={() => pick('appendFirst')}>先降追加技能</button>
        <span class="small muted">算了 {res.seconds?.toFixed(0)} 秒，判断 {res.checks} 套{res.engineMs != null ? '（引擎 ' + (res.engines ?? 1) + ' 个，启动 ' + ((res.engineStartMs ?? 0) / 1000).toFixed(0) + ' 秒）' : ''}</span>
      </div>
      <p class="small">{linkNote}</p>
      {res.model.map((m, i) => {
        if (!m.own) return <div class="prf-card"><b>{i + 1} 号 · 助战</b><div class="small muted">助战不用培养。</div></div>;
        const x = sel[i], s = sv(m.svtId);
        if (res.roles[i] === 'none') return <div class="prf-card"><div class="row gap"><Face sv={s} size={32} /><b>{svtName(s)}</b><span class="chip">不用培养</span></div>
          <div class="small muted">这关里 ATK 和追加技能都不影响结果，按账号现有。</div></div>;
        const own = m.atk[x.lv - 1] + x.fou, short = own < x.need;
        const changes = [x.lv > m.lvMin && '等级 ' + m.lvMin + '→' + x.lv, x.fou > m.fouMin && 'ATK 芙芙 ' + m.fouMin + '→' + x.fou,
          ...x.app.map((v, j) => v > m.appMin[j] && APPEND_NAMES[j] + ' ' + m.appMin[j] + '→' + v)].filter(Boolean);
        return <div class="prf-card">
          <div class="row gap wrap"><Face sv={s} size={32} /><b>{svtName(s)}</b>{x.locked && <span class="chip ok">已定下</span>}
            {others(i).length > 0 && <span class="chip info">和 {others(i).map((k) => svtName(sv(res.model[k].svtId))).join('、')} 联动</span>}</div>
          {(res.relevant[i] ?? []).length > 0 ? <div class="row gap wrap">{res.relevant[i].map((j) => <label class="small">{APPEND_NAMES[j]}
            <select disabled={x.locked || !!busy} value={x.app[j]} onChange={(e) => setApp(i, j, +e.currentTarget.value)}>
              {Array.from({ length: m.appMax[j] - m.appMin[j] + 1 }, (_, k) => m.appMin[j] + k).map((v) => <option value={v}>{v}</option>)}
            </select></label>)}
            <span class="small muted">其余追加技能不影响这关，按账号现有</span></div>
            : <div class="small muted">追加技能都不影响这关，按账号现有。</div>}
          <div class="small">从者本身 ATK（等级 + 芙芙）至少 {x.need.toLocaleString()}</div>
          <div class="prf-row"><span>等级</span><input type="range" min={m.lvMin} max={m.lvMax} step="1" value={x.lv} disabled={x.locked || !!busy}
            onInput={(e) => setLv(i, +e.currentTarget.value)} /><NumBox min={m.lvMin} max={m.lvMax} value={x.lv} disabled={x.locked || !!busy}
            onCommit={(v) => setLv(i, v)} /></div>
          <div class="prf-row"><span>ATK 芙芙</span><input type="range" min={m.fouMin} max={m.fouMax} step="20" value={x.fou} disabled={x.locked || !!busy}
            onInput={(e) => setFou(i, +e.currentTarget.value)} /><NumBox min={m.fouMin} max={m.fouMax} step="20" value={x.fou} disabled={x.locked || !!busy}
            onCommit={(v) => setFou(i, v)} /></div>
          <div class="row gap wrap">
            <span class={short ? 'small warn' : 'small muted'}>{short ? '还差 ATK ' + (x.need - own) + '：这个等级芙芙拉满也不够，或芙芙这么少等级拉满也不够' : '这样够了'}</span>
            <span class="small">{changes.length ? '要练：' + changes.join('，') : '不用培养'}</span>
            <button type="button" disabled={!!busy || (short && !x.locked)} onClick={() => lock(i)}>{x.locked ? '改一下' : '按这个定下来'}</button>
          </div>
        </div>;
      })}
      <div class="row gap wrap">
        <button type="button" disabled={!!busy || sel.some((x, i) => x && res.roles[i] === 'attack' && m_short(res.model[i], x))} onClick={checkAll}>核对整套</button>
        {verdict != null && (verdict ? <span class="chip ok">✓ 照原打法整套打一遍能过</span> : <span class="chip warn-chip">✗ 整套打不过，请把联动的几位一位一位定下来</span>)}
      </div>
    </div>}
    {extra}
  </details>;
}
const m_short = (m, x) => m.atk[x.lv - 1] + x.fou < x.need;
