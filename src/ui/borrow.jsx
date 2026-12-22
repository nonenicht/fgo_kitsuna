import { useState } from 'preact/hooks';
import { ceLabel, CEPickerModal, ServantPickerModal, svtName } from './common.jsx';
import { Help } from './help.jsx';
import { ceStatsText } from '../solver/ceStats.js';

// 助战预设（tiers.js 的 supportServant，用户 2026-12-06/07 选定）。统一设置的框里直接显示这些值（用户 2026-12-10）。
const PRESETS = {
  normal: { lv: '自然满级', tdLv: '五星 1、其余 5', limitCount: '4', atkFou: '1000', hpFou: '1000', skillLvs: '10/10/10',
    cardStrengthens: '0/0/0/0/0', commandCodes: '0/0/0/0/0', appendLvs: '0/0/0/0/0', ceLevels: '100', ceMlb: '1' },
  grand: { lv: '120', tdLv: '5', limitCount: '4', atkFou: '3000', hpFou: '3000', skillLvs: '10/10/10',
    cardStrengthens: '0/0/0/0/0', commandCodes: '0/0/0/0/0', appendLvs: '10/10/10/10/10', ceLevels: '100/礼装满级', ceMlb: '11', bondMode: 'auto' },
};
const NUMERIC = /^[0-9/]+$/;

// showPreset：统一设置用，框里显示预设值，改过的项标蓝；单骑设置不显示预设（空着就沿用统一设置）
function BuildEditor({ draft, grand, save, inherit, showPreset = false }) {
  const preset = PRESETS[grand ? 'grand' : 'normal'];
  const changed = key => showPreset && (draft[key] ?? '') !== '';
  const set = (key, v) => save({ ...draft, [key]: showPreset && String(v) === String(preset[key]) ? '' : v });
  const field = key => ({
    value: draft[key] ?? (showPreset && NUMERIC.test(preset[key] ?? '') ? preset[key] : ''),
    class: changed(key) ? 'changed' : undefined,
    onInput: e => set(key, e.currentTarget.value),
  });
  const choose = (key, choices) => <select class={changed(key) ? 'changed' : undefined} value={draft[key] ?? (showPreset ? preset[key] ?? '' : '')} onChange={e => set(key, e.currentTarget.value)}>
    {!showPreset && <option value="">{inherit}</option>}
    {choices.map(([v, label]) => <option value={v}>{label}</option>)}
  </select>;
  // 预设不是一个数（自然满级、五星 1 其余 5）：先选“预设”还是“自己填”
  const textual = (key, label, min, max) => showPreset && !NUMERIC.test(preset[key]) ?
    <label>{label} <select class={changed(key) ? 'changed' : undefined} value={(draft[key] ?? '') === '' ? 'p' : 'own'}
      onChange={e => save({ ...draft, [key]: e.currentTarget.value === 'p' ? '' : String(min === 1 && key === 'lv' ? 90 : 1) })}>
      <option value="p">{preset[key]}</option><option value="own">自己填</option></select>
      {(draft[key] ?? '') !== '' && <input type="number" min={min} max={max} {...field(key)} />}</label>
    : <label>{label} <input type="number" min={min} max={max} placeholder={showPreset ? '' : inherit} {...field(key)} /></label>;
  return <div class="build-editor">
    <div class="row gap wrap">
      {textual('lv', '等级', 1, 120)}
      <label>再临 <input type="number" min="0" max="4" placeholder={showPreset ? '' : inherit} {...field('limitCount')} /></label>
      {textual('tdLv', '宝具', 1, 5)}
      {[['atkFou', '攻击芙芙', 0, 3000], ['hpFou', '生命芙芙', 0, 3000]]
        .map(([key, label, min, max]) => <label>{label} <input type="number" min={min} max={max} placeholder={showPreset ? '' : inherit} {...field(key)} /></label>)}
    </div>
    <div class="row gap wrap">
      <label>技能 <input type="text" placeholder={showPreset ? '' : '如 10/10/10'} {...field('skillLvs')} /></label>
      <label>五张卡 ATK <input type="text" placeholder={showPreset ? '' : '0/20/0/0/500'} {...field('cardStrengthens')} /></label>
      <label>五张卡纹章 ID（0 表示空） <input type="text" placeholder={showPreset ? '' : '0/0/0/0/0'} {...field('commandCodes')} /></label>
      <label>附加技能 <input type="text" placeholder={showPreset ? '' : '如 0/10/0/0/0'} {...field('appendLvs')} /></label>
      {grand && <label>羁绊礼装格 {choose('bondMode', [['auto', '两种都可'], ['np50', '开局 NP 50%'], ['bond', '原效果']])}</label>}
    </div>
    <div class="row gap wrap">
      <label>礼装等级{grand ? '（普通 / 报酬）' : ''} <input type="text" placeholder={showPreset ? '' : grand ? '如 100/15' : '如 80'} {...field('ceLevels')}
        value={draft.ceLevels ?? (showPreset ? preset.ceLevels : '')} /></label>
      <label>礼装突破 {choose('ceMlb', grand ?
        [['11', '两件满破'], ['10', '仅普通位满破'], ['01', '仅报酬位满破'], ['00', '两件均未满破']] :
        [['1', '满破'], ['0', '未满破']])}</label>
    </div>
    <div class="row gap wrap">
      <button class="ghost" onClick={() => save({})}>{showPreset ? '恢复预设' : '清空本组设置'}</button>

    </div>
  </div>;
}

