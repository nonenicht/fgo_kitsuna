// 账号页：导入抓到的账号数据（tools/capture 抓取工具保存的文件，或游戏登录响应的原始正文），预览后保存并应用到设置。
import { useEffect, useState } from 'preact/hooks';
import { applyAccount, bond15Of, buildAccount, readLoginFile } from '../account/toplogin.js';
import { deleteAccount, loadAccount, saveAccount } from '../account/store.js';
import { Face, svtName } from './common.jsx';
import { grandKeys } from './team.jsx';

const PARTS = [
  ['own', '持有的从者和礼装'],
  ['mlb', '礼装满破'],
  ['bond15', '绊15 状态'],
  ['grands', '冠位从者'],
];

const fmtTime = (t) => (t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '不明');

function Summary({ data, acc }) {
  const svById = new Map(data.servants.map((x) => [x.id, x]));
  const svts = Object.values(acc.servants);
  const stored = svts.filter((x) => x.inStorage).length;
  const ces = Object.entries(acc.ces);
  const bondCes = ces.filter(([id]) => data.ces.find((c) => c.id === +id)?.bond);
  const mlb = ces.filter(([, c]) => c.limitCount >= 4).length;
  const b15 = Object.entries(acc.bond).filter(([id, b]) => acc.servants[id] && bond15Of(b));
  const keys = grandKeys(data);
  const labelOf = (key) => keys.find((k) => k.key === key)?.label ?? key;
  return (
    <div class="account-summary">
      <div>
        账号：<b>{acc.user?.name ?? '（没有名字）'}</b>
        {acc.region && acc.region !== 'JP' && <span class="warn">　{acc.region} 服</span>}
        <span class="muted small">　抓取时间 {fmtTime(acc.capturedAt)}</span>
      </div>
      <ul class="small">
        <li>从者 {svts.length} 骑（其中保管室 {stored} 骑）；绊15 {b15.length} 骑（已到上限 {b15.filter(([, b]) => bond15Of(b) === 1).length}）</li>
        <li>礼装 {ces.length} 种（满破 {mlb} 种），其中羁绊礼装 {bondCes.length} 种</li>
        <li>魔术礼装 {Object.keys(acc.mysticCodes).length} 件；技能盘 {Object.keys(acc.classBoards).length} 个</li>
        <li>
          冠位从者 {acc.grands.length} 骑
          {acc.grands.length > 0 && (
            <span class="row gap wrap">
              {acc.grands.map((g) => {
                const sv = svById.get(g.svtId);
                return (
                  <span class="row gap" title={g.bondCeNp50 ? '羁绊礼装格：开局 NP 50%' : '羁绊礼装格：原效果'}>
                    {sv && <Face sv={sv} size={24} />}
                    {labelOf(g.key)}{g.slot ? '（第 2 骑）' : ''}：{sv ? svtName(sv) : g.svtId}
                  </span>
                );
              })}
            </span>
          )}
        </li>
        <li class="muted">
          冠位统计值（羁绊合计、等级合计等）：{acc.classStatsEstimated ? '这份数据里没有，按账号估算（重新抓取一次就能拿到游戏里的值）' : '用游戏里的值'}
        </li>
      </ul>
      {acc.warnings.length > 0 && (
        <ul class="small warn">
          {acc.warnings.map((w) => <li>{w}</li>)}
        </ul>
      )}
    </div>
  );
}

export function AccountSettings({ data, s, update }) {
  const [saved, setSaved] = useState(undefined); // undefined：还在读
  const [preview, setPreview] = useState(null);
  const [parts, setParts] = useState({ own: true, mlb: true, bond15: true, grands: true });
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadAccount().then((a) => setSaved(a ?? null));
  }, []);

  const onFile = async (e) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    setMsg('');
    try {
      const raw = readLoginFile(await file.text());
      setPreview(buildAccount(raw, data));
    } catch (err) {
      setPreview(null);
      setMsg(`读不了这个文件：${err.message}`);
    }
  };

  const confirm = async (apply) => {
    setBusy(true);
    try {
      await saveAccount(preview);
      setSaved(preview);
      if (apply && Object.values(parts).some(Boolean)) {
        const { settings, changes } = applyAccount(s, preview, data, parts);
        update(() => settings);
        setMsg(`已保存账号，并更新了设置：${changes.join('；')}`);
      } else {
        setMsg('已保存账号（没有改动设置）');
      }
      setPreview(null);
    } catch (err) {
      setMsg(`保存失败：${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm('删除本机保存的账号数据？（设置里的持有、绊15、冠位等不会改动）')) return;
    await deleteAccount();
    setSaved(null);
    setMsg('已删除账号数据');
  };

  return (
    <div>
      <p class="muted small">
        导入你的日服账号：从者、练度、礼装、魔术礼装、技能盘、冠位从者。数据用 Kitsuna 自带的抓取工具（tools\capture，说明见 tools\capture\README.md）
        在模拟器里登录游戏时取得；也可以直接导入其他抓包工具保存的“登录响应正文”。账号数据只保存在本机，不会上传。
      </p>

      {saved === undefined ? null : saved ? (
        <div class="card">
          <div class="row gap wrap">
            <b>本机保存的账号</b>
            <span class="muted small">导入于 {fmtTime(saved.importedAt)}</span>
            <button class="ghost" onClick={remove}>删除</button>
          </div>
          <Summary data={data} acc={saved} />
        </div>
      ) : (
        <p>还没有导入账号。</p>
      )}

      <div class="row gap wrap">
        <label class="button">
          选择账号数据文件…
          <input type="file" accept=".json,.txt,application/json,text/plain" style="display:none" onChange={onFile} />
        </label>
        <span class="muted">{msg}</span>
      </div>

      {preview && (
        <div class="card">
          <b>导入预览</b>
          <Summary data={data} acc={preview} />
          <div class="row gap wrap">
            <span>同时更新这些设置：</span>
            {PARTS.map(([k, label]) => (
              <label>
                <input type="checkbox" checked={parts[k]} onChange={(e) => setParts({ ...parts, [k]: e.currentTarget.checked })} /> {label}
              </label>
            ))}
          </div>
          <p class="muted small">更新设置会用账号里的情况替换你之前手动设的持有、满破、绊15、冠位（只替换勾选的部分）。想先备份设置，可以到“备份”页导出。</p>
          <div class="row gap">
            <button disabled={busy} onClick={() => confirm(true)}>保存账号并更新设置</button>
            <button disabled={busy} onClick={() => confirm(false)}>只保存账号</button>
            <button class="ghost" disabled={busy} onClick={() => setPreview(null)}>取消</button>
          </div>
        </div>
      )}
    </div>
  );
}
