import {useState} from 'preact/hooks';
import {WavePicker} from './manual-wave.jsx';
import {SvtIcon} from './icons.jsx';
import {Modal,ServantPickerModal,MysticPicker} from './common.jsx';
import {recheckOf,recheckRunning,refineRunning,startRecheck,stopRecheck,useRechecks} from './refine-store.js';

const slots=[0,1,2];
const blank=()=>({target:0,skillTarget:0,skills:[],pattern:[0,0,0]});
const name=x=>x?.cn||x?.jp||x?.name;
export function initialDraft(source,waves){
  const front=source?.battleTeam?.slice(0,3);
  const party=slots.map(i=>{
    const m=front?.[i],id=m?.svtId??source?.ids?.[i]%1e9;
    const support=m ? source.layout[i].kind==='support' : !!(source?.ids?.[i]>=1e9 || (source?.position==='front'&&source.support===id));
    const branches=source?.formChoice??source?.route?.formChoice;
    const look=m ? m.battleForm??source.layout[i].battleForm??m.limitCount : source?.opening?.[i]??branches?.[i]?.[support?'support':'own'];
    return {id:id||0,support,...(look!=null&&{battleForm:look}),...(m&&{lv:m.lv,atkFou:m.atkFou,tdLv:m.tdLv,
      skillLvs:m.skillLvs,appendLvs:m.appendLvs,ce:m.ce??null})};
  });
  const fixed=source?.verification?.fixedPlan?.fixedTurns;
  const route=source?.route;
  const steps=Array.from({length:fixed?.length??route?.turns?.length??waves??3},(_,i)=>{
    const t=fixed?.[i]??route?.turns[i];
    if(!t)return blank();
    const target=t.attack?.target??t.target??0;
    const colors=t.lockedColors??route?.waves?.[i]?.lockedColors;
    return {target,skillTarget:t.skillTarget??target,skills:t.skills.map(m=>({...m,target:m.target??m.svt??0})),
      ...(colors?.length&&{lockedColors:[...colors],pinLockedColors:!!t.pinLockedColors}),
      pattern:(t.pattern??route?.waves?.[i]?.pattern??(t.cards??t.attack?.cards??[]).map(c=>c.np?-1-c.svt:0)).concat(0,0,0).slice(0,3)};
  });
  return {code:source?.mysticCode?.id??0,party,steps};
}
function select(label,value,items,set){
  return <label>{label} <select value={value} onChange={e=>set(+e.currentTarget.value)}>
    {items.map(([id,text])=><option key={id} value={id}>{text}</option>)}</select></label>;
}
function number(label,v,min,max,put){
  return <label>{label} <input type="number" min={min} max={max} value={v??''} placeholder="沿用配置" style="width:5.5em"
    onInput={e=>put(e.currentTarget.value===''?undefined:e.currentTarget.valueAsNumber)}/></label>;
}
export function manualFeedback(st){
  if(!st)return null;
  if(st.busy)return {title:st.stopping?'正在停止核验':'正在核验所填打法'};
  if(st.error)return {title:'核验出错',detail:st.error};
  const r=st.result;
  if(!r)return null;
  if(r.stopped)return {title:'核验已停止',detail:'尚未取得通关结论。'};
  if(r.ok){
    const turns=r.entry?.verification?.fixedPlan?.fixedTurns??r.simulationTurns??[];
    const picks=turns.flatMap((t,i)=>{
      if(!t.lockedColors?.length)return [];
      let k=0;
      const names=(t.cards??t.attack?.cards??[]).map(c=>
        c.np?'宝具':' ABQ'[t.lockedColors[k++]]+(c.critical?'（暴击）':''));
      return ['第 '+(i+1)+' 面锁卡 '+names.join(' → ')];
    });
    const detail=r.entry?'发牌覆盖率 100% · '+r.entry.bond+' 羁绊，已按本轮规则排名。':r.reason||'发牌覆盖率 100%。';
    return {title:r.simulation?'模拟核验通过':'打法核验通过',detail:[detail,...picks].join('　')};
  }
  const wave=Number.isInteger(r.failedWave)&&r.failedWave>0?' · 第 '+r.failedWave+' 面':'';
  return {title:(r.incomplete?'核验未完成':'打法未通过核验')+wave,
    detail:[r.reason||'引擎未能验证这套打法。',r.incomplete?'试算达到上限，尚未取得完整结论。':''].filter(Boolean).join(' ')};
}
export function ManualEditor({data,p,source,runLocal,onClose}){
  const [draft,setDraft]=useState(()=>initialDraft(source,p.ctx.request.practical.waves));
  const [pickSlot,setPickSlot]=useState(null);
  const [wave,setWave]=useState(0);
  const [key,setKey]=useState(null);
  useRechecks();
  const st=key&&recheckOf(key),feedback=manualFeedback(st);
  const {account,request,runToken}=p.ctx;
  const own=data.servants.filter(x=>account.servants[x.id]);
  const svt=id=>name(data.servants.find(x=>x.id===id))??'未选';
  const team=draft.party.map(m=>{
    const sv=data.servants.find(x=>x.id===m.id);
    return sv&&m.support?{...sv,support:true}:sv;
  });
  const appearance=(m,i)=>{
    if(!m.id)return null;
    const settings=request.settings??{};
    const pinned=settings.battleForms?.[(m.support?'s':'o')+m.id];
    const opts=team[i]?.forms?.flatMap(g=>g.appearances??[])??[];
    return <label>开战形态 <select value={m.battleForm??''} onChange={e=>update('party',i,{battleForm:e.currentTarget.value===''?undefined:+e.currentTarget.value})}>
      <option value="">按本轮设置{pinned!=null?' · '+pinned:''}</option>
      {opts.filter(x=>x.lc!=null||settings.costumes?.includes(x.costume)).map(x=>{
        const v=x.lc??x.costume;
        return <option key={v} value={v} disabled={pinned!=null&&pinned!==v}>{x.lc!=null?'再临 '+v:'灵衣 '+v}</option>;
      })}</select></label>;
  };
  const active=Math.min(wave,draft.steps.length-1);
  const incomplete=draft.steps.findIndex(w=>w.lockedColors?.includes(0));
  const failed=st?.result?.ok===false?st.result.failedWave:null;
  const update=(part,i,x)=>changed(prev=>({...prev,[part]:prev[part].map((m,k)=>k===i?{...m,...x}:m)}));
  const busy=!!st?.busy;
  const changed=fn=>{setKey(null);setDraft(fn);};
  const changeParty=(i,v)=>changed(prev=>({...prev,party:prev.party.map((m,k)=>k===i?v:m)}));
  const start=()=>{
    const id=runToken+'#manual-'+crypto.randomUUID();setKey(id);
    void startRecheck(id,(job,receive)=>runLocal({runToken:job.runToken,version:data.generatedAt,account,
      practicalRecheck:{draft,request,quest:p.quest,sourceRunToken:runToken}},job.controller.signal,receive));
  };
  return <><Modal title="简易战斗计算器" wide onClose={onClose}><p>{p.quest.name} · 按填写顺序施技和出卡。任意卡按本轮暴击门槛和最差发牌核验。</p>
    <fieldset disabled={busy}><div class="row gap wrap">
    {draft.party.map((m,i)=><details key={i} class="fold" open={!m.id}><summary>{team[i]&&<SvtIcon sv={team[i]} size={28}/>} 前排 {i+1} · {svt(m.id)}</summary>
      <label><input type="checkbox" checked={m.support} onChange={e=>changeParty(i,{id:0,support:e.currentTarget.checked})}/>助战</label>
      <button type="button" onClick={()=>setPickSlot(i)}>{m.id?'更换从者':'选择从者'}</button>
      {appearance(m,i)}
      {!!m.id&&<button type="button" onClick={()=>changeParty(i,{id:0,support:m.support})}>清空</button>}
      <div class="row gap wrap">{[['lv','等级',1,120],['atkFou','ATK 芙芙',0,3500],['tdLv','宝具等级',1,5]].map(([k,l,a,b])=>number(l,m[k],a,b,v=>update('party',i,{[k]:v})))}</div>
      {[['skillLvs','技能',3,1],['appendLvs','追加',5,0]].map(([k,l,n,min])=><div class="row gap wrap">{Array.from({length:n},(_,j)=>number(l+(j+1),m[k]?.[j],min,10,v=>{
        const xs=[...(m[k]??Array(n).fill(min))];xs[j]=v??min;update('party',i,{[k]:xs});
      }))}</div>)}
      {select('从者礼装',m.ce===undefined?-1:m.ce?.id??0,[[-1,'跟随实际编成'],[0,'不带'],...data.ces.map(x=>[x.id,name(x)])],
        id=>update('party',i,{ce:id<0?undefined:id===0?null:{id,lv:1,limitBreak:false}}))}
      {m.ce&&<>{number('礼装等级',m.ce.lv,1,100,lv=>update('party',i,{ce:{...m.ce,lv}}))}
        <label><input type="checkbox" checked={m.ce.limitBreak} onChange={e=>update('party',i,{ce:{...m.ce,limitBreak:e.currentTarget.checked}})}/>满破</label></>}
    </details>)}</div>
    <MysticPicker data={data} value={draft.code} onChange={code=>changed({...draft,code})} empty="不带"/>
    <nav class="row gap wrap manual-wave-nav" aria-label="选择战斗面">{draft.steps.map((_,i)=>
      <button type="button" aria-current={active===i?'step':undefined} key={i} onClick={()=>setWave(i)}>
        第 {i+1} 面 {failed===i+1&&'· 核验停在这里'}</button>)}</nav>
    <WavePicker key={active} index={active} w={draft.steps[active]} team={team}
      mc={draft.code?(data.mysticCodes?.[draft.code]??{id:draft.code}):null}
      set={x=>update('steps',active,x)} failure={failed===active+1?feedback:null}/>
    <div class="row gap"><button disabled={draft.steps.length>=10} onClick={()=>{setWave(draft.steps.length);changed({...draft,steps:[...draft.steps,blank()]});}}>增加一面</button>
    <button disabled={draft.steps.length<2} onClick={()=>changed({...draft,steps:draft.steps.slice(0,-1)})}>去掉最后一面</button></div>
    </fieldset><div class="manual-submit"><button type="button" class="primary" disabled={incomplete>=0||draft.party.some(m=>!m.id)||recheckRunning()||refineRunning()} onClick={start}>核验这套打法</button>
    {incomplete>=0&&<span class="warn"> 第 {incomplete+1} 面还有普通卡待选色。请补齐或改为锁卡自动选色。</span>}
    {busy&&<button onClick={()=>stopRecheck(key)}>停止核验</button>}
    <div role="status" aria-live="polite" aria-atomic="true">
      {feedback&&<p class="banner"><strong>{feedback.title}</strong>{feedback.detail&&<><br/>{feedback.detail}</>}</p>}
      {failed>0&&failed<=draft.steps.length&&failed!==active+1&&<button type="button" onClick={()=>setWave(failed-1)}>查看第 {failed} 面</button>}
    </div></div>
  </Modal>
    {pickSlot!=null&&<ServantPickerModal freeSupport={draft.party[pickSlot].support} title={'前排 '+(pickSlot+1)+' · 选择'+(draft.party[pickSlot].support?'助战':'己方从者')}
      servants={draft.party[pickSlot].support?data.servants:own} onClose={()=>setPickSlot(null)}
      onPick={id=>{
        const m=draft.party[pickSlot];
        if(m.id===id)return;
        const a=!m.support&&account.servants[id];
        changeParty(pickSlot,{id,support:m.support,...(a?{lv:a.lv,atkFou:a.atkFou,tdLv:a.tdLv,skillLvs:a.skillLvs,appendLvs:a.appendLvs}:{})});
      }}/>}
  </>;
}
