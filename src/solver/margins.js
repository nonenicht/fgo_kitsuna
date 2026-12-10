// 只用于派发。这里的估值绝不作为可行性、上界或剪枝依据。
// 单人实测已含自身增益。这里只叠加来自其他队员、御主的增量。
const zero=()=>({a:0,c:0,p:0,n:0,g:0,s:0,star:0,crit:0,critDamage:0,refund:0,cd:0,force:0});
export function add(v,e,color){
  const x=e.v||0;
  if(e.colors?.length&&!e.colors.includes(color))return;
  switch(e.type){
    case 'upAtk':case 'downDefence':v.a+=x;break;
    case 'upCommandall':case 'upCommandatk':case 'downDefencecommandall':case 'downDefenceCommanddamage':v.c+=x;break;
    case 'upDamage':case 'downDefenceNpdamage':v.p+=x;break;
    case 'upNpdamage':v.n+=x;break;
    case 'upDamageSpecial':v.s+=x;break;
    case 'npScale':v.g+=x;break;
    case 'forceTarget':case 'forceSelf':v.force=1;break;
    case 'gainStar':case 'regainStar':v.star+=x;break;
    case 'upCriticaldamage':v.critDamage+=x;v.crit+=x;break;
    case 'upStarweight':v.crit+=x;break;
    case 'upDropnp':case 'upGainNp':case 'upNpGain':v.refund+=x;break;
    case 'shortenSkill':v.cd+=x;break;
  }
}
export const blank=zero;
const empty=zero();
export function damage(base,m,x=empty,y=empty,z=empty){
  if(!base)return 0;
  const a=m?.atk??1000,c=m?.card??1000,p=m?.power??1000,s=m?.specialPower??1000;
  const n=x.n+y.n+z.n,g=x.g+y.g+z.g;
  const flat=m?.flat??0;
  return Math.max(0,(base-flat)*
    Math.max(0,a+x.a+y.a+z.a)/Math.max(1,a)*
    Math.max(0,c+x.c+y.c+z.c)/Math.max(1,c)*
    Math.max(1,p+x.p+y.p+z.p+n+g*Math.max(0,(m?.npUp??0)+n)/1000)/Math.max(1,p)*
    Math.max(1,s+x.s+y.s+z.s)/Math.max(1,s)+flat);
}
const cached=new WeakMap();
export function vector(p,color,self=false){
  if(!p)return empty;
  let cache=cached.get(p);if(!cache)cached.set(p,cache=new Map());
  const k=(color||0)+10*Number(self);if(cache.has(k))return cache.get(k);
  const v=zero();
  for(const e of (self?p.probeEffects:null)??p.effects??[]){
    if(e.np)continue;
    if(e.type==='forceSelf'){if(self)add(v,e,color);continue}
    if(e.type==='forceTarget'){add(v,e,color);continue}
    if(self){if(['gainStar','regainStar','shortenSkill','upDropnp','upGainNp','upNpGain'].includes(e.type))add(v,e,color);continue}
    if(e.target==='self'&&!['gainStar','regainStar'].includes(e.type))continue;
    add(v,e,color);
  }
  cache.set(k,v);return v;
}
export function codeEffects(m){
  const out=[];
  for(const e of m?.effects??[]){
    const [fn,target,buffs='']=e.key.split('|');
    // 400x 是卡色特性：1 蓝、2 红、3 绿；4 是 Extra Attack，宝具和补位卡都不匹配（以前被当成对所有卡色有效）。
    const colors=[...e.key.matchAll(/"id":400([1234])\b/g)].map(x=>+x[1]);
    for(const type of [fn.split(':')[0],...buffs.split('+').map(x=>x.split(':')[0])].filter(Boolean))
      out.push({type,target,colors,v:e.value||0,skill:e.skill,turn:e.turn||1});
  }
  return out;
}
export function groups(es){
  const g=new Map();
  for(const e of es){if(!g.has(e.skill))g.set(e.skill,[]);g.get(e.skill).push(e)}
  return [...g.values()];
}
// 从末面向前传递每位出手者的最低净供给需求。先扣掉前面宝具能给的群充。
// 可定向充能按整场共享一次，逐面记录未满足的需求。回收不确定，另列偏好。
// 试伤仅用于排序。首卡样本不能证明任意三张，EX 只计一次。
export function canForce(team,i){
  return team.some((p,j)=>[...(p?.effects??[]),...(p?.variants??[])].some(e=>e.type==='forceTarget'||
    e.type==='forceSelf'&&i===j));
}
export function faceEstimate(team,w,i,extra=empty,critical=true,includePartners=true){
  const samples=team[i]?.faces?.[w]??[],hits=[];
  let extraHit=0;
  for(const m of samples){
    if(m.critical!==critical)continue;
    const asFace=v=>({...v,n:0,g:0,p:(v.p||0)+(critical?v.critDamage||0:0)});
    const vs=includePartners?team.map((p,j)=>i===j?empty:asFace(vector(p,m.color))):[];
    const d=damage(m.damage,m,asFace(typeof extra==='function'?extra(m.color):extra),...vs.filter((_,j)=>j!==i));
    for(let k=0;k<(m.count??1);k++)hits.push(d);
    extraHit=Math.max(extraHit,m.extra||0);
  }
  return hits.sort((a,b)=>b-a).slice(0,3).reduce((a,b)=>a+b,extraHit);
}
export const faceMask=plan=>plan.flatMap((x,i)=>x.nps?.length===0?[i+1]:[]);
// 自然发牌只按三个最低首卡样本安排技能。不预支 EX、普通卡回收或掉星。
// 顺序、首卡、连锁和击杀时点都会改变实伤，所以此数不能排除路线。
export function weakFaces(team,w,critical=false,extra=null,includePartners=true){
  const hits=[];
  let limited=false,complete=true;
  for(const [i,p] of team.entries()){
    const effects=[...(p.effects??[]),...(p.variants??[])];
    limited ||= effects.some(e=>e.count>0);
    let count=0;
    for(const m of p.faces?.[w]??[]){
      if(m.critical!==critical)continue;
      const v=x=>({...x,n:0,g:0,p:(x.p||0)+(critical?x.critDamage||0:0)});
      const helpers=includePartners?team.flatMap((a,j)=>i===j?[]:[v(vector(a,m.color))]):[];
      const d=damage(m.damage,m,v(extra?.(i,m.color)??empty),...helpers);
      for(let k=0;k<Math.min(5,m.count??1);k++){hits.push(d);count++}
    }
    if(count!==5)complete=false;
  }
  return {damage:complete&&hits.length===15?hits.sort((a,b)=>a-b).slice(0,3).reduce((a,b)=>a+b,0):null,
    limited,refund:0,drops:0};
}
// 队伍技能和御主礼装一共能直接给的暴击星（不含上一回合打出来的星）。
export function starsAvailable(team,mc=null){
  return [...team.flatMap(p=>p?.effects??[]),...codeEffects(mc)]
    .reduce((n,e)=>n+(e.type==='gainStar'?(e.v||0):0),0);
}
// 所有合法单怪子集都可轮到。低血量、可固定五张、节省后面所需 NP 的优先。
// 不锁卡（任意三张）的面必须三张都暴击（用户 2026-12-09，引擎按出卡时的实际星数把关）。
// 只在最差三张暴击卡估计够清、而且第一面的给星够全体暴击门槛时才试；后面几面有上回合掉的星，不按星数筛。
// 估伤用最简单的办法：最差三张暴击卡的首卡伤害相加，不算卡位加成和连锁（用户 2026-12-09：
// “就还是用最简单的，就是伤害最低的这个路线去思考问题，来简化计算”）。不够就不试，也不留候补。
// 估计不是严格下界，只决定试不试。锁卡的面照旧，任何一面都可以。
export function cardOrders(team,waves,actors=[],opts={}){
  let choices=[{cardWaves:[],actors:waves.map((_,w)=>team[actors?.[w]]?actors[w]:
    team.map((p,i)=>i).sort((i,j)=>(team[j].damage?.[w]?.[0]||0)-(team[i].damage?.[w]?.[0]||0))[0]),score:0}];
  let stars;
  for(const [w,hp] of waves.entries()){
    if(hp.length!==1)continue;
    const requiresForce=w===waves.length-1||hp[0]>100000;
    const ids=team.map((_,i)=>i).filter(i=>!requiresForce||canForce(team,i));
    if(!ids.length)continue;
    const ratio=i=>faceEstimate(team,w,i)/Math.max(1,hp[0]);
    ids.sort((i,j)=>ratio(j)-ratio(i));
    let i=requiresForce&&ids.includes(actors?.[w])?actors[w]:ids[0];
    const crit=requiresForce?null:weakFaces(team,w,true);
    const starsLikely=w>0||(stars??=starsAvailable(team,opts.mc))>=(opts.critAll??42);
    const naturalOk=!!crit&&starsLikely&&crit.damage>=hp[0];
    if(!requiresForce&&!naturalOk&&!canForce(team,i)){
      const fixed=ids.find(k=>canForce(team,k));
      if(fixed==null)continue;
      i=fixed;
    }
    const natural=naturalOk?1:0;
    const value=.1+Number(canForce(team,i))+(canForce(team,i)?Math.min(2,ratio(i)):natural)+
      Number(actors?.slice(w+1).includes(actors[w]));
    choices.push(...choices.map(x=>({cardWaves:[...x.cardWaves,w+1],
      actors:x.actors.map((a,k)=>k===w?i:a),score:Math.max(x.score,value)-.05*x.cardWaves.length})));
  }
  return choices.slice(1).sort((a,b)=>b.score-a.score);
}

