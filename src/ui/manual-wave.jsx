import {useState} from 'preact/hooks';
import {NpIcon,SkillIcon,SvtIcon} from './icons.jsx';

const slots=[0,1,2];
const who=(sv,i)=>sv?.cn||sv?.jp||(i+1)+' 号位';
function Enemy({label,value,set}){
  return <label>{label} <select value={value} onChange={e=>set(+e.currentTarget.value)}>
    {[0,1,2,3,4,5].map(i=><option key={i} value={i}>敌 {i+1}</option>)}</select></label>;
}
function AttackCard({value,team}){
  return value<0?<NpIcon sv={team[-1-value]} size={34}/>:<span class="manual-any">任意卡</span>;
}
export function WavePicker({w,index,team,mc,set,failure}){
  const [slot,setSlot]=useState(0);
  const outfits=mc?.skills;
  const skillNo=(i,j)=>i===3?outfits?.[j]:team[i]?.si?.[j];
  const ownerName=i=>i===3?(mc?.cn||mc?.name||'御主'):who(team[i],i);
  const add=(i,j)=>set({skills:[...w.skills,i===3?{mc:j,target:0}:{svt:i,skill:j,target:i}]});
  const putCard=v=>{
    set({pattern:w.pattern.map((p,j)=>j===slot?v:p)});
    setSlot((slot+1)%3);
  };
  return <section class="ref-turn manual-wave" aria-label={'编辑第 '+(index+1)+' 面'}>
    {failure&&<p class="warn"><strong>{failure.title}</strong>　{failure.detail}</p>}
    <Enemy label="技能选敌" value={w.skillTarget} set={skillTarget=>set({skillTarget})}/>
    <h4>点技能，按顺序施放</h4>
    <div class="manual-palette">{[0,1,2,3].map(i=><div key={i} class="manual-kit">
      <div class="manual-owner">{i===3?<span class="mc-tag">御主</span>:<SvtIcon sv={team[i]} size={32}/>}<strong>{ownerName(i)}</strong></div>
      <div class="row gap">{slots.map(j=><button type="button" key={j} disabled={i===3?!mc:!team[i]} aria-label={ownerName(i)+' 技能 '+(j+1)}
        title={ownerName(i)+' 技能 '+(j+1)} onClick={()=>add(i,j)}>
        <SkillIcon no={skillNo(i,j)} label={'技能 '+(j+1)} size={30}/><small>{j+1}</small>
      </button>)}</div>
    </div>)}</div>
    <ol class="manual-sequence">{w.skills.map((a,j)=>{
      const i=a.svt??3,k=a.skill??a.mc;
      return <li key={j}><div class="row gap wrap"><span class="manual-owner">
        {i!==3?<SvtIcon sv={team[i]} size={26}/>:<span class="mc-tag">御主</span>}
        <SkillIcon no={skillNo(i,k)} label={ownerName(i)+' 技能 '+(k+1)} size={26}/>
        {ownerName(i)} · {k+1} 技能</span><span>目标</span>
        {slots.map(t=><button type="button" key={t} disabled={!team[t]} aria-pressed={a.target===t}
          aria-label={'第 '+(j+1)+' 步目标 '+who(team[t],t)} title={who(team[t],t)}
          onClick={()=>set({skills:w.skills.map((m,n)=>n===j?{...m,target:t}:m)})}>
          <SvtIcon sv={team[t]} size={24}/><small>{t+1}</small></button>)}
        <button type="button" disabled={j===0} onClick={()=>{const skills=[...w.skills];[skills[j-1],skills[j]]=[skills[j],skills[j-1]];set({skills});}}>上移</button>
        <button type="button" onClick={()=>set({skills:w.skills.filter((_,n)=>j!==n)})}>删除</button>
      </div></li>;
    })}</ol>
    <h4>出牌顺序</h4><Enemy label="出牌选敌" value={w.target} set={target=>set({target})}/>
    <div class="row gap wrap manual-chain">{slots.map(j=><button type="button" key={j} aria-pressed={slot===j}
      aria-label={'编辑第 '+(j+1)+' 张'} onClick={()=>setSlot(j)}><small>第 {j+1} 张</small><AttackCard value={w.pattern[j]} team={team}/></button>)}</div>
    <div class="row gap wrap"><span>第 {slot+1} 张用</span><button type="button" onClick={()=>putCard(0)}>任意普通卡</button>
      {slots.map(i=><button type="button" key={i} disabled={!team[i]} aria-label={ownerName(i)+' 宝具'} onClick={()=>putCard(-1-i)}>
        <NpIcon sv={team[i]} size={32}/>{ownerName(i)}</button>)}
    </div>
  </section>;
}
