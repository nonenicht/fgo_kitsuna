import {MysticPicker,CEChoice,ServantPickerModal} from './common.jsx';
import {BondTag} from './bond-filter.jsx';
import {useState} from 'preact/hooks';
import {CEStatsField,mergeCEStats} from './team.jsx';
import {isCE} from '../solver/ceStats.js';
import {referenceProblems} from '../solver/referenceFront.js';

const change=(xs,i,v)=>xs.map((x,k)=>i===k?v:x);
const wave=()=>({skills:[],cards:[{any:true},{any:true},{any:true}]});
const blank=i=>({kind:i===2?'support':'own',id:null,ces:['auto','auto']});
const empty=()=>({enabled:false,cells:Array.from({length:6},(_,i)=>blank(i)),waves:[wave()]});
const label=x=>x?(x.cn||x.jp||x.name)+' · '+(x.no??x.id):'';
function Pick({list,value,set,placeholder,assist}){
  const [show,setShow]=useState(false);
  const [q,query]=useState(null);
  const found=list.find(x=>x.id===value);
  const title=found?label(found):Number.isInteger(value)?value+'（请核对持有）':'';
  const choose=x=>{set(x);query(null);};
  return <><div class="ref-pick">
    <input aria-label={placeholder} value={q??title} placeholder={placeholder} onFocus={()=>query('')}
      onInput={e=>query(e.currentTarget.value)} onKeyDown={e=>{if(e.key==='Escape')query(null);}}
      onBlur={e=>{if(!e.currentTarget.parentElement.contains(e.relatedTarget))query(null);}}/>
    {q!=null&&<div class="ref-options" onMouseDown={e=>e.preventDefault()}>
      <button type="button" onClick={()=>choose(null)}>清除从者</button>
      {list.filter(x=>[x.cn,x.jp,x.id,x.no,x.mc].join(' ').toLowerCase().includes(q.trim().toLowerCase())).slice(0,60)
        .map(x=><button type="button" onClick={()=>choose(x.id)}>{label(x)}</button>)}
    </div>}
  </div>
    <button type="button" class="link" onClick={()=>{query(null);setShow(true);}}>按羁绊选人</button>
    {found&&<BondTag id={found.id} name={label(found)} assist={assist}/>}
    {show&&<ServantPickerModal title={placeholder+' · 筛选从者'} freeSupport={assist} servants={list} onClose={()=>setShow(false)} onPick={choose}/>}
  </>;
}
const sel=(title,value,options,set)=><label>{title} <select aria-label={title} value={value??''}
  onChange={e=>set(e.currentTarget.value===''?undefined:Number(e.currentTarget.value))}>
  {options.map(([k,t])=><option value={k}>{t}</option>)}</select></label>;
const three=[0,1,2],automatic=['','自动'],enemy=[automatic,...three.map(i=>[i,'敌 '+(i+1)])];
const colors=[[1,'Arts'],[2,'Buster'],[3,'Quick']];
function Card({i,c,set,party}){
  const mode=c.any?0:c.np!=null?c.np+1:4;
  return <div class="row gap wrap">
    {sel('第 '+(i+1)+' 张',mode,[[0,'程序选（含宝具）'],...party.map(([k,t])=>[k+1,t+' 宝具']),[4,'普通卡']],
      v=>set(v===0?{any:true}:v===4?{}:{np:v-1}))}
    {mode===4&&<>{sel('出卡者',c.svt,[automatic,...party],svt=>set({...c,svt}))}
      {sel('卡色',c.color,[automatic,...colors],color=>set({...c,color}))}</>}
  </div>;
}
function Turn({w,index,set,party}){
  return <section class="ref-turn"><b>第 {index+1} 面</b>
    {w.skills.map((m,i)=>{
      const owner=m.mc!=null?3:m.svt;
      const put=x=>set({...w,skills:change(w.skills,i,x)});
      const move=k=>{const a=w.skills.slice();a.splice(i,1);a.splice(k,0,m);set({...w,skills:a});};
      return <div class="ref-step"><div class="row gap wrap">
        <b>{i+1}</b>
        {sel('使用者',owner,[...party,[3,'御主']],v=>put(v===3?{mc:0}:{svt:v,skill:0}))}
        {sel('技能',m.mc??m.skill,three.map(k=>[k,k+1]),v=>put({...m,[owner===3?'mc':'skill']:v}))}
        {sel('己方目标',m.target,[automatic,...party],target=>put({...m,target}))}
        {sel('敌方目标',m.enemyTarget,enemy,enemyTarget=>put({...m,enemyTarget}))}
        <button type="button" disabled={!i} onClick={()=>move(i-1)}>上移</button>
        <button type="button" onClick={()=>set({...w,skills:w.skills.filter((_,k)=>k!==i)})}>删除</button>
      </div><details><summary>技能分支与宝具变色</summary>
        {sel('技能选项',m.choice,[automatic,...[0,1,2,3,4].map(k=>[k,'第 '+(k+1)+' 项'])],choice=>put({...m,choice}))}
        {sel('宝具颜色',m.tdChoice,[automatic,...colors],tdChoice=>put({...m,tdChoice}))}
      </details></div>;
    })}
    <button type="button" onClick={()=>set({...w,skills:[...w.skills,{svt:0,skill:0}]})}>＋ 添加技能</button>
    <p>{sel('攻击目标',w.enemyTarget,enemy,enemyTarget=>set({...w,enemyTarget}))}</p>
    {w.cards.map((c,i)=><Card i={i} c={c} party={party} set={v=>set({...w,cards:change(w.cards,i,v)})}/>)}
  </section>;
}

