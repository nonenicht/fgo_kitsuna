// 只分配工作进程。等待、失败和队列长度都不参与上界判定。
export function pressure(count,capacity,found,priority,draining=false){
  const base=priority?[.18,.12,.2,.5]:found?[.2,.3,.2,.3]:[.45,.25,.25,.05];
  const n=count/Math.max(1,capacity);
  const drain=n>=8||draining&&n>4;
  const t=Math.min(1,Math.max(0,(n-.5)/3.5));
  // 有首解后提高证明份额。积压时先消化，证明仍可派发。
  const busy=priority?[.05,.05,.45,.45]:found?[.09,.06,.55,.30]:[.09,.06,.80,.05];
  return {drain,weights:base.map((x,i)=>x+(busy[i]-x)*t)};
}
export function phase(cursor){
  const f=cursor?.frame;
  if(f?.final)return {replay:true,depth:0,branches:0};
  let depth=0,branches=0;
  for(let x=f?.child;x&&depth<64;x=x.child){depth++;branches+=x.branches?.length??0;}
  return {replay:false,depth,branches};
}
export function chooseCheck(queue,turn,busy,served=new Map()){
  // 排队顺序是上次让出时间片的顺序。定期直接服务队首，避免一直追着首个难例。
  if(queue.length<2||turn%6===0)return 0;
  // 新路线和累计调用时间少的路线定期先走。独立重放及队首仍有专属机会。
  const fast=queue.findIndex(j=>j.npClear&&!j.slices);
  if(fast>=0&&turn%5!==0)return fast;
  if(turn%5===0||turn%3===1&&turn%4!==0){
    const fresh=turn%5!==0;
    let at=0;
    const score=j=>(j.elapsed||0)+(fresh&&j.alternative?4000:0)+(busy.has(j.family)?2000:0);
    for(let i=1;i<queue.length;i++)if(score(queue[i])<score(queue[at])||
      score(queue[i])===score(queue[at])&&(queue[i].serial??0)<(queue[at].serial??0))at=i;
    if(turn%5===0||!queue.some(j=>phase(j.cursor).replay))return at;
  }
  const novel=turn%4===0;
  if(novel){
    let at=-1,min=Infinity;
    for(const [i,j] of queue.entries()){
      if(j.alternative||busy.has(j.family)||j.restUntil>turn)continue;
      const n=served.get(j.family)||0;
      if(n<min){at=i;min=n;}
    }
    if(at>=0)return at;
  }
  const rank=j=>{
    const p=phase(j.cursor),same=busy.has(j.family);
    const fresh=!j.cursor&&!j.slices;
    const burst=j.burst||0;
    const cool=(j.restUntil||0)>turn;
    // 独立重放已经有完整策略，尽早完成。一次集中推进后让出机会。
    return (p.replay?100:0)+(j.npClear?30:0)-Math.min(60,(j.elapsed||0)/1000)+(cool?-150:0)+(same?-40:0)+
      (novel&&fresh&&!j.alternative?55:0)+(!fresh&&burst>0?25:0)+
      (j.alternative&&fresh?-10:0)+Math.min(8,p.depth)+Math.min(5,Math.log2(1+p.branches));
  };
  let at=0,best=rank(queue[0]);
  for(let i=1;i<queue.length;i++){
    const v=rank(queue[i]);
    if(v>best){best=v;at=i;}
  }
  return at;
}
export function rotate(job,turn){
  job.burst=(job.burst||0)+1;
  if(job.burst>=3){job.burst=0;job.restUntil=turn+4;}
}

