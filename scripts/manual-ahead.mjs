import {availableParallelism,freemem} from 'node:os';
import {EnginePool} from '../src/solver/engine.js';
import {stopAndSpeed,moreEngines,memoryShort} from '../src/solver/practicalSettings.js';

// 只在备选需要重新排技能时，才让空闲引擎预取即将轮到的独立分工。
// 调度顺序、胜出条件仍由原循环掌握。预取故障时回到原来的引擎重算。
export function manualAhead({options,settings,signal,check=()=>{},create=o=>new EnginePool(o),
    free=freemem,cpus=availableParallelism()}){
  const {engines,keepFreeGB}=stopAndSpeed(settings);
  const cap=Math.min(2,cpus-3,engines==='auto'?2:engines-1);
  const work=new Map(),helpers=[];
  let capacity=0,started=false,closed=false,queue=[],timer;
  // 只并行没有固定手牌证明、不会读取其他试算前缀的提名。
  const independent=req=>req?.plan?.proposalOnly===true&&!req.plan.fixedTurns&&
    (req.mode==='planSearch'||req.mode==='planCheck'&&[40,80].includes(req.plan.maxSims));
  const low=()=>memoryShort(free(),keepFreeGB);
  function close(){
    if(closed)return;
    closed=true;
    clearInterval(timer);
    signal?.removeEventListener('abort',close);
    for(const h of helpers)h.pool.cancel();
    work.clear();queue=[];waiting=null;
  }
  // 助手试算下一份时，前台有时已经追上它。只在确实等待期间用空闲主引擎
  // 取后面的独立试伤。每台至多一项在途，碰到实装证明仍交回原顺序。
  let waiting,primaryBusy=false;
  function dispatch(item,run,release){
    const {key,req}=item,scan=req.mode==='planSearch';
    const probe=scan?{...req,plan:{...req.plan,scanUntilProof:true}}:req;
    const task={done:false};
    task.answer=Promise.resolve().then(()=>closed?null:run(probe))
      .then(r=>r?.ok&&!r.cancelled&&(!scan||r.scanComplete===true)?r:null,()=>null)
      .finally(()=>{task.done=true;release();pump()});
    work.set(key,task);
  }
  function pump(){
    if(closed)return;
    const blocked=()=>{
      while(queue.length&&work.has(queue[0].key))queue.shift();
      return !queue.length||work.size>=capacity;
    };
    for(const h of helpers){
      if(!h.ready||h.busy||h.pool.failure)continue;
      if(blocked())return;
      h.busy=true;
      dispatch(queue.shift(),q=>h.pool.request(q),()=>{h.busy=false});
    }
    if(waiting&&!waiting.task.done&&!primaryBusy&&!blocked()&&queue[0].req.mode==='planSearch'){
      primaryBusy=true;
      dispatch(queue.shift(),waiting.normal,()=>{primaryBusy=false});
    }
  }
  function start(){
    started=true;
    const count=Math.min(cap,moreEngines({free:free(),bondThreads:0,keepFreeGB:keepFreeGB+0.35}));
    if(count<1)return close();
    capacity=4*(count+1);
    signal?.addEventListener('abort',close,{once:true});
    timer=setInterval(()=>{if(low())close()},1000);
    timer.unref();
    for(let n=0;n<count;n++){
      const h={pool:create({...options,workers:1,background:true}),ready:false,busy:false};
      helpers.push(h);
      Promise.resolve().then(()=>closed?null:h.pool.start()).then(info=>{
        if(closed)return;
        check(info);h.ready=true;pump();
      }).catch(()=>{h.pool.cancel()});
    }
  }
  function offer(upcoming){
    if(closed||signal?.aborted||cap<1)return;
    if(!started)start();
    if(closed)return;
    queue=[];
    for(const req of upcoming){
      if(!independent(req))continue;
      const key=JSON.stringify(req);
      if(!work.has(key))queue.push({key,req});
      if(queue.length>=(req.mode==='planSearch'?capacity:helpers.length*2))break;
    }
    pump();
  }
  async function take(req,normal){
    if(!closed&&started&&independent(req)){
      const key=JSON.stringify(req),task=work.get(key);
      queue=queue.filter(item=>item.key!==key);
      if(task){
        work.delete(key);
        // 短试不占主引擎。已经完成时马上返回，不等更靠后的分工。
        const lease={task,normal};
        if(req.mode==='planSearch'&&!task.done)waiting=lease;
        pump();
        const r=await task.answer;
        if(waiting===lease)waiting=null;
        if(!closed&&r&&!signal?.aborted)return r;
      }
    }
    return normal(req);
  }
  return {offer,take,close};
}
