import {useState,useEffect} from 'preact/hooks';
import {BondTag} from './bond-filter.jsx';
import {prepareCheck} from './prepare-check.js';
import {moveEquipment,signature} from '../solver/cePlacement.js';
import {previewNps,targetDraft} from './manual-scene.js';
import {WavePicker} from './manual-wave.jsx';
import {pickText} from '../solver/naturalCards.js';
import {SvtIcon} from './icons.jsx';
import {Modal,ServantPickerModal,MysticPicker,CEChoice,CEName,questEvent} from './common.jsx';
import {manualSkillRules} from '../solver/manualBuild.js';
import {benchBuild} from '../solver/practicalSettings.js';
import {supportServant} from '../solver/tiers.js';
import {parseBuild} from './support-options.js';
import {decideManual,recheckOf,recheckRunning,refineRunning,startRecheck,stopRecheck,useRechecks} from './refine-store.js';

const slots=[0,1,2];
const blank=()=>({target:0,skillTarget:0,skills:[],pattern:[0,0,0]});
const name=x=>x?.cn||x?.mc||x?.jp||x?.name;

// 只带可编辑的字段，职阶技能盘、纹章等仍由本机按账号和助战设置读取。
export function manualValues(b){
  return {lv:b.lv,limitCount:b.limitCount??4,tdLv:b.tdLv,atkFou:b.atkFou,
    skillLvs:b.skillLvs?.map(v=>v||1),appendLvs:b.appendLvs,cardStrengthens:b.cardStrengthens};
}
function defaults(s,sv,account,support){
  if(!sv)return {};
  if(!support)return benchBuild({s,id:sv.id,sv,have:account.servants?.[sv.id]});
  const profile=s.borrowProfiles?.ordinary??{};
  try{return {...supportServant(sv),...parseBuild(profile.defaults??{},false),...parseBuild(profile.overrides?.[sv.id]??{},false)}}
  catch{return supportServant(sv)}
}
let rulesRequest;
function loadRules(version){
  if(rulesRequest?.version===version&&rulesRequest)return rulesRequest.promise;
  const promise=fetch('/__kitsuna/manual-skills',{method:'POST',credentials:'omit',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({version})}).then(r=>{
      if(!r.ok)throw Error('读取技能资料失败');
      return r.json();
    }).catch(()=>{rulesRequest=null;return null});
  rulesRequest={version,promise};
  return promise;
}
export function initialDraft(source,waves){
  const front=source?.battleTeam?.slice(0,3);
  // 备选的打法按基准前排写，实装可能换了站位。先按实际顺序重排，再映射技能与宝具。
  const placement=!front&&source?.placement?.length===6?source.placement:null;
  const change=source?.placementChange;
  const arranged=placement&&change?.key===signature(placement)?moveEquipment(placement,change.order):placement;
  const order=arranged?.slice(0,3).map(p=>source.ids?.findIndex(x=>x%1e9===p.id));
  const mapped=order?.every(i=>i>=0&&i<3)&&new Set(order).size===3;
  const slot=i=>mapped&&slots.includes(i)?order.indexOf(i):i;
  const party=slots.map(pos=>{
    const i=mapped?order[pos]:pos;
    const equipped=mapped?arranged[pos]:null;
    const m=front?.[i],id=m?.svtId??source?.ids?.[i]%1e9;
    const support=equipped ? equipped.kind==='support' : m ? source.layout[i].kind==='support' : !!(source?.ids?.[i]>=1e9 || (source?.position==='front'&&source.support===id));
    const branches=source?.formChoice??source?.route?.formChoice;
    const look=m ? m.battleForm??source.layout[i].battleForm??m.limitCount : source?.opening?.[i]??branches?.[i]?.[support?'support':'own'];
    return {id:id||0,support,...(equipped&&{ce:equipped.ce??null}),...(look!=null&&{battleForm:look}),...(m&&{...manualValues(m),ce:m.ce??null})};
  });
  const fixed=source?.verification?.fixedPlan?.fixedTurns;
  const route=source?.route;
  const steps=Array.from({length:fixed?.length??route?.turns?.length??waves??3},(_,i)=>{
    const t=fixed?.[i]??route?.turns[i];
    if(!t)return blank();
    const target=t.attack?.target??t.target??0;
    const colors=t.lockedColors??route?.waves?.[i]?.lockedColors;
    return {target,explicitTargets:true,skillTarget:t.skillTarget??target,skills:t.skills.map(m=>({...m,...(m.svt!=null&&{svt:slot(m.svt)}),target:slot(m.target??m.svt??0)})),
      ...(colors?.length&&{lockedColors:[...colors],pinLockedColors:!!t.pinLockedColors}),
      ...(t.anyOnly?{selectPair:false}:t.selectPair||t.pickRule||route?.waves?.[i]?.pickRule?{selectPair:true}:{}),
      pattern:(t.pattern??route?.waves?.[i]?.pattern??(t.cards??t.attack?.cards??[]).map(c=>c.np?-1-c.svt:0)).concat(0,0,0).slice(0,3).map(n=>n<0?-1-slot(-1-n):n)};
  });
  return {code:source?.mysticCode?.id??0,party,steps,...((mapped&&change||source?.manualPlacement)&&{placed:true})};
}
function select(label,value,items,set){
  return <label>{label} <select value={value} onChange={e=>set(+e.currentTarget.value)}>
    {items.map(([id,text])=><option key={id} value={id}>{text}</option>)}</select></label>;
}
function number(label,v,min,max,put){
  return <label>{label} <input type="number" min={min} max={max} value={v??''} placeholder="沿用配置" style="width:5.5em"
    onInput={e=>put(e.currentTarget.value===''?undefined:e.currentTarget.valueAsNumber)}/></label>;
}
export function manualFeedback(st,place){
  if(!st)return null;
  if(st.busy)return {title:st.stopping?'正在停止核验':'正在核验所填打法'};
  if(st.error)return {title:'核验出错',detail:st.error};
  const r=st.result;
  if(!r)return null;
  if(r.stopped)return {title:'核验已停止',detail:'尚未取得通关结论。'};
  if(r.ok){
    const turns=r.entry?.verification?.fixedPlan?.fixedTurns??r.simulationTurns??r.win?.fixedPlan?.fixedTurns??[];
    const picks=turns.flatMap((t,i)=>{
      if(t.pickRule)return ['第 '+(i+1)+' 面看牌选择，'+pickText(t.pickRule)];
      if(!t.lockedColors?.length)return [];
      let k=0;
      const names=(t.cards??t.attack?.cards??[]).map(c=>
        c.np?'宝具':' ABQ'[t.lockedColors[k++]]+(c.critical?'（暴击）':''));
      return ['第 '+(i+1)+' 面锁卡 '+names.join(' → ')];
    });
    const pending=r.ticket||r.declined;
    const ranked=!place?'已按本轮规则排名。':place.belowReference?'未超过本轮参考打法，未入榜。':
      place.onBoard?'已列入战斗羁绊榜第 '+place.rank+' 名'+(place.alternative?'的同分打法。':'。'):
      place.rank?'本轮排第 '+place.rank+' 名，未进前 '+place.size+'。':'同组已有更高分的结果。';
    const detail=pending?'发牌覆盖率 100% · '+r.bond+' 羁绊。'+(r.declined?'已选择仅核验，未入榜，也未参与剪枝。':'尚未入榜或参与剪枝。'):
      r.entry?'发牌覆盖率 100% · '+r.entry.bond+' 羁绊。'+ranked+(r.synced&&!place?.belowReference?'已提交本轮主搜索，按排名分更新剪枝。':''):
      r.reason||'发牌覆盖率 100%。';
    return {title:r.simulation?'模拟核验通过':'打法核验通过',detail:[detail,...picks].join('　')};
  }
  const wave=Number.isInteger(r.failedWave)&&r.failedWave>0?' · 第 '+r.failedWave+' 面':'';
  return {title:(r.incomplete?'核验未完成':'打法未通过核验')+wave,
    detail:[r.reason||'引擎未能验证这套打法。',r.incomplete?'试算达到上限，尚未取得完整结论。':''].filter(Boolean).join(' ')};
}
// 优先复用这次读关卡的结果。独立打开时只取场地资料，不提交队伍、不抢占主搜索。
const formations=new Map();
export function ManualEditor({data,p,source,runLocal,onClose,placed,initialEnemies}){
  const {id,phase,enemyHash}=p.quest;
  const fieldKey=[data.generatedAt,id,phase,enemyHash].join('/');
  const [fields,setFields]=useState(()=>initialEnemies??formations.get(fieldKey));
  const [retry,reload]=useState(0);
  useEffect(()=>{
    if(initialEnemies||formations.has(fieldKey)){
      setFields(initialEnemies??formations.get(fieldKey));return;
    }
    const ctrl=new AbortController();
    setFields(undefined);
    (async()=>{
      let seen=false;
      try{
        await runLocal({runToken:crypto.randomUUID(),inspectQuest:{id,phase,enemyHash}},ctrl.signal,msg=>{
          const list=msg.result?.mechanics?.initialEnemies;
          if(!list?.length||ctrl.signal.aborted)return;
          seen=true;
          if(formations.size>=12)formations.delete(formations.keys().next().value);
          formations.set(fieldKey,list);setFields(list);
        });
      }catch{/* 仍可手动指定敌方编号 */}
      if(!seen&&!ctrl.signal.aborted)setFields(null);
    })();
    return ()=>ctrl.abort();
  },[fieldKey,retry,initialEnemies]);
  const [input,setDraft]=useState(()=>initialDraft(source,p.ctx.request.practical.waves));
  const draft=targetDraft(input,fields);
  const [pickSlot,setPickSlot]=useState(null);
  const [wave,setWave]=useState(0);
  const [rules,setRules]=useState();
  useEffect(()=>{
    let live=true;
    loadRules(data.generatedAt).then(v=>{if(live)setRules(v)});
    return ()=>{live=false};
  },[data.generatedAt]);
  const [key,setKey]=useState(null);
  useRechecks();
  const st=key&&recheckOf(key),feedback=manualFeedback(st,placed?.get(key));
  const {account,request,runToken}=p.ctx;
  const prepare=()=>prepareCheck(data.generatedAt,request.practical?.s?.keepFreeGB);
  useEffect(prepare,[data.generatedAt]);
  const eventId=questEvent(data,data.quests?.find(q=>q.id===p.quest.id));
  const automatic=draft.party.filter(m=>m.ce===undefined).length;
  const settings={...request.settings,...request.practical?.s};
  const own=data.servants.filter(x=>account.servants[x.id]).concat(data.servants.filter(x=>!account.servants[x.id]));
  const svt=id=>name(data.servants.find(x=>x.id===id))??'未选';
  const team=draft.party.map(m=>{
    const sv=data.servants.find(x=>x.id===m.id);
    return sv&&m.support?{...sv,support:true}:sv;
  });
  const fallback=team.map((sv,i)=>defaults(settings,sv,account,draft.party[i].support));
  const raised=draft.party.map((m,i)=>m.limitCount??fallback[i].limitCount??4);
  const looks=draft.party.map((m,i)=>m.battleForm??settings.battleForms?.[(m.support?'s':'o')+m.id]??raised[i]);
  const unavailable=draft.party.map((m,i)=>manualSkillRules(rules,m.id,raised[i],looks[i]));
  const appearance=(m,i)=>{
    if(!m.id)return null;
    const pinned=settings.battleForms?.[(m.support?'s':'o')+m.id];
    const opts=team[i]?.forms?.flatMap(g=>g.appearances??[])??[];
    return <><label>养成再临 <select value={raised[i]} onChange={e=>{
      const v=+e.currentTarget.value;
      update('party',i,{limitCount:v,...(m.battleForm<=4&&m.battleForm>v&&{battleForm:undefined})});
    }}>{[0,1,2,3,4].map(n=><option value={n}>{n}</option>)}</select></label>
    <label>开战形态 <select value={m.battleForm??''} onChange={e=>update('party',i,{battleForm:e.currentTarget.value===''?undefined:+e.currentTarget.value})}>
      <option value="">按本轮设置{pinned!=null?' · '+pinned:''}</option>
      {opts.filter(x=>x.lc!=null||settings.costumes?.includes(x.costume)).map(x=>{
        const v=x.lc??x.costume;
        return <option key={v} value={v} disabled={x.lc!=null&&v>raised[i]}>{x.lc!=null?'再临 '+v:'灵衣 '+v}</option>;
      })}</select></label></>;
  };
  const active=Math.min(wave,draft.steps.length-1);
  // 网页摘要可能只收录了换色后的最后一张宝具。等技能表到齐再显示开场颜色。
  const preview=rules===undefined?{nps:team.map(()=>({card:0})),changes:[]}:previewNps(draft.steps,active,team,rules,looks);
  const incomplete=draft.steps.findIndex(w=>w.lockedColors?.includes(0));
  const failed=st?.result?.ok===false?st.result.failedWave:null;
  const update=(part,i,x)=>changed(prev=>({...prev,[part]:prev[part].map((m,k)=>k===i?{...m,...x}:m)}));
  const busy=!!st?.busy||!!st?.deciding;
  const changed=fn=>{
    prepare();setKey(null);
    // 首次载入场地可能校正了空位。只改其中一个目标时，另一个也应与眼前显示的一致。
    setDraft(prev=>typeof fn==='function'?fn(targetDraft(prev,fields)):fn);
  };
  const changeParty=(i,v)=>changed(prev=>({...prev,party:prev.party.map((m,k)=>k===i?v:m)}));
  const start=()=>{
    const id=runToken+'#manual-'+crypto.randomUUID();setKey(id);
    void startRecheck(id,(job,receive)=>runLocal({runToken:job.runToken,version:data.generatedAt,account,
      practicalRecheck:{draft,request,quest:p.quest,sourceRunToken:runToken}},job.controller.signal,receive));
  };
  return <><Modal title="简易战斗计算器" wide onClose={onClose}><p>{p.quest.name} · 按填写顺序施技和出卡。暴击按本轮门槛判断。看牌选择时，每一手都必须有过关选法。</p>
    <p class="small muted">养成再临决定技能是否解锁。手填值在账号与培养上限之间时可直接入榜。超出条件时，核验通过后可选择是否入榜并参与剪枝。</p>
    {rules===null&&<p class="small warn">暂时读不到技能资料。核验时将检查解锁条件。</p>}
    <fieldset disabled={busy} class="manual-fields"><div class="manual-members">
    {draft.party.map((m,i)=><details key={i} class="fold" open={!m.id}><summary>{team[i]&&<SvtIcon sv={team[i]} size={28}/>}<span>前排 {i+1} · {svt(m.id)}{m.id?<> · {m.ce===undefined?'跟随实际编成':m.ce?<CEName ce={data.ces.find(x=>x.id===m.ce.id)}/>:'不带礼装'}</>:null}</span></summary>
      <div class="row gap wrap"><label><input type="checkbox" checked={m.support} onChange={e=>changeParty(i,{id:0,support:e.currentTarget.checked})}/>助战</label>
      <button type="button" onClick={()=>setPickSlot(i)}>{m.id?'更换从者':'选择从者'}</button>
      {!!m.id&&<BondTag id={m.id} name={svt(m.id)} assist={m.support}/>}
      {appearance(m,i)}
      {!!m.id&&!m.support&&!account.servants[m.id]&&<span class="chip warn-chip">账号未持有</span>}
      {!!m.id&&!m.support&&account.servants[m.id]&&<button type="button"
        onClick={()=>update('party',i,{...manualValues(account.servants[m.id]),battleForm:undefined})}>按账号练度</button>}
      {!!m.id&&<button type="button" onClick={()=>update('party',i,{...manualValues(fallback[i]),battleForm:undefined})}>{m.support?'按助战设置':'按本轮培养'}</button>}
      {!!m.id&&<button type="button" onClick={()=>changeParty(i,{id:0,support:m.support})}>清空</button>}</div>
      <div class="row gap wrap">{[['lv','等级',1,120],['atkFou','ATK 芙芙',0,3500],['tdLv','宝具等级',1,5]].map(([k,l,a,b])=>number(l,m[k],a,b,v=>update('party',i,{[k]:v})))}</div>
      {[['skillLvs','技能',3,1],['appendLvs','追加',5,0]].map(([k,l,n,min])=><div class="row gap wrap">{Array.from({length:n},(_,j)=>
        k==='skillLvs'&&unavailable[i][j]?<span class="small muted">技能 {j+1} · {unavailable[i][j]}</span>:
        number(l+(j+1),m[k]?.[j],min,10,v=>{
          const xs=[...(m[k]??Array(n).fill(null))];xs[j]=v??null;update('party',i,{[k]:xs});
        }))}</div>)}
      {m.id>0&&<details><summary class="small">单卡强化 · 每档 20 ATK</summary><div class="row gap wrap">
        {Array.from({length:5},(_,j)=>number('卡'+(j+1),m.cardStrengthens?.[j],0,500,v=>{
          const xs=[...(m.cardStrengthens??Array(5).fill(null))];xs[j]=v??null;update('party',i,{cardStrengthens:xs});
        }))}</div></details>}
      <div class="row gap wrap">从者礼装
        <CEChoice data={data} id={m.ce===undefined?'auto':m.ce?.id??null} owned={account.ces} eventId={eventId}
          title={'前排 '+(i+1)+' · 选择从者礼装'} auto="跟随实际编成"
          onPick={id=>{
            if(id===m.ce?.id)return;
            const copy=!m.support&&account.ces?.[id]?.copies?.[0];
            update('party',i,{ce:id==='auto'?undefined:id==null?null:
              {id,lv:copy?.lv??1,limitBreak:!!(copy?.limitBreak||copy?.limitCount===4)}});
          }}/>
      </div>
      {m.ce&&<>{number('礼装等级',m.ce.lv,1,100,lv=>update('party',i,{ce:{...m.ce,lv}}))}
        <label><input type="checkbox" checked={m.ce.limitBreak} onChange={e=>update('party',i,{ce:{...m.ce,limitBreak:e.currentTarget.checked}})}/>满破</label></>}
    </details>)}</div>
    {automatic>0&&<div class="row gap wrap small">
      <span>有 {automatic} 格跟随实际编成，核验时可能尝试多套配装。要只验证一种，请指定礼装或不带。</span>
      <button type="button" onClick={()=>changed(d=>({...d,party:d.party.map(m=>m.ce===undefined?{...m,ce:null}:m)}))}>剩余自动位全部不带</button>
    </div>}
    <MysticPicker data={data} value={draft.code} onChange={code=>changed({...draft,code})} empty="不带"/>
    <nav class="row gap wrap manual-wave-nav" aria-label="选择战斗面">{draft.steps.map((_,i)=>
      <button type="button" aria-current={active===i?'step':undefined} key={i} onClick={()=>setWave(i)}>
        第 {i+1} 面 {failed===i+1&&'· 核验停在这里'}</button>)}</nav>
    {fields===undefined&&<p class="small muted" role="status">正在读取敌人和站位，编辑不受影响。</p>}
    {fields===null&&<p class="small warn">暂时无法读取敌人，请按编号选敌。 <button type="button" onClick={()=>reload(n=>n+1)}>重试读取</button></p>}
    <WavePicker enemies={fields?.[active]} classNames={data.classNames} preview={preview} key={active} index={active} w={draft.steps[active]} team={team} unavailable={unavailable}
      mechanics={preview.mechanics} skillLevels={draft.party.map((m,i)=>m.skillLvs??fallback[i].skillLvs)}
      mc={draft.code?(data.mysticCodes?.[draft.code]??{id:draft.code}):null}
      set={x=>update('steps',active,x)} failure={failed===active+1?feedback:null}/>
    <div class="row gap"><button disabled={draft.steps.length>=10} onClick={()=>{setWave(draft.steps.length);changed({...draft,steps:[...draft.steps,blank()]});}}>增加一面</button>
    <button disabled={draft.steps.length<2} onClick={()=>changed({...draft,steps:draft.steps.slice(0,-1)})}>去掉最后一面</button></div>
    </fieldset><div class="manual-submit"><button type="button" class="primary" disabled={busy||incomplete>=0||draft.party.some(m=>!m.id)||recheckRunning()||refineRunning()} onClick={start}>核验这套打法</button>
    {incomplete>=0&&<span class="warn"> 第 {incomplete+1} 面还有普通卡待选色。请补齐或改为锁卡自动选色。</span>}
    {st?.busy&&<button onClick={()=>stopRecheck(key)}>停止核验</button>}
    <div role="status" aria-live="polite" aria-atomic="true">
      {st?.result?.filledCes&&<p class="small">仅模拟，未匹配实际编成。前排礼装 {st.result.filledCes.map((c,i)=><span key={i}> {i+1} 号 {c?<><CEName ce={data.ces.find(x=>x.id===c.id)}/> Lv.{c.lv}{c.limitBreak?' 满破':''}</>:'不带'} </span>)}</p>}
      {feedback&&<p class={st.result?.ok&&!st.result?.ticket?'banner manual-passed':'banner'}><strong>{feedback.title}</strong>{feedback.detail&&<><br/>{feedback.detail}</>}</p>}
      {st?.result?.review?.length>0&&<div class="manual-decision">
        <strong>{st.result.ticket?'有以下差异，请选择如何处理':st.result.declined?'本次差异':'已确认的手动调整'}</strong>
        <ul>{st.result.review.map(note=><li key={note}>{note}</li>)}</ul>
        {st.result.ticket&&<>
          <p class="small">只对本条生效，不改账号、库存或全局设置。入榜后如果提高本轮最高分，主搜索会据此剪枝。</p>
          <div class="row gap wrap"><button type="button" class="primary" disabled={busy} onClick={()=>decideManual(key,runToken,true)}>入榜并参与剪枝</button>
          <button type="button" disabled={busy} onClick={()=>decideManual(key,runToken,false)}>仅保留核验结果</button></div>
          {st.decisionError&&<p class="warn">{st.decisionError}</p>}
        </>}
      </div>}
      {failed>0&&failed<=draft.steps.length&&failed!==active+1&&<button type="button" onClick={()=>setWave(failed-1)}>查看第 {failed} 面</button>}
    </div></div>
  </Modal>
    {pickSlot!=null&&<ServantPickerModal freeSupport={draft.party[pickSlot].support} title={'前排 '+(pickSlot+1)+' · 选择'+(draft.party[pickSlot].support?'助战':'己方从者')}
      servants={draft.party[pickSlot].support?data.servants:own} onClose={()=>setPickSlot(null)}
      onPick={id=>{
        const m=draft.party[pickSlot];
        if(m.id===id)return;
        const a=!m.support&&account.servants[id];
        const sv=data.servants.find(x=>x.id===id);
        changeParty(pickSlot,{id,support:m.support,...manualValues(a||defaults(settings,sv,account,m.support))});
      }}/>}
  </>;
}
