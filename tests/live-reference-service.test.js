import {describe,it,expect} from 'vitest';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {localSolver} from '../scripts/local-solver.mjs';
import {practicalControl} from '../scripts/practical-control.mjs';

const cells=[1,2,3].map(id=>({kind:'own',id,ces:['auto',null]}));
const reference={enabled:true,cells};
const row={bond:15001,score:15001,layout:[],ids:[1,2,3]};
function harness(solverDataKey){
  const children=[];
  let handle;
  localSolver({solverDataKey,spawnWorker(){
    const c=Object.assign(new EventEmitter(),{
      inbox:[],connected:true,
      send(msg,cb){this.inbox.push(structuredClone(msg));cb?.();},
      disconnect(){this.connected=false;},
      emitMessage(m){this.emit('message',m);},
      finish(){this.emitMessage({type:'done',result:{}});},
    });
    children.push(c);return c;
  }}).configureServer({config:{root:'.'},middlewares:{use(_,fn){handle=fn;}}});
  async function request(input,url='/solve'){
    const req=Object.assign(Readable.from([Buffer.from(JSON.stringify(input))]),{
      url,method:'POST',socket:{remoteAddress:'127.0.0.1'},
      headers:{'content-type':'application/json',host:'localhost:5173',origin:'http://localhost:5173'},
    });
    let body='',resolve;
    const result=new Promise(r=>{resolve=r;});
    const res=Object.assign(new EventEmitter(),{
      statusCode:200,setHeader(){},write(chunk){body+=chunk;},
      end(chunk=''){this.writableEnded=true;this.emit('close');resolve({status:this.statusCode,text:body+chunk});},
    });
    await handle(req,res);
    return {result};
  }
  async function start(waves=3){
    const {result}=await request({runToken:'main',practical:{s:{topN:5},waves},
      settings:{questId:10},account:{profileId:123}});
    return {result,child:children.at(-1)};
  }
  const apply=(ref=reference,runToken='main')=>request({runToken,applyReference:ref});
  return {children,request,start,apply};
}

describe('手填例外只能按本机核验过的本条编成确认',()=>{
  async function pending(h,extra={}) {
    const {result}=await h.request({runToken:'candidate',practicalRecheck:{sourceRunToken:'main',draft:{}}});
    h.children.at(-1).emitMessage({type:'done',result:{practicalRecheck:{ok:true,allowMainBest:false,
      entry:row,score:row.score,review:['第 2 格礼装变化'],...extra}}});
    const text=(await result).text.trim().split('\n').at(-1);
    return JSON.parse(text).result.practicalRecheck;
  }
  const answer=async(h,ticket,accept,extra={})=>(await h.request({ticket,runToken:'main',accept,...extra},'/manual-choice')).result;
  it('等待确认时不发榜、不剪枝。确认使用核过的分数，拒绝串轮、重放和改分',async()=>{
    const h=harness(),m=await h.start();
    const r=await pending(h);
    expect(r).toMatchObject({ticket:expect.any(String),bond:15001,allowMainBest:false});
    expect(r.entry).toBeUndefined();
    expect(m.child.inbox).toHaveLength(1);
    expect((await answer(h,r.ticket,true,{runToken:'another'})).status).toBe(409);
    expect((await answer(h,r.ticket,'yes')).status).toBe(409);
    expect(m.child.inbox).toHaveLength(1);
    const yes=await answer(h,r.ticket,true,{score:777777,entry:{bond:999}});
    expect(JSON.parse(yes.text)).toMatchObject({entry:row,allowMainBest:true,synced:true,score:15001});
    expect(m.child.inbox.at(-1)).toEqual({type:'verifiedManualBest',score:15001});
    expect((await answer(h,r.ticket,true)).status).toBe(409);
    expect(h.children).toHaveLength(2);
    const again=await pending(h);
    expect(again.ticket).not.toBe(r.ticket);
    expect(again.entry).toBeUndefined();
    expect(JSON.parse((await answer(h,again.ticket,false)).text)).toEqual({declined:true});
    expect((await answer(h,again.ticket,true)).status).toBe(409);
    expect(m.child.inbox).toHaveLength(2);
    m.child.finish();await m.result;
  });
  it('本轮范围内直接按已验证分数同步，手填例外不影响其他核验',async()=>{
    const h=harness(),m=await h.start();
    const r=await pending(h,{review:undefined,allowMainBest:true});
    expect(r).toMatchObject({entry:row,synced:true});
    expect(r.ticket).toBeUndefined();
    expect(m.child.inbox.at(-1)).toEqual({type:'verifiedManualBest',score:row.score});
    m.child.finish();await m.result;
  });
  it('等待期间若参考线升高，旧结果不得写回主搜索',async()=>{
    const h=harness(),m=await h.start();
    const r=await pending(h);
    const f=await h.apply();
    m.child.emitMessage({type:'referenceApplied',id:m.child.inbox.at(-1).id,reference:{...row,score:17000}});
    await f.result;
    expect(JSON.parse((await answer(h,r.ticket,true)).text).synced).toBe(false);
    expect(m.child.inbox.some(x=>x.type==='verifiedManualBest')).toBe(false);
    m.child.finish();await m.result;
  });
  it('同名旧轮的确认不影响新开搜索，数据变化后要求重验',async()=>{
    let stamp=1;
    const h=harness(()=>[stamp]),m=await h.start();
    const r=await pending(h);
    m.child.finish();await m.result;
    const next=await h.start();
    expect(JSON.parse((await answer(h,r.ticket,true)).text).synced).toBe(false);
    const pending2=await pending(h);
    stamp++;
    expect((await answer(h,pending2.ticket,true)).status).toBe(409);
    expect(next.child.inbox).toHaveLength(1);
    next.child.finish();await next.result;
  });
});

