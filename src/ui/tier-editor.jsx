// 从者分层的编辑（SPEC 第 10 节 2026-12-10）：放在“候选从者”页。逻辑在 src/solver/servantTiers.js。
// 逐层展开看这一层有谁；点 + 从全部从者里选人放进这一层。账号里没有的要填配置（默认满配），之后点它随时可改。
// 手动放的标“手动”，点 × 取消：账号里有的回到规则分的层，账号里没有的不在任何一层。
import { useState } from 'preact/hooks';
import { Modal, ServantPickerModal, svtName } from './common.jsx';
import { Help } from './help.jsx';
import { DEFAULT_TIER_RULES, FULL_CONFIG, TIER_NAMES, normalizeConfig, normalizeRules, placeManual, removeManual, tierLists } from '../solver/servantTiers.js';

const join = (a) => (a ?? []).join('/');
const RARITIES = [5, 4, 3, 2, 1];

/** 账号里没有的从者的配置。initial 是现有配置（没有就是满配） */
export function UnownedConfigModal({ data, id, title, initial, onSave, onClose }) {
  const sv = data.servants.find((x) => x.id === id);
  const c0 = normalizeConfig(initial ?? FULL_CONFIG);
  const [c, setC] = useState({ ...c0, skillLvs: join(c0.skillLvs), appendLvs: join(c0.appendLvs), cardStrengthens: c0.cardStrengthens[0] });
  const field = (key, label, attrs) => <label>{label} <input {...attrs} value={c[key]} onInput={(e) => setC({ ...c, [key]: e.currentTarget.value })} /></label>;
  const num = (min, max, width = '4.5em') => ({ type: 'number', min, max, style: { width } });
  const save = () => onSave(normalizeConfig({ ...c, cardStrengthens: [c.cardStrengthens] }));
  return <Modal title={title ?? '账号里没有的从者：' + svtName(sv)} onClose={onClose}>
    <p class="small">账号里没有这位从者，按这里填的配置算。默认是满配，之后随时可以改。</p>
    <div class="row gap wrap">
      {field('lv', '等级', num(1, 120))}{field('tdLv', '宝具', num(1, 5, '3.5em'))}{field('limitCount', '再临', num(0, 4, '3.5em'))}
      {field('skillLvs', '技能', { style: { width: '6em' }, placeholder: '10/10/10' })}
      {field('appendLvs', 'Append', { style: { width: '8em' }, placeholder: '10/10/10/10/10' })}
      {field('atkFou', 'ATK 芙芙', num(0, 3000))}{field('cardStrengthens', '指令卡强化', num(0, 500))}
      <label><input type="checkbox" checked={!!c.grand} onChange={(e) => setC({ ...c, grand: e.currentTarget.checked })} /> 冠位（+1000 ATK）</label>
    </div>
    <div class="row gap"><button class="primary" onClick={save}>保存</button><button onClick={onClose}>取消</button></div>
  </Modal>;
}

