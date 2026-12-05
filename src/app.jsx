import { useEffect, useRef, useState } from 'preact/hooks';
import { useSettings } from './store.js';
import { buildInput } from './core/input.js';
import { checkAppUpdate, checkDataUpdate, IS_TAURI, openExternal } from './data.js';
import { QuestPicker, TeamGrid } from './ui/team.jsx';
import { ServantSettings, CESettings, GrandSettings, CandidateSettings, BackupSettings } from './ui/settings.jsx';
import { Results } from './ui/results.jsx';
import { ServantPickerModal, Face, svtName } from './ui/common.jsx';
import { isOwnedSvt, svtAllowed } from './core/input.js';

const TABS = [
  ['calc', '配队计算'],
  ['svt', '从者 · 绊15'],
  ['ce', '礼装'],
  ['grand', '冠位从者'],
  ['cand', '候选从者'],
  ['backup', '备份'],
];

export function App({ initialData }) {
  const [data, setData] = useState(initialData);
  const [s, update] = useSettings();
  const [tab, setTab] = useState('calc');
  const [notice, setNotice] = useState(null);
  const [appUpdate, setAppUpdate] = useState(null);

  // Tauri 客户端：启动时检查新数据和新版本
  useEffect(() => {
    if (!IS_TAURI) return;
    checkDataUpdate(initialData).then((d) => { if (d) { setData(d); setNotice(`数据已自动更新（${d.generatedAt.slice(0, 10)}）`); } })
      .catch((e) => setNotice(`检查数据更新失败：${e.message}（继续使用本地数据）`));
    checkAppUpdate().then(setAppUpdate).catch(() => {});
  }, []);

  const quest = data.quests.find((q) => q.id === s.questId) ?? null;

  return (
    <div class="app">
      <header>
        <h1>FGO 羁绊配队计算器 <small>日服</small></h1>
        <nav>{TABS.map(([k, label]) => <button class={'tab' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{label}</button>)}</nav>
        <span class="muted small">数据 {data.generatedAt.slice(0, 10)} · v{__APP_VERSION__}</span>
      </header>
      {appUpdate && (
        <div class="banner">程序有新版本 v{appUpdate.version}。<button class="link" onClick={() => openExternal(appUpdate.url)}>前往下载</button></div>
      )}
      {notice && <div class="banner info" onClick={() => setNotice(null)}>{notice}</div>}
      <main>
        {tab === 'calc' && <CalcPage data={data} s={s} update={update} quest={quest} goTab={setTab} />}
        {tab === 'svt' && <ServantSettings data={data} s={s} update={update} />}
        {tab === 'ce' && <CESettings data={data} s={s} update={update} />}
        {tab === 'grand' && <GrandSettings data={data} s={s} update={update} />}
        {tab === 'cand' && <CandidateSettings data={data} s={s} update={update} quest={quest} />}
        {tab === 'backup' && <BackupSettings s={s} update={update} />}
      </main>
      <footer class="muted small">
        数据来源：Atlas Academy（游戏数据）、Chaldea / Mooncell（中文名）。羁绊公式与部分规则尚待实测，见 README。
      </footer>
    </div>
  );
}

function CalcPage({ data, s, update, quest, goTab }) {
  const [run, setRun] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [pickTarget, setPickTarget] = useState(false);
  const workerRef = useRef(null);
  const grandQuest = quest?.kind === 'grand';
  const grandSv = grandQuest ? data.servants.find((x) => x.id === s.grands[quest.grand.key]) : null;
  const target = data.servants.find((x) => x.id === s.targetId);

  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    const h = setInterval(() => setElapsed((Date.now() - t0) / 1000), 200);
    return () => clearInterval(h);
  }, [busy]);

  const calc = () => {
    setErr('');
    const b = buildInput(data, s);
    if (b.error) { setErr(b.error); return; }
    workerRef.current?.terminate();
    const w = new Worker(new URL('./core/worker.js', import.meta.url), { type: 'module' });
    workerRef.current = w;
    setBusy(true); setElapsed(0);
    w.onmessage = (ev) => {
      setBusy(false);
      w.terminate();
      if (!ev.data.ok) { setErr('计算出错：' + ev.data.error); return; }
      setRun({ inp: b.inp, res: ev.data.res, teapot: s.teapot, quest: b.quest });
    };
    w.onerror = (e) => { setBusy(false); setErr('计算出错：' + e.message); };
    w.postMessage({ id: 1, inp: b.inp });
  };
  const stop = () => { workerRef.current?.terminate(); setBusy(false); };

  return (
    <div class="calc">
      <section class="card">
        <h2>1. 关卡</h2>
        <QuestPicker data={data} value={s.questId} onChange={(id) => update({ questId: id })} />
        {grandQuest && (
          <div class="small">
            己方冠位从者：{grandSv ? <b>{svtName(grandSv)}</b> : <span class="warn">未设置</span>}
            <button class="link" onClick={() => goTab('grand')}>{grandSv ? '更改' : '去设置'}</button>
            <label class="ml"><input type="checkbox" checked={s.grandSupport2} onChange={(e) => update({ grandSupport2: e.currentTarget.checked })} /> 助战是冠位从者（两张礼装）</label>
          </div>
        )}
      </section>

      <section class="card">
        <h2>2. 编队（前排 3 格 + 后排 3 格）</h2>
        <TeamGrid data={data} s={s} update={update} quest={quest} />
      </section>

      <section class="card">
        <h2>3. 目标与选项</h2>
        <div class="row gap wrap">
          <label><input type="radio" name="mode" checked={s.mode === 'team'} onChange={() => update({ mode: 'team' })} /> 全队模式（羁绊总和最大）</label>
          <label><input type="radio" name="mode" checked={s.mode === 'target'} onChange={() => update({ mode: 'target' })} /> 特定从者模式</label>
          {s.mode === 'target' && (
            <span class="row gap">
              {target ? <><Face sv={target} size={28} /><b>{svtName(target)}</b></> : <span class="warn">未选择</span>}
              <button onClick={() => setPickTarget(true)}>选择目标从者</button>
            </span>
          )}
        </div>
        <div class="row gap wrap">
          <label>Cost 上限 <input type="number" min="0" max="200" value={s.costLimit} onInput={(e) => update({ costLimit: Math.max(0, +e.currentTarget.value || 0) })} style={{ width: '5em' }} /></label>
          <label>显示前 <input type="number" min="1" max="20" value={s.topN} onInput={(e) => update({ topN: Math.min(20, Math.max(1, +e.currentTarget.value || 1)) })} style={{ width: '4em' }} /> 套方案</label>
          <label><input type="checkbox" checked={s.teapot} onChange={(e) => update({ teapot: e.currentTarget.checked })} /> 茶壶（羁绊 ×2，只影响显示）</label>
          <label><input type="checkbox" checked={s.allowB15} onChange={(e) => update({ allowB15: e.currentTarget.checked })} /> 允许程序加入绊15从者</label>
          <label>助战礼装
            <select value={s.supportMode} onChange={(e) => update({ supportMode: e.currentTarget.value })}>
              <option value="all">A：所有羁绊礼装</option>
              <option value="list">B：只用好友能借到的（在“礼装”页勾选）</option>
            </select>
          </label>
        </div>
        <div class="row gap">
          {busy ? <button onClick={stop}>停止（{elapsed.toFixed(1)} 秒）</button> : <button class="primary" onClick={calc}>计算</button>}
          {busy && <span class="muted">计算中…</span>}
          {err && <span class="warn">{err}</span>}
        </div>
      </section>

      <section>
        <Results data={data} run={run} />
      </section>

      {pickTarget && (
        <ServantPickerModal title="选择目标从者"
          servants={data.servants.filter((sv) => isOwnedSvt(s, sv.id) && (!quest || svtAllowed(quest, sv)) && s.bond15[sv.id] !== 1)}
          onPick={(id) => update({ targetId: id })} onClose={() => setPickTarget(false)} />
      )}
    </div>
  );
}
