import { useState } from 'preact/hooks';
import { ceLabel, CEPickerModal, ServantPickerModal, svtName } from './common.jsx';

function BuildEditor({ draft, grand, save, inherit }) {
  const field = key => ({ value: draft[key] ?? '', onInput: e => save({ ...draft, [key]: e.currentTarget.value }) });
  const choose = (key, choices) => <select {...field(key)}>
    <option value="">{inherit}</option>
    {choices.map(([v, label]) => <option value={v}>{label}</option>)}
  </select>;
  return <div class="build-editor">
    <div class="row gap wrap">
      {[['lv', '等级', 1, 120], ['limitCount', '再临', 0, 4], ['tdLv', '宝具', 1, 5], ['atkFou', '攻击芙芙', 0, 2000], ['hpFou', '生命芙芙', 0, 2000]]
        .map(([key, label, min, max]) => <label>{label} <input type="number" min={min} max={max} placeholder={inherit} {...field(key)} /></label>)}
    </div>
    <div class="row gap wrap">
      <label>技能 <input type="text" placeholder="如 10/10/10" {...field('skillLvs')} /></label>
      <label>五张卡 ATK <input type="text" placeholder="0/20/0/0/500" {...field('cardStrengthens')} /></label>
      <label>五张卡纹章 ID（0 表示空） <input type="text" placeholder="0/0/0/0/0" {...field('commandCodes')} /></label>
      <label>附加技能 <input type="text" placeholder="如 0/10/0/0/0" {...field('appendLvs')} /></label>
      {grand && <label>羁绊礼装格 {choose('bondMode', [['auto', '两种都可'], ['np50', '开局 NP 50%'], ['bond', '原效果']])}</label>}
    </div>
    <div class="row gap wrap">
      <label>礼装等级{grand ? '（普通 / 报酬）' : ''} <input type="text" placeholder={grand ? '如 100/15' : '如 80'} {...field('ceLevels')} /></label>
      <label>礼装突破 {choose('ceMlb', grand ?
        [['11', '两件满破'], ['10', '仅普通位满破'], ['01', '仅报酬位满破'], ['00', '两件均未满破']] :
        [['1', '满破'], ['0', '未满破']])}</label>
    </div>
    <div class="row gap wrap">
      <button class="ghost" onClick={() => save({})}>清空本组设置</button>
    </div>
  </div>;
}

