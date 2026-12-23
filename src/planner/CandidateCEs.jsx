import {supportOf} from '../core/support.js';
import {useState} from 'preact/hooks';
import {CEName,ceEffectText} from '../ui/common.jsx';

const title = c => c.cn || c.jp || c.name || String(c.id);
const toggle = (list,id) => list.includes(id) ? list.filter(v=>v!==id) : [...list,id];
const normalise = x => String(x??'').normalize('NFKC').toLowerCase().replace(/\s+/g,'');

function Pool({data,event,p,patch,settings,account,friend=false}){
  const [query,search]=useState('');
  const [checkedOnly,filter]=useState(false);
  const key=friend?'plannerSupportCEs':'plannerOwnCEs';
  const label=friend?'助战':'己方';
  const custom=Array.isArray(p[key]);
  const fixed=supportOf(p)?.ces?.[0];
  const locked=friend&&fixed!==undefined&&fixed!=='auto';
  const eventIds=new Set(event.ces.map(c=>c.id));
  const stock=id=>account?.ces?(account.ces[id]?.count??account.ces[id]?.copies?.length??0):1;
  const bonds=data.ces.filter(c=>c.bond&&!eventIds.has(c.id)&&(friend?!c.bond.mlb?.noSupport:stock(c.id)>0));
  const follow=c=>friend?(settings.supportMode!=='list'||settings.friendCEs?.includes(c.id)):settings.ownedCE?.[c.id]!==false;
  const ids=custom?p[key]:[...bonds.filter(follow).map(c=>c.id),...(friend?[]:event.ces.map(c=>c.id))];
  const enabled=!friend||p.allowBondSupport!==false;
  const current=new Set(ids);
  const supports=p.supports??[];
  const chosen=c=>enabled&&current.has(c.id);
  const matches=c=>!query||[c.cn,c.jp,c.name,c.no,c.id].some(s=>normalise(s).includes(normalise(query)));
  const setBonds=list=>patch({[key]:[...ids.filter(id=>eventIds.has(id)&&!friend),...list],
    ...(friend?{allowBondSupport:true}:{})});
  const setOne=id=>patch({[key]:toggle(ids,id)});
  const visible=bonds.filter(c=>matches(c)&&(!checkedOnly||chosen(c)));
  const activity=event.ces.filter(c=>matches(c)&&(!checkedOnly||(friend?supports.some(x=>x.id===c.id):current.has(c.id))));
  const count=friend?supports.length:event.ces.filter(c=>current.has(c.id)).length;
  const selectEvents=all=>friend?patch({supports:all?event.ces.flatMap(c=>[false,true].map(mlb=>({id:c.id,mlb}))):[]}):
    patch({[key]:[...ids.filter(id=>!eventIds.has(id)),...(all?[...eventIds]:[])]});
  return <details class="fp-pool">
    <summary><b>{label}候选礼装</b>　<span class="muted small">{locked?'使用已锁定礼装':
      '活动 '+count+(friend?' 档':' 种')+' · 羁绊 '+bonds.filter(chosen).length+' 种 · '+(custom?'本活动自选':'默认范围')}</span></summary>
    {locked&&<p class="small">已锁定助战礼装。改回自动选择后才使用以下名单。</p>}
    <div class="small muted">{friend
      ?'不占己方库存。活动礼装与上方“可借”同步，羁绊礼装按满破借用，默认沿用配队页的助战范围。'
      :(account?.ces?'普通羁绊礼装按账号持有张数和突破状态使用。':'未载入账号，按配队设置的突破状态假设每种羁绊礼装各一张。')+
        '活动礼装按本页库存使用，之后获得的也可加入。取消勾选只限制佩戴，不改变兑换目标。'}</div>
    <div class="row gap wrap fp-filter">
      <input type="search" aria-label={'搜索'+label+'候选礼装'} placeholder="搜礼装名、编号" value={query} onInput={e=>search(e.currentTarget.value)}/>
      <label><input type="checkbox" checked={checkedOnly} onChange={e=>filter(e.currentTarget.checked)}/>只看已选</label>
      <button type="button" class="ghost" onClick={()=>patch({[key]:null,...(friend?{allowBondSupport:true}:{})})}>
        {friend?'羁绊沿用配队设置':'恢复己方默认'}</button>
    </div>
    <div class="row gap wrap"><b>活动礼装</b>
      <button type="button" onClick={()=>selectEvents(true)}>活动全选</button>
      <button type="button" onClick={()=>selectEvents(false)}>活动全不选</button>
    </div>
    <div class="fp-choices">{activity.map(c=>{
      const s=p.inventory?.[c.id];
      return <div key={c.id} class="fp-choice">{friend?<span>{c.name}</span>:
        <label><input type="checkbox" checked={current.has(c.id)} aria-label={'己方活动 '+c.name} onChange={()=>setOne(c.id)}/>{c.name}</label>}
        {friend?<div class="row gap">{[false,true].map(mlb=>{
          const selected=x=>x.id===c.id&&x.mlb===mlb;
          const text=mlb?'满破':'未满破';
          return <label key={text}><input type="checkbox" checked={supports.some(selected)} aria-label={'助战活动 '+c.name+' '+text}
            onChange={e=>patch({supports:e.currentTarget.checked?[...supports,{id:c.id,mlb}]:supports.filter(x=>!selected(x))})}/>{text}</label>;
        })}</div>:<small>现有未满破 {s?.normal??0} · 满破 {s?.mlb??0}</small>}
      </div>;
    })}</div>
    <div class="row gap wrap"><b>羁绊礼装</b>
      <button type="button" onClick={()=>setBonds(bonds.map(c=>c.id))}>羁绊全选</button>
      <button type="button" onClick={()=>setBonds([])}>羁绊全不选</button>
      {!enabled&&<span class="small muted">可借羁绊礼装已关闭，勾选后开启</span>}
    </div>
    <div class="fp-choices">{visible.map(c=>{
      const owned=account?.ces?.[c.id];
      const copies=owned?.copies;
      const full=friend||(copies?.length?copies.some(v=>v.limitCount>=4):
        owned?.limitCount!=null?owned.limitCount>=4:settings.ceMlb?.[c.id]!==false);
      return <label class="fp-choice" key={c.id}>
        <span><input type="checkbox" checked={chosen(c)} aria-label={label+'羁绊 '+title(c)}
          onChange={()=>enabled?setOne(c.id):setBonds([c.id])}/><CEName ce={c} bold/>
          {!friend&&' × '+stock(c.id)}</span>
        <small>Cost {c.cost} · {friend?'满破':full?'最高满破':'未满破'} · {ceEffectText(data,c,full)}</small>
      </label>;
    })}</div>
    {!visible.length&&!activity.length&&<div class="small muted">当前没有符合条件的礼装。</div>}
  </details>;
}

export function CandidateCEs(props){
  return <section class="card fp-candidates">
    <h2>候选礼装</h2>
    <div class="small muted">只用于本活动的自动分配。锁定格优先。名单允许留空，勾选的礼装不一定需要佩戴。</div>
    <Pool {...props}/><Pool {...props} friend/>
  </section>;
}
