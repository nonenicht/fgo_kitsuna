import {identityOrder,signature} from '../solver/cePlacement.js';
const name=(list,id)=>{const x=list?.find(v=>v.id===id);return x?.cn??x?.jp??(id?'#'+id:'空位')};
function title(data,{ce,atk}){
  return ce?name(data.ces,ce.id)+(ce.lv?' Lv.'+ce.lv:'')+(atk!=null?' · ATK '+atk:''):'不带礼装';
}
export function PlacementEditor({data,slots,change,onChange,busy=false,label='概念礼装换位'}){
  if(!slots?.length)return null;
  const key=signature(slots);
  const order=change?.key===key?change.order:identityOrder();
  const swap=(i,j)=>{
    const next=order.slice(),k=order.indexOf(j);
    [next[i],next[k]]=[next[k],next[i]];
    onChange(next.some((v,i)=>v!==i)?{key,order:next}:null);
  };
  return <details class="fold" open={!!change||undefined}>
    <summary>{label}{change?' · 已调整，待核验':''}</summary>
    <p class="small muted">选择另一格的礼装会自动对调，空格也可交换。助战、锁定位置和个人羁绊效果保持原位。</p>
    {slots.map((x,i)=><label class="row gap wrap small" key={i} style={{marginBottom:'6px'}}>
      <span style={{minWidth:'12em'}}>{i<3?'前':'后'}排 {i+1} · {x.kind==='support'?'助战 ':''}{name(data.servants,x.id)}</span>
      {x.free?<select aria-label={label+' '+(i+1)+' 号位'} style={{maxWidth:'100%'}} disabled={busy} value={order[i]} onChange={e=>swap(i,+e.currentTarget.value)}>
        {slots.map((s,j)=>s.free&&<option key={j} value={j}>{title(data,s)}（原 {j+1} 号位）</option>)}
      </select>:<span>{title(data,x)} · 固定</span>}
    </label>)}
    {change&&<button type="button" disabled={busy} onClick={()=>onChange(null)}>恢复原分配</button>}
  </details>;
}
export function PlacementSummary({data,slots}){
  return <div class="small">{slots.map((x,i)=><div key={i}>{i+1} · {x.kind==='support'?'助战 ':''}{name(data.servants,x.id)} → {title(data,x)}</div>)}</div>;
}
