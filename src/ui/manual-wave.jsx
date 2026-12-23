import {useState} from 'preact/hooks';
import {CARD_TYPES,NpIcon,SkillIcon,SvtIcon} from './icons.jsx';
import {canSelectPair,selectPair} from '../solver/naturalCards.js';

const slots=[0,1,2];
const who=(sv,i)=>sv?.cn||sv?.mc||sv?.jp||(i+1)+' 号位';
function Enemy({label,value,set}){
  return <label>{label} <select value={value} onChange={e=>set(+e.currentTarget.value)}>
    {[0,1,2,3,4,5].map(i=><option key={i} value={i}>敌 {i+1}</option>)}</select></label>;
}
function Color({value}){
  const c=CARD_TYPES[value];
  return <span class={'manual-color '+c.cls}>{c.name[0]} · {c.cn}</span>;
}
function AttackCard({value,team,auto}){
  if(value<0)return <NpIcon sv={team[-1-value]} size={34}/>;
  if(value>0)return <Color value={value}/>;
  return <span class="manual-any">{value==null?'待选色':auto?'自动选色':'任意卡'}</span>;
}
// 普通卡颜色按出牌顺序记录，不占宝具位置。换卡时保留未编辑格原来的颜色。
function expanded(w){
  let k=0;
  return w.pattern.map(p=>p<0?p:w.lockedColors?(w.lockedColors[k++]||null):0);
}
export function pickManualCard(w,slot,value){
  const cards=expanded(w);
  cards[slot]=value;
  const pattern=cards.map(c=>c<0?c:0);
  const plain=cards.filter(c=>!(c<0));
  const specified=value>0||!!(value<0&&plain.length&&w.lockedColors);
  return {pattern,lockedColors:specified?plain.map(c=>c||0):undefined,
    pinLockedColors:specified&&(value>0||w.pinLockedColors!==false),
    autoLocked:!!(plain.length&&value<0&&w.autoLocked)};
}
export function WavePicker({w,index,team,mc,set,failure,unavailable=[]}){
  const [slot,setSlot]=useState(0);
  const outfits=mc?.skills;
  const skillNo=(i,j)=>i===3?outfits?.[j]:team[i]?.si?.[j];
  const ownerName=i=>i===3?(mc?.cn||mc?.name||'御主'):who(team[i],i);
  const add=(i,j)=>set({skills:[...w.skills,i===3?{mc:j,target:0}:{svt:i,skill:j,target:i}]});
  const putCard=v=>{
    set(pickManualCard(w,slot,v));
    setSlot((slot+1)%3);
  };
  return <section class="ref-turn manual-wave" aria-label={'编辑第 '+(index+1)+' 面'}>
    {failure&&<p class="warn"><strong>{failure.title}</strong>　{failure.detail}</p>}
    <Enemy label="技能选敌" value={w.skillTarget} set={skillTarget=>set({skillTarget})}/>
    <h4>点技能，按顺序施放</h4>
    <div class="manual-palette">{[0,1,2,3].map(i=><div key={i} class="manual-kit">
      <div class="manual-owner">{i===3?<span class="mc-tag">御主</span>:<SvtIcon sv={team[i]} size={32}/>}<strong>{ownerName(i)}</strong></div>
      <div class="row gap">{slots.map(j=><button type="button" key={j} disabled={i===3?!mc:!team[i]||!!unavailable[i]?.[j]} aria-label={ownerName(i)+' 技能 '+(j+1)}
        title={unavailable[i]?.[j]||ownerName(i)+' 技能 '+(j+1)} onClick={()=>add(i,j)}>
        <SkillIcon no={skillNo(i,j)} label={'技能 '+(j+1)} size={30}/><small>{j+1}{unavailable[i]?.[j]?' 未解锁':''}</small>
      </button>)}</div>
    </div>)}</div>
    <ol class="manual-sequence">{w.skills.map((a,j)=>{
      const i=a.svt??3,k=a.skill??a.mc;
      const branch=(key,v)=>set({skills:w.skills.map((m,n)=>{
        if(n!==j)return m;
        const next={...m};
        if(v==='')delete next[key];else next[key]=+v;
        return next;
      })});
      return <li key={j}><div class="row gap wrap"><span class="manual-owner">
        {i!==3?<SvtIcon sv={team[i]} size={26}/>:<span class="mc-tag">御主</span>}
        <SkillIcon no={skillNo(i,k)} label={ownerName(i)+' 技能 '+(k+1)} size={26}/>
        {ownerName(i)} · {k+1} 技能</span>{unavailable[i]?.[k]&&<span class="warn">{unavailable[i][k]}</span>}<span>目标</span>
        {slots.map(t=><button type="button" key={t} disabled={!team[t]} aria-pressed={a.target===t}
          aria-label={'第 '+(j+1)+' 步目标 '+who(team[t],t)} title={who(team[t],t)}
          onClick={()=>set({skills:w.skills.map((m,n)=>n===j?{...m,target:t}:m)})}>
          <SvtIcon sv={team[t]} size={24}/><small>{t+1}</small></button>)}
        {i!==3&&<details class="manual-choice"><summary>技能分支{a.choice!=null?' · 选'+(a.choice+1):''}{a.tdChoice?' · '+['','蓝','红','绿'][a.tdChoice]:''}</summary>
          <label>技能按钮 <select value={a.choice??''} onChange={e=>branch('choice',e.currentTarget.value)}>
            <option value="">默认</option>{[0,1,2,3,4].map(n=><option value={n}>第 {n+1} 个</option>)}
          </select></label>
          <label>宝具选色 <select value={a.tdChoice??''} onChange={e=>branch('tdChoice',e.currentTarget.value)}>
            <option value="">默认</option><option value={1}>蓝</option><option value={2}>红</option><option value={3}>绿</option>
          </select></label><small>只在该技能提供对应选择时指定。</small>
        </details>}
        <button type="button" disabled={j===0} onClick={()=>{const skills=[...w.skills];[skills[j-1],skills[j]]=[skills[j],skills[j-1]];set({skills});}}>上移</button>
        <button type="button" onClick={()=>set({skills:w.skills.filter((_,n)=>j!==n)})}>删除</button>
      </div></li>;
    })}</ol>
    <h4>出牌顺序</h4><Enemy label="出牌选敌" value={w.target} set={target=>set({target})}/>
    <div class="row gap wrap manual-chain">{expanded(w).map((v,j)=><button type="button" key={j} aria-pressed={slot===j}
      aria-label={'编辑第 '+(j+1)+' 张'} onClick={()=>setSlot(j)}><small>第 {j+1} 张</small><AttackCard value={v} team={team} auto={w.autoLocked}/></button>)}</div>
    <div class="row gap wrap"><span>第 {slot+1} 张用</span><button type="button" onClick={()=>putCard(0)}
      title="本面所有普通卡均改为任意卡">任意普通卡</button>
      {slots.map(i=><button type="button" key={i} disabled={!team[i]} aria-label={ownerName(i)+' 宝具'} onClick={()=>putCard(-1-i)}>
        <NpIcon sv={team[i]} size={32}/>{ownerName(i)}</button>)}
    </div>
    <div class="row gap wrap manual-colors">
      <b>锁卡选色</b>
      {[2,1,3].map(v=><button type="button" key={v} onClick={()=>putCard(v)}
        aria-label={CARD_TYPES[v].cn+'卡 '+CARD_TYPES[v].name}><Color value={v}/></button>)}
      <button type="button" disabled={!w.pattern.includes(0)} aria-pressed={!!w.autoLocked}
        onClick={()=>set({autoLocked:true,lockedColors:undefined,pinLockedColors:false})}>锁卡自动选色</button>
      {w.lockedColors&&<label><input type="checkbox" checked={w.pinLockedColors!==false}
        onChange={e=>set({pinLockedColors:e.currentTarget.checked})}/>降配时固定本面卡色</label>}
    </div>
    {canSelectPair(w)&&<label><input type="checkbox" checked={selectPair(w)}
      onChange={e=>set({selectPair:e.currentTarget.checked})}/>允许看五张手牌选普通卡（宝具位置不变，每手都要能过）</label>}
    <p class="small muted">指定颜色需要强制出卡。选“任意普通卡”会取消指定颜色。{canSelectPair(w)&&'取消勾选后，任意两张、任意顺序都要能过。'}</p>
  </section>;
}