describe('运行中提交参考打法的本机接口',()=>{
  it('不另起引擎。只信任原求解进程的分数，成功后同步本轮的手动核验设置',async()=>{
    const {children,start,apply,request}=harness();
    const {child,result}=await start();
    const pending=await apply({...reference,score:999999,bond:999999});
    expect(children).toHaveLength(1);
    const msg=child.inbox[1];
    expect(msg).toEqual({type:'applyReference',id:expect.any(Number),reference});
    const duplicate=await (await apply()).result;
    expect(duplicate.status).toBe(409);
    child.emitMessage({type:'referenceApplied',id:msg.id+1,reference:{score:99999}});
    child.emitMessage({type:'referenceApplied',id:msg.id,reference:row});
    const reply=await pending.result;
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.text)).toEqual({ok:true,reference:row});
    const {result:manual}=await request({runToken:'recheck',practicalRecheck:{sourceRunToken:'main',draft:{}}});
    expect(children[1].inbox[0].practicalRecheck.request).toMatchObject({
      settings:{reference,questId:10},practical:{s:{topN:5,reference}}});
    children[1].finish();await manual;
    child.finish();
    expect((await result).text).not.toContain('referenceApplied');
  });
  it('未经同轮验证或单面本不能使用，提交失败可以继续改前排',async()=>{
    const {children,start,apply}=harness();
    expect((await (await apply()).result).status).toBe(409);
    expect(children).toHaveLength(0);
    const first=await start(1);
    expect((await (await apply()).result).status).toBe(409);
    first.child.finish();await first.result;
    const {child,result}=await start();
    expect((await (await apply(reference,'wrong')).result).status).toBe(409);
    expect((await (await apply(null)).result).status).toBe(400);
    expect((await (await apply({...reference,enabled:false})).result).status).toBe(400);
    expect(child.inbox).toHaveLength(1);
    const bad=await apply();
    child.emitMessage({type:'referenceApplied',id:child.inbox[1].id,message:'不符合关卡条件'});
    const reply=await bad.result;
    expect(reply.status).toBe(400);
    expect(JSON.parse(reply.text).message).toBe('不符合关卡条件');
    const retry=await apply();
    child.emitMessage({type:'referenceApplied',id:child.inbox[2].id,reference:row});
    expect((await retry.result).status).toBe(200);
    child.finish();await result;
  });
  it('已停、退出或切换轮次时，旧请求结束且不会误投给新一轮',async()=>{
    const {start,apply,request}=harness();
    const first=await start();
    const pending=await apply();
    first.child.emit('exit',1);
    expect((await pending.result).status).toBe(409);
    await first.result;
    const next=await start();
    const newPending=await apply();
    first.child.emitMessage({type:'referenceApplied',id:1,reference:row});
    next.child.finish();
    expect((await newPending.result).status).toBe(409);
    await next.result;
    const third=await start();
    const stopped=await request({runToken:'main'},'/stop');
    expect((await stopped.result).status).toBe(202);
    expect((await (await apply()).result).status).toBe(409);
    third.child.finish();await third.result;
  });
});