// fixedCEs / fixedStats：编队里锁定的助战格的礼装，和填的突破、等级
// multiWave：普通多面本（新实战计算）。新算法只读助战练度，不读助战礼装的候选名单（助战礼装由羁绊计算按“助战礼装”A / B 挑），
//   名单在这种关卡上不显示（用户 2026-12-11）；存着的名单照旧留给冠位战和单面本
export function BorrowSettings({ profile, save, data, eligible, grand, fixedCEs, fixedStats, eventId = null, multiWave = false }) {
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
    {multiWave && <p class="small muted">助战礼装由羁绊计算按“3. 目标与选项”里的“助战礼装”挑；编队里锁定的按格子里填的算。</p>}
    {!multiWave && Array.from({ length: grand ? 2 : 1 }, (_, i) => <div class="row gap wrap">
      <b>{i ? '助战报酬位' : '助战普通礼装'}</b>
      {/* 问号跟在第一行的名称后面（原来写在行外，单独掉到下一行，2026-12-11 排版） */}
      {i === 0 && <Help>每格可以选多件礼装；只选一件就固定用它。这里的名单代替通用的好友礼装清单，勾“显示全部礼装”可以加入战斗礼装。
        六格编队里已锁定的礼装也要在这一格的名单里。不指定时沿用原设置。</Help>}
      {!pools[i]?.length && <span class="muted">沿用原设置</span>}
      {(pools[i] ?? []).map(id => <button class="borrow" title="移出本格候选" onClick={() => changePool(i, pools[i].filter(x => x !== id))}>{ceLabel(data, id)} ×</button>)}
      <button onClick={() => setCE(i)}>＋ 添加礼装</button>
      {!!pools[i]?.length && <button class="ghost" onClick={() => changePool(i, [])}>恢复自动</button>}
      {fixedCEs?.[i] !== undefined && fixedCEs[i] !== 'auto' && <span>编队已锁定 {ceLabel(data, fixedCEs[i])}
        {Number.isInteger(fixedCEs[i]) && fixedStats?.[i] ? '（' + ceStatsText(fixedStats[i]) + '）' : ''}</span>}
    </div>)}
    <details class="build-options fold">
      <summary>{grand ? '冠位战' : '普通本'}助战练度<span class="fold-note">{Object.keys(profile.defaults ?? {}).some(k => profile.defaults[k] !== '') ? '已改统一设置' : '用预设'}
        {' · 单骑设置 ' + Object.keys(overrides).filter(id => eligibleIds.has(+id)).length + ' 骑'}</span></summary>
      <p class="small">统一设置：对所有候选助战生效，空着的项沿用预设。<Help>{grand ? '冠位战的预设：120 级、宝具 5、技能和 Append 全满、芙芙 3000/3000、技能盘全开、冠位统计最大。' :
        '普通本的预设：自然满级，五星宝具 1、其余宝具 5，技能 10，Append 不开，芙芙 1000/1000。'}
        助战礼装预设满破：普通位按 100 级，报酬位按礼装满级。没满破又没填等级时按 1 级。请填实际等级，程序不检查每次突破的等级上限。
        编队里锁定的助战礼装按格子里填的突破和等级算，不看这里。
        普通本和冠位战分开保存。不限角色时也生效。</Help></p>
      <BuildEditor grand={grand} showPreset draft={profile.defaults ?? {}} inherit="用预设" save={defaults => save({ ...profile, defaults })} />
      <div class="row gap wrap">
        <b>单骑设置</b>
        <button onClick={() => setPicking(true)} disabled={!eligible.length}>选择要单独设置的助战</button>
        {Object.keys(overrides).map(id => <button class={'tab' + (+id === selected ? ' on' : '')} onClick={() => setSelected(+id)}>
          {svName(id)}{!eligibleIds.has(+id) && '（本次不参与）'}
        </button>)}
      </div>
      <p class="small">单骑设置只改填过的项。<Help>设置练度不会把这骑加入或移出可借名单。技能、Append 和礼装等级各按一整组覆盖。</Help></p>
      {selected && <div class="single-build">
        <div class="row gap wrap"><b>{svName(selected)}</b>
          <button class="ghost" onClick={() => { changeOverride(selected, null); setSelected(null); }}>移除单骑设置</button>
        </div>
        <BuildEditor grand={grand} draft={overrides[selected] ?? {}} inherit="统一值" save={next => changeOverride(selected, next)} />
      </div>}
    </details>
    {picking && <ServantPickerModal title="选择要单独设置的助战" servants={eligible} freeSupport
      onPick={id => { setSelected(id); if (!overrides[id]) changeOverride(id, {}); }} onClose={() => setPicking(false)} />}
    {ce != null && <CEPickerModal title={ce ? '选择助战报酬位礼装' : '选择助战普通礼装'} data={data} eventId={eventId}
      allowAuto={false} allowNone={false} onPick={id => changePool(ce, [...new Set([...(pools[ce] ?? []), id])])} onClose={() => setCE(null)} />}
  </div>;
}

export function AppliedBuild({ build, data }) {
  if (!build) return null;
  return <details class="applied-build">
    <summary>助战实际配置 · Lv.{build.lv} · 宝具 {build.tdLv} · 技能 {build.skillLvs?.join('/')}</summary>
    <div>附加技能 {build.appendLvs?.join('/')} · 攻击芙芙 {build.atkFou} · 生命芙芙 {build.hpFou}</div>
    {[build.ce, build.equip3].map((c, i) => c && <div>{i ? '报酬位' : '普通位'} {ceLabel(data, c.id)} · {c.lv == null && i ? '满级' : 'Lv.' + (c.lv ?? 100)} · {c.limitBreak !== false ? '满破' : '未满破'}</div>)}
    <details><summary>完整引擎输入（含技能盘）</summary><pre>{JSON.stringify(build, null, 2)}</pre></details>
  </details>;
}

