import {checkEnvelope,createKey,encryptProfile,unlock,writer} from './vault.js';
import {newProfile} from './profile.js';
import {idb,LOCAL_SERVICE} from '../data.js';

// 有本机服务（桌面版或本机开发服务器）时，账号存在 Windows 目录里；否则存浏览器。
export const nativeStore=LOCAL_SERVICE;
const KEY='kitsuna:encrypted:1';
export async function storage(input){
  if(nativeStore){
    const res=await fetch('/__profile',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
    const out=await res.json();
    if(!res.ok)throw Error(out.error||'本机账号服务不可用');
    return out;
  }
  const db=await idb();
  try{return await new Promise((resolve,reject)=>{
    const {op,loc,env,expected,backup,revision}=input;
    const write=['create','write','remove'].includes(op);
    const tx=db.transaction('kv',write?'readwrite':'readonly'),store=tx.objectStore('kv');
    let answer;
    tx.oncomplete=()=>resolve(answer);
    tx.onabort=()=>reject(tx.error||Error('存储事务已取消'));
    const req=store.get(KEY);
    req.onsuccess=()=>{
      try{
        const all=req.result??{},entry=all[loc];
        const info=([loc,{current}])=>({loc,id:current.id,name:current.name,rev:current.rev});
        if(op==='list')answer={list:Object.entries(all).map(info),warnings:[],locations:[]};
        else if(op==='create'){
          checkEnvelope(env);
          if(all[env.id])throw Error('账号编号已存在');
          all[env.id]={current:env,backups:{}};
          answer=info([env.id,all[env.id]]);
        }else if(!entry)throw Error('找不到账号');
        else if(op==='read')answer=checkEnvelope(revision?entry.backups[revision]:entry.current);
        else if(op==='backups')answer=Object.keys(entry.backups);
        else if(expected!==entry.current.rev)throw Error('其他窗口已修改此账号，请另存编辑后重新登录');
        else if(op==='remove')delete all[loc];
        else if(op==='write'){
          if(backup)entry.backups[expected]=entry.current;
          entry.current=checkEnvelope(env);
          answer=info([loc,entry]);
        }else throw Error('未知操作');
        if(write)store.put(all,KEY);
      }catch(e){reject(e);tx.abort();}
    };
  });}finally{db.close();}
}
async function acquire(loc){
  if(!navigator.locks)return ()=>{}; // the transactional revision check still applies
  return new Promise((ok,no)=>{
    navigator.locks.request('kitsuna:'+loc,{ifAvailable:true},lock=>{
      if(!lock)return no(Error('此账号已在另一个窗口打开，请先退出'));
      return new Promise(release=>ok(release));
    }).catch(no);
  });
}
export async function openSession({loc,name,password,root,source,notify,changed,dataVersion}){
  let auth,value,entry;
  if(loc){
    const env=await storage({op:'read',loc});
    auth=await unlock(env,name,password);
    value=auth.value;
    entry={loc,id:env.id,name:env.name,rev:env.rev};
    delete auth.value;
  }else{
    value=source?structuredClone(source):newProfile();
    delete value.settings.checkpointId;delete value.settings.checkpointHistory;
    if(dataVersion)value.dataVersion=dataVersion;
    auth=await createKey(name,password);
    entry=await storage({op:'create',root,env:await encryptProfile(auth,value)});
  }
  let release=await acquire(entry.loc),closed=false,busy=false;
  async function write(next,backup=false,newAuth=auth){
    const env=await encryptProfile(newAuth,next);
    entry=await storage({op:'write',loc:entry.loc,env,expected:entry.rev,backup});
    auth=newAuth;
  }
  const saves=writer(write,notify);
  async function exclusive(task){
    if(closed||busy)throw Error('账号正在切换，请稍后再试');
    busy=true;
    try{await saves.flush();return await task();}finally{busy=false;}
  }
  return {
    get entry(){return entry;},get value(){return value;},get busy(){return busy;},
    dirty:saves.dirty,flush:saves.flush,
    edit(change){
      if(closed)return;
      if(busy)throw Error('正在写入备份，请稍后重试');
      value=change(value);if(dataVersion)value={...value,dataVersion};saves.set(value);changed();
    },
    replace:change=>exclusive(async()=>{
      const next={...change(value)};if(dataVersion)next.dataVersion=dataVersion;
      await write(next,true);
      value=next;changed();notify('已备份并保存');
    }),
    password:(old,next)=>exclusive(async()=>{
      await unlock(await storage({op:'read',loc:entry.loc}),entry.name,old);
      await write(value,true,await createKey(entry.name,next,entry.id));
      notify('密码已更新，已有备份仍用原密码');
    }),
    move:root=>exclusive(async()=>{
      const env=await storage({op:'read',loc:entry.loc});
      if(env.rev!==entry.rev)throw Error('磁盘版本已变更');
      const dest=await storage({op:'create',root,env});
      const next=await acquire(dest.loc);
      release();release=next;entry=dest;changed();notify('已切换到验证过的新副本，旧目录仍保留');
    }),
    export:()=>exclusive(()=>encryptProfile(auth,value)),
    rescue:()=>encryptProfile(auth,value),
    discard(){if(busy||closed)throw Error('请等待当前操作完成');closed=true;release();auth=null;value=null;},
    close:(remove=false)=>exclusive(async()=>{
      if(remove)await storage({op:'remove',loc:entry.loc,expected:entry.rev});
      closed=true;release();auth=null;value=null;
    }),
  };
}
export function download(name,value){
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(value)],{type:'application/json'}));
  a.download=name;a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}

