import {pointEvent,tierLabel,updateQuestPoints} from '../solver/pointBuffs.js';

export function PointBuffSettings({questId,saved,onChange,disabled}){
  const event=pointEvent(questId),values=saved?.[questId]??{};
  const selected=Object.keys(values).length;
  if(!event&&!selected)return null;
  return <section class="card">
    <b>活动点数加成</b>
    {event&&<>
      <p class="small">{event.name} · 每组按本关进度选一档。留空表示该组无加成。即使门槛为零点也需手动选择。效果还要满足活动、礼装和战斗条件。</p>
      {event.groups.map(g=><div key={g.id}><label>{g.name}
        <select disabled={disabled} value={values[g.id]??''} style={{maxWidth:'100%'}}
          onChange={e=>onChange(updateQuestPoints(saved,questId,g.id,e.currentTarget.value===''?null:Number(e.currentTarget.value)))}>
          <option value="">无加成</option>
          {g.tiers.map(t=><option key={t.id} value={t.id}>{tierLabel(t)}</option>)}
        </select>
      </label></div>)}
    </>}
    {!!selected&&<button type="button" disabled={disabled} onClick={()=>{
      const next={...saved};delete next[questId];onChange(next);
    }}>清空本关点数加成</button>}
  </section>;
}
