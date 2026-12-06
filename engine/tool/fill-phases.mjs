// 清单预览默认不联网。--fetch 才按需请求 JP 阶段，--check-local 只解析已有阶段。
// 运行前先用 coverage.mjs 刷新清单。可附若干 id/phase 限定范围。
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
const input=new URL('./coverage.json',import.meta.url);
const args=process.argv.slice(2);
const fetch=args.includes('--fetch'),local=args.includes('--check-local');
if(fetch&&local)throw Error('一次只选一种模式');
const names=args.filter(x=>!['--fetch','--check-local'].includes(x));
if(names.some(x=>!/^\d+\/\d+$/.test(x)))throw Error('阶段格式为 id/phase');
const key=r=>r.id+'/'+r.phase;
const rows=JSON.parse(fs.readFileSync(input)).entries.filter(r=>r.phase!=null&&
  (names.length?names.includes(key(r)):r.required||r.scope==='ordinary')&&
  (local?!!r.waves:!r.waves));
console.log(local?'本地解析检查':'待补阶段',rows.length);
if(!local&&!fetch){console.log(rows.map(key).join(' '));process.exit(0);}
if(!rows.length)process.exit(0);
const env={...process.env,KITSUNA_OFFLINE:local?'1':'0'};
const child=spawn(env.KITSUNA_ENGINE??'D:/dev/kitsuna-engine.exe',
  ['--serve',env.KITSUNA_DATA??'D:/dev/chaldea-data/dist',env.KITSUNA_CACHE??'D:/dev/engine-cache'],
  {cwd:root,env,stdio:['pipe','pipe','inherit']});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const read=async()=>JSON.parse((await lines.next()).value);
let errors=0;
const results=[];
try{
  if((await read()).rearTeam!==1)throw Error('需要新版引擎');
  for(const r of rows){
    child.stdin.write(JSON.stringify({id:key(r),mode:'rearCatalog',quest:{id:r.id,phase:r.phase}})+'\n');
    const a=await read();
    if(a.id!==key(r))throw Error('响应 ID 不符');
    const loaded=a.ok===true&&!!a.questDigest;
    if(!loaded)errors++;
    const row={phase:key(r),loaded,questDigest:a.questDigest,fieldDigest:a.fieldDigest,fieldReleases:a.fieldReleases,mechanics:a.questMechanics,error:a.error};
    results.push(row);
    console.log(JSON.stringify(row));
  }
}finally{child.stdin.end();child.kill();}
console.log('加载成功',rows.length-errors,'仍缺失',errors,'。加载检查不代表实战验证。请重新运行 coverage.mjs 更新清单。');
if(local&&!names.length){
  const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const evidence={check:'parseOnly',inventorySha256:sha(input),engineSha256:sha(env.KITSUNA_ENGINE??'D:/dev/kitsuna-engine.exe'),results};
  fs.writeFileSync(new URL('./coverage-load.json',import.meta.url),JSON.stringify(evidence,null,2)+'\n');
}
if(errors)process.exitCode=1;