// ---- 普通多面本的参考打法（SPEC 第 10 节 2026-12-11，用户：“把参考打法做到最简单”） ----
// 只填前排三位（己方或助战，最多一位助战）和礼装。不验证打法，当作能过；本机服务算出这三人在前排时的最高羁绊，只找比它高的。
// 选了礼装等同编队锁定，要填突破和等级；不选由羁绊计算挑。存法和原来一样，只改 cells[0..2]，其余（后排、每面操作）原样留着。
const ownBlank=()=>({kind:'own',id:null,ces:['auto','auto']});
const emptySimple=()=>({enabled:false,cells:Array.from({length:6},ownBlank),waves:[wave()]});
// 前排一位。定义在模块顶层：突破和等级框（CEStatsField）里输入到一半的数字不会因为重新渲染丢掉
function FrontMember({i,c,data,account,mine,supports,put,eventId}){
  const sup=c.kind==='support';
  const ce=c.ces?.[0]===undefined?'auto':c.ces[0];
  const stats=c.ceStats?.[0]??null;
  // 改突破和等级：只动第 1 张，两张都空就去掉 ceStats
  const setStats=st=>{const all=[st,c.ceStats?.[1]??null];put({ceStats:all.some(Boolean)?all:undefined});};
  return <div class="ref-member"><b>前排 {i+1}</b>
    <select aria-label={'前排 '+(i+1)+' 己方或助战'} value={sup?'support':'own'} onChange={e=>put({kind:e.currentTarget.value,id:null})}>
      <option value="own">己方</option><option value="support">助战</option></select>
    <Pick list={sup?supports:mine} value={c.id} assist={sup} set={id=>put({id})} placeholder={sup?'借哪位助战':'己方从者'}/>
    <CEChoice eventId={eventId} data={data} id={ce} owned={account?.ces} title={'参考前排 '+(i+1)+' · 选择礼装'}
      onPick={v=>{const st=[null,c.ceStats?.[1]??null];put({ces:[v,c.ces?.[1]??null],ceStats:st.some(Boolean)?st:undefined});}}/>
    {isCE(ce)&&<CEStatsField key={i+'-'+ce} data={data} id={ce} value={stats}
      copies={!sup&&account?account.ces?.[ce]?.copies??[]:null} own={!sup}
      onChange={p=>setStats(mergeCEStats(stats,p))}/>}
  </div>;
}
// problem：页面查出来的问题（referenceProblems，带上关卡、编队、可借助战）；不给就在这里按能查的查
function SimpleEditor({data,account,value,onChange,disabled,supports,problem,live,eventId}){
  const r=value??emptySimple(),patch=x=>onChange({...r,...x});
  const cells=Array.from({length:6},(_,i)=>r.cells?.[i]??ownBlank());
  const mine=data.servants.filter(x=>account?.servants?.[x.id]);
  const put=i=>x=>{
    const next={...cells[i],...x};
    if(next.ceStats===undefined)delete next.ceStats;
    patch({cells:change(cells,i,next)});
  };
  const why=problem!==undefined?problem:referenceProblems(data,r,{account,supports});
  const active=live?.reference;
  const status=live ? active?'本轮参考羁绊 '+active.bond.toLocaleString('zh-CN'):live.pending?'正在计算':r.enabled?'待应用':'可在搜索中添加'
    :r.enabled?'已启用':'未启用';
  return <details class="fold ref-editor"><summary>参考打法（可选） · {status}</summary>
    <fieldset disabled={disabled||live?.pending}>
      <label><input type="checkbox" checked={!!r.enabled} onChange={e=>patch({enabled:e.currentTarget.checked})}/>{live?'填写参考前排':'启用：以这套前排的羁绊为下限，只找比它高的'}</label>
      <p class="small muted">只选三名参战从者即可，最多一名助战。未指定的礼装和后排自动补齐。只算最高羁绊，不试打。若指定礼装，请填写突破和等级。榜上只列严格超过参考分数的结果。</p>
      {r.enabled&&<>
        {[0,1,2].map(i=><FrontMember key={i} eventId={eventId} i={i} c={cells[i]} data={data} account={account} mine={mine} supports={supports} put={put(i)}/>)}
        {why&&<p class="small warn">{why}</p>}
        {live&&<button type="button" class="primary" disabled={!!why||disabled||live.pending}
          onClick={()=>live.apply(r)}>{live.pending?'正在计算最高羁绊…':'应用到本轮并剪枝'}</button>}
      </>}
    </fieldset>
    {live&&<div class="small">
      <p class="muted">按本轮开算时的配置计算。编辑后点击应用才影响本轮。已剪去的队伍不会恢复，降低或取消门槛需重新开算。</p>
      {active&&<div role="status">本轮参考羁绊 <b>{active.bond.toLocaleString('zh-CN')}</b>，只找严格超过参考分数的打法。参考前排未试打。</div>}
      {live.pending&&<div role="status">优先计算三人最高羁绊，完成前沿用原门槛。</div>}
      {live.error&&<div role="alert" class="warn">{live.error} 本轮门槛未变。</div>}
    </div>}
  </details>;
}

