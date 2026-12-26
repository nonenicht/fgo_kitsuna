// 从者分层的编辑（SPEC 第 10 节 2026-12-10）：放在“候选从者”页。逻辑在 src/solver/servantTiers.js。
// 逐层展开查看，批量勾选后可直接采用培养默认值，或单独调整。
// 手动放的标“手动”，点 × 取消：账号里有的回到规则分的层，账号里没有的不在任何一层。
import { useState } from 'preact/hooks';
import { BondTag, BondFilter, useBondFilter } from './bond-filter.jsx';
import { Modal, ServantPickerModal, svtName } from './common.jsx';
import { Help } from './help.jsx';
import { bonusCandidates } from '../solver/practicalSettings.js';
import { BuildInputs, CandidateBatch, candidateConfig, candidateEdits } from './roster-batch.jsx';
import { DEFAULT_TIER_RULES, FULL_CONFIG, TIER_NAMES, normalizeConfig, normalizeRules, removeManual, tierLists } from '../solver/servantTiers.js';

const RARITIES = [5, 4, 3, 2, 1];

// 配置以实际显示的值初始化，取消时不落盘。
export function UnownedConfigModal({ data, id, title, initial, onSave, onClose, onReset, owned=false }) {
  const sv = data.servants.find((x) => x.id === id);
  const [c, setC] = useState(()=>normalizeConfig(initial ?? FULL_CONFIG));
  return <Modal title={title ?? '配置 · '+svtName(sv)} onClose={onClose}>
    <BondTag id={id} name={svtName(sv)}/>
    <p class="small">{owned?'实际计算不会低于账号现有练度。':'未持有的从者只用于模拟，不会写入账号。'}单独保存后可随时恢复跟随。</p>
    <BuildInputs value={c} onChange={setC} showExtra/>
    <div class="row gap wrap"><button class="primary" onClick={()=>onSave(normalizeConfig(c))}>保存</button>
      {onReset&&<button onClick={onReset}>恢复跟随培养设置</button>}<button onClick={onClose}>取消</button></div>
  </Modal>;
}

export function TierEditor({ data, s, update, account, quest }) {
  const bond=useBondFilter();
  const bonus=bonusCandidates(data,quest,s);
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
  const saveConfig=(id,v)=>{update(candidateEdits(s,{[id]:v},owned));setConfig(null)};
  const chip = (x, tier) => {
    const sv = byId.get(x.id);
    const label = svtName(sv) + (x.owned ? '' : '（没有）');
    return <span class="tier-chip">
      <button class="link" title="逐人调整" onClick={() => setConfig({ id:x.id, tier })}>{label}</button>
      <BondTag id={x.id} name={svtName(sv)}/>
      {x.manual && <><span class="muted small">手动</span>
        <button class="link" title={x.owned ? '取消手动，回到规则分的层' : '移出（不在任何一层）'} onClick={() => save(removeManual({ manual, configs }, x.id, x.owned))}>×</button></>}
    </span>;
  };
  const ruleText = (i) => i === 2 ? '其余（账号里有的）' :
    RARITIES.filter((r) => rules.tiers[i].rarities.includes(r)).map((r) => r + '星').join('、') + ' 宝具 ' + rules.tiers[i].np.join('–') + (i === 0 ? ' + 纯辅助 ' + rules.pure.length + ' 位' : '');
  return <div class="tier-editor">
    <h3>分层 <Help>账号导入时按规则自动分层，账号里没有的从者不在任何一层。点“批量加入”可以勾选多位。账号里没有的会先列出来，能直接确认默认值、调整练度或移除。
      手动放的重新导入账号时保留。每关单独指定的名单不随分层变化。</Help></h3>
    <p class="small muted">当前关卡 · {quest?.cn??quest?.jp??'尚未选择'}　点击从者可调整练度。加入某层会改变全局分层，只想改本关请到配队计算页。</p>
    <BondFilter state={bond}/>
    {bond.active&&<p class="small muted">这里仅筛选已分层的从者。通过「批量加入」可筛选并勾选新成员。</p>}
    {[0, 1, 2].map((i) => <div class="tier-box">
      <div class="row gap wrap">
        <button class="link" onClick={() => setOpen(open === i ? -1 : i)}>{open === i ? '▾' : '▸'} {TIER_NAMES[i]}</button>
        <span class="muted small">{bond.active&&lists[i].filter(x=>bond.includes(x.id)).length+'/'}{lists[i].length} 位 · {ruleText(i)}</span>
        <button title={'把从者放进' + TIER_NAMES[i]} onClick={() => setPicking({tier:i})}>+ 批量加入</button>
        <button disabled={!bonus.some(id=>!lists[i].some(x=>x.id===id))} onClick={()=>setPicking({tier:i,event:true})}>加入活动羁绊加成从者</button>
      </div>
      {open === i && <div class="tier-chips">{lists[i].some(x=>bond.includes(x.id)) ? lists[i].filter(x=>bond.includes(x.id)).map((x) => chip(x, i)) : <span class="muted small">这一层没有符合条件的从者</span>}</div>}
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
    {picking && <CandidateBatch title={'放进'+TIER_NAMES[picking.tier]+'（全部从者）'} {...{data,s,account,quest}}
      initial={picking.event?bonus:[]} review={!!picking.event} existing={lists[picking.tier].map(x=>x.id)}
      onClose={()=>setPicking(null)} onApply={(ids,patch)=>{
        const next={...manual};
        for(const id of ids)next[id]={tier:picking.tier};
        update({...patch,tierManual:next});setOpen(picking.tier);
      }}/>}
    {pickPure && <ServantPickerModal title="加入纯辅助名单" servants={data.servants}
      onPick={(id) => setRules({ ...rules, pure: [...rules.pure, id] })} onClose={() => setPickPure(false)} />}
    {config && <UnownedConfigModal data={data} id={config.id} owned={owned(config.id)}
      initial={candidateConfig(data,s,account,config.id)}
      title={'逐人调整 · '+svtName(byId.get(config.id))}
      onSave={c=>saveConfig(config.id,c)} onReset={()=>saveConfig(config.id,null)}
      onClose={() => setConfig(null)} />}
  </div>;
}
