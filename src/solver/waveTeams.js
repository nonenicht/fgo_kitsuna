// 多面快搜只提供队伍和操作顺序建议。预测值不能用作排除条件。
// 各面独立试伤，对每个敌人比较伤害和 HP。只打一个目标的宝具不能靠过量伤害覆盖其他目标。
import { projected,backward } from './margins.js';
const sum = xs => xs.reduce((a,b)=>a+b,0);
export function actor(id, p, waves, borrowed) {
  const floor=[];
  const ratios=waves.map((hp,w)=>{
    const r=hp.map((h,j)=>Math.max(0,p.damage?.[w]?.[j]??0)/Math.max(1,h));
    const worst=Math.min(...r);
    floor.push(worst);
    return .7*Math.min(1.6,worst)+.3*sum(r.map(x=>Math.min(1.6,x)))/r.length;
  });
  return {id,borrowed,profile:p,waves,ratios,floor,initial:p.initial??0,self:p.self??0,party:p.party??0,
    single:p.singleBuff??0,amplify:p.amplify??0,target:p.target??0,flexible:p.flexible??0,buff:p.buff??0,npParty:p.npParty??0,npBuff:p.npBuff??0};
}
const assist = a => 2*a.party+a.target+.5*a.buff;
const byScore = (a,b)=>b.score-a.score;
function shortlist(pool, waves, fixed) {
  const keep=new Set(pool.filter(a=>fixed.includes(a.id)));
  function take(fn,n) {
    for(const a of [...pool].sort((a,b)=>fn(b)-fn(a)).slice(0,n))keep.add(a);
  }
  take(assist,6);
  take(a=>assist(a)+a.single+a.amplify,4);
  for(let w=0;w<waves.length;w++){
    take(a=>a.ratios[w],9);
    take(a=>a.ratios[w]*(1+Math.min(100,a.initial+a.self)/100)+
      (assist(a)+(w+1<waves.length?2*a.npParty+a.npBuff:0))/200,9);
  }
  return [...keep];
}

// 在近似模型中把一次性定向增益看作可分配预算 B。要让每面伤害比达到 t，
// 第 i 面至少需 max(0,t/r_i-1)。从最弱一面起逐段解总需求=B，避免同一增益每面重复计入。
// 该松弛仅用于排序。真实技能不可任意拆分，持续时间、目标和乘区都交给 Laplace。
export function balancedRatio(ratios,budget) {
  const r=[...ratios].sort((a,b)=>a-b);
  if(!r.length || r[0]<=0)return 0;
  let inv=0;
  for(let i=0;i<r.length;i++){
    inv+=1/r[i];
    const level=(budget+i+1)/inv;
    if(i===r.length-1 || level<=r[i+1])return level;
  }
}

// 普通逐面队列同时保留无外援估计和按乘区叠加的估计。
export function wavePlan(team,n,scale=1,lastActor=null){
  const waves=team[0].waves??Array.from({length:n},()=>[1]);
  const profiles=team.map(x=>x.profile??x);
  const ratios=team.map((a,i)=>waves.map((hp,w)=>{
    if(!scale||!a.profile)return a.ratios[w];
    const q=hp.map((h,j)=>Math.min(1.6,projected(profiles,w,i,j)/Math.max(1,h)));
    const low=Math.min(...q);
    return a.ratios===a.floor?low:.7*low+.3*sum(q)/q.length;
  }));
  let paths=[[]];
  for(let w=n-1;w>=0;w--){
    const ids=w===n-1&&lastActor!=null?[lastActor]:[0,1,2];
    paths=paths.flatMap(path=>ids.map(i=>[i,...path]));
    if(paths.length>81){
      const value=p=>sum(p.map((i,k)=>ratios[i][w+k]));
      paths.sort((a,b)=>value(b)-value(a));paths.length=81;
    }
  }
  let best;
  for(const order of paths){
    const r=order.map((i,w)=>ratios[i][w]);
    const missing=sum(backward(profiles,waves,order).map(x=>x.np));
    const score=1.7*Math.min(1.2,...r)+sum(r.map(x=>Math.min(1.35,x)))/n-1.3*missing/100;
    if(!best||score>best.score)best={score,order,ratios:r,spent:missing};
  }
  return best;
}

// 同一前排只负责提供搜索起点。所有助战和魔术礼装仍由精确队列独立枚举。
export function waveTeams({waves,own,support,fixed=[],back=[],allowFront=true,allowBack=true,limit=160}) {
  if(!waves || waves.length<2 || waves.some(h=>!h.length))return [];
  const list=(map,borrowed)=>[...map].filter(([id,p])=>p && (borrowed || !back.includes(id)))
    .map(([id,p])=>actor(id,p,waves,borrowed));
  const a=shortlist(list(own,false),waves,fixed);
  const b=allowFront?shortlist(list(support,true),waves,[]):[];
  const rows=[[],[]];
  function add(team,supFront) {
    const P=team.filter(x=>!x.borrowed).map(x=>x.id);
    if(!fixed.every(id=>P.includes(id)))return;
    // 条件增益可能无法兑现，另算不借助其他角色增伤的分工，两种估计交错试。
    const optimistic=wavePlan(team,waves.length),safe=wavePlan(team,waves.length,0);
    // 最低单体伤害能反映多敌关的瓶颈。优先尝试仍有定向增伤可调的分工。
    const focused=wavePlan(team.map(a=>({...a,ratios:a.floor})),waves.length);
    const actors=plan=>plan.order.map(i=>team[i].borrowed?'support':team[i].id);
    rows[+supFront].push({P,supFront,sup:supFront?team[2].id:null,
      plans:[{score:focused.score+sum(team.map(a=>a.amplify+a.single))/350,actors:actors(focused)},
        {score:optimistic.score,actors:actors(optimistic)},{score:safe.score,actors:actors(safe)}]});
  }
  for(let i=0;i<a.length;i++)for(let j=i+1;j<a.length;j++){
    if(allowBack)for(let k=j+1;k<a.length;k++)add([a[i],a[j],a[k]],false);
    for(const s of b)add([a[i],a[j],s],true);
  }
  // 交错两种站位，避免单一强助战或同一对己方占满最早的机会。
  const lanes=rows.map(row=>{
    const pool=new Set([0,1,2].flatMap(i=>row.sort((a,b)=>b.plans[i].score-a.plans[i].score).slice(0,limit*2)));
    const chosen=[],seen=new Map();
    for(const x of pool)for(const p of x.plans)p.roles=p.actors.map((a,w)=>w+'/'+(a==='support'?x.sup:a));
    while(pool.size && chosen.length<limit){
      const i=chosen.length%3;
      let winner,value=-Infinity;
      for(const x of pool){
        const p=x.plans[i],repeat=sum(p.roles.map(k=>Math.sqrt(seen.get(k)??0)));
        const score=p.score-.08*repeat;
        if(score>value){value=score;winner=x;}
      }
      const {plans,...team}=winner,p=plans[i];
      chosen.push({...team,actors:p.actors,score:p.score,priority:-chosen.length});
      pool.delete(winner);
      for(const k of p.roles)seen.set(k,(seen.get(k)??0)+1);
    }
    return chosen;
  });
  return Array.from({length:limit},(_,i)=>[lanes[0][i],lanes[1][i]]).flat().filter(Boolean);
}

