import {useEffect,useState} from 'preact/hooks';
import {download,nativeStore,openSession,storage} from '../account/storage.js';
import {unlock} from '../account/vault.js';
import {Help} from './help.jsx';
import {IS_CLIENT} from '../data.js';

// 桌面版的数据目录（scripts/client/home.mjs）：账号、断点、界面设置、缓存、日志都放在这里，可以换到别的盘。
async function homeCall(body){
  const r=await fetch('/__client/home',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(j.error??'请求没有成功');
  return j;
}
function DataHome(){
  const [h,setH]=useState(null),[busy,B]=useState(false),[msg,M]=useState('');
  useEffect(()=>{homeCall({op:'get'}).then(setH,e=>M(e.message));},[]);
  async function run(task){
    if(busy)return;
    B(true);M('');
    try{await task();}catch(e){M(e.message);}finally{B(false);}
  }
  const change=()=>run(async()=>{
    const p=await homeCall({op:'pick'});
    if(p.cancelled)return;
    const text='数据目录改到：\n'+p.home+'\n\n'+(p.copy
      ?'下次打开程序时，先把现在的数据（账号、断点、界面设置、缓存）复制过去，原来的目录保留不删。'
      :'那里已经有 Kitsuna 的数据，下次打开程序直接用它。现在目录里的数据不会复制过去，也不会删。')+'\n确定吗？';
    if(confirm(text))setH(await homeCall({op:'apply',token:p.token}));
  });
  if(!h)return msg?<p class="warn">{msg}</p>:null;
  return <div class="data-home">
    <p class="small">数据目录：<code>{h.home}</code>{h.isDefault?'（默认位置）':''}
      <Help>账号、断点、界面设置、引擎缓存和日志都放在这个目录。换到别的盘：点“更改数据目录”，选一个空文件夹，或已经有 Kitsuna 数据的文件夹。
        改完要关掉程序窗口、再打开才生效。C 盘的默认位置只留一个小文件记着新位置，替换程序文件夹也不受影响。</Help></p>
    {h.warning&&<p class="warn">{h.warning}</p>}
    {h.pending&&<p class="small">已改为 <code>{h.pending.home}</code>，{h.pending.copy?'下次打开时先把现在的数据复制过去（原目录保留）':'下次打开时直接用那里已有的数据'}。关掉程序窗口、再打开后生效。
      <button disabled={busy} onClick={()=>run(async()=>setH(await homeCall({op:'cancel'})))}>撤销</button></p>}
    {h.canChange?<button disabled={busy} onClick={change}>{busy?'请在弹出的窗口里选择…':'更改数据目录…'}</button>
      :<p class="small muted">数据目录由环境变量 KITSUNA_HOME 指定，这里不能改。</p>}
    {msg&&<p role="alert" class="warn">{msg}</p>}
  </div>;
}

export function ProfilePanel({session,login,logout,notify,changed,status,dataVersion,resetView}){
  const [db,setDb]=useState({list:[],locations:[],warnings:[]}),[root,setRoot]=useState(''),[loc,setLoc]=useState('');
  const [name,N]=useState(''),[pw,P]=useState(''),[next,Q]=useState(''),[repeat,R]=useState('');
  const [busy,B]=useState(false),[msg,M]=useState(''),[restore,F]=useState(null),[backups,K]=useState([]);
  const current=session?.entry;
  async function refresh(){
    const d=await storage({op:'list'});setDb(d);
    if(current)K(await storage({op:'backups',loc:current.loc}));
  }
  async function run(task){
    if(busy)return;
    B(true);M('');
    try{await task();}catch(e){if(e.name!=='AbortError')M(e.message);}
    finally{B(false);}
  }
  useEffect(()=>{run(refresh);},[session,current?.loc,current?.rev]);
  const destination=root||db.locations[0]?.root;
  const password=(label,value,set)=><label>{label} <input type="password" autoComplete="off" value={value} onInput={e=>set(e.currentTarget.value)}/></label>;
  async function start(existing,source){
    if(!existing&&pw!==repeat)throw Error('两次输入的密码不同');
    login(await openSession({loc:existing,name,password:pw,source,root:destination,notify,changed,dataVersion}));
  }
  function summary(value){
    return '原快照 '+Object.keys(value.base.servants).length+' 骑，手动覆盖 '+Object.keys(value.edits).length+' 项，收藏 '+value.favorites.length+' 份';
  }
  const restoreFile=<label>选择加密备份 <input type="file" accept=".kitsuna,.json" onChange={e=>{
    const f=e.currentTarget.files[0];e.currentTarget.value='';
    if(f)run(async()=>{const x=JSON.parse(await f.text());F(x);if(!session)N(x.name);});
  }}/></label>;
  return <section class="card profile">
    <h2>{current?'当前本地账号 · '+current.name:'本地账号'}</h2>
    <p class="small">资料用你设的密码加密，<b>忘了密码就找不回来</b>。不需要游戏密码。
      <Help>{nativeStore?'资料存在本机的 Windows 目录里。关掉应用后可以复制整个编号目录，也可以导出单个加密文件。':'资料存在浏览器的本地存储里。换电脑或清缓存前，请先导出加密文件。'}
        用户名和档案编号是明文，其余内容都加密。</Help></p>
    <p class="small">桌面版和网页版的账号各存一份，不会自动同步。<Help>要换着用：在用过的一边登录后点“安全导出”，得到一个 .kitsuna 文件；到另一边点“选择加密备份”选这个文件，输入原来的用户名和密码恢复。
      导出以后两边再改的内容不会互相带过去，换边前再导出一次。</Help></p>
    {IS_CLIENT&&window.__KITSUNA_CLIENT__?.dataHome&&<DataHome/>}
    <fieldset disabled={busy}>
      {nativeStore&&<div class="row gap wrap">
        <label>新账号或迁移的账号存放在 <select value={destination} onChange={e=>setRoot(e.currentTarget.value)}>{db.locations.map(x=><option value={x.root}>{x.dir}</option>)}</select></label>
        <button onClick={()=>run(async()=>{const id=await storage({op:'pick'});if(id)setRoot(id);await refresh();})}>选择位置或添加已有目录</button>
      </div>}
      <button onClick={()=>run(refresh)}>重新扫描</button>
      {db.warnings.map(w=><p class="warn">{w}</p>)}
      {!current?<div>
        <p class="small">选一个已有账号登录，或者填用户名和密码注册新账号。<Help>同名的账号按编号和目录区分。</Help></p>
        {db.list.map(x=><label class="profile-line"><input type="radio" name="localProfile" checked={loc===x.loc} onChange={()=>{setLoc(x.loc);N(x.name);F(null);}}/> {x.name} · {x.dir??x.id}</label>)}
        <div class="row gap wrap">
          <label>用户名 <input value={name} maxLength="64" autoComplete="off" onInput={e=>N(e.currentTarget.value)}/></label>
          {password('密码',pw,P)}
          <button class="primary" disabled={!loc||!!restore} onClick={()=>run(()=>start(loc))}>登录选中账号</button>
        </div>
        <div class="row gap wrap">
          {password('新建或恢复时重复密码',repeat,R)}
          <button disabled={!!restore} onClick={()=>run(()=>start(null))}>注册空白账号</button>
        </div>
        <p class="small muted">新密码至少 8 位。<Help>旧版没有绑定账号的资料，登录后可以在账号页预览并迁入。</Help></p>
      </div>:<>
        {/* 每个账号可以各放各的位置（用户 2026-12-10）：登录后在这里显示这个账号存在哪里 */}
        <p>存放位置：<code>{db.list.find(x=>x.loc===current.loc)?.dir??current.id}</code> · {status}</p>
        <div class="row gap wrap">
          <button onClick={()=>run(()=>logout(false))}>保存并退出 / 切换账号</button>
          <button onClick={()=>run(()=>session.flush())}>重试保存</button>
          <button onClick={()=>run(async()=>download(current.id+'.kitsuna',await session.export()))}>安全导出</button>
          {status.startsWith('保存失败')&&<button onClick={()=>confirm('确认已有所需备份，并放弃未写入磁盘的编辑？')&&run(()=>logout(false,true))}>放弃未保存修改并退出</button>}
          {status.startsWith('保存失败')&&<button onClick={()=>run(async()=>download(current.id+'-recovery.kitsuna',await session.rescue()))}>另存未提交编辑（加密）</button>}
          {nativeStore?<><button onClick={()=>run(()=>storage({op:'open',loc:current.loc}))}>打开所在目录</button>
            <button onClick={()=>confirm('退出并从列表移除本档？目录中将保留 archived 开头的加密副本和历史备份。永久删除请自行处理。')&&run(()=>logout(true))}>移除本机档案</button>
            <button onClick={()=>run(async()=>{await session.move(destination);await refresh();})}>复制到选定位置并切换</button></>:
            <button onClick={()=>confirm('永久删除本浏览器里此账号及其备份？')&&run(()=>logout(true))}>删除浏览器档案</button>}
        </div>
        {nativeStore&&<p class="small muted">“复制到选定位置”会复制一份，旧的留在原目录。<Help>复制后两份分开修改，不会自动合并。旧副本和历史备份都留在原目录。要彻底移除本机档案，请退出后自己移走那个目录。</Help></p>}
        <details><summary>修改密码</summary>
          <div class="row gap wrap">{password('原密码',pw,P)}{password('新密码',next,Q)}{password('重复新密码',repeat,R)}
            <button onClick={()=>run(async()=>{if(next!==repeat)throw Error('两次新密码不同');await session.password(pw,next);P('');Q('');R('');await refresh();})}>保存新密码</button>
          </div>
        </details>
        <details><summary>恢复历史备份（保留恢复前副本）</summary>
          {backups.length?backups.map(revision=><button class="profile-line" onClick={()=>run(async()=>F(await storage({op:'read',loc:current.loc,revision})))}>{revision}</button>):'暂无自动备份'}
        </details>
      </>}
      <div class="row gap wrap">{restoreFile}
        {restore&&<>
          <span>备份 {restore.name} · {restore.id}</span>
          {current&&password('备份原密码',pw,P)}
          <button onClick={()=>run(async()=>{
            const {value}=await unlock(restore,current?restore.name:name,pw);
            if(!confirm(summary(value)+'。'+(current?'先备份再替换当前账号内容，保留当前密码？':'恢复为独立新档，保留原密码？')))return;
            if(current){delete value.settings.checkpointId;delete value.settings.checkpointHistory;await session.replace(()=>value);F(null);P('');resetView();await refresh();}
            else await start(null,value);
          })}>验证并预览恢复</button>
          <button onClick={()=>F(null)}>取消恢复</button>
        </>}
      </div>
    </fieldset>
    {busy&&<p>处理中…</p>}{msg&&<p role="alert" class="warn">{msg}</p>}
  </section>;
}