// 一次最多试一种额外分面，每四次完整保留一次宝具预算。各分面按轮次轮流，都能轮到。
export function pickCardOrder(options,turn){
  if(!options.length||turn%4===3)return null;
  return options[(Math.floor(turn/4)*3+turn%4)%options.length];
}
export function backward(team,waves,order,cardWaves=[]){
  const need=team.map(()=>0),rows=[];
  let shared=team.reduce((s,p)=>s+(p.target||0),0);
  const initial=team.map((p,i)=>(p.initial||0)+(p.self||0)-(p.flexible||0)+
    team.reduce((s,q,j)=>s+(i===j?0:q.party||0),0));
  for(let w=waves.length-1;w>=0;w--){
    const i=order[w],p=team[i]||{};
    const after=[...need];
    if(cardWaves.includes(w+1)){
      rows[w]={i,after,entry:[...need],repeat:false,face:true,np:0};
      continue;
    }
    for(let j=0;j<need.length;j++)need[j]=Math.max(0,need[j]-(j===i?0:p.npParty||0));
    const color=p.matchup?.[w]?.find(x=>x?.color)?.color;
    const extra=team.reduce((n,q,j)=>{const v=vector(q,color,j===i);return n+v.refund+(color===1||color===3?v.c:0)},0);
    const refund=(p.refund?.[w]||0)*Math.max(0,1+extra/1000);
    need[i]=100+Math.max(0,need[i]-refund);
    rows[w]={i,after,entry:[...need],repeat:order.some((a,k)=>k>w&&a===i&&!cardWaves.includes(k+1))};
  }
  const missing=need.map((n,i)=>Math.max(0,n-initial[i]));
  for(let w=rows.length-1;w>=0;w--){
    if(rows[w].face)continue;
    const r=rows[w],i=r.i,amount=Math.min(100,missing[i]),paid=Math.min(shared,amount);
    shared-=paid;missing[i]-=amount;r.np=amount-paid;
  }
  return rows;
}
export function estimate(team,w,i,j,extra,order,cardWaves=[]){
  return cardWaves.includes(w+1)?faceEstimate(team,w,i,extra):
    projected(team,w,i,j,extra,cardWaves.length?order.map((a,k)=>cardWaves.includes(k+1)?-1:a):order);
}
export function projected(team,w,i,j,extra=empty,order=[]){
  const p=team[i],m=p.matchup?.[w]?.[j],c=m?.color;
  const x=vector(team[(i+1)%3],c),y=vector(team[(i+2)%3],c);
  let z=extra;
  for(let k=0;k<w;k++)for(const e of team[order[k]]?.effects??[]){
    if(!e.np||e.turn<=w-k||e.target.startsWith('enemy'))continue;
    if(e.target==='self'&&order[k]!==i||e.target==='ptOther'&&order[k]===i)continue;
    if(z===extra)z={...extra};add(z,e,c);
  }
  return damage(p.damage?.[w]?.[j],m,x,y,z);
}
// 逐面保留整条分工，末面固定一个候选主手。没有截掉完整求解器的其他操作。
export function plans(team,waves,last,cardWaves=[]){
  let paths=[[last]];
  for(let w=waves.length-2;w>=0;w--){
    paths=paths.flatMap(q=>[0,1,2].map(i=>[i,...q]));
    if(paths.length>81)paths=paths.sort((a,b)=>rough(b,w)-rough(a,w)).slice(0,81);
  }
  function rough(q,w){return q.reduce((s,i,k)=>s+Math.min(1,Math.min(...waves[w+k].map((h,j)=>projected(team,w+k,i,j)/h))),0)}
  return paths.map(order=>evaluateOrder(team,waves,order,cardWaves)).sort((a,b)=>b.score-a.score);
}
export function evaluateOrder(team,waves,order,cardWaves=[]){
    const rows=backward(team,waves,order,cardWaves);
    let weak=1,total=0,missing=0;
    for(const [w,r] of rows.entries()){
      const rates=waves[w].map((h,j)=>estimate(team,w,r.i,j,empty,order,cardWaves)/Math.max(1,h));
      const low=Math.min(...rates),mean=rates.reduce((s,x)=>s+Math.min(1,x),0)/rates.length;
      weak=Math.min(weak,low);total+=.6*Math.min(1,low)+.4*mean;
      missing+=r.np;
    }
    return {order,rows,weak,missing,score:2*weak+total/waves.length-missing/100};

}