export function BorrowSettings({ profile, save, data, eligible, grand, fixedCEs }) {
  const [ce, setCE] = useState(null);
  const [picking, setPicking] = useState(false);
  const [selected, setSelected] = useState(null);
  const pools = profile.ces ?? [];
  const overrides = profile.overrides ?? {};
  const eligibleIds = new Set(eligible.map(s => s.id));
  const svName = id => svtName(data.servants.find(s => s.id === +id)) || String(id);
  function changePool(i, ids) {
    const ces = pools.slice();
    ces[i] = ids;
    save({ ...profile, ces });
  }
  function changeOverride(id, next) {
    const updated = { ...overrides };
    if (next) updated[id] = next;
    else delete updated[id];
    save({ ...profile, overrides: updated });
  }
  return <div class="borrow-settings">
    {Array.from({ length: grand ? 2 : 1 }, (_, i) => <div class="row gap wrap">
      <b>{i ? '助战报酬位' : '助战普通礼装'}</b>
      {!pools[i]?.length && <span class="muted">沿用原设置</span>}
      {(pools[i] ?? []).map(id => <button class="borrow" title="移出本格候选" onClick={() => changePool(i, pools[i].filter(x => x !== id))}>{ceLabel(data, id)} ×</button>)}
      <button onClick={() => setCE(i)}>＋ 添加礼装</button>
      {!!pools[i]?.length && <button class="ghost" onClick={() => changePool(i, [])}>恢复自动</button>}
      {fixedCEs?.[i] !== undefined && fixedCEs[i] !== 'auto' && <span>编队已锁定 {ceLabel(data, fixedCEs[i])}</span>}
    </div>)}
    <p class="small muted">每格可以选多件礼装，选一件即限定该格。这里的名单替代通用好友礼装清单，可勾选“显示全部礼装”加入战斗礼装。六格编队已锁定的礼装也必须在本格名单内。未指定时沿用原设置。</p>
    <details class="build-options">
      <summary>{grand ? '冠位战' : '普通本'}助战练度 · {Object.keys(profile.defaults ?? {}).some(k => profile.defaults[k] !== '') ? '已编辑统一设置' : '使用预设'}
        {' · 单骑设置 ' + Object.keys(overrides).filter(id => eligibleIds.has(+id)).length + ' 骑'}</summary>
      <p>统一设置适用于全部候选，包括不限角色时。空白字段沿用预设。普通本和冠位战分别保存。</p>
      <p class="small muted">{grand ? '预设为 120 级、宝具 5、技能和附加技能全满、双芙芙 2000、技能盘全开、冠位统计最大。' :
        '预设为自然满级、五星宝具 1、其余宝具 5、技能 10、附加技能未开、双芙芙 1000。'}助战礼装预设满破，普通位按 100 级、报酬位按礼装满级计算。未满破且未填等级时按 1 级。请填实际等级，程序不检查每次突破的等级上限。</p>
      <BuildEditor grand={grand} draft={profile.defaults ?? {}} inherit="用预设" save={defaults => save({ ...profile, defaults })} />
      <div class="row gap wrap">
        <b>单骑设置</b>
        <button onClick={() => setPicking(true)} disabled={!eligible.length}>选择要单独设置的助战</button>
        {Object.keys(overrides).map(id => <button class={'tab' + (+id === selected ? ' on' : '')} onClick={() => setSelected(+id)}>
          {svName(id)}{!eligibleIds.has(+id) && '（本次不参与）'}
        </button>)}
      </div>
      <p class="small muted">单骑只覆盖填过的字段。设置练度不会把角色加入或移出可借名单。技能、附加技能和礼装等级各按一整组覆盖。</p>
      {selected && <div class="single-build">
        <div class="row gap wrap"><b>{svName(selected)}</b>
          <button class="ghost" onClick={() => { changeOverride(selected, null); setSelected(null); }}>移除单骑设置</button>
        </div>
        <BuildEditor grand={grand} draft={overrides[selected] ?? {}} inherit="统一值" save={next => changeOverride(selected, next)} />
      </div>}
    </details>
    {picking && <ServantPickerModal title="选择要单独设置的助战" servants={eligible}
      onPick={id => { setSelected(id); if (!overrides[id]) changeOverride(id, {}); }} onClose={() => setPicking(false)} />}
    {ce != null && <CEPickerModal title={ce ? '选择助战报酬位礼装' : '选择助战普通礼装'} data={data}
      allowAuto={false} allowNone={false} onPick={id => changePool(ce, [...new Set([...(pools[ce] ?? []), id])])} onClose={() => setCE(null)} />}
  </div>;
}

export function AppliedBuild({ build, data }) {
  if (!build) return null;
  return <details class="applied-build">
    <summary>本方案助战 · Lv.{build.lv} · 宝具 {build.tdLv} · 技能 {build.skillLvs?.join('/')} · 查看实际配置</summary>
    <div>附加技能 {build.appendLvs?.join('/')} · 攻击芙芙 {build.atkFou} · 生命芙芙 {build.hpFou}</div>
    {[build.ce, build.equip3].map((c, i) => c && <div>{i ? '报酬位' : '普通位'} {ceLabel(data, c.id)} · {c.lv == null && i ? '满级' : 'Lv.' + (c.lv ?? 100)} · {c.limitBreak !== false ? '满破' : '未满破'}</div>)}
    <details><summary>完整引擎输入（含技能盘）</summary><pre>{JSON.stringify(build, null, 2)}</pre></details>
  </details>;
}

