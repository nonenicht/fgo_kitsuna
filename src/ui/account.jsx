import {useEffect,useMemo,useState} from 'preact/hooks';
import {idbGet,idbSet,idbDelete,IS_CLIENT,REPO} from '../data.js';
import {loadAccount,deleteAccount} from '../account/store.js';
import {loadSettings,importSettings} from '../store.js';
import {candidates,importText} from '../account/import.js';
import {previewRefresh,settingsPatch,newProfile} from '../account/profile.js';
import {download} from '../account/storage.js';
import {Roster} from './roster.jsx';
import {Help} from './help.jsx';

function JsonPreview({value}){
  const [visible,setVisible]=useState(false);
  return visible?<pre class="profile-scroll">{JSON.stringify(value,null,1)}</pre>:<button onClick={()=>setVisible(true)}>展开完整内容</button>;
}
// 桌面版：从模拟器抓取账号（本机服务运行 capture.ps1，见 scripts/client/capture.mjs）。抓到的文件交给 onFile 走正常的导入预览。
function CaptureBox({onFile}){
  const [lines,setLines]=useState([]),[busy,setBusy]=useState(false),[msg,setMsg]=useState('');
  const post=op=>fetch('/__client/capture',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({op})});
  async function check(){
    setBusy(true);setMsg('正在检查…');
    try{const r=await(await post('check')).json();setLines(r.lines??[]);setMsg(r.ok?'环境都准备好了，可以抓取。':'环境还没准备好，按上面标“不行”的提示处理后再检查。');}
    catch(e){setMsg('检查失败：'+e.message);}finally{setBusy(false);}
  }
  async function start(){
    if(!confirm('接下来会临时改动模拟器，结束时（包括出错、停止）自动恢复：\n1. 把 mitmproxy 的证书临时放进系统证书目录（只在内存里，重启模拟器也会消失）\n2. 把模拟器的代理指向本机的 mitmproxy（只拦截 fate-go.jp，其他连接原样放行）\n3. 重启 FGO\n这段时间不要用模拟器登录别的重要账号。开始吗？'))return;
    setBusy(true);setLines([]);setMsg('正在准备模拟器…');
    try{
      const res=await post('start');
      if(!res.ok)throw Error((await res.json().catch(()=>({}))).error??'HTTP '+res.status);
      const reader=res.body.getReader(),dec=new TextDecoder();let buf='';
      for(;;){
        const {value,done}=await reader.read();if(done)break;
        const parts=(buf+dec.decode(value,{stream:true})).split('\n');buf=parts.pop();
        for(const line of parts){
          if(!line)continue;const m=JSON.parse(line);
          if(m.type==='log'){setLines(l=>[...l,m.text]);if(/登录到主界面/.test(m.text))setMsg('请到模拟器里点进游戏，登录到主界面。抓到后会自动结束。');}
          if(m.type==='done'){setMsg('抓到了，模拟器设置已恢复。下面是导入预览，确认后才会改账号。');onFile(new File([m.text],m.name,{type:'application/json'}));}
          if(m.type==='error')setMsg(m.message+' 请核对上方进度和下方日志。');
        }
      }
    }catch(e){setMsg('抓取出错：'+e.message);}finally{setBusy(false);}
  }
  async function stop(){setMsg('正在停止并恢复模拟器设置…');try{const r=await(await post('stop')).json();setMsg(r.ok?'抓取已结束，请查看下方日志。':'请检查下方日志和模拟器设置。');}catch(e){setMsg('无法确认恢复状态，请检查模拟器设置。');}}
  return <details open><summary>从模拟器抓取</summary>
    <p class="small">先打开 MuMu 模拟器，点“开始抓取”，再到模拟器里点进游戏。<Help>第一次用要先在模拟器里打开 root、登录日服 FGO，步骤见 tools/capture/README.md。
      点“开始抓取”后，到模拟器里点进游戏、登录到主界面；领取奖励、关掉公告后回到这里，等下面出现导入预览。抓到的原始文件留在 %LOCALAPPDATA%\FGO_Kitsuna\Captures。</Help></p>
    <div class="row gap wrap">
      <button onClick={check} disabled={busy}>检查环境</button>
      <button class="primary" onClick={start} disabled={busy}>开始抓取</button>
      {busy&&<button onClick={stop}>停止并恢复模拟器</button>}
    </div>
    {msg&&<p>{msg}</p>}
    {lines.length>0&&<pre class="profile-scroll">{lines.join('\n')}</pre>}
  </details>;
}
// 网页版：不能启动程序，提供单独的抓号小程序（GitHub Releases 里的 Kitsuna-Capture-windows-x64.zip）
function CaptureHelp(){
  const zip=REPO?'https://github.com/'+REPO+'/releases/latest/download/Kitsuna-Capture-windows-x64.zip':null;
  const guide=REPO?'https://github.com/'+REPO+'/blob/main/tools/capture/README.md':null;
  return <details><summary>从模拟器抓取（抓号小程序）</summary>
    <p class="small">网页不能直接控制模拟器，要用单独的抓号小程序。<Help>Windows 用，已经带了 mitmproxy，不用另装。</Help></p>
    <ol class="small">
      <li>第一次：准备 MuMu 模拟器（打开 root，在模拟器里登录日服 FGO），步骤见{guide?<a href={guide} target="_blank" rel="noopener">说明</a>:'仓库 tools/capture/README.md'}。</li>
      <li>下载{zip?<a href={zip}>抓号小程序</a>:'GitHub Releases 里的 Kitsuna-Capture-windows-x64.zip'}，解压到任意文件夹。</li>
      <li>打开模拟器，双击 capture.cmd，确认后在模拟器里点进游戏、登录到主界面。</li>
      <li>抓到后会自动恢复模拟器设置，并打开文件所在的文件夹。</li>
      <li>回到这里，用上面的“选择文件”选那个 kitsuna-account-日期.json，预览确认后导入。</li>
    </ol>
  </details>;
}
const count=x=>Object.keys(x??{}).length;
const summary=a=>count(a.servants)+' 骑 · 礼装 '+count(a.ces)+' 种 · 纹章 '+(a.commandCodes?count(a.commandCodes)+' 种':'未知')+' · 御主礼装 '+count(a.mysticCodes)+' 件 · 冠位 '+a.grands.length+' 骑';
const show=v=>JSON.stringify(v)??'缺失';
const withoutJob=({checkpointId,checkpointHistory,...s})=>s;
const legacyKeys=new Set([...Object.keys(newProfile().settings),'borrowProfiles','borrowRosters','battleSupports','battleRow','supportPosition','battleParams','battleExtraBuffs','battleMinutes','battleTimeCap','battleTargets','battleTargetTier','checkSupports','supportChecks','rankMode','battleCEs','training']);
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
    <p>选一个账号文件，先预览，确认后才会改账号。<Help>可以选：Chaldea 的 userdata.json、包含它的 ZIP 或解压后的备份、Kitsuna 快照、抓号得到的文件，或本地保存的登录响应。
      只读取文件，不会登录游戏，也不会自动同步。不需要密码、引继信息。新资料以文件的实际内容为准。没有这些文件时，可以在下面手动建档，或按 tools/capture 的说明自己导出。</Help></p>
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
      {IS_CLIENT?window.__KITSUNA_CLIENT__?.capture&&<CaptureBox onFile={f=>run(()=>read(f))}/>:<CaptureHelp/>}
      <details><summary>迁入旧版未绑定的账号或设置</summary>
        <p class="small">旧版的快照和设置分开预览。<Help>旧设置里可能有“默认全持有”。默认只迁移关卡、助战、形态和编队等选项；持有、绊和冠位以当前账号为准。旧版的明文文件仍留在原位置，核对后可以自己删掉。</Help></p>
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
        <p class="small">还没保存：核对区服、从者数量和手动修改后，点“先备份，再替换快照”。<Help>只更新 Kitsuna 本机的资料，不会改游戏账号。看到“已备份并更新账号”就可以开始配队。</Help></p>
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
      <p class="small muted">来源 {p.base.source??'手动建档'} · 快照 {p.base.capturedAt??'日期未知'} · 导入 {p.base.importedAt??'无'} · 手动覆盖 {count(all?p.allEdits:p.edits)} 项 · 上次保存的数据版本 {p.dataVersion??'未知'}
        <Help>礼装副本：只算羁绊时每种礼装最多用一张，按突破最高、同突破时等级最高的那张看；实战会分别用已记录的每一张。
          实战里没锁定的礼装：培养面板勾了“礼装等级 · 允许升级”时，按这张的突破次数能升到的最高等级算，没升到的列进培养清单；不勾就按这里记的等级。
          编队里锁定的礼装按格子里填的突破和等级算，可以是账号里没有的；账号里有同名礼装时，锁定会占用其中一张。
          旧快照只有汇总时，第一张沿用汇总，其余按 1 级未破算。Chaldea 没给张数时只算一张，请在下面逐张核对。</Help></p>
      <label><input type="checkbox" checked={all} onChange={e=>setAll(e.currentTarget.checked)}/> 本次使用全图鉴假设</label>
      <Help>全图鉴的己方练度单独设置。初始为常规满级、技能 10、Append 不开、芙芙 1000/1000；三星以下和活动赠送的从者宝具 5，其他宝具 1。
        礼装、冠位等沿用账号，可以单独改。每次计算后自动回到持有模式。</Help>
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
      <p class="small">预设：保存设置和手动修改，可以套用到当前快照。收藏：保存当时的阵容和打法。</p>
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
