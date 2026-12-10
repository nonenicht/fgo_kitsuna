import { meetsCoverage } from './battleOptions.js';

// Symbols survive the checkpoint layer's object spread, but are never part of
// a JSON request, checkpoint key or saved cursor.
export const workerClock = Symbol('workerClock');
const categories=['probe','bound','exhausted','pass','hint','miss','pending','unknown','error'];
function classify(q,r){
  if(!r || r.ok===false) return 'error';
  if(q.mode==='probe') return 'probe';
  const hands=q.mode==='proveHands'||q.mode==='certifyHands';
  const proof=hands||q.mode==='proveNp';
  const model=q.options?.hands?'hands-bound-v1':'np-bound-v1';
  if(q.mode==='boundNp')
    return r.ok===true && r.proofModel===model && r.status==='impossible'?'bound':'unknown';
  if(proof){
    if(!r.ok||r.proofModel!==(hands?'hands-v1':'np-dfs-v1')) return 'unknown';
    if(r.status==='pending'&&r.cursor!=null) return 'pending';
    if(r.status==='exhausted'&&q.mode!=='certifyHands') return 'exhausted';
  }
  if(r.status==='pass'&&r.replayVerified===true){
    if(hands) return r.strategy&&meetsCoverage(r,q.options?.coverage??100)?'pass':'unknown';
    if(Array.isArray(r.plan)&&r.plan.length&&r.plan.length===r.waves&&
      r.plan.every((w,i)=>w?.wave===i+1&&Array.isArray(w.skills)&&Array.isArray(w.nps)&&w.nps.length))
      return q.options?.hands?'hint':'pass';
  }
  if(q.mode==='suggestWaves'&&r.status==='hint') return 'hint';
  if((q.mode==='verify'||q.mode==='suggestWaves')&&r.status==='notFound') return 'miss';
  return 'unknown';
}

// Each completed slice is counted once. As a cursor advances, transfer the
// preceding slices to its eventual outcome. A dropped or interrupted chain
// remains pending. Weak keys avoid retaining large battle trees for telemetry.
export function timeRequests(engine,clock=()=>performance.now(),onStart=null){
  const totals=Object.fromEntries(categories.map(k=>[k,{count:0,ms:0}]));
  const running=new Set(), chains=new WeakMap();
  const timed=engine[workerClock]===true;
  const object=x=>x!==null&&typeof x==='object';
  function begin(q){
    const token={start:clock()},settle=onStart?.(q);
    running.add(token);
    return r=>{
      if(!running.delete(token)) return;
      const category=classify(q,r);
      let ms=Math.max(0,clock()-token.start),count=1;
      settle?.(ms,r); // 按本片实际占用结算，不重复累加游标历史。
      const prior=object(q.cursor)&&chains.get(q.cursor);
      if(prior){
        chains.delete(q.cursor);
        totals.pending.count-=prior.count;
        totals.pending.ms-=prior.ms;
        ms+=prior.ms;count+=prior.count;
      }
      if(category==='pending'&&object(r.cursor)) chains.set(r.cursor,{count,ms});
      totals[category].count+=count;
      totals[category].ms+=ms;
    };
  }
  const request=async q=>{
    let finish;
    try{
      const input=timed?{...q,[workerClock]:()=>finish=begin(q)}:q;
      if(!timed) finish=begin(q);
      const result=await engine.request(input);
      finish?.(result);
      return result;
    }catch(e){
      finish?.(null);
      throw e;
    }
  };
  const wrapped=Object.create(engine,{request:{value:request}});
  function snapshot(){
    const now=clock();
    const byOutcome={};
    for(const [k,v] of Object.entries(totals))
      byOutcome[k]={count:v.count,ms:Math.max(0,Math.round(v.ms))};
    byOutcome.active={count:running.size,ms:Math.round([...running].reduce((s,t)=>s+Math.max(0,now-t.start),0))};
    return {basis:timed?'worker':'request',byOutcome,
      totalMs:Object.values(byOutcome).reduce((s,x)=>s+x.ms,0)};
  }
  return {engine:wrapped,snapshot};
}
