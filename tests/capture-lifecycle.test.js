import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { rootCertificates } from 'node:tls';
import { setTimeout as sleep } from 'node:timers/promises';

// 只在临时目录模拟设备状态。假代理父进程等待子进程，只有子进程占端口。
// 不执行传给 adb 的任何 shell 命令，不安装证书，不连接真实模拟器。
const fake = String.raw`
using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Diagnostics;
using System.Threading;
class Fake {
  static string dir = Environment.GetEnvironmentVariable("FAKE_DEVICE");
  static string FileAt(string name) { return Path.Combine(dir,name); }
  static bool Has(string name) { return File.Exists(FileAt(name)); }
  static void Set(string name,string value) { File.WriteAllText(FileAt(name),value); }
  static void Adb(string[] args) {
    string cmd=String.Join(" ",args);
    File.AppendAllText(FileAt("calls"),cmd+"\n");
    string key="settings put global http_proxy ";
    if(cmd.EndsWith("get-state")) Console.WriteLine("device");
    else if(cmd.Contains("getprop ")) Console.WriteLine("12");
    else if(cmd.Contains("pm list packages")) Console.WriteLine("package:com.aniplex.fategrandorder");
    else if(cmd.Contains("su -c 'id'")) Console.WriteLine("uid=0(root)");
    else if(cmd.Contains("settings get global http_proxy")) Console.WriteLine(File.ReadAllText(FileAt("proxy")));
    else if(cmd.Contains("settings list global")) {
      string value=File.ReadAllText(FileAt("proxy"));
      string[] parts=(Has("stuck") && Has("launched") && value==":0"?"127.0.0.1:8080":value).Split(':');
      Console.WriteLine("http_proxy="+value);
      Console.WriteLine("global_http_proxy_host="+parts[0]);
      Console.WriteLine("global_http_proxy_port="+parts[1]);
    }
    else if(cmd.Contains(key)) Set("proxy",cmd.Substring(cmd.IndexOf(key)+key.Length));
    else if(cmd.Contains("reverse --remove")) File.Delete(FileAt("reverse"));
    else if(cmd.Contains("reverse tcp:")) Set("reverse",cmd);
    else if(cmd.Contains("umount ")) File.Delete(FileAt("mounted"));
    else if(cmd.Contains("mount -t tmpfs")) Set("mounted","1");
    else if(cmd.Contains("cat /proc/mounts") && Has("mounted")) Console.WriteLine("tmpfs /system/etc/security/cacerts tmpfs rw 0 0");
    else if(cmd.Contains("ls /system/") && Has("mounted")) Console.WriteLine(args[args.Length-1]);
    else if(cmd.Contains("monkey -p")) Set("launched","1");
  }
  static bool Running(DateTime limit) { return DateTime.UtcNow<limit && !Has("finish"); }
  static int Main(string[] args) {
    string exe=System.Reflection.Assembly.GetExecutingAssembly().Location;
    if(Path.GetFileName(exe)=="adb.exe") { Adb(args); return 0; }
    DateTime limit=DateTime.UtcNow.AddSeconds(105);
    bool child=args[0]=="child";
    string role=child?args[1]:(Array.IndexOf(args,"-s")>=0?"run":"init");
    int port=int.Parse(child?args[2]:args[Array.IndexOf(args,"--listen-port")+1]);
    string marker=role+(child?"-child-":"-parent-")+Process.GetCurrentProcess().Id;
    Set(marker,"1");
    if(!child) {
      if(role=="run") {
        string option=Array.Find(args,x=>x.StartsWith("kitsuna_out=",StringComparison.Ordinal));
        if(option==null) return 9;
        string probe="argv-check-"+Guid.NewGuid().ToString("N");
        File.WriteAllText(Path.Combine(option.Substring("kitsuna_out=".Length),probe),"ok");
        if(!File.Exists(Path.Combine(FileAt("saved data"),probe))) return 9;
      }
      var start=new ProcessStartInfo(exe,"child "+role+" "+port){UseShellExecute=false,CreateNoWindow=true};
      using(var p=Process.Start(start)) {
        while(Running(limit) && !p.WaitForExit(40)) {
          if(Has("crash") && Has("launched")) return 23;
        }
      }
      return 0;
    }
    var listener=new TcpListener(IPAddress.Loopback,port);
    listener.ExclusiveAddressUse=true;
    try { listener.Start(); } catch(SocketException) { Set("bind-failed","1");return 8; }
    Set("bound-"+marker,"1");
    if(role=="init") {
      string home=Environment.GetEnvironmentVariable("USERPROFILE");
      Directory.CreateDirectory(Path.Combine(home,".mitmproxy"));
      File.Copy(FileAt("public.pem"),Path.Combine(home,".mitmproxy","mitmproxy-ca-cert.pem"));
    }
    while(Running(limit)) {
      if(role=="run" && Has("save") && Has("launched")) {
        string done=FileAt(@"saved data\kitsuna-capture-done.txt");
        if(!File.Exists(done)) {
          string json=FileAt(@"saved data\fake.json");
          File.WriteAllText(json,"{}");
          File.WriteAllText(done,json);
        }
      }
      Thread.Sleep(40);
    }
    listener.Stop();
    return 0;
  }
}
`;