// simple：普通多面本（新实战计算）用简单版；冠位战、单面本（原来的搜索）照旧能填技能和出卡
export function ReferenceEditor({data,account,grand,value,onChange,disabled,original,supports,simple=false,problem,live,eventId}){
  if(simple)return <SimpleEditor {...{data,account,value,onChange,disabled,supports,problem,live,eventId}}/>;
  const r=value??empty(),patch=x=>onChange({...r,...x});
  const pos=r.cells.findIndex(c=>c.kind==='support');
  const party=three.map(i=>[i,(i+1)+' '+(data.servants.find(x=>x.id===r.cells[i].id)?.cn??'号位')]);
  const mine=data.servants.filter(x=>account?.servants?.[x.id]);
  const ces=data.ces.filter(x=>account?.ces?.[x.id]?.count>0);
  return <details class="fold ref-editor"><summary>参考打法（可选） · {r.enabled?'已启用':'未启用'}</summary>
    <fieldset disabled={disabled}>
      <label><input type="checkbox" checked={r.enabled} onChange={e=>patch({enabled:e.currentTarget.checked})}/>先验证我的方案，再继续自由搜索</label>
      <p>这里的编队和操作只供首次验证。三名前排、助战、礼装和打法都可以在后续搜索中更换。主编队原有锁位仍生效。只有通过本次覆盖率要求的方案才入榜。</p>
      {r.enabled&&<>
        <p>指定前三人和助战，后排可留给程序补齐。等级、技能、外观和助战配置沿用本次设置。非羁绊礼装请先加入实战候选。</p>
        <button type="button" onClick={()=>{
          const p=original.findIndex(c=>c?.kind==='support');
          const slot=p>=0?p:original.findIndex((c,i)=>i>=2&&!c);
          patch({cells:r.cells.map((_,i)=>({kind:i===(slot<0?2:slot)?'support':'own',id:original[i]?.id??null,
            ces:[0,1].map(k=>original[i]?.ces?.[k]===undefined?'auto':original[i].ces[k])}))});
        }}>复制主编队到参考栏</button> <small>复制后可自行解除主编队锁位。也可直接在这里填写。</small>
        <p>{sel('助战位置',pos,r.cells.map((_,i)=>[i,i+1]),p=>patch({cells:r.cells.map((c,i)=>({...c,kind:i===p?'support':'own'}))}))}</p>
        {r.cells.map((c,i)=>{
          const put=x=>patch({cells:change(r.cells,i,{...c,...x})});
          return <div class="ref-member"><b>{i+1} · {i===pos?'助战':i<3?'前排':'后排'}</b>
            <Pick list={i===pos?supports:mine} value={c.id} assist={i===pos} set={id=>put({id})} placeholder={'第 '+(i+1)+' 位从者'}/>
            {(grand&&(i===pos||account?.grands?.some(g=>g.svtId===c.id))?[0,1]:[0]).map(k=>
              <CEChoice key={k} eventId={eventId} data={i===pos?data:{...data,ces}} owned={account?.ces} id={c.ces[k]} onPick={v=>put({ces:change(c.ces,k,v)})}
                title={'参考第 '+(i+1)+' 位 · '+(k?'报酬位礼装':'普通礼装')}/>)}
          </div>;
        })}
        <MysticPicker data={data} value={r.mc} onChange={id=>patch({mc:id||undefined})} empty="请选择"/>
        {grand&&['ownNp50','supNp50'].map((k,i)=><label><input type="checkbox" checked={!!r[k]} onChange={e=>patch({[k]:e.currentTarget.checked})}/>{i?'助战':'己方'}冠位羁绊礼装转初始 NP（服从正式设置） </label>)}
        <p>每面按顺序添加技能，再指定三张卡。自动项可按手牌决定。若指定的普通卡没有发到，该手可能失败。请按实际面数填写。</p>
        {r.waves.map((w,i)=><Turn w={w} index={i} party={party} set={v=>patch({waves:change(r.waves,i,v)})}/>)}
        <button type="button" onClick={()=>patch({waves:[...r.waves,wave()]})}>＋ 添加下一面</button>
        {r.waves.length>1&&<button type="button" onClick={()=>patch({waves:r.waves.slice(0,-1)})}>移除最后一面</button>}
      </>}
    </fieldset>
  </details>;
}

