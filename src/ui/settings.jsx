import { useState } from 'preact/hooks';
import { ServantList, ServantPickerModal, Face, svtName, CEName, ceEffectText, className } from './common.jsx';
import { isOwnedSvt, isOwnedCE, questCategory, svtAllowed, classTraitOf } from '../core/input.js';
import { grandKeys, grandLabel } from './team.jsx';
import { exportSettings, importSettings } from '../store.js';

// ---------------------------------------------------------------- 持有从者、绊15、形态

export function ServantSettings({ data, s, update }) {
  const setMap = (key, id, v) => update((o) => { const m = { ...o[key] }; if (v === undefined) delete m[id]; else m[id] = v; return { [key]: m }; });
  const allIds = data.servants.map((x) => x.id);
  return (
    <div>
      <p class="muted small">登录后按账号持有。访客的旧默认是全持有。绊15：标记“已到上限”的从者自己不再获得羁绊，但给全队 +25%；“仍可获得”的正常获得羁绊，同时给全队 +25%。</p>
      <div class="row gap wrap">
        <button onClick={() => update({ ownedSvt: {} })}>全部设为拥有</button>
        <button onClick={() => update({ ownedSvt: Object.fromEntries(allIds.map((id) => [id, false])) })}>全部设为没有</button>
        <label><input type="checkbox" checked={s.allowB15} onChange={(e) => update({ allowB15: e.currentTarget.checked })} /> 允许程序往队里加绊15从者</label>
      </div>
      <ServantList servants={data.servants}
        isSelected={(id) => isOwnedSvt(s, id)}
        onToggle={(id) => setMap('ownedSvt', id, isOwnedSvt(s, id) ? false : undefined)}
        extra={(sv) => (
          <span class="row gap">
            <select value={s.bond15[sv.id] ?? 0} onChange={(e) => setMap('bond15', sv.id, +e.currentTarget.value || undefined)} title="绊15">
              <option value="0">未绊15</option>
              <option value="1">绊15·已到上限</option>
              <option value="2">绊15·仍可获得</option>
            </select>
            {sv.forms.length > 1 && (
              <select value={s.forms[sv.id] ?? ''} onChange={(e) => setMap('forms', sv.id, e.currentTarget.value === '' ? undefined : +e.currentTarget.value)} title="形态">
                <option value="">形态：自动</option>
                {sv.forms.map((f, k) => <option value={k}>{f.label}</option>)}
              </select>
            )}
          </span>
        )} />
    </div>
  );
}

// ---------------------------------------------------------------- 礼装：持有、满破、好友可借

