// This service handles opaque encrypted envelopes only. Never accept a client path.
// A Windows picker grants access to a specific root. The source file picker is
// deliberately separate, via the browser File System Access API.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import { execFile,spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { checkEnvelope } from '../src/account/vault.js';

const digest=s=>createHash('sha256').update(s).digest('hex');
const read=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const missing=e=>{if(e.code!=='ENOENT') throw e;return null;};
async function atomic(file,obj) {
  const tmp=file+'.'+randomUUID()+'.tmp',fd=await fs.open(tmp,'wx',0o600);
  try {
    try {await fd.writeFile(JSON.stringify(obj));await fd.sync();} finally {await fd.close();}
    await fs.rename(tmp,file);
  } catch(e){await fs.unlink(tmp).catch(()=>{});throw e;}
}
async function exclusive(dir,fn) {
  // Kernel lifetime lock, released on process exit, including abnormal termination.
  const key=digest((await fs.realpath(dir)).toLowerCase()).slice(0,40);
  const endpoint=process.platform==='win32'?'\\\\.\\pipe\\kitsuna-'+key:path.join(os.tmpdir(),'ks-'+key+'.sock');
  const server=net.createServer(s=>s.destroy());
  await new Promise((ok,no)=>server.once('error',()=>no(Error('另一个窗口正在写入此目录，请稍后重试'))).listen(endpoint,ok));
  try{return await fn();}finally{await new Promise(resolve=>server.close(resolve));}
}
async function pick() {
  if(process.platform!=='win32') throw Error('此目录选择器仅在 Windows 可用');
  const cmd='Add-Type -AssemblyName System.Windows.Forms; $f=New-Object System.Windows.Forms.FolderBrowserDialog; if ($f.ShowDialog() -eq "OK") {[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($f.SelectedPath)))}';
  const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-STA','-Command',cmd],{windowsHide:true});
  return Buffer.from(stdout.trim(),'base64').toString('utf8');
}
const FILE='profile.kitsuna';
export function profileStore(home,choose=pick,portable=null) {
  const index=path.join(home,'roots.json'),primary=path.join(home,'Accounts');
  const custom=async()=>await read(index).catch(missing)??[];
  async function roots(){return [...new Set([primary,...(portable?[portable]:[]),...await custom()])];}
  const info=(dir,env)=>({loc:digest(dir),dir,id:env.id,name:env.name,rev:env.rev});
  async function scan(){
    const list=[],warnings=[],locations=[];
    for(const root of await roots()){
      locations.push({root:digest(root),dir:root});
      let dirs;
      try {
        const items=await fs.readdir(root,{withFileTypes:true});
        dirs=items.some(x=>x.name===FILE)?[root]:items.filter(x=>x.isDirectory()).map(x=>path.join(root,x.name));
      } catch {warnings.push('目录暂不可用 '+root);continue;}
      for(const dir of dirs)try{
        const e=await read(path.join(dir,FILE)).catch(missing);
        if(e&&!list.some(x=>x.dir===dir))list.push(info(dir,checkEnvelope(e)));
      }catch{warnings.push('无法读取或格式不兼容 '+dir);}
    }
    return {list,locations,warnings};
  }
  return async function call({op,loc,root,env,expected,backup,revision}){
    await fs.mkdir(primary,{recursive:true});
    if(op==='list')return scan();
    if(op==='pick'){
      const dir=await choose();
      if(!dir)return null;
      await exclusive(home,async()=>atomic(index,[...new Set([...await custom(),dir])]));
      return digest(dir);
    }
    const found=await scan();
    const entry=found.list.find(x=>x.loc===loc);
    if(op==='create'){
      checkEnvelope(env);
      const dest=found.locations.find(x=>x.root===root)?.dir;
      if(!dest||await fs.stat(path.join(dest,FILE)).catch(missing))throw Error('请选择账号的上级目录');
      const dir=path.join(dest,env.id);
      await fs.mkdir(dir); // no overwrite, including a damaged or incomplete directory
      await atomic(path.join(dir,FILE),env);
      const verify=checkEnvelope(await read(path.join(dir,FILE)));
      if(JSON.stringify(verify)!==JSON.stringify(env))throw Error('新副本校验失败，原档仍有效');
      return info(dir,env);
    }
    if(!entry)throw Error('账号路径不可用，请检查磁盘或重新登记目录');
    const {dir}=entry,file=path.join(dir,FILE);
    if(op==='open'){spawn('explorer.exe',[dir],{windowsHide:true,stdio:'ignore'}).on('error',()=>{});return true;}
    if(op==='backups')return (await fs.readdir(dir)).filter(x=>/^backup-[0-9a-f-]{36}\.kitsuna$/.test(x));
    if(op==='read'){
      if(revision&&!/^backup-[0-9a-f-]{36}\.kitsuna$/.test(revision))throw Error('备份名无效');
      return checkEnvelope(await read(revision?path.join(dir,revision):file));
    }
    if(op==='remove')return exclusive(dir,async()=>{
      if(checkEnvelope(await read(file)).rev!==expected)throw Error('磁盘版本已改变，请重新登录');
      // Reversible removal. Only rename the known envelope, never delete a user directory.
      await fs.rename(file,path.join(dir,'archived-'+randomUUID()+'.kitsuna'));
      return true;
    });
    if(op==='write')return exclusive(dir,async()=>{
      const prev=checkEnvelope(await read(file));
      if(checkEnvelope(env).id!==prev.id||prev.rev!==expected)throw Error('磁盘版本已改变。请另存当前编辑，再重新登录');
      if(backup)await atomic(path.join(dir,'backup-'+prev.rev+'.kitsuna'),prev);
      await atomic(file,env);
      return info(dir,env);
    });
    throw Error('未知操作');
  };
}
export function localProfiles(){
  const home=process.env.KITSUNA_HOME||path.join(process.env.LOCALAPPDATA||os.homedir(),'FGO_Kitsuna');
  const call=profileStore(home,pick,process.env.KITSUNA_PORTABLE_ACCOUNTS);
  return {name:'kitsuna-local-profiles',apply:'serve',configureServer(server){
    server.middlewares.use('/__profile',async(req,res)=>{
      res.setHeader('Cache-Control','no-store');
      res.setHeader('Content-Type','application/json');
      const host=req.headers.host;
      if(req.method!=='POST'||req.headers['content-type']!=='application/json'||req.headers.origin!=='http://'+host||
        !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)){
        res.statusCode=403;res.end('{}');return;
      }
      try{
        let size=0;const parts=[];
        for await(const buf of req){if((size+=buf.length)>268435456)throw Error('档案超过 256 MiB，请先导出收藏');parts.push(buf);}
        res.end(JSON.stringify(await call(JSON.parse(Buffer.concat(parts).toString('utf8')))));
      }catch(e){res.statusCode=409;res.end(JSON.stringify({error:e.code|| (e instanceof SyntaxError?'文件格式损坏':e.message)}));}
    });
  }};
}