describe('同一轮多面本搜索暂停、继续与提交参考',()=>{
  it('主流同步状态，暂停期间可提交参考，彻底停止时释放等待',async()=>{
    const {children,start,apply,request}=harness();
    const {child,result}=await start();
    const ac=new AbortController();
    const gate=practicalControl({signal:ac.signal,send:m=>child.emitMessage(m)});
    child.send=(m,cb)=>{
      if(m.type==='stop')ac.abort();
      else gate.receive(m);
      cb?.();
    };
    const ctrl=(practicalControl,runToken='main')=>request({runToken,practicalControl}).then(x=>x.result);
    expect((await ctrl('pause','wrong')).status).toBe(409);
    expect((await ctrl('invalid')).status).toBe(400);
    expect(JSON.parse((await ctrl('pause')).text)).toEqual({ok:true,paused:true});
    expect(gate.pause.paused).toBe(true);
    const pending=await apply();
    gate.onMultiWave();
    gate.bindReference(ref=>{expect(ref).toEqual(reference);return row;});
    expect(JSON.parse((await pending.result).text)).toEqual({ok:true,reference:row});
    expect(gate.pause.paused).toBe(true);
    const resumed=gate.pause.wait();
    expect(JSON.parse((await ctrl('resume')).text)).toEqual({ok:true,paused:false});
    await resumed;
    await ctrl('pause');
    const stopped=gate.pause.wait();
    expect((await (await request({runToken:'main'},'/stop')).result).status).toBe(202);
    await stopped;
    expect(gate.pause.paused).toBe(false);
    expect((await ctrl('resume')).status).toBe(409);
    child.finish();
    const events=(await result).text.trim().split('\n').map(line=>JSON.parse(line));
    expect(events.filter(x=>x.type==='practicalPause').map(x=>x.paused)).toEqual([true,false,true,false]);
    expect(children).toHaveLength(1);
  });
  it('不接受单面本、已结束、并发、晚到的操作',async()=>{
    const {start,request}=harness();
    const ctrl=practicalControl=>request({runToken:'main',practicalControl});
    const single=await start(1);
    expect((await (await ctrl('pause')).result).status).toBe(409);
    single.child.finish();await single.result;
    const {child,result}=await start();
    const pending=await ctrl('pause');
    const msg=child.inbox[1];
    expect(msg).toEqual({type:'practicalControl',id:expect.any(Number),action:'pause'});
    expect((await (await ctrl('resume')).result).status).toBe(409);
    child.emitMessage({type:'practicalPause',id:msg.id+1,paused:true});
    child.finish();
    expect((await pending.result).status).toBe(409);
    expect((await result).text).not.toContain('practicalPause');
    expect((await (await ctrl('resume')).result).status).toBe(409);
  });
  it('试伤确认多面本后才应用，单面回退、暂停不让提交卡死',async()=>{
    const events=[],ac=new AbortController();
    let t=0;
    const gate=practicalControl({signal:ac.signal,send:m=>events.push(m),now:()=>t});
    const receive=(action,id)=>gate.receive(action==='ref'
      ?{type:'applyReference',reference,id}:{type:'practicalControl',id,action});
    receive('ref',1);
    gate.bindReference(()=>row);
    expect(events).toHaveLength(0);
    receive('pause',2);
    expect(events.at(-1)).toMatchObject({id:1,closed:true,message:expect.stringContaining('面数')});
    const waiting=gate.pause.wait();
    t=800;
    receive('pause',3);
    expect(gate.pause.elapsedMs()).toBe(800);
    t=900;
    receive('resume',4);
    await waiting;
    t=980;
    expect(gate.pause.elapsedMs()).toBe(900);
    receive('ref',5);
    gate.onMultiWave();
    expect(events.at(-1)).toMatchObject({id:5,reference:row});
    receive('pause',6);
    const wait=gate.pause.wait();
    t=1000;
    gate.bindReference(null);
    await wait;
    expect(gate.pause.elapsedMs()).toBe(920);
    expect(events.at(-1)).toEqual({type:'practicalPause',paused:false});
    receive('pause',7);
    expect(events.at(-1)).toMatchObject({id:7,closed:true});
    receive('ref',8);
    expect(events.at(-1)).toMatchObject({id:8,closed:true});
    const single=practicalControl({signal:ac.signal,send:m=>events.push(m)});
    single.receive({type:'applyReference',reference,id:9});
    single.bindReference(()=>row);
    single.bindReference(null);
    expect(events.at(-1)).toMatchObject({id:9,closed:true});
  });
});