const read = p => fs.readFileSync(p,'utf8').trim();
async function until(ok, why, ms=8000) {
  const end=Date.now()+ms;
  do { if(await ok())return; await sleep(75); } while(Date.now()<end);
  throw Error(why);
}
async function listen(port) {
  const s=net.createServer();
  s.listen({host:'127.0.0.1',port,exclusive:true});
  await once(s,'listening');
  const n=s.address().port;
  await new Promise(resolve=>s.close(resolve));
  return n;
}
function alive(pid) {
  // 信号 0 只探测存活状态。绝不按记录的 PID 终止进程。
  try { process.kill(pid,0);return true; }
  catch(e) { if(e.code==='ESRCH')return false; throw e; }
}

describe.skipIf(process.platform!=='win32')('Windows PowerShell 5.1 抓取进程回收（离线）',()=>{
  let root, ps;
  beforeAll(()=>{
    // Windows 的 TEMP 可能是 RUNNER~1。PowerShell 的 Get-Item 会展开为长路径。
    // 先取得实际目录，假代理仍严格检查带空格的完整参数。
    root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'kitsuna offline ')));
    const win=process.env.SystemRoot;
    ps=path.join(win,'System32/WindowsPowerShell/v1.0/powershell.exe');
    const compiler=path.join(win,'Microsoft.NET/Framework/v4.0.30319/csc.exe');
    fs.writeFileSync(path.join(root,'fake.cs'),fake);
    execFileSync(compiler,['/nologo','/target:exe','/out:adb.exe','fake.cs'],{cwd:root,windowsHide:true});
    fs.copyFileSync(path.join(root,'adb.exe'),path.join(root,'mitmdump.exe'));
    for(const name of ['capture.ps1','CaptureJob.cs','kitsuna_capture.py']){
      fs.copyFileSync(path.resolve('tools/capture',name),path.join(root,name));
    }
  },30000);
  afterAll(()=>{
    if(root)fs.rmSync(root,{recursive:true,force:true,maxRetries:12,retryDelay:150});
  });

  async function scenario(fn){
    const dir=fs.mkdtempSync(path.join(root,'mock '));
    const at=name=>path.join(dir,name);
    const mark=(name,value='1')=>fs.writeFileSync(at(name),value);
    // Node 自带的公开 PEM 只作证书格式样本。不读取用户证书库，不生成私钥。
    mark('public.pem',rootCertificates[0]);
    mark('proxy','old.invalid:8765');
    const port=await listen(0);
    const children=new Set();
    const names=()=>fs.readdirSync(dir);
    const live=()=>names().filter(n=>/^(init|run)-(parent|child)-\d+$/.test(n))
      .filter(n=>alive(Number(n.split('-').pop())));
    function start(extra=[]){
      const child=spawn(ps,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'capture.ps1'),
        '-Adb',path.join(root,'adb.exe'),'-Mitmdump',path.join(root,'mitmdump.exe'),
        '-Device','offline-test','-Out',at('saved data'),'-Port',String(port),'-Yes',...extra],{
        cwd:dir,windowsHide:true,stdio:['ignore','pipe','pipe'],
        env:{...process.env,USERPROFILE:dir,HOME:dir,APPDATA:dir,LOCALAPPDATA:dir,KITSUNA_CAPTURE_STOP:at("cancel"),FAKE_DEVICE:dir,
          HOMEDRIVE:path.parse(dir).root.slice(0,-1),HOMEPATH:dir.slice(2)},
      });
      children.add(child);
      let log='';
      for(const io of [child.stdout,child.stderr])io.on('data',b=>{log+=b;});
      // exit 不依赖子进程是否仍占用继承的输出管道。
      const result=once(child,'exit').then(([code])=>({code,log}));
      const timer=setTimeout(()=>{if(child.exitCode===null)child.kill();},50000);
      child.once('exit',()=>{clearTimeout(timer);children.delete(child);});
      return {child,result};
    }
    async function released(){
      await until(()=>!live().length,'仍有假代理进程存活');
      expect(fs.existsSync(at('bind-failed'))).toBe(false);
      // Windows 强制结束进程后，套接字可能稍晚才释放。仍须实际绑定同一端口。
      const deadline=Date.now()+3000;
      for(;;){
        try { expect(await listen(port)).toBe(port); break; }
        catch(e){ if(e.code!=='EADDRINUSE' || Date.now()>=deadline)throw e; await sleep(75); }
      }
    }
    function restored(){
      expect(read(at('proxy'))).toBe('old.invalid:8765');
      expect(fs.existsSync(at('mounted'))).toBe(false);
      expect(fs.existsSync(at('reverse'))).toBe(false);
      expect(read(at('calls'))).toContain('settings put global http_proxy 127.0.0.1:'+port);
      expect(read(at('calls'))).toContain('umount /system/etc/security/cacerts');
    }
    try { await fn({at,mark,names,start,released,restored,port}); }
    finally {
      mark('finish');
      for(const child of children)if(child.exitCode===null)child.kill();
      await until(()=>!live().length,'测试清理时假进程未自行退出');
    }
  }

  it('旧版残留不能作为原代理保存，显式修复后恢复直连',()=>scenario(async t=>{
    t.mark('proxy','127.0.0.1:'+t.port);
    expect((await t.start(['-Check']).result).code).not.toBe(0);
    expect((await t.start(['-Restore']).result).code).toBe(0);
    expect(read(t.at('proxy'))).toBe(':0');
    t.mark('save');
    expect((await t.start().result).code).toBe(0);
    expect(read(t.at('proxy'))).toBe(':0');
    await t.released();
  }),65000);

  it('旧键已清除但持久化代理残留时禁止误报成功',()=>scenario(async t=>{
    t.mark('proxy',':0');t.mark('stuck');t.mark('save');
    expect((await t.start().result).code).not.toBe(0);
    await t.released();
    expect(fs.existsSync(t.at('mounted'))).toBe(false);
  }),65000);

  it('首次生成证书、保存后释放两代进程和端口，第二次复用证书与端口',()=>scenario(async t=>{
    t.mark('save');
    for(let i=1;i<=2;i++){
      const {code,log}=await t.start().result;
      expect(code,log).toBe(0);
      expect(read(t.at('saved data/kitsuna-capture-done.txt'))).toBe(t.at('saved data/fake.json'));
      expect(t.names().filter(n=>n.startsWith('bound-init-child-'))).toHaveLength(1);
      expect(t.names().filter(n=>n.startsWith('bound-run-child-'))).toHaveLength(i);
      await t.released();
      t.restored();
    }
  }),120000);

  it('手动停止走原脚本的清理，保留原自定义代理',()=>scenario(async t=>{
    const {result}=t.start();
    await until(()=>fs.existsSync(t.at('launched')),'未完成模拟设备初始化',35000);
    t.mark('cancel');
    const {code,log}=await result;
    expect(code,log).toBe(3);
    await t.released();
    t.restored();
  }),65000);

  it('等待超时时回收代理并恢复旧代理和挂载',()=>scenario(async t=>{
    const {code,log}=await t.start(['-TimeoutMinutes','0']).result;
    expect(code,log).toBe(2);
    await t.released();
    t.restored();
  }),65000);

  it('代理启动器意外退出后也回收仍在监听的子进程',()=>scenario(async t=>{
    t.mark('crash');
    const {code,log}=await t.start().result;
    expect(code,log).toBe(1);
    await t.released();
    t.restored();
  }),65000);

  it('强制关闭本次 PowerShell 时系统释放代理，随后可手动恢复设备',()=>scenario(async t=>{
    const {child,result}=t.start();
    await until(()=>fs.existsSync(t.at('launched')),'未完成模拟设备初始化',35000);
    expect(child.exitCode).toBeNull();
    child.kill();
    await result;
    await t.released();
    const {code,log}=await t.start(['-Restore']).result;
    expect(code,log).toBe(0);
    expect(fs.existsSync(t.at('mounted'))).toBe(false);
    expect(fs.existsSync(t.at('reverse'))).toBe(false);
    expect(read(t.at('proxy'))).toBe('old.invalid:8765');
  }),105000);
});