// 从末面倒推短效技能的使用面。比较移除这项增益后每个敌人的缺口。
// 一个技能的充能、锁牌和增伤一起分配。此表仅指导一条试跑路线。
export function reserveSkills(team,waves,order,cardWaves=[]){
  const rows=backward(team,waves,order,cardWaves),slots=[];
  for(const [owner,p] of team.entries()){
    for(const es of groups((p.effects??[]).filter(e=>!e.np))){
      const forced=es.find(e=>e.type==='forceTarget'||e.type==='forceSelf');
      const short=es.some(e=>e.turn===1&&['npScale','upAtk','upNpdamage','upDamage','upCommandall','upCommandatk','upCriticaldamage','gainStar'].includes(e.type));
      if(!forced&&!short)continue;
      let best=null;
      for(let w=waves.length-1;w>=0;w--){
        const i=order[w],a=team[i],start=w-(forced?.delay||0);
        if(start<0||forced?.type==='forceSelf'&&owner!==i)continue;
        const applies=e=>e.target==='self'?i===owner:e.target==='ptOther'?i!==owner:true;
        const relevant=es.filter(applies);
        let value=forced?1:0;
        if(rows[w].face){
          if(forced)value+=w===waves.length-1?100:4;
          if(relevant.some(e=>/Critical|Star/.test(e.type)))value+=1;
        }
        for(const [j,h] of waves[w].entries()){
          const m=a.matchup?.[w]?.[j],color=m?.color;
          const own=zero();
          for(const e of relevant)add(own,e,color);
          const full=estimate(team,w,i,j,empty,order,cardWaves);
          const negative=Object.fromEntries(Object.entries(own).map(([k,v])=>[k,-v]));
          const without=estimate(team,w,i,j,negative,order,cardWaves);
          value+=(Math.min(h,full)-Math.min(h,without))/Math.max(1,h);
          if(full>=h&&without<h)value++;
          if(full<h&&(forced||own.star||own.crit))value+=.5;
        }
        if(rows[w].np>0&&relevant.some(e=>e.type==='gainNp'))value+=.5;
        if(value>0&&(!best||value>best.value))best={owner,skill:es[0].skill-1,wave:start+1,target:i,value};
      }
      if(best)slots.push(best);
    }
  }
  return slots;
}
// 分支技能（选自己 / 选别人、按特性）和选项技能只会执行其中一种（引擎 skill_effects.dart）。
// 仅静态粗排使用代表分支。逐次排程读取完整 variants，重新选目标和按钮。
// 对外支援优先看给队友的分支。自身试伤以自身为目标，不能扣掉给队友的效果。
// 没有战斗状态时按钮用首项作基线，不按效果条数挑选。
export function settleBranches(p){
  if(p?.variants?.length)return p;
  const es=p?.effects;
  if(!es?.some(e=>e.branch))return p;
  const pick=new Map();
  for(const e of es){
    if(!e.branch||e.np)continue;
    const byKey=pick.get(e.skill)??new Map();pick.set(e.skill,byKey);
    byKey.set(e.branch,true);
  }
  function representative(preferred){
    const chosen=new Map();
    for(const [skill,keys] of pick){
      const options=p.timing?.[skill-1]?.branches??[...keys.keys()];
      chosen.set(skill,options.includes(preferred)?preferred:
        options.includes('option:0')?'option:0':options.includes('fallback')?'fallback':options[0]);
    }
    return es.filter(e=>!e.branch||e.np||chosen.get(e.skill)===e.branch);
  }
  return {...p,variants:es.filter(e=>e.branch),effects:representative('other'),probeEffects:representative('self')};
}
