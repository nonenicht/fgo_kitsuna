import {storage} from './search-history.mjs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {meetsCoverage} from '../src/solver/battleOptions.js';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function confirmed(r,coverage){
  return !!(r?.ok&&r.status==='pass'&&r.proofModel==='hands-v1'&&r.replayVerified===true&&r.strategy&&meetsCoverage(r,coverage));
}
const families=new Map();
const family=req=>req.team.slice(0,3).map(x=>x?.svtId??x).sort((a,b)=>a-b).join('/');
export function routes(id,root=join(process.env.KITSUNA_HOME||join(process.env.LOCALAPPDATA||homedir(),'FGO_Kitsuna'),'Search')){
 const db=storage(id,root,true,'routes'),get=(k,f=null)=>db.has(k)?db.read(k):f;
 const dirKey=root+id;
 const index=()=>get('list',[]),policy=()=>get('policy',{auto:true,choices:{}});
 function key(k){if(!/^[a-f0-9]{64}$/.test(k)||!db.has(k))throw Error('找不到这条清场记录');return k}
 function add(req,plan,cards,stamp,origin=null,program=null){
   const k=hash(program?[req,plan,program]:[req,plan]),list=index();
   if(!list.includes(k)){
     db.write(k,{req,plan,cards,stamp,origin,program,at:Date.now(),number:list.length+1});
     db.write('list',[...list,k]);
   }else if(cards&&!get(k).cards)db.write(k,{...get(k),cards,origin:null});
   return k;
 }
 function save(k,side,r){
   const opt=get(k).req.options;
   const status=(!opt.simpleRules||r.strategy?.model==='simple-1')&&confirmed(r,opt.coverage)?'pass':r.status==='pending'&&r.cursor?'pending':'unknown';
   if(side==='extended'){
     if(status==='pass')db.write(k+'-extended-pass',r);
   }else if(status==='pass'){
     db.write(k+'-pass',r);
     if(side==='manual')db.write('manual-passes',[...new Set([...get('manual-passes',[]),k])]);
   }
   if(status==='pending')db.write(k+side+'-cursor',r.cursor);
   db.write(k+side,{manualDepth:r.manualDepth,s1Ms:r.s1Ms,status:r.candidateFailed?'failed':status,at:Date.now(),nodes:r.totalNodes,npState:r.npState,reason:r.reason||r.error});
   return status;
 }
 function api({op,k,value,page=0,grouped=false,group=null,remaining=false}){
   const p=policy();
   if(op==='default'){p.auto=!!value;db.write('policy',p)}
   else if(op==='choose'){
     key(k);if(!['auto','pause','default'].includes(value))throw Error('选择无效');
     p.choices[k]=value;db.write('policy',p);
   }else if(op==='extendedResult')return get(key(k)+'-extended-pass');
   else if(op==='result')return get(key(k)+'-pass')??get(k+'-team-pass');
   else if(op!=='list')throw Error('操作无效');
   const all=index().reverse(),start=Math.max(0,Math.trunc(Number(page)||0))*20;
   let keys=all;
   const groups=new Map();
   if(grouped){
     for(const k of all){
       const id=dirKey+k;
       if(!families.has(id)){if(families.size>10000)families.clear();families.set(id,family(get(k).req))}
       const name=families.get(id);
       if(!groups.has(name))groups.set(name,[]);
       groups.get(name).push(k);
     }
     if(remaining)for(const [name,a] of groups){
       const open=a.filter(k=>!db.has(k+'-pass'));
       if(open.length)groups.set(name,open);else groups.delete(name);
     }
     keys=group?(groups.get(group)??[]):[...groups.values()].map(a=>a.find(k=>db.has(k+'-pass')||db.has(k+'-team-pass'))??a[0]);
   }
   return {auto:p.auto,total:keys.length,routes:all.length,teams:groups.size,rows:keys.slice(start,start+20).map(k=>{
     const {req,plan,cards,at,number,origin,program}=get(k);
     return {k,req,plan,cards,at,number,origin,program,closed:!!get('closed-'+hash(family(req)),false),group:family(req),count:groups.get(family(req))?.length,teamVerified:db.has(k+'-team-pass'),choice:p.choices[k]||'default',verified:db.has(k+'-pass'),main:get(k+'main'),manual:get(k+'manual'),extended:get(k+'extended')};
   })};
 }
 return {add,save,api,automatic:k=>get(key(k)+'main'),closeFamily:id=>db.write('closed-'+hash(JSON.parse(id).join('/')),true),teamPass(k,r){
   const row=get(key(k));if(!confirmed(r,row.req.options.coverage)||r.strategy?.model!=='simple-1')throw Error('同配置见证未通过');
   if(!db.has(k+'-team-pass'))db.write(k+'-team-pass',r);
 },passedKeys:()=>new Set(get('manual-passes',[])),policy(){
   const p=policy(),m=get('manual-owner');
   if(m?.until>Date.now())p.choices[m.k]='pause';
   return p;
 },extra:k=>get(key(k)+'extended'),extraCursor:k=>get(key(k)+'extended-cursor'),claim:k=>db.write('manual-owner',{k,until:k?Date.now()+30000:0}),read:k=>get(key(k)),pass:k=>get(k+'-pass'),cursor(k){
   const side=['manual','main'].filter(x=>get(k+x)?.status==='pending').sort((a,b)=>(get(k+b).nodes||0)-(get(k+a).nodes||0))[0];
   return side?get(k+side+'-cursor'):null;
 }};
}
export async function review(store,k,stamp,engine,signal,progress,extended=false){
 const {req,plan,program,stamp:old}=store.read(k);
 if(hash(old)!==hash(stamp))throw Error('引擎或数据版本已变化。保留原记录，请使用原版本复核。');
 if(extended?store.extra(k)?.status==='pass':store.pass(k))return {status:'pass'};
 store.claim(k);
 const timer=setInterval(()=>store.claim(k),8000);
 try{
 let cursor=extended?store.extraCursor(k):store.cursor(k);
 while(!signal.aborted){
   const r=await engine.request({...req,...(program&&!extended&&{jointProgram:program}),...(extended&&{options:{...req.options,simpleOnly:false}}),mode:'certifyHands',hintPlan:plan,cursor,budgetSeconds:8});
   if(extended?store.extra(k)?.status==='pass':store.pass(k))return {status:'pass'};
   if(!r.ok)throw Error(r.error||'复核未完成');
   const status=store.save(k,extended?'extended':'manual',r);
   progress({status,nodes:r.totalNodes});
   if(status!=='pending')return {status};
   if(hash(cursor)===hash(r.cursor))throw Error('本片没有推进，已保存进度。可稍后继续。');
   cursor=r.cursor;
 }
 return {status:'paused'};
 }finally{clearInterval(timer);store.claim(null)}
}
