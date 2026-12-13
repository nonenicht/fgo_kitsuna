// Request-scoped negative filter. Use only in the alternate-allocation loop.
// The source of truth is checkFixed in engine/lib/kitsuna/plan_check.dart (before assess).
const slot=n=>Number.isInteger(n)&&n>=0&&n<3;
const move=a=>a&&slot(a.target)&&
  (a.svt==null?slot(a.mc)&&a.skill==null:slot(a.svt)&&slot(a.skill)&&a.mc==null);
const sameMove=(a,b)=>move(a)&&move(b)&&a.svt===b.svt&&a.mc===b.mc&&a.skill===b.skill&&a.target===b.target;
function scope(q){
  const p=q?.plan,t=p?.fixedTurns?.[0];
  if(q?.mode!=='planCheck'||!q.quest||!Array.isArray(q.team)||q.team.length<3||
     !Array.isArray(p?.fixedTurns)||!Array.isArray(p?.waves)||p.waves.length!==p.fixedTurns.length||
     p.force||p.traits||p.proposalOnly||p.bound!=null||!t||!Number.isInteger(t.target)||t.target<0||
     !Array.isArray(t.skills)||!t.skills.every(move)||
     !p.waves.every(w=>Array.isArray(w?.np)&&w.np.every(slot)&&new Set(w.np).size===w.np.length))return null;
  // Only card/NP choices and future turns may differ. Keep other options, authoring targets and limits.
  const {waves,fixedTurns,...flags}=p;
  const {cards,level,pattern,...beforeAttack}=t;
  const {np,...wave}=waves[0];
  try{
    const key=JSON.stringify({...q,plan:{flags,length:waves.length,beforeAttack,wave}},(_,v)=>{
      if(typeof v==='number'&&!Number.isFinite(v)||typeof v==='function'||typeof v==='symbol')throw Error();
      return v;
    });
    if(key.length>65536)return null;
    return {key,np:[...np],skills:t.skills};
  }catch{return null}
}
const ambiguous=x=>!x||['budget','forced','cancelled','canceled','aborted','stopped','timeout','timedOut','unknown','unsupported','incomplete','expired','error','candidate','prefixOnly'].some(k=>x[k])||
  /unknown|budget|timeout|cancel|abort|unsupported|inconclusive|未确定|未判|未证明|未完成|超时|用完|预算|停止|取消|不支持|未知|未能证明|耗尽|未找到|没有找到/i.test([x.status,x.kind,x.reason].join(' '));
function evidence(reply,source){
  const p=reply?.plan,t=p?.waves?.[0];
  if(reply?.ok!==true||ambiguous(reply)||ambiguous(p)||p.ok!==false||p.fixedWeakHand!==true||
      p.failAt!==0||p.sims!==0||p.proof||!Array.isArray(p.waves)||p.waves.length!==1||t?.wave!==0||
      !Array.isArray(t.skills)||!t.skills.every((a,j)=>sameMove(a,source.skills[j])))return null;
  if(p.kind==='np'&&slot(p.actor)&&source.np.includes(p.actor)&&t.skills.length===source.skills.length){
    // blocked.first in Dart. Only reuse the named actor; do not copy diagnostics about other actors.
    const match=/^第 1 面开完技能后，前排 ([123])（[^；]*?） 当前 NP -?\d+(?:\.\d+)?%，距满槽还差 (\d+(?:\.\d+)?) 个百分点(?:；|。)/u.exec(p.reason);
    if(match&&Number(match[1])===p.actor+1&&Number(match[2])>0)
      return {kind:'np',actor:p.actor,reason:'第 1 面同一技能前缀，前排 '+match[1]+' 的 NP 尚缺 '+match[2]+' 个百分点'};
  }
  if(p.kind==='state'){
    const m=/^第 1 面 (御主|第 ([123]) 位) 技能 ([123]) 不可用，剩余 CD ([1-9]\d*)$/u.exec(p.reason);
    const a=source.skills[t.skills.length];
    if(m&&a&&(m[1]==='御主'?a.svt==null&&a.mc===Number(m[3])-1:
      a.svt===Number(m[2])-1&&a.skill===Number(m[3])-1))return {kind:'state',reason:p.reason};
  }
  return null;
}
export function prefixCache(){
  const cache=new Map();
  const stats={hits:0,misses:0,stored:0,skipped:0,np:0,cd:0,evicted:0};
  async function ask(req,execute){
    const s=scope(req),old=s&&cache.get(s.key);
    const rule=old&&(old.get('cd')??s.np.map(i=>old.get(i)).find(Boolean));
    if(rule){
      stats.hits++;stats[rule.kind==='np'?'np':'cd']++;
      // fixedWeakHand identifies the fixed-route protocol, NOT a successful proof.
      return {ok:true,prefixOnly:true,plan:{ok:false,prefixOnly:true,fixedWeakHand:true,failAt:0,sims:0,...rule}};
    }
    stats.misses++;
    const q=await execute(req),now=s&&scope(req);
    const ev=now&&now.key===s.key&&String(now.np)===String(s.np)&&evidence(q,s);
    if(ev){
      if(cache.size>=64&&!cache.has(s.key)){cache.delete(cache.keys().next().value);stats.evicted++}
      if(!cache.has(s.key))cache.set(s.key,new Map());
      cache.get(s.key).set(ev.actor??'cd',ev);stats.stored++;
    }else stats.skipped++;
    return q;
  }
  return {ask,stats};
}
