import {useEffect,useMemo,useState} from 'preact/hooks';
import {idbGet,idbSet,idbDelete} from '../data.js';
import {loadAccount,deleteAccount} from '../account/store.js';
import {loadSettings,importSettings} from '../store.js';
import {candidates,importText} from '../account/import.js';
import {previewRefresh,settingsPatch,newProfile} from '../account/profile.js';
import {download} from '../account/storage.js';
import {Roster} from './roster.jsx';

function JsonPreview({value}){
  const [visible,setVisible]=useState(false);
  return visible?<pre class="profile-scroll">{JSON.stringify(value,null,1)}</pre>:<button onClick={()=>setVisible(true)}>展开完整内容</button>;
}
const count=x=>Object.keys(x??{}).length;
const summary=a=>count(a.servants)+' 骑 · 礼装 '+count(a.ces)+' 种 · 纹章 '+(a.commandCodes?count(a.commandCodes)+' 种':'未知')+' · 御主礼装 '+count(a.mysticCodes)+' 件 · 冠位 '+a.grands.length+' 骑';
const show=v=>JSON.stringify(v)??'缺失';
const withoutJob=({checkpointId,checkpointHistory,...s})=>s;
const legacyKeys=new Set([...Object.keys(newProfile().settings),'borrowProfiles','borrowRosters','battleSupports','battleRow','battleParams','battleExtraBuffs','battleMinutes','battleTimeCap','battleTargets','battleTargetTier','checkSupports','supportChecks','rankMode','battleCEs','training']);
function oldOptions(s){
  if(!Array.isArray(s.cells)||s.cells.length!==6||!Number.isFinite(s.costLimit))throw Error('旧设置格式不兼容');
  return Object.fromEntries(Object.entries(s).filter(([k])=>legacyKeys.has(k)));
}
function Importer({session,data,setAll}){
  const p=session.value,key='kitsuna-source:'+session.entry.id;
  const [options,O]=useState([]),[index,I]=useState(0),[msg,M]=useState(''),[yes,Y]=useState(false),[discard,D]=useState({});
  const [handle,H]=useState(null),[remember,R]=useState(false),[legacy,L]=useState(null),[inventory,A]=useState(false),[busy,B]=useState(false);
  const acc=options[index];
  const diff=useMemo(()=>acc?previewRefresh(p,data,acc):null,[p,data,acc]);
  useEffect(()=>{idbGet(key).then(H).catch(()=>{});},[key]);
  async function run(task){
    B(true);M('');
    try{await task();}catch(e){if(e.name!=='AbortError')M(e instanceof SyntaxError?'文件内容无法解析，请检查导出格式':e.message);}
    finally{B(false);}
  }
  function reset(){O([]);I(0);D({});Y(false);L(null);A(false);}
  async function read(f){reset();O(candidates(data,await importText(f)));}
  async function approve(){
    const base={...acc};delete base.confirmJP;
    base.importedAt=new Date().toISOString();
    await session.replace(old=>({...old,base,edits:Object.fromEntries(Object.entries(old.edits).filter(([k])=>!discard[k])),
      settings:withoutJob(old.settings)}));
    setAll(false);reset();M('已备份并更新账号。全图鉴覆盖、培养设置和助战保留。');
  }
  return <section class="card profile">
    <h2>导入或刷新日服快照</h2>
    <p>选择 Chaldea 的 userdata.json、包含它的 ZIP 或解压后的备份，也可选择 Kitsuna 快照、已有采集文件或本地登录响应。只读取文件，确认前不改账号。不会登录游戏，也不会自动同步。</p>
    <p class="muted small">只有已登录游戏时，可在下方手动建档，或按仓库 tools/capture 的兼容性说明取得自己的导出。无需上传密码、引继信息或原始响应。新资料以文件实际内容为准。</p>
    <fieldset disabled={busy}>
      <div class="row gap wrap">
        <input type="file" onChange={e=>{const f=e.currentTarget.files[0];e.currentTarget.value='';if(f)run(()=>read(f));}}/>
        {typeof window.showOpenFilePicker==='function'&&<>
          <label><input type="checkbox" checked={remember} onChange={e=>R(e.currentTarget.checked)}/> 在这台电脑记住下方选择的源文件</label>
          <button onClick={()=>run(async()=>{const [h]=await window.showOpenFilePicker();await read(await h.getFile());if(remember){await idbSet(key,h);H(h);}})}>选择本地源</button>
          {handle&&<><button onClick={()=>run(async()=>{if(await handle.requestPermission({mode:'read'})!=='granted')throw Error('未取得读取权限');await read(await handle.getFile());})}>从上次的文件刷新</button>
            <button onClick={()=>run(async()=>{await idbDelete(key);H(null);})}>解除文件关联</button></>}
        </>}
      </div>
      <details><summary>迁入旧版未绑定的账号或设置</summary>
        <p>旧版快照和设置分开预览。旧设置可能包含“默认全持有”，默认只迁移关卡、助战、形态和编队等选项，持有、绊和冠位以当前账号为准。旧版明文仍留在原位置，核对后可自行移除。</p>
        <button onClick={()=>run(async()=>{const old=await loadAccount();if(!old)throw Error('没有旧快照');reset();O(candidates(data,JSON.stringify(old)));})}>预览旧快照</button>
        <button onClick={()=>run(async()=>{reset();L(oldOptions(loadSettings()));})}>预览旧设置</button>
        <label>旧设置备份 <input type="file" onChange={e=>{const f=e.currentTarget.files[0];e.currentTarget.value='';if(f)run(async()=>{reset();const text=await f.text(),raw=JSON.parse(text);
          if(!Array.isArray(raw?.cells))throw Error('请选择旧版设置备份，不要在此处导入游戏资料');
          L(oldOptions(importSettings(text)));});}}/></label>
        <button onClick={()=>confirm('仅删除旧版未绑定的本地快照？')&&run(deleteAccount)}>删除旧快照</button>
      </details>
      {legacy&&<>
        <p>关卡 {legacy.questId??'未指定'} · Cost {legacy.costLimit} · 前 {legacy.topN} 名</p>
        <label><input type="checkbox" checked={inventory} onChange={e=>A(e.currentTarget.checked)}/> 同时将旧版持有、突破、绊和冠位作为手动假设。将按旧设置计入 {data.servants.filter(x=>legacy.ownedSvt[x.id]!==false).length} 骑，可能覆盖已核实的持有状态。</label>
        <details><summary>查看旧设置</summary><pre>{show(legacy)}</pre></details>
        <button onClick={()=>run(async()=>{
          const {ownedSvt,ownedCE,ceMlb,grands,grands2,bond15,...rest}=withoutJob(legacy);
          await session.replace(old=>settingsPatch(old,data,false,inventory?legacy:rest));setAll(false);reset();M('已备份并迁入旧选项');
        })}>备份并迁入选项</button><button onClick={reset}>取消</button>
      </>}
      {acc&&<>
        <h3>预览 · {acc.source}</h3>
        <select value={index} onChange={e=>{I(+e.currentTarget.value);D({});Y(false);}}>
          {options.map((a,i)=><option value={i}>JP {i+1} · {a.user?.name||'未命名'} · {summary(a)}</option>)}
        </select>
        <p>原始日期 {acc.capturedAt||'未知'} · {summary(acc)}</p>
        {!count(acc.servants)&&<p class="warn">没有识别出持有从者。请检查版本或手动建档。</p>}
        <details open={!!acc.warnings.length}><summary>待核对 {acc.warnings.length} 项</summary><div class="profile-scroll">{acc.warnings.map(x=><p>{x}</p>)}</div></details>
        <details><summary>快照差异 {diff.changes.length} 项（原值 → 新值）</summary><div class="profile-scroll">{diff.changes.map(x=><p>{x.key} {x.id} · {show(x.old)} → {show(x.next)}</p>)}</div></details>
        {!!diff.conflicts.length&&<details open><summary>手动覆盖 {diff.conflicts.length} 项，默认保留。勾选要改回新快照的项目</summary>
          <button onClick={()=>D({})}>全部保留</button><button onClick={()=>D(Object.fromEntries(diff.conflicts.map(x=>[x.path,true])))}>全部按新快照</button>
          <div class="profile-scroll">{diff.conflicts.map(x=><label class="profile-line">
            <input type="checkbox" checked={!!discard[x.path]} onChange={e=>D({...discard,[x.path]:e.currentTarget.checked})}/>
            {x.path} · 手动 {show(x.manual)} · 新值 {show(x.next)} {show(x.old)!==show(x.next)&&<strong class="warn">源值已变</strong>}
          </label>)}</div>
        </details>}
        {acc.confirmJP&&<label><input type="checkbox" checked={yes} onChange={e=>Y(e.currentTarget.checked)}/> 文件未明确标注区服。我已核实是日服 JP</label>}
        <button class="primary" disabled={(!yes&&acc.confirmJP)||!count(acc.servants)} onClick={()=>run(approve)}>先备份，再替换快照</button>
        <button onClick={reset}>取消</button>
      </>}
    </fieldset>
    {msg&&<p role="status">{msg}</p>}
  </section>;
}
export function AccountSettings({session,data,all,setAll,account}){
  const p=session.value,[name,N]=useState(''),[msg,M]=useState('');
  function drop(k,i){if(confirm('删除所选项目？'))session.edit(old=>({...old,[k]:old[k].filter((_,j)=>i!==j)}));}
  function preset(){
    const {settings,edits,allEdits,training,allTraining}=p;
    const v={settings:withoutJob(settings),edits,allEdits,training,allTraining};
    session.edit(old=>({...old,presets:[...old.presets,{name:name.trim()||new Date().toLocaleString(),all,v}]}));N('');
  }
  return <>
    <section class="card profile">
      <h2>{all?'全图鉴假设':'当前持有'} · {summary(account)}</h2>
      <p>上次保存的数据版本 {p.dataVersion??'未知'}</p>
      <p>来源 {p.base.source??'手动建档'} · 快照 {p.base.capturedAt??'日期未知'} · 导入 {p.base.importedAt??'无'} · 手动覆盖 {count(all?p.allEdits:p.edits)} 项</p>
      <p>仅羁绊计算每种礼装最多用一张，优先参考突破最高、同突破时等级最高的副本。实战会分别使用已记录的副本。旧快照只有汇总时，首张沿用汇总，其余按 1 级未破假设。Chaldea 未给副本数时仅计一张，请在下方逐张核对。</p>
      <p>全图鉴单独设置己方练度。初始为常规满级、技能 10、追加未开、双芙芙 1000。三星以下和活动赠送五宝，其他一宝。礼装、冠位等沿用账号，允许单独覆盖。每次计算后回到持有模式。</p>
      <label><input type="checkbox" checked={all} onChange={e=>setAll(e.currentTarget.checked)}/> 本次使用全图鉴假设</label>
      <details><summary>全部手动覆盖 · 可单项还原</summary>
        {Object.entries(all?p.allEdits:p.edits).map(([path,v])=><p>{path} · {show(v)}
          <button onClick={()=>session.edit(old=>{const k=all?'allEdits':'edits',copy={...old[k]};delete copy[path];return {...old,[k]:copy};})}>还原此项</button>
        </p>)}
      </details>
      <details><summary>只读原始快照与导入提示</summary><JsonPreview value={p.base}/></details>
      <button onClick={()=>{if(confirm('先备份，再移除导入的快照和全部手动练度？预设和收藏保留。'))session.replace(old=>({...newProfile(),favorites:old.favorites,presets:old.presets})).then(()=>setAll(false)).catch(e=>M(e.message));}}>清空当前资料并手动建档</button>
    </section>
    <Importer session={session} data={data} setAll={setAll}/>
    <Roster key={String(all)} session={session} data={data} account={account} all={all}/>
    <section class="card profile">
      <h2>预设与收藏</h2>
      <p>预设保存设置和手动覆盖，应用于当前快照。收藏单独保存当时的阵容与策略。</p>
      <input value={name} placeholder="预设名称" onInput={e=>N(e.currentTarget.value)}/><button onClick={preset}>另存为预设</button>
      {p.presets.map((x,i)=><p>{x.name} · {x.all?'全图鉴假设':'账号持有'}
        <button onClick={()=>session.replace(old=>({...old,...x.v,settings:withoutJob(x.v.settings)})).then(()=>setAll(x.all)).catch(e=>M(e.message))}>{x.all?'启用全图鉴并应用':'应用'}</button>
        <button onClick={()=>drop('presets',i)}>删除</button></p>)}
      {p.favorites.map((x,i)=><details><summary>{x.name} · {x.at}</summary>
        <button onClick={()=>{if(confirm('导出为可读 JSON 文件，可能含阵容和账号练度。请妥善保管。'))download('team-'+(i+1)+'.json',x.value);}}>导出此收藏</button>
        <button onClick={()=>drop('favorites',i)}>删除</button>
        <JsonPreview value={x.value}/>
      </details>)}
      {msg&&<p class="warn">{msg}</p>}
    </section>
  </>;
}
