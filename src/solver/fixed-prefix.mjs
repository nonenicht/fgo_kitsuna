// Only local to a single manual attempt. Do not infer universal infeasibility.
// checkFixed reads fixedTurns[w] and waves[w], in order, and stops at note(w,...).
// Keys use the same serialized input as the external solver. Never cross a turn,
// lineup, code, flag or budget boundary. Reuse only fixed-prefix rejection.
export function fixedPrefix({onReuse}={}) {
  const memo=new Map(), stats={hits:0,stored:0,evicted:0,byKind:{},byWave:{}};
  function keys(q) {
    const p=q?.plan;
    if(q?.mode!=='planCheck'||!q.quest||!Array.isArray(q.team)||q.team.length<3||
       !Array.isArray(p?.fixedTurns)||!Array.isArray(p.waves)||p.waves.length!==p.fixedTurns.length||
       p.force||p.traits||p.proposalOnly||p.bound!=null||p.manualDetails||!p.maxSims||
       !p.waves.every((t,i)=>Array.isArray(t.np)&&t.np.length<=3&&new Set(t.np).size===t.np.length&&
         t.np.every(n=>Number.isInteger(n)&&n>=0&&n<=2)&&
         Number.isInteger(p.fixedTurns[i]?.target)&&Array.isArray(p.fixedTurns[i].skills)))return [];
    const {waves,fixedTurns,...flags}=p;
    // If the last wave fails there is no suffix to bypass.
    return waves.slice(0,-1).map((_,i)=>JSON.stringify({...q,plan:{flags,n:waves.length,
      waves:waves.slice(0,i+1),turns:fixedTurns.slice(0,i+1)}}));
  }
  function valid(r){
    const p=r?.plan,w=p?.failAt;
    if(r?.ok!==true||!Number.isInteger(w)||w<0||p?.ok!==false||p.fixedWeakHand!==true||
      [r,p].some(x=>x.cancelled||x.budget||x.error||x.aborted||x.unsupported||x.timeout||x.unknown||x.candidate||x.prefixOnly||x.forced||x.proof)||
      !Number.isSafeInteger(p.sims)||p.sims<0||!Array.isArray(p.waves)||p.waves.length!==w+1||
      p.waves.some((a,i)=>a.wave!==i||!Array.isArray(a.skills))||!p.reason?.startsWith('第 '+(w+1)+' 面'))return false;
    return p.kind==='np'&&/距满槽还差|被封印|当前不能行动|未满足宝具发动条件/.test(p.reason)
      ||p.kind==='state'&&/技能 [123] 不可用，剩余 CD [1-9]|没有所选的敌/.test(p.reason)
      ||p.kind==='damage'&&/照记录打完还有敌人|未证明全部手牌可清场（目标、伤害或跨面状态）$/.test(p.reason);
  }
  async function ask(q,execute){
    const ks=keys(q);
    for(const k of ks){
      const ev=memo.get(k);
      if(!ev)continue;
      stats.hits++;
      stats.byKind[ev.kind]=(stats.byKind[ev.kind]??0)+1;
      stats.byWave[ev.failAt+1]=(stats.byWave[ev.failAt+1]??0)+1;
      onReuse?.(q,ev);
      return {ok:true,prefixOnly:true,plan:{ok:false,prefixOnly:true,fixedWeakHand:true,...ev}};
    }
    const r=await execute(q);
    if(ks.length&&valid(r)){
      const {failAt,kind,reason,actor,sims}=r.plan,k=ks[failAt];
      if(k&&k.length<=65536&&sims<q.plan.maxSims){
        if(memo.size>=64&&!memo.has(k)){memo.delete(memo.keys().next().value);stats.evicted++}
        memo.set(k,{failAt,kind,reason,actor});stats.stored++;
      }
    }
    return r;
  }
  return {ask,stats};
}
