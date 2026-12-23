// 交互任务专用。不能改变主搜索的顺序、重试预算和请求数。
import {EnginePool} from '../src/solver/engine.js';
import {verified} from '../src/solver/proofPlan.js';

export function fixedReplays({limit=640,bytes=12*1024*1024}={}){
  const saved=new Map(),pending=new Map();
  let total=0;
  function complete(r){
    const p=r?.plan;
    return r?.ok&&!r.cancelled&&!r.budget&&!r.error&&!r.timeout&&p?.fixedWeakHand&&
      !p.budget&&!p.forced&&!p.prefixOnly&&!p.cancelled&&!p.timeout&&!p.error&&!p.candidate&&
      (verified(p)||p.ok===false&&Number.isInteger(p.failAt));
  }
  async function request(req,run){
    if(req.mode!=='planCheck'||!Array.isArray(req.plan?.fixedTurns)||req.plan.force||req.plan.proposalOnly)return run(req);
    const key=JSON.stringify(req);
    const prev=saved.get(key);
    if(prev){
      saved.delete(key);saved.set(key,prev);
      return JSON.parse(prev.value);
    }
    if(pending.has(key)){
      // 共享的那次没有查完时，不能代替另一次独立核验。
      try{
        const other=await pending.get(key);
        if(complete(other))return structuredClone(other);
      }catch{}
      return run(req);
    }
    const promise=Promise.resolve().then(()=>run(req));
    pending.set(key,promise);
    try{
      const r=await promise;
      if(complete(r)){
        const value=JSON.stringify(r),size=2*(key.length+value.length);
        if(limit>0&&size<=bytes){
          while(saved.size&&(saved.size>=limit||total+size>bytes)){
            const oldest=saved.keys().next().value;
            total-=saved.get(oldest).size;saved.delete(oldest);
          }
          total+=size;saved.set(key,{value,size});
        }
      }
      return r;
    }finally{pending.delete(key)}
  }
  return {request,get size(){return saved.size}};
}

export function interactiveEngines(){
  let pool, loading, primary, timer;
  const proofs=fixedReplays();
  function acquire(o){
    clearTimeout(timer);
    if(pool&&(pool.failure||pool.cancelled||pool.stopping)){
      pool.stop();pool=null;
    }
    if(!pool){
      pool=new EnginePool(o);
      const run=pool.request.bind(pool);
      pool.request=req=>proofs.request(req,job=>run((job.mode==='planCheck'&&job.plan?.fixedTurns||job.mode==='planSearch'&&job.plan?.proposalOnly)
          ? {...job,plan:{...job.plan,interactiveProof:true}} : job));
      // 各进程使用同一版引擎。已有可用进程即可处理降配，其余进程就绪后再分担任务。
      primary=pool.start(1);
      primary.catch(()=>{});
      loading=o.workers>1?Promise.all([primary,pool.start(o.workers-1)]).then(([a,b])=>a.concat(b)):primary;
    }else{
      pool.stats={requests:0,ms:0};
      const wanted=o.workers;
      if(pool.workers.length<wanted){
        const added=pool.start(wanted-pool.workers.length);
        loading=Promise.all([loading,added]).then(([a,b])=>a.concat(b));
      }
      if(pool.workers.length>wanted){
        for(let n=pool.workers.length;n>wanted;n--)pool.retire({newest:true});
        loading=loading.then(info=>info.slice(0,wanted));
      }
    }
    loading.catch(()=>{});
    return {pool,ready:loading,first:primary};
  }
  function keepOne(){
    for(let n=pool.workers.length;n>1;n--)pool.retire({newest:true});
    loading=primary;
  }
  function release(){
    if(!pool||pool.stopping||pool.failure||pool.queue.length||!pool.workers[0]?.ready||
       pool.workers.some(w=>w.busy||w.retiring))return false;
    // 命中记录时追加的进程可能还没启动完成。只归还已就绪的主进程。
    if(pool.workers.some(w=>!w.ready))keepOne();
    if(pool.workers.length>1){
      timer=setTimeout(keepOne,12_000);
      timer.unref();
    }
    return true;
  }
  function close(){
    clearTimeout(timer);
    if(pool&&!pool.stopping)pool.cancel();
    pool=null;
  }
  return {acquire,release,close,get size(){return pool?.workers.length??0}};
}