export function TierEditor({ data, s, update, account }) {
  const rules = normalizeRules(s.tierRules);
  const manual = s.tierManual ?? {}, configs = s.tierConfigs ?? {};
  const owned = (id) => !!account?.servants?.[id];
  const tdLvOf = (id) => account?.servants?.[id]?.tdLv;
  const lists = tierLists({ servants: data.servants, owned, tdLvOf, rules, manual });
  const byId = new Map(data.servants.map((x) => [x.id, x]));
  const [open, setOpen] = useState(0), [editRules, setEditRules] = useState(false);
  const [picking, setPicking] = useState(null), [config, setConfig] = useState(null), [pickPure, setPickPure] = useState(false);
  const save = (next) => update({ tierManual: next.manual, tierConfigs: next.configs });
  const setRules = (r) => update({ tierRules: normalizeRules(r) });
  function pick(tier, id) {
    if (owned(id)) save(placeManual({ manual, configs }, id, tier));
    else setConfig({ id, tier, initial: configs[id] });
  }
  const chip = (x, tier) => {
    const sv = byId.get(x.id);
    const label = svtName(sv) + (x.owned ? '' : '（没有）');
    return <span class="tier-chip">
      {x.owned ? label : <button class="link" title="改配置" onClick={() => setConfig({ id: x.id, tier, initial: configs[x.id] })}>{label}</button>}
      {x.manual && <><span class="muted small">手动</span>
        <button class="link" title={x.owned ? '取消手动，回到规则分的层' : '移出（不在任何一层）'} onClick={() => save(removeManual({ manual, configs }, x.id, x.owned))}>×</button></>}
    </span>;
  };
  const ruleText = (i) => i === 2 ? '其余（账号里有的）' :
    RARITIES.filter((r) => rules.tiers[i].rarities.includes(r)).map((r) => r + '星').join('、') + ' 宝具 ' + rules.tiers[i].np.join('–') + (i === 0 ? ' + 纯辅助 ' + rules.pure.length + ' 位' : '');
  return <div class="tier-editor">
    <h3>分层 <Help>账号导入时按规则自动分层，账号里没有的从者不在任何一层。点 + 把某位从者放进这一层（可以选账号里没有的，要填配置）。
      手动放的重新导入账号时保留。某类关卡指定了下面的“候选从者”，那类关卡只用候选从者，分层不起作用。</Help></h3>
    {[0, 1, 2].map((i) => <div class="tier-box">
      <div class="row gap wrap">
        <button class="link" onClick={() => setOpen(open === i ? -1 : i)}>{open === i ? '▾' : '▸'} {TIER_NAMES[i]}</button>
        <span class="muted small">{lists[i].length} 位 · {ruleText(i)}</span>
        <button title={'把从者放进' + TIER_NAMES[i]} onClick={() => setPicking(i)}>+</button>
      </div>
      {open === i && <div class="tier-chips">{lists[i].length ? lists[i].map((x) => chip(x, i)) : <span class="muted small">这一层没有从者</span>}</div>}
    </div>)}
    <div class="row gap wrap">
      <button onClick={() => setEditRules(!editRules)}>{editRules ? '收起规则' : '改规则…'}</button>
      <button onClick={() => confirm('分层规则、纯辅助名单和所有手动调整都恢复默认？账号里没有的从者会从各层移出。') &&
        update({ tierRules: normalizeRules(DEFAULT_TIER_RULES), tierManual: {}, tierConfigs: {} })}>全部恢复默认</button>
    </div>
    {editRules && <div class="tier-rules">
      {[0, 1].map((i) => <div class="row gap wrap">
        <span>{TIER_NAMES[i]}：</span>
        {RARITIES.map((r) => <label><input type="checkbox" checked={rules.tiers[i].rarities.includes(r)} onChange={(e) => {
          const t = structuredClone(rules);
          t.tiers[i].rarities = e.currentTarget.checked ? [...t.tiers[i].rarities, r] : t.tiers[i].rarities.filter((x) => x !== r);
          setRules(t);
        }} /> {r}星</label>)}
        <label>宝具 <input type="number" min="1" max="5" style={{ width: '3.5em' }} value={rules.tiers[i].np[0]} onChange={(e) => { const t = structuredClone(rules); t.tiers[i].np[0] = +e.currentTarget.value; setRules(t); }} /></label>
        <label>到 <input type="number" min="1" max="5" style={{ width: '3.5em' }} value={rules.tiers[i].np[1]} onChange={(e) => { const t = structuredClone(rules); t.tiers[i].np[1] = +e.currentTarget.value; setRules(t); }} /></label>
      </div>)}
      <p class="small muted">第三层：其余账号里有的从者。一位从者同时符合两层时算在前面那层。</p>
      <div class="row gap wrap"><span>纯辅助（不论宝具几都在第一层）：</span>
        {rules.pure.map((id) => <span class="tier-chip">{svtName(byId.get(id))}<button class="link" title="从名单去掉" onClick={() => setRules({ ...rules, pure: rules.pure.filter((x) => x !== id) })}>×</button></span>)}
        <button onClick={() => setPickPure(true)}>+</button>
      </div>
    </div>}
    {picking != null && <ServantPickerModal title={'放进' + TIER_NAMES[picking] + '（全部从者）'} servants={data.servants}
      onPick={(id) => pick(picking, id)} onClose={() => setPicking(null)} />}
    {pickPure && <ServantPickerModal title="加入纯辅助名单" servants={data.servants}
      onPick={(id) => setRules({ ...rules, pure: [...rules.pure, id] })} onClose={() => setPickPure(false)} />}
    {config && <UnownedConfigModal data={data} id={config.id} initial={config.initial}
      title={(manual[config.id] ? '改配置：' : '放进' + TIER_NAMES[config.tier] + '：') + svtName(byId.get(config.id)) + '（账号里没有）'}
      onSave={(c) => { save(placeManual({ manual, configs }, config.id, manual[config.id]?.tier ?? config.tier, c)); setConfig(null); }}
      onClose={() => setConfig(null)} />}
  </div>;
}
