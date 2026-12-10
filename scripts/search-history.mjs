import {publish} from './atomic-rename.mjs';
import {createHash,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {mkdirSync,existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {gzipSync,gunzipSync} from 'node:zlib';

const size=160;
const base=()=>join(process.env.KITSUNA_HOME||join(process.env.LOCALAPPDATA||homedir(),'FGO_Kitsuna'),'Search');
export function storage(id,root,create,space='history'){
  if(!['history','routes'].includes(space))throw Error('目录无效');
  if(typeof id!=='string'||!/^[-a-f0-9]{32,64}$/i.test(id))throw Error('断点编号无效');
  const dir=join(root,createHash('sha256').update(id).digest('hex'),space);
  if(create)mkdirSync(dir,{recursive:true,mode:0o700});
  const key=readFileSync(join(root,'local.key'));
  function read(n){
    const b=readFileSync(join(dir,n)),c=createDecipheriv('aes-256-gcm',key,b.subarray(0,12));
    c.setAAD(Buffer.from(id+'/'+space+'/'+n));c.setAuthTag(b.subarray(-16));
    return JSON.parse(gunzipSync(Buffer.concat([c.update(b.subarray(12,-16)),c.final()])));
  }
  function write(n,value){
    const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);
    c.setAAD(Buffer.from(id+'/'+space+'/'+n));
    const file=join(dir,n),tmp=file+'.'+randomBytes(8).toString('hex')+'.tmp';
    writeFileSync(tmp,Buffer.concat([iv,c.update(gzipSync(JSON.stringify(value),{level:1})),c.final(),c.getAuthTag()]),{mode:0o600});
    publish(tmp,file);
  }
  // 单个主搜索追加清场记录。保留旧版 list 为只读前缀。
  // 每条记录先提交正文，再原子发布独立编号。读取者只会看到连续的已提交前缀。
  const has=n=>existsSync(join(dir,n));
  if(space==='routes'){
    let keys;
    const slot=i=>'route-index-'+i;
    function index(){
      keys??=has('list')?read('list'):[];
      while(has(slot(keys.length)))keys.push(read(slot(keys.length)));
      return keys;
    }
    return {
      has:n=>n==='list'?has('list')||has(slot(0)):has(n),
      read:n=>n==='list'?index().slice():read(n),
      write(n,value){
        if(n!=='list')return write(n,value);
        const a=index();
        if(value.length<a.length||a.some((k,i)=>value[i]!==k))throw Error('清场索引必须连续追加');
        while(a.length<value.length){
          const k=value[a.length];
          if(!has(k))throw Error('清场正文尚未保存');
          write(slot(a.length),k);a.push(k);
        }
      },exists:has('index')
    };
  }
  return {read,write,has,exists:has('index')};
}
export function readHistory({id,page},root=base()){
  const db=storage(id,root,false),m=db.read('index');
  const last=Math.max(1,Math.ceil(m.total/size));
  if(page==null)page=last;
  if(!Number.isSafeInteger(page)||page<1||page>last)throw Error('页码无效');
  return {...m,page,last,rows:m.total?db.read(String(page)).slice(0,Math.min(size,m.total-(page-1)*size)):[]};
}
export function history(id,quest,root=base()){
  let db,m,rows=[],dirty=false,error='',serial=0,disabled=false;
  const pending=new Map();
  const fail=()=>{error='历史记录保存失败，请检查磁盘空间和本机断点目录。搜索继续。'};
  try{
    db=storage(id,root,true);
    m=db.exists?db.read('index'):{total:0,drivers:{},round:0,quest};
    if(m.total%size)rows=db.read(String(Math.ceil(m.total/size))).slice(0,m.total%size);
    m.round++;
  }catch{disabled=true;fail()}
  function flush(){
    if(!dirty||disabled)return;
    try{
      // 先写所有待提交页，最后发布索引。读者短暂占用文件时，
      // 下次进度刷新重试，旧索引仍只看得到此前成功提交的前缀。
      for(const [page,list] of pending)db.write(page,list);
      db.write('index',m);
      pending.clear();dirty=false;error='';
    }catch(e){
      error='历史记录暂未写入（'+(e.code??'文件错误')+'），下次刷新重试。搜索继续。';
      if(pending.size>=32){
        disabled=true;pending.clear();
        error='历史连续写入失败（'+(e.code??'文件错误')+'），待写满 32 页，已停止新增记录。搜索继续。';
      }
    }
  }
  function add(e){
    if(disabled)return;
    const row={seq:++m.total,round:m.round,...e};
    rows.push(row);dirty=true;pending.set(String(Math.ceil(m.total/size)),rows);
    if(e.lead){
      const v=m.drivers[e.lead]??={proposed:0,sent:0,cleared:0,returned:0};
      if(e.stage==='提名')v.proposed++;
      if(e.stage==='请求'&&e.mode==='suggestWaves')v.sent++;
      if(e.stage==='返回'&&e.mode==='suggestWaves'){
        v.returned++;v.cleared=Math.max(v.cleared,e.cleared??0);
      }
    }
    if(rows.length===size){rows=[];flush();}
  }
  return {add,summary(){flush();return {id,total:m?.total??0,round:m?.round,drivers:m?structuredClone(m.drivers):{},error}},
    wrap(engine,elapsed){
      const send=engine.request.bind(engine);
      engine.request=async q=>{
        const team=q.team??[],ids=team.slice(0,3).map(x=>x?.svtId),sup=team.slice(0,3).find(x=>x?.support)?.svtId;
        const actors=q.waveActors?.map(i=>ids[i]??null),lead=actors?.at(-1);
        const item={request:++serial,mode:q.mode??'verify',ids,support:sup,actors,lead,mc:q.mysticCode?.id,recovery:!!q.exactRecovery};
        add({...item,stage:'请求',ms:elapsed()});
        try{
          const r=await send(q);
          add({...item,stage:'返回',ms:elapsed(),status:r.status??(r.ok?'完成':'异常'),cleared:r.clearedWaves,
            plan:Array.isArray(r.plan)?r.plan.map(w=>(w.nps??[]).map(i=>ids[i]).filter(Boolean)):undefined});
          return r;
        }catch(e){add({...item,stage:'返回',ms:elapsed(),status:'通信异常'});throw e}
      };
    }};
}
