import {coverageLabel} from './hand-strategy.js';
import {pickText} from '../solver/naturalCards.js';
import {fieldTeam,SkillActions,CardIcon,NpIcon,SvtIcon} from './icons.jsx';
const color={1:'蓝',2:'红',3:'绿'};
export function RuleCards({cards,team}){
 return <span class="cards">{cards.map((c,i)=><span key={i} class="act">
 {c.np!=null?<NpIcon sv={team[c.np]} type={c.color}/>:c.svt!=null&&c.color?<CardIcon sv={team[c.svt]} type={c.color} crit={c.critical}/>:<span class="chip">{c.svt!=null&&<SvtIcon sv={team[c.svt]}/>}{c.choice?'按下方选牌':c.color?color[c.color]+'卡':'任意卡'}{c.critical&&'（暴击）'}</span>}
 {c.lockedSlot!=null&&<small title="从者五张指令卡中的编号，按卡色和刻印识别">固定卡 {c.lockedSlot+1}</small>}
 </span>)}</span>;
}
export function SimplePlan({verification:v,data,entry,preview=false}){
 const p=v.strategy.program,team=fieldTeam(data,entry);
 const who=i=>(i+1)+' 号'+(team[i]?.cn||team[i]?.jp||'');
 const face=c=>c.np!=null?who(c.np)+'宝具':(c.svt!=null?who(c.svt):'')+(color[c.color]||'')+(c.color||c.svt!=null?'卡':'任意卡');
 const lane=i=>i?'乙':'甲';
 const both=w=>!!p[w+':1'];
 function line(k,w){
   const skills=[];
   while(p[k]?.skill){skills.push(p[k].skill);k+='s'}
   const a=p[k];
   return <div>{a?.skillTarget!=null&&<p>开技能前选敌 {a.skillTarget+1} 号，出牌前按下方切换。</p>}{skills.length>0&&<div><SkillActions numbered list={skills} team={team} mc={entry.mysticCode} data={data}/></div>}
   {a?.test?<div><b>如果手中{a.test.map(t=>(t.eq?'恰有':'至少有')+t.n+' 张'+face(t)).join('且')}</b>{line(k+'y',w)}<b>否则</b>{line(k+'n',w)}</div>:
    a?.cards?<p>选敌 {a.enemy+1} 号 · <RuleCards cards={a.cards.map((c,i)=>c.np==null&&(a.choices||a.pickRule?.pairs||i===a.pickRule?.at)?{...c,choice:true}:c)} team={team}/>
      {a.pickRule&&<span class="choices">看牌选择 · {pickText(a.pickRule,who)}</span>}
      {a.choices&&<span class="choices">普通卡按下列任一组从左到右选，宝具保持图中位置。{a.choices.map((r,j)=><span key={j}><RuleCards cards={r} team={team}/> </span>)}</span>}
      {a.swap?'（第 '+[0,1,2].filter(i=>a.swap&(1<<i)).map(i=>i+1).join('、')+' 张可互换）':''}
      {both(w+1)?' · 下一面走'+lane(a.lane):''}</p>:<p>此情况未覆盖</p>}</div>;
 }
 const roots=Object.keys(p).filter(k=>/^\d+:[01]$/.test(k)).sort();
 return <section>{v.kind==='practical'&&v.coverageModel!=='cards-v2'&&<p class="warn">旧版未验证全部发牌，请重新计算。</p>}<h4>{preview||v.kind==="practical"&&v.coverageModel!=="cards-v2"?"候选打法 · 尚未确认":"简明打法 · 模型内覆盖 "+coverageLabel(v)}</h4>
 {(v.zeroCardIncome||v.strategy?.zeroCardIncome)&&<p>自然牌清面已检查任意三张。后续按普通卡额外回收和掉星为零合并，只重放代表状态。额外资源改变后续效果时，实际覆盖可能不同。</p>}
 <p>{preview?"图中任意卡是待验证的要求。":"按显示顺序操作。标为任意卡的位置可自由选。"}强制出卡后使用新手牌。{Number(v.coveragePercent)<100?'本策略允许部分发牌失败。':''}</p>
 {roots.map(k=>{const [w,i]=k.split(':').map(Number);return <div key={k} class="playbook-rule"><b>第 {w} 面 {both(w)?lane(i):''}</b>{line(k,w)}</div>})}</section>
}
