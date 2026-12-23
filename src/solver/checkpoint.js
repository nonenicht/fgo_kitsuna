// 断点存独立战斗输入的结论、最后一个完整时间片和已验证见证。
// 恢复时重新建立羁绊堆，避免把进程退出时的半个异步操作当作已经完成。
import {publish} from '../../scripts/atomic-rename.mjs';
import {createHash,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync,readdirSync,statSync,existsSync} from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';
import {homedir} from 'node:os';
import {join} from 'node:path';
const hash=x=>createHash('sha256').update(x).digest('hex');
function canonical(x){
  if(Array.isArray(x))return x.map(canonical);
  if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));
  return x;
}
const digest=x=>hash(JSON.stringify(canonical(x)));
// 搜索相关源码的指纹。桌面版打包后源文件不在，构建脚本先算好，用 __KITSUNA_CODE__ 写进包里。
export function codeDigest(){
  if(typeof __KITSUNA_CODE__==='string')return __KITSUNA_CODE__;
  // 2026-12-11 删了只给多面分支用的 checkQueue、relay、waveTeams、dispatch（旧搜索只管冠位战和单面本）
  const code=['gearRules','depth','marginal','practicalSchedule','requestTiming','family','teamPlans','temporal','margins','resourceOrder','mystic','reference','experience','adaptive','appearances','bondPool','bondSymmetry','locks','bondObjective','search','training','projectLayouts','inventory','supportLayouts','supportConfig','tiers','battleOptions','ceStats']
    .map(n=>hash(readFileSync(new URL(n+'.js',import.meta.url))));
  for(const n of ['core/input','core/support','core/optimizer','core/bond','core/campaign-bond','account/toplogin'])
    code.push(hash(readFileSync(new URL('../'+n+'.js',import.meta.url))));
  code.push(hash(readFileSync(new URL('../../scripts/clear-routes.mjs',import.meta.url))));
  return digest(code);
}
export function engineStamp(exe,dir){
  const files=readdirSync(dir).sort().map(name=>{const s=statSync(join(dir,name));return [name,s.size,s.mtimeMs]});
  return {exe:hash(readFileSync(exe)),files:digest(files),code:codeDigest()};
}
export function openCheckpoint({id,resume,identity,root=join(process.env.KITSUNA_HOME||join(process.env.LOCALAPPDATA||homedir(),'FGO_Kitsuna'),'Search')}){
  if(!/^[a-f0-9-]{32,64}$/i.test(id??''))throw Error('续算编号无效');
  const folder=join(root,hash(id)),fp=digest(identity);
  mkdirSync(root,{recursive:true,mode:0o700});
  const secret=join(root,'local.key');
  if(!existsSync(secret))writeFileSync(secret,randomBytes(32),{flag:'wx',mode:0o600});
  const key=readFileSync(secret);
  function save(name,value){
    const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);
    c.setAAD(Buffer.from(id+name+fp));
    const bytes=Buffer.concat([iv,c.update(gzipSync(JSON.stringify(value),{level:1})),c.final(),c.getAuthTag()]);
    const file=join(folder,name),tmp=file+'.'+randomBytes(8).toString('hex')+'.tmp';
    writeFileSync(tmp,bytes,{flag:'wx',mode:0o600,flush:true});
    publish(tmp,file);
  }
  function read(name){
    const b=readFileSync(join(folder,name)),c=createDecipheriv('aes-256-gcm',key,b.subarray(0,12));
    c.setAAD(Buffer.from(id+name+fp));c.setAuthTag(b.subarray(-16));
    return JSON.parse(gunzipSync(Buffer.concat([c.update(b.subarray(12,-16)),c.final()])));
  }
  if(resume){
    try{if(read('scope')!==fp)throw Error();}
    catch{throw Error('无法续算。请检查原账号、关卡、配置、引擎、数据版本和本机断点。原记录已保留。');}
  }else{
    mkdirSync(folder,{mode:0o700});save('scope',fp);
  }
  const stats={id,resumed:!!resume,reused:0,continued:0,restored:0};
  const old=resume?new Set(readdirSync(folder).filter(n=>!n.endsWith('.tmp'))):new Set();
  const reused=new WeakSet();
  return {stats,
    feedback:old.has('feedback')?read('feedback'):undefined,
    saveFeedback(value){save('feedback',value)},
    reused:r=>reused.has(r),
    priority:old.has("priority")&&read("priority")===true,prioritize(){save("priority",true)},
    *wins(){for(const name of old)if(name.startsWith('win-')){stats.restored++;yield read(name)}},
    win(w){save('win-'+(w.archiveId??digest([w.f.P,w.f.v,w.item.layout,w.combo,w.tier,w.team])),w)},
    wrap(engine){
      const request=engine.request.bind(engine);
      engine.request=async q=>{
        const {budgetSeconds,cursor,...input}=q;
        const phased=['proveHands','certifyHands','proveNp'].includes(q.mode);
        if(!phased&&!['probe','boundNp','suggestWaves','verify'].includes(q.mode))return request(q);
        const name='r-'+digest(input);
        if(old.has(name)&&cursor==null){
          const prior=read(name);
          if(prior.status!=='pending'){stats.reused++;reused.add(prior);return prior;}
          if(prior.cursor){stats.continued++;q={...q,cursor:prior.cursor};}
          old.delete(name);
        }
        const r=await request(q);
        if(r.ok!==false && (q.mode==='probe'||['pass','hint','impossible','exhausted'].includes(r.status)||
           (phased&&r.status==='pending'&&r.cursor)))save(name,r);
        return r;
      };
    }
  };
}
