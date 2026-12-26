import {Roster} from './roster.jsx';
import {bondValue} from '../account/bondRanks.js';
import {Modal} from './common.jsx';
import { useState } from 'preact/hooks';
import { ServantList, ServantPickerModal, Face, svtName, CEName, ceEffectText, className, formOption } from './common.jsx';
import { isOwnedSvt, isOwnedCE, questCategory, svtAllowed, classTraitOf } from '../core/input.js';
import { grandKeys, grandLabel } from './team.jsx';
import { exportSettings, importSettings } from '../store.js';
import { Help } from './help.jsx';
import { TierEditor } from './tier-editor.jsx';

// ---------------------------------------------------------------- 持有从者、绊15、形态

export function ServantSettings({ data, s, update, session, account, all }) {
  const [editing,setEditing]=useState(null);
  const setMap = (key, id, v) => update((o) => { const m = { ...o[key] }; if (v === undefined) delete m[id]; else m[id] = v; return { [key]: m }; });
  const allIds = data.servants.map((x) => x.id);
  const markBond = (id,status) => {
    if(session)return setMap('bond15',id,status||undefined);
    update(o=>{
      const guestBond={...o.guestBond},bond15={...o.bond15};
      if(status){
        guestBond[id]=bondValue(15,status===1?15:16);
        bond15[id]=status;
      }else{
        delete guestBond[id];
        delete bond15[id];
      }
      return {guestBond,bond15};
    });
  };
  return (
    <div>
      <p class="small">点击从者名字旁的羁绊等级可修改等级和上限，修改自动保存。<Help>没登录（访客）时，旧的默认是全部持有。
        绊15：“已到上限”的从者自己不再获得羁绊，但给全队 +25%；“仍可获得”的照常获得羁绊，也给全队 +25%。</Help></p>
      <div class="row gap wrap">
        <button onClick={() => update({ ownedSvt: {} })}>全部设为拥有</button>
        <button onClick={() => update({ ownedSvt: Object.fromEntries(allIds.map((id) => [id, false])) })}>全部设为没有</button>
        <label><input type="checkbox" checked={s.allowB15} onChange={(e) => update({ allowB15: e.currentTarget.checked })} /> 允许程序往队里加绊15从者</label>
      </div>
      {editing!=null&&session&&<Modal wide title="编辑当前练度" onClose={()=>setEditing(null)}>
        <Roster data={data} session={session} account={account} all={all} servantId={editing}/>
      </Modal>}
      <ServantList servants={data.servants} selectedForms={s.forms}
        isSelected={(id) => isOwnedSvt(s, id)}
        onToggle={(id) => setMap('ownedSvt', id, isOwnedSvt(s, id) ? false : undefined)}
        extra={(sv) => (
          <span class="row gap">
            {session&&account?.servants?.[sv.id]&&<button type="button" onClick={()=>setEditing(sv.id)}>编辑当前练度</button>}
            <select value={s.bond15[sv.id] ?? 0} onChange={(e) => markBond(sv.id, +e.currentTarget.value)} title="绊15">
              <option value="0">未绊15</option>
              <option value="1">绊15·已到上限</option>
              <option value="2">绊15·仍可获得</option>
            </select>
            {sv.forms.length > 1 && (
              <select value={s.forms[sv.id] ?? ''} onChange={(e) => setMap('forms', sv.id, e.currentTarget.value === '' ? undefined : +e.currentTarget.value)} title="形态">
                <option value="">形态：自动</option>
                {sv.forms.map((f, k) => <option value={k}>{formOption(sv, k)}</option>)}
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
      <p class="small">羁绊礼装由程序从数据里自动识别，登录后按账号的持有算。<Help>不收活动限定的效果。这一页切换的是这种礼装的满破状态；取消满破会清掉这种礼装所有的满破标记。不同副本请到账号页逐张改。编队里锁定的礼装按格子里填的突破算，不看这一页。</Help></p>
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
      <p class="small">给每个职阶指定你的冠位从者，设好后一直沿用。<Help>EX Ⅰ、EX Ⅱ 各可以设两骑（不能同职阶）。这两骑可以同时编进队伍，但只有一骑有报酬提升位，计算前在关卡下面选这次用哪骑。
        冠位助战的两张礼装不受影响，和你自己的冠位从者同时生效。</Help></p>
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
          selectedForms={s.forms} servants={data.servants.filter((sv) => isOwnedSvt(s, sv.id) && (!pick.k.allow || pick.k.allow.some((t) => sv.traits.includes(t)))
            && sv.id !== other?.id && (otherCls == null || classTraitOf(sv, pick.k.allow) !== otherCls))}
          onPick={(id) => update((o) => ({ [pick.slot]: { ...o[pick.slot], [pick.k.key]: id } }))}
          onClose={() => setPick(null)} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 候选从者（按关卡分类分别保存）

// “候选从者”页只留分层（用户 2026-12-10 选“去掉分类名单”）。每个关卡用哪些从者，在配队计算页“参与的从者”里按关卡设。
export function CandidateSettings({ data, s, update, account, quest }) {
  return (
    <div>
      <TierEditor data={data} s={s} update={update} account={account} quest={quest} />
      <p class="small">每个关卡用哪些从者，在“配队计算”页的“参与的从者 · 候选从者”里设：按分层勾选几层，或自己指定名单。</p>
    </div>
  );
}

// ---------------------------------------------------------------- 备份

export function BackupSettings({ s, update }) {
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  return (
    <div>
      <p class="small">设置存在本机。可以导出成文本备份，或粘贴文本导入。<Help>存在浏览器或桌面版的本地存储里。</Help></p>
      <div class="row gap">
        <button onClick={() => { setText(exportSettings(s)); setMsg('已生成，复制下面的文本即可'); }}>导出设置</button>
        <button onClick={() => { try { update(importSettings(text)); setMsg('已导入'); } catch (e) { setMsg('导入失败：' + e.message); } }}>导入设置</button>
        <span class="muted">{msg}</span>
      </div>
      <textarea rows={8} value={text} onInput={(e) => setText(e.currentTarget.value)} />
    </div>
  );
}
