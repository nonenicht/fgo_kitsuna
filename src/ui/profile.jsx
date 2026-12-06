import {useEffect,useState} from 'preact/hooks';
import {download,nativeStore,openSession,storage} from '../account/storage.js';
import {unlock} from '../account/vault.js';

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
    <p class="muted small">{nativeStore?'本机 Windows 目录服务。关闭应用后可复制整个编号目录，也可导出单个加密文件。':'当前使用浏览器本地存储。迁移或清除缓存前请先导出加密文件。'} 用户名和档案编号可见，资料由密码加密。请妥善保存密码，忘记后无法找回。无需游戏密码。</p>
    <p class="muted small">桌面版和网页版的账号各存一份，不会自动同步。要换着用：在用过的一边登录后点“安全导出”，得到一个 .kitsuna 文件；到另一边点“选择加密备份”选这个文件，输入原用户名和密码恢复。导出后两边再改的内容不会互相带过去，换边前再导出一次。</p>
    <fieldset disabled={busy}>
      {nativeStore&&<div class="row gap wrap">
        <label>新档或迁移的上级目录 <select value={destination} onChange={e=>setRoot(e.currentTarget.value)}>{db.locations.map(x=><option value={x.root}>{x.dir}</option>)}</select></label>
        <button onClick={()=>run(async()=>{const id=await storage({op:'pick'});if(id)setRoot(id);await refresh();})}>选择位置或添加已有目录</button>
      </div>}
      <button onClick={()=>run(refresh)}>重新扫描</button>
      {db.warnings.map(w=><p class="warn">{w}</p>)}
      {!current?<div>
        <p>登录已有账号，或使用下方用户名与密码创建独立新档。同名档案按编号和目录区分。</p>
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
        <p>新密码至少 8 位。旧版未绑定账号的资料可在登录后预览迁入。</p>
      </div>:<>
        <p>{db.list.find(x=>x.loc===current.loc)?.dir??current.id} · {status}</p>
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
        {nativeStore&&<p class="muted small">迁移复制当前已保存资料，旧副本与历史备份保留在原目录。两份独立修改，不自动合并。要移除本机档案，请退出后自行移走该目录。</p>}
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