export function CESettings({ data, s, update }) {
  const bondCEs = data.ces.filter((c) => c.bond);
  const setMap = (key, id, v) => update((o) => { const m = { ...o[key] }; if (v === undefined) delete m[id]; else m[id] = v; return { [key]: m }; });
  const friend = new Set(s.friendCEs);
  return (
    <div>
      <p class="muted small">程序从数据里自动识别羁绊礼装（排除活动限定效果）。登录后按账号持有。此页切换代表礼装的满破状态，取消满破会清除该种所有满破标记。不同副本请到账号页逐张编辑。</p>
      <div class="row gap wrap">
        <label>助战礼装来源
          <select value={s.supportMode} onChange={(e) => update({ supportMode: e.currentTarget.value })}>
            <option value="all">选项 A：所有羁绊礼装（假设好友都有、都满破）</option>
            <option value="list">选项 B：只用下面勾选的“好友能借到”的礼装</option>
          </select>
        </label>
        {s.supportMode === 'list' && <button onClick={() => update({ friendCEs: bondCEs.map((c) => c.id) })}>好友可借：全选</button>}
        {s.supportMode === 'list' && <button onClick={() => update({ friendCEs: [] })}>好友可借：全不选</button>}
      </div>
      <table class="ce-table">
        <thead><tr><th>持有</th><th>满破</th>{s.supportMode === 'list' && <th>好友可借</th>}<th>No.</th><th>礼装</th><th>Cost</th><th>效果（按当前满破状态）</th></tr></thead>
        <tbody>
          {bondCEs.map((c) => {
            const mlb = s.ceMlb[c.id] !== false;
            return (
              <tr>
                <td><input type="checkbox" checked={isOwnedCE(s, c.id)} onChange={() => setMap('ownedCE', c.id, isOwnedCE(s, c.id) ? false : undefined)} aria-label="持有" /></td>
                <td><input type="checkbox" checked={mlb} onChange={() => setMap('ceMlb', c.id, mlb ? false : undefined)} aria-label="满破" /></td>
                {s.supportMode === 'list' && <td><input type="checkbox" checked={friend.has(c.id)} onChange={() => update({ friendCEs: friend.has(c.id) ? s.friendCEs.filter((x) => x !== c.id) : [...s.friendCEs, c.id] })} aria-label="好友可借" /></td>}
                <td>{c.no}</td>
                <td><CEName ce={c} bold /><div class="muted small">{c.jp}</div></td>
                <td>{c.cost}</td>
                <td class="small">{ceEffectText(data, c, mlb)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- 冠位从者

export function GrandSettings({ data, s, update }) {
  const [pick, setPick] = useState(null); // { k: 职阶, slot: 'grands' | 'grands2' }
  const keys = grandKeys(data);
  const svOf = (id) => data.servants.find((x) => x.id === id);
  const clear = (slot, key) => update((o) => { const g = { ...o[slot] }; delete g[key]; return { [slot]: g }; });
  const slotView = (k, slot, label) => {
    const sv = svOf(s[slot]?.[k.key]);
    return (
      <span class="row gap">
        {label && <span class="muted small">{label}</span>}
        {sv ? <span class="row gap"><Face sv={sv} size={32} />{svtName(sv)}</span> : <span class="muted">未设置</span>}
        <button onClick={() => setPick({ k, slot })}>{sv ? '更换' : '选择'}</button>
        {sv && <button class="ghost" onClick={() => clear(slot, k.key)}>清除</button>}
      </span>
    );
  };
  // EX 的两骑不能同职阶：选一骑时排除另一骑的职阶
  const other = pick && svOf(s[pick.slot === 'grands' ? 'grands2' : 'grands']?.[pick.k.key]);
  const otherCls = other && pick.k.ex ? classTraitOf(other, pick.k.allow) : null;
  return (
    <div>
      <p class="muted small">为每个职阶指定你的冠位从者，设置后一直沿用，随时可以改。EX Ⅰ、EX Ⅱ 各可以设两骑（不能同职阶）：你自己的这两骑可以同时编入队伍，但只有一骑有报酬提升位，计算前在关卡下面选这次用哪骑。冠位助战的两张礼装不受影响，和你自己的冠位从者同时生效。</p>
      <div class="grand-list">
        {keys.map((k) => (
          <div class={'grand-row' + (k.ex ? ' ex' : '')}>
            <span class="grand-name">{k.label}</span>
            {k.ex ? (
              <div class="grand-slots">{slotView(k, 'grands', '第 1 骑')}{slotView(k, 'grands2', '第 2 骑')}</div>
            ) : slotView(k, 'grands')}
          </div>
        ))}
      </div>
      {pick && (
        <ServantPickerModal title={`${pick.k.label} 的冠位从者${pick.k.ex ? (pick.slot === 'grands' ? '（第 1 骑）' : '（第 2 骑）') : ''}`}
          servants={data.servants.filter((sv) => isOwnedSvt(s, sv.id) && (!pick.k.allow || pick.k.allow.some((t) => sv.traits.includes(t)))
            && sv.id !== other?.id && (otherCls == null || classTraitOf(sv, pick.k.allow) !== otherCls))}
          onPick={(id) => update((o) => ({ [pick.slot]: { ...o[pick.slot], [pick.k.key]: id } }))}
          onClose={() => setPick(null)} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 候选从者（按关卡分类分别保存）

export function CandidateSettings({ data, s, update, quest }) {
  const cats = [{ key: 'ordeal', label: '白纸化地球' }, ...grandKeys(data).map((k) => ({ key: `grand:${k.key}`, label: `冠位研鑽戦 · ${k.label}`, allow: k.allow })), { key: 'general', label: '其他关卡' }];
  const [cat, setCat] = useState(questCategory(quest) ?? 'ordeal');
  const c = cats.find((x) => x.key === cat);
  const list = s.candidates[cat];
  const set = list ? new Set(list) : null;
  const servants = data.servants.filter((sv) => isOwnedSvt(s, sv.id) && (!c.allow || c.allow.some((t) => sv.traits.includes(t))));
  const setList = (l) => update((o) => { const m = { ...o.candidates }; if (l === null) delete m[cat]; else m[cat] = l; return { candidates: m }; });
  return (
    <div>
      <p class="muted small">每种关卡可以单独指定参与计算的候选从者；不指定就等于全部（已拥有的）从者。</p>
      <div class="row gap wrap">
        <label>关卡分类
          <select value={cat} onChange={(e) => setCat(e.currentTarget.value)}>
            {cats.map((x) => <option value={x.key}>{x.label}{s.candidates[x.key] ? `（已指定 ${s.candidates[x.key].length} 骑）` : ''}</option>)}
          </select>
        </label>
        {set ? <button onClick={() => setList(null)}>取消指定（使用全部从者）</button> : <button onClick={() => setList([])}>开始指定候选从者</button>}
        {set && <button onClick={() => setList(servants.map((x) => x.id))}>全选</button>}
        {set && <span class="muted">已选 {set.size} 骑</span>}
      </div>
      {set && <ServantList servants={servants} isSelected={(id) => set.has(id)} onToggle={(id) => setList(set.has(id) ? list.filter((x) => x !== id) : [...list, id])} />}
    </div>
  );
}

// ---------------------------------------------------------------- 备份

export function BackupSettings({ s, update }) {
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  return (
    <div>
      <p class="muted small">设置保存在本机（浏览器或客户端的本地存储）。可以复制下面的文本备份，或粘贴后导入。</p>
      <div class="row gap">
        <button onClick={() => { setText(exportSettings(s)); setMsg('已生成，复制下面的文本即可'); }}>导出设置</button>
        <button onClick={() => { try { update(importSettings(text)); setMsg('已导入'); } catch (e) { setMsg('导入失败：' + e.message); } }}>导入设置</button>
        <span class="muted">{msg}</span>
      </div>
      <textarea rows={8} value={text} onInput={(e) => setText(e.currentTarget.value)} />
    </div>
  );
}
