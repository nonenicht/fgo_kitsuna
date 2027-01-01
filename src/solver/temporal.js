// 仅用于独立试跑。估算错误不能删除证明节点，也不能直接产生榜单记录。
import {equipment,observed} from './resourceOrder.js';
import {weakFaces,faceEstimate,add,blank,damage,codeEffects,groups,evaluateOrder,backward,projected} from './margins.js';
const ids=[0,1,2],single=e=>/^ptOne/.test(e.target);
export const affects=(e,o,t,i)=>e.type==='forceSelf'?i===o:e.type==='forceTarget'?i===t:
  e.target==='ptOneOther'?i!==t:single(e)?i===t:e.target==='self'?i===o:
  /^ptOther|^ptAnother/.test(e.target)?i!==o:true;
const cd=e=>e.type==='shortenSkill';
const clock=e=>/^(shorten|extend)(UserEquip)?Skill$/.test(e.type);
const useful=e=>clock(e)||/gainNp|gainStar|lossStar|tdTypeChange|force|npScale|upAtk|upCommand|amage|[dD]efence|Dropnp|GainNp|Starweight|loseNp/.test(e.type);
// 同一技能只有一个冷却槽。目标、按钮、宝具变色在每次施放时重新选择。
function alternatives(owner,es,info,team){
  const keys=[...new Set([...(info?.branches??[]),...es.map(e=>e.branch).filter(Boolean)])];
  const targeted=info?.targeted||es.some(single)||keys.some(x=>x==='self'||x==='other');
  const out=[];
  for(const branch of keys.length?keys:[null]){
    const effects=es.filter(e=>!e.branch||e.branch===branch);
    const choice=branch?.startsWith('option:')?Number(branch.slice(7)):undefined;
    const shift=effects.find(e=>e.type.startsWith('tdTypeChange'));
    const manual=shift?.type==='tdTypeChange'&&!info?.copiesNp;
    const allowed=manual&&info?.tdColors?.flatMap((c,i)=>c?[i+1]:[]);
    // 老版探针无目录时保留原先的候选。动作合法性仍由施技时的真实按钮判定。
    const choices=manual?(allowed?.length?allowed:[1,2,3,undefined]):[undefined];
    for(const target of targeted?ids:[owner??0]){
      if(branch==='self'&&target!==owner||branch==='other'&&target===owner)continue;
      if(branch==='fallback'&&keys.includes(target===owner?'self':'other'))continue;
      if(info?.copiesNp){
        const attack=team[target]?.attackNp??team[target]?.damage?.some(r=>r.some(v=>v>0));
        if(attack!=null&&branch!==(attack?'np:attack':'np:support'))continue;
      }
      for(const tdChoice of choices){
        const idx=tdChoice??(shift?['','tdTypeChangeArts','tdTypeChangeBuster','tdTypeChangeQuick'].indexOf(shift.type):0);
        const color=idx>0?info?.tdColors?.[idx-1]??idx:null;
        out.push({target,branch,effects,conditions:info?.conditions?.[choice],...(color&&{color}),
          ...(choice!==undefined?{choice}:{}),...(tdChoice!==undefined?{tdChoice}:{})});
      }
    }
  }
  return out;
}
function step(k,a,w){
  return {wave:w+1,owner:k.owner,skill:k.skill,target:a.target,
    ...(a.choice!=null?{choice:a.choice}:{}),...(a.tdChoice!=null?{tdChoice:a.tdChoice}:{})};
}
export function model(team,m){
  const skills=[];
  for(const owner of [...ids,null]){
    const p=team[owner],es=owner===null?codeEffects(m):p.variants?.length?[...p.effects.filter(e=>!e.branch),...p.variants]:p.effects??[];
    for(const effects of groups(es.filter(e=>!e.np))){
      if(!effects.some(useful))continue;
      const id=effects[0].skill,meta=m?.effects?.find(e=>e.skill===id);
      const skill=owner===null?meta?.slot:id-1;
      if(!Number.isInteger(skill))continue;
      const info=owner===null?meta:p.timing?.[skill];
      const actions=alternatives(owner,owner===null?effects.map(e=>({...e,only:meta.only})):effects,info,team);
      // 静态预估只取一组，不能把互斥效果相加。实际规划遍历 actions。
      const coarse=owner===null?actions[0].effects:p.effects.filter(e=>e.skill===id&&!e.np);
      skills.push({owner,skill,effects:coarse,actions,zeroCost:info?.zeroCost,copiesNp:info?.copiesNp,branched:actions.some(a=>a.branch||a.tdChoice!=null||a.color),
        cd:info?.cd??99,ready:info?.ready??0,targets:[...new Set(actions.map(a=>a.target))]});
    }
  }
  return {team,skills,conditional:team.some(p=>p?.conditionalNp||p?.turnDebit)};
}
export function start({team,skills}){
  return {np:team.map(p=>p.initial||0),cd:skills.map(s=>s.ready),uses:skills.map(()=>0),
    reload:team.map(p=>(p.reload??[]).map(b=>({...b,slots:b.slots?.slice()}))),
    active:[],steps:[],stars:0,score:0,recasts:0,miss:0};
}
// 零槽许可不等于已经有一百 NP，期间的充能不能存到下一面。
export const availableNp=(s,i)=>s.zeroMask&(1<<i)?100:s.np[i];
export const currentColor=(ctx,s,i)=>s.copyColors?.[i]??ctx.team[i].color;
function apply(ctx,s,es,owner,target,w){
  for(const e of es){
    if(!useful(e)&&!(ctx.conditional&&e.type==='upChagetd'))continue;
    const v=e.v||0;
    if(clock(e)){
      ctx.skills.forEach((k,j)=>{
        if(e.only>0&&e.only!==k.skill+1)return;
        const applies=e.type.includes('UserEquip')?k.owner==null:k.owner!=null&&affects(e,owner,target,k.owner);
        if(applies)s.cd[j]=Math.max(0,s.cd[j]+(e.type.startsWith('extend')?v:-v));
      });
    }else if(e.type==='gainStar')s.stars+=v;
    else if(e.type==='lossStar')s.stars=Math.max(0,s.stars-v);
    else if(['gainNp','loseNp'].includes(e.type)){
      for(const i of ids)if(affects(e,owner,target,i)&&!(s.zeroMask&(1<<i)))
        s.np[i]=Math.max(0,Math.min(ctx.team[i].cap??100,s.np[i]+(e.type==='gainNp'?1:-1)*v/100));
    }else{
      const from=w+(e.delay||0);
      const duration=e.type.startsWith('force')||e.target?.startsWith('enemy')?1:e.turn<0?999:e.turn||1;
      s.active.push({e,owner,target,from,end:from+duration,left:e.count??-1});
    }
  }
}
export function cast(ctx,old,j,target,w,selection={}){
  const k=ctx.skills[j],{owner,skill}=k;
  if(old.cd[j]>0||!k.targets.includes(target))return null;
  // 无分支时直接使用当前技能，避免重复保存目标和效果造成不一致。
  const a=k.branched?k.actions.find(x=>x.target===target&&
    (selection.effects?x===selection:['choice','tdChoice','branch'].every(f=>!(f in selection)||x[f]===selection[f]))):
    (selection.choice!=null||selection.tdChoice!=null?null:{target,effects:k.effects});
  if(!a)return null;
  const s={...old,np:old.np.slice(),cd:old.cd.slice(),uses:old.uses.slice(),active:old.active.slice(),
    steps:[...old.steps,step(k,a,w)]};
  if(s.uses[j]++)s.recasts++;
  s.cd[j]=k.cd;
  // 星数来自估算，条件不满足仅降低优先级，不能据此否决真实路线。
  if(a.conditions?.length&&!a.conditions.some(c=>c.kind==='starHigher'?s.stars>=c.value:c.kind==='starLower'?s.stars<=c.value:true))s.score-=3;
  if(k.branched)s.decisions=[...(old.decisions??[]),[w,owner,skill,target,a.branch,a.choice,a.tdChoice]];
  if(k.zeroCost!=null){
    const paid=Math.floor(s.np[owner])>=k.zeroCost;
    const free=Math.floor(s.np[owner]-k.zeroCost)<1;
    s.np[owner]=0;
    if(free)s.zeroMask=(s.zeroMask??0)|(1<<owner);
    // 敌方与己方各有一条支付成功时触发的效果，己方只取一次。
    let power=false;
    apply(ctx,s,a.effects.filter(e=>{
      if(e.type==='gainNp')return !free;
      if(e.type!=='upNpdamage')return true;
      if(!paid||power)return false;
      power=true;return true;
    }),owner,target,w);
  }else apply(ctx,s,a.effects,owner,target,w);
  if(k.copiesNp||a.color){
    const color=k.copiesNp?currentColor(ctx,old,target):a.color;
    // 颜色随技能生效和到期。复制时取当前快照，队友随后换色不会覆盖已学的颜色。
    for(let i=old.active.length;i<s.active.length;i++)if(s.active[i].e.type.startsWith('tdTypeChange')){
      s.active[i].color=color;
      s.copyColors={...old.copyColors,[owner]:color};
    }
  }
  if(owner!=null&&old.reload[owner].length){
    s.reload=old.reload.slice();
    s.reload[owner]=old.reload[owner].map(b=>{
      if(!b.left||b.slots?.[skill]===0)return b;
      s.cd[j]=Math.max(0,s.cd[j]-b.value);
      const slots=b.slots?.slice();if(slots)slots[skill]--;
      return {...b,slots,left:b.left<0?-1:b.left-1};
    });
  }
  return s;
}
// 探针已经释放自身技能。以它为基线，扣掉一次自身效果，再加实际时序中仍有效的次数。
export function delta(ctx,s,w,i,color){
  const z=blank();
  for(const e of ctx.team[i].probeEffects??ctx.team[i].effects??[])if(!e.np&&affects(e,i,i,i)&&!e.type.startsWith('force'))
    add(z,{...e,v:-e.v},color);
  for(const b of s.active)if(b.from<=w&&w<b.end&&b.left!==0&&affects(b.e,b.owner,b.target,i))add(z,b.e,color);
  return z;
}
function metrics(ctx,s,w){
  const {team,waves,order}=ctx,i=order[w],p=team[i];
  let low=1,sum=0,cards=0,refund=0,repair=0;
  const x=ctx.measured?.[w],all=x?.critAll??ctx.feedback?.critAll??42;
  const star=Math.min(1,s.stars/Math.max(1,all));
  if(ctx.rows?.[w]?.face){
    const color=p.faces?.[w]?.[0]?.color,z=delta(ctx,s,w,i,color);
    const estimate=z.force?faceEstimate(team,w,i,c=>delta(ctx,s,w,i,c),star>=1,false):
      weakFaces(team,w,star>=1,(j,c)=>delta(ctx,s,w,j,c),false).damage;
    const hit=Math.min(1,(estimate??0)/Math.max(1,waves[w][0]));
    return {refund:0,np:1,hit,score:4+2*hit+star+z.force};
  }
  for(const [j,h] of waves[w].entries()){
    const m=p.matchup?.[w]?.[j],z=delta(ctx,s,w,i,s.copyColors?.[i]??m?.color);
    const dealt=damage(p.damage?.[w]?.[j],m,z),ratio=Math.min(1,dealt/Math.max(1,h));
    const left=x?.remainingHp?.[j];
    if(left>0){
      const extra=dealt-Math.max(0,h-left);
      repair+=(Math.max(-1,Math.min(1,extra/left))+Number(extra>=left))/waves[w].length;
    }
    low=Math.min(low,ratio);sum+=ratio;
    cards=Math.max(cards,star*.16+z.force*.15+Math.max(0,z.crit)/12000);
    refund=Math.max(refund,(p.refund?.[w]||0)*Math.max(0,1+z.refund/1000)*Math.max(0,1+z.c/Math.max(1,m?.card??1000)));
  }
  const np=Math.min(1,availableNp(s,i)/100),hit=.6*low+.4*sum/waves[w].length;
  if(x?.reason==='np')repair+=np+2*Number(np>=1);
  if(x?.remainingHp?.some(h=>h>0))repair+=.4*star+.5*Number(s.stars>=all);
  return {refund,np,hit,score:repair+3*np+Number(np>=1)+2*hit+Math.min(cards,1-hit)};
}
// 同一失败面的候选只比较能弥补的缺口。跨面模拟保留早先的充能、冷却、增益和再释放。
// 估算不支持某个分支时保持中性，任何分数都不能证明失败或通过。
export function repairGain(team,waves,order,mc,miss,steps){
  const w=miss?.wave-1;
  if(!Number.isInteger(w)||w<0||w>=waves.length||order.length!==waves.length||
      order.some(i=>!team[i])||miss.actor>=0&&miss.actor!==order[w])return 0;
  const ctx={...model(team,mc),waves,order,feedback:miss,measured:waves.map((_,i)=>i===w?miss:null),rows:backward(team,waves,order,miss.cardWaves)};
  let s=start(ctx);
  for(let t=0;t<=w;t++){
    for(const a of steps){
      if(a.wave!==t+1)continue;
      const j=ctx.skills.findIndex(k=>k.owner===a.owner&&k.skill===a.skill);
      if(j<0)return 0;
      s=cast(ctx,s,j,a.target,t,a);if(!s)return 0;
    }
    if(t<w)s=advance(ctx,s,t);
  }
  const i=order[w];
  if(miss.reason==='np'){
    const gap=Math.max(.01,(miss.gap??10000)/100);
    return Math.min(1,(availableNp(s,i)-(100-gap))/gap)+Number(availableNp(s,i)>=100);
  }
  const all=Math.max(1,miss.critAll??42),before=miss.stars??0;
  const stars=before<all?Math.min(1,(s.stars-before)/(all-before))+Number(s.stars>=all):0;
  const need=miss.remainingHp??[];
  let gain=0,count=0;
  for(const [j,left] of need.entries())if(left>0&&waves[w][j]!=null){
    const m=team[i].matchup?.[w]?.[j],z=delta(ctx,s,w,i,s.copyColors?.[i]??m?.color);
    const dealt=ctx.rows[w].face?faceEstimate(team,w,i,c=>delta(ctx,s,w,i,c),s.stars>=(miss.critAll??42),false):damage(team[i].damage?.[w]?.[j],m,z);
    const ratio=(dealt-(waves[w][j]-left))/left;
    gain+=Math.max(-1,Math.min(1,ratio))+Number(ratio>=1)+Math.min(.5,Math.max(0,z.crit)/12000)+Number(z.force>0)*.5;
    count++;
  }
  return gain/Math.max(1,count)+.4*Math.max(-1,stars)-Number(!ctx.rows[w].face&&availableNp(s,i)<100);
}
export function advance(ctx,old,w){
  const i=ctx.order[w],q=metrics(ctx,old,w);
  return endTurn(ctx,old,w,ctx.rows?.[w]?.face?[]:[[i,q.refund]],q);
}
export function endTurn(ctx,old,w,attacks,q={score:0,np:1}){
  const i=ctx.order[w];
  const s={...old,np:old.np.slice(),cd:old.cd.slice(),stars:0,
    score:old.score+q.score,miss:old.miss+1-q.np,
    active:old.active.map(b=>b.left>0&&b.from<=w&&affects(b.e,b.owner,b.target,i)?{...b,left:b.left-1}:b)};
  for(const [chain,[actor,refund]] of attacks.entries()){
    let oc=0;
    if(ctx.conditional) {
      oc=chain+Math.max(0,Math.floor(s.np[actor]/100)-1);
      for(const b of old.active)if(b.e.type==='upChagetd'&&b.from<=w&&w<b.end&&b.left!==0&&
        affects(b.e,b.owner,b.target,actor))oc+=b.e.v;
    }
    if(s.zeroMask)s.zeroMask&=~(1<<actor);
    s.np[actor]=Math.min(ctx.team[actor].cap??100,refund);
    const npEffects=(ctx.team[actor].effects??[]).filter(e=>e.np);
    apply(ctx,s,oc?npEffects.map(e=>e.ocValues?{...e,v:e.ocValues[Math.min(4,oc)]??e.v}:e):npEffects,actor,actor,w);
  }
  for(const b of s.active)if(b.from<=w&&w<b.end){
    if(b.e.type==='regainStar')s.stars+=b.e.v;
    if(b.e.type==='regainNp')for(const a of ids)if(affects(b.e,b.owner,b.target,a)&&!(s.zeroMask&(1<<a)))
      s.np[a]=Math.min(ctx.team[a].cap??100,s.np[a]+b.e.v/100);
  }
  if(ctx.conditional){
    for(const j of ids){
      const cost=ctx.team[j].turnDebit;
      if(cost&&s.np[j]<100)s.np[j]=Math.max(0,s.np[j]-cost);
    }
    s.zeroMask=0;
  }
  s.active=s.active.filter(b=>b.end>w+1&&b.left!==0);
  if(s.copyColors){
    s.copyColors={};
    for(const b of s.active)if(b.color&&b.from<=w+1)s.copyColors[b.owner]=b.color;
  }
  s.cd=s.cd.map(x=>Math.max(0,x-1));return s;
}
// 可叠加的来源用于预测阈值。这里只估算机会，实际释放必须逐步执行。
function potential(ctx,s,w){
  const remaining=ctx.order.length-1-w,extra=[0,0,0];
  for(const [j,k] of ctx.skills.entries())if(s.cd[j]<=remaining)
    for(const e of k.effects)if(cd(e))for(const i of ids)
      if(k.targets.some(t=>affects(e,k.owner,t,i)))extra[i]+=e.v;
  let value=0;
  for(const [j,k] of ctx.skills.entries()){
    if(k.owner==null||!s.uses[j]||s.cd[j]>remaining+extra[k.owner])continue;
    const gain=k.effects.reduce((n,e)=>n+(e.type==='gainNp'?e.v/5000:cd(e)?e.v*.4:useful(e)?.25:0),0);
    value+=Math.min(2,gain)*(s.cd[j]<=remaining?1:.55);
  }
  return value;
}
export function rate(ctx,s,w){
  const q=metrics(ctx,s,w),future=ctx.rows[w].after;
  let bank=0,save=0;
  for(const i of ids)bank+=Math.min(s.np[i],future[i])/100;
  for(const [j,k] of ctx.skills.entries())if(!s.cd[j]&&w+1<ctx.order.length)
    save+=k.effects.some(e=>e.turn===1||single(e))?.16:.04;
  const loop=potential(ctx,s,w)+s.recasts;
  // 关键技能重开只有赶得上后续回合才有价值。已用过且当前可再次施放时保留该方向。
  let unlocked=0;
  for(const [j,k] of ctx.skills.entries())if(s.uses[j]&&s.cd[j]===0&&k.owner!=null){
    if(k.actions.some(a=>a.effects.some(e=>e.type==='gainNp'&&s.np[ctx.order[w]]<100&&
      affects(e,k.owner,a.target,ctx.order[w])||q.hit<1&&/upAtk|upCommand|amage|npScale|gainStar/.test(e.type))))unlocked++;
  }
  const value=.2*Math.min(2,unlocked)+s.score+q.score+.55*bank+save+.38*loop-.009*s.steps.length;
  return {s,v:[value,value+.9*loop+.4*unlocked,value+bank+save,value+q.hit-3*s.miss]};
}
// 保留不同资源方向。只在本次建议中压缩等价前缀。
// 这里的读写集合只描述时序估算模型。未展开的被动、条件和状态顺序仍由完整证明处理。
const additive=/^(upAtk|upCommand|upDamage|upCritical|upNpDamage|upDropnp|upGainNp|downDefence)/;
export function footprint(ctx,j,target){
  const k=ctx.skills[j],r=new Set(['cd'+j]),w=new Set(['cd'+j]),add=new Set();
  if(k.branched)return null;
  if(k.owner!=null&&ctx.team[k.owner].reload?.length)w.add('reload'+k.owner);
  for(const e of k.effects){
    if(e.conditional||e.delay||e.count>0)return null;
    if(clock(e)){
      ctx.skills.forEach((z,i)=>{
        if(e.only>0&&e.only!==z.skill+1)return;
        if(e.type.includes('UserEquip')?z.owner==null:z.owner!=null&&affects(e,k.owner,target,z.owner))w.add('cd'+i);
      });
    }else if(e.type==='gainStar')add.add('stars');
    else if(e.type==='gainNp'||e.type==='loseNp'){
      for(const i of ids)if(affects(e,k.owner,target,i))(e.type==='gainNp'&&e.v>=0?add:w).add('np'+i);
    }else if(additive.test(e.type))add.add('buff:'+e.type);
    else return null;
  }
  return {r,w,add};
}
export function commute(a,b){
  if(!a||!b)return false;
  const conflict=(x,y)=>[...x.w].some(k=>y.r.has(k)||y.w.has(k)||y.add.has(k))||[...x.add].some(k=>y.r.has(k));
  return !conflict(a,b)&&!conflict(b,a);
}
export function resourceKey(s){
  // 使用次数向量允许技能双开。仅把估算中纯加法的效果按固定顺序归一。
  const active=s.active.map(b=>JSON.stringify(b));
  if(s.active.every(b=>additive.test(b.e.type)&&!b.e.conditional))active.sort();
  const key=JSON.stringify([s.np,s.cd,s.uses,s.reload,s.stars,active,s.score,s.miss,s.decisions]);
  return s.zeroMask?key+'|'+s.zeroMask:key;
}
function select(rows,n){
  const out=[],seen=new Set(),orders=ids.concat(3).map(k=>rows.slice().sort((a,b)=>b.v[k]-a.v[k]));
  for(let j=0;j<rows.length;j++)for(const list of orders){
    const s=list[j].s,key=resourceKey(s);
    if(seen.has(key))continue;
    seen.add(key);out.push(s);if(out.length===n)return out;
  }
  return out;
}
export function* schedule(team,waves,order,m,width=7,feedback={}){
  // 参数错位曾使对象进入 width，select 永远无法命中截断条件。
  if(!Number.isSafeInteger(width)||width<1||width>1024)throw new RangeError('schedule width must be an integer in [1,1024]');
  if(m!=null&&typeof m!=='object')throw new TypeError('schedule expects a mystic code object or null');
  const ctx={...model(team,m),waves,order,feedback,measured:waves.map((_,w)=>observed(feedback,order,w)),rows:backward(team,waves,order,feedback.cardWaves)};
  let beam=[start(ctx)];
  for(let w=0;w<waves.length;w++){
    let pool=beam.map(s=>rate(ctx,s,w));
    for(let depth=0;depth<ctx.skills.length+3&&beam.length;depth++){
      const next=[],merged=new Set(),retained=new Set(beam.map(s=>JSON.stringify(s.steps)));
      for(const s of beam){
        for(const [j,k] of ctx.skills.entries())if(!s.cd[j])for(const a of k.actions){
          const t=a.target;
          const prev=s.steps.at(-1);
          if(prev?.wave===w+1){
            const i=ctx.skills.findIndex(z=>z.owner===prev.owner&&z.skill===prev.skill);
            // 只有交换后的前缀还在当前层时才略过逆序，避免窄搜索两边都丢。
            if(i>j&&commute(footprint(ctx,i,prev.target),footprint(ctx,j,t))&&
              retained.has(JSON.stringify([...s.steps.slice(0,-1),{wave:w+1,owner:k.owner,skill:k.skill,target:t}])))continue;
          }
          const x=cast(ctx,s,j,t,w,a);
          if(x){const key=resourceKey(x);if(!merged.has(key)){merged.add(key);next.push(rate(ctx,x,w));}}
        }
        yield;
      }
      beam=select(next,width);
      for(const s of beam)pool.push(rate(ctx,s,w));
    }
    beam=select(pool,width*2).map(s=>advance(ctx,s,w));
  }
  return beam.sort((a,b)=>(b.score-4*b.miss)-(a.score-4*a.miss)||a.steps.length-b.steps.length);
}

// 在完整时序展开前估计哪件衣服能跨过再次释放阈值。
// 不同单体目标可分别高估，随后由实际逐步释放消除冲突。
export function opportunity(ctx,order){
  let gain=0;
  for(const k of ctx.skills){
    const i=k.owner;if(i==null)continue;
    const reload=(ctx.team[i].reload??[]).reduce((n,b)=>n+(b.left&&b.slots?.[k.skill]!==0?b.value:0),0);
    const sources=[...ctx.skills.filter(x=>x!==k).flatMap(x=>x.effects.filter(e=>cd(e)&&(!e.only||e.only===k.skill+1)&&x.targets.some(t=>affects(e,x.owner,t,i)))),
      ...order.slice(0,-1).flatMap(a=>(ctx.team[a].effects??[]).filter(e=>e.np&&cd(e)&&affects(e,a,a,i)))];
    const reduction=sources.reduce((n,e)=>n+e.v,0);
    const gap=k.cd-reload-(order.length-1-k.ready);
    if(gap>reduction)continue;
    for(const e of k.effects){
      const users=new Set(order.filter(a=>k.targets.some(t=>affects(e,i,t,a))));
      if(e.type==='gainNp')gain+=e.v/10000*users.size;
      else if(cd(e))gain+=.22*e.v;
      else if(users.size&&useful(e))gain+=.12;
    }
  }
  return gain;
}
function* orders(n,path=[]){
  if(!n){yield path;return;}
  for(const i of ids)yield* orders(n-1,[...path,i]);
}
export function* shortlist(team,waves,codes,feedback={}){
  const models=codes.map(m=>[m,model(team,m)]);
  const best=new Map();
  let count=0;
  for(const order of orders(waves.length)){
    const q=evaluateOrder(team,waves,order);
    for(const [m,ctx] of models){
      const loop=opportunity(ctx,order);
      // 所有礼装共用逐面缺口评估。每个技能至多分配一次，过线后的溢出不重复奖励。
      const fit=equipment(m,team,waves,order,feedback);
      const [damageGain,np,cross,cards,refund,unlock]=fit.values,hit=damageGain+cross;
      const shortfall=feedback.reason==='np'?Math.min(1,(feedback.gap||10000)/10000):0;
      const base=q.score+.7*Math.min(loop,3),value=base+np+.45*refund+.8*unlock+
        hit*(feedback.reason==='attack'?1:.5)+(feedback.remainingHp?.length ? .8 : .12)*cards;
      const w=Math.max(0,(feedback.wave||1)-1),prev=feedback.failedOrder;
      const samePrefix=prev&&order.slice(0,w).every((i,k)=>i===prev[k]);
      const deficit=feedback.reason==='np'?Math.max(.01,shortfall):1;
      const repair=samePrefix?(order[w]===prev[w]?(Math.min(2,np/deficit)+loop+hit+cards+unlock):1+base/4):0;
      const row={order,m,loop,value,repair};
      const ranks=[value,base+loop,base+np,base+hit,base+cards,
        value+(new Set(order).size===1?1:0),value+Number(order[0]===order.at(-1))];
      if(feedback.reason)ranks.unshift(value+Math.min(4,repair),base+Number(!!samePrefix&&order[w]!==prev?.[w])*3);
      // 为每个实际出手序列保留最佳礼装，避免所有方向都落到同一分工。
      const signature='order/'+order.join(',');
      if(!best.has(signature)||best.get(signature)[0].v<value)best.set(signature,[{v:value,row}]);
      for(const [k,v] of ranks.entries()){
        if(!best.has(k))best.set(k,[]);
        const l=best.get(k);
        if(l.length<4||v>l.at(-1).v){l.push({v,row});l.sort((a,b)=>b.v-a.v);l.splice(4);}
      }
      if(++count%16===0)yield;
    }
  }
  const primary=[...best].filter(([k])=>typeof k==='number').map(([,l])=>l);
  const orderBest=[...best].filter(([k])=>typeof k==='string').map(([,l])=>l[0]).sort((a,b)=>b.v-a.v);
  return [...new Set([...primary.map(l=>l[0].row),...orderBest.map(x=>x.row),...primary.flatMap(l=>l.slice(1).map(x=>x.row))])];
}
// 与引擎并行的协作式时间片。已有快速任务无需等待规划，证明也不等待建议。
export function planner(report){
  const waiting=[],ready=[],seen=new Set(),sent=new Set(),tried=new Map();
  let timer=null,closed=false,turn=0;
  function pump(){
    timer=null;if(closed)return;
    const until=performance.now()+5;
    while(waiting.length&&performance.now()<until){
      const x=waiting.shift();
      try{
        x.gen??=shortlist(x.team,x.waves,x.codes,x.feedback);
        let r;
        do{r=x.gen.next()}while(!r.done&&performance.now()<until);
        if(r.done){
          if(!x.rows){
            x.rows=r.value;
            // 将上游发现的分工直接交给时序规划，避免重新排序时再次挤掉。
            if(x.feedback.order){
              const m=x.codes.find(g=>g?.id===x.feedback.code);
              if(m!==undefined)x.rows.unshift({order:x.feedback.order,m,direct:true});
            }
          }
          else{
            const line=r.value[0],key=JSON.stringify([x.key,x.row.m?.id,x.row.order,line.steps]);
            if(!sent.has(key)){
              sent.add(key);
              const schedules=r.value.slice(0,5).map(s=>({steps:s.steps}));
              if(x.row.direct&&x.feedback.hint?.length)schedules.splice(1,0,{steps:x.feedback.hint});
              ready.push({...x.job,direct:x.row.direct,key:x.key,order:x.row.order,m:x.row.m,schedules,
                quality:line.score-4*line.miss+.18*line.recasts+Math.min(2,x.row.repair||0),loop:line.recasts});
              if(ready.length>128){
                const value=y=>y.quality+(y.direct?2:0);
                ready.splice(ready.reduce((a,b,i)=>value(b)<value(ready[a])?i:a,0),1);
              }
            }
          }
          if(x.rows.length){
            x.row=x.rows.shift();x.gen=schedule(x.team,x.waves,x.row.order,x.row.m,7,x.feedback);
          }else continue;
        }
        // 先让少量前排完成首条建议，再轮换后续方向。
        if(x.first&&!x.doneOne){
          if(r.done&&x.rows)x.doneOne=true;
          waiting.unshift(x);
        }else if(x.first&&!r.done)waiting.unshift(x);
        else{x.first=false;waiting.push(x);}
      }catch(e){report(String(e));}
    }
    if(waiting.length)timer=setTimeout(pump,3);
  }
  return {
    add(key,job,team,waves,codes,feedback={}){
      const tag=JSON.stringify([key,feedback.wave,feedback.reason,feedback.order,feedback.failedOrder,feedback.gap,feedback.code,feedback.byWave,feedback.remainingHp,feedback.stars,feedback.cooldowns]);
      if(closed||seen.has(tag)||!team.some(p=>p.timing))return;
      // 给带实测缺口的队伍和新冷却来源留独立入口，避免初始批次长期占满。
      const urgent=!!feedback.reason||feedback.cycle;
      if(waiting.length>=32){
        if(!urgent)return;
        const i=waiting.findLastIndex(x=>!x.first);
        if(i<0)return;
        waiting.splice(i,1);
      }
      seen.add(tag);
      if(seen.size>4096)seen.delete(seen.values().next().value);
      if(sent.size>4096)sent.delete(sent.values().next().value);
      const entry={key,job,team,waves,codes,feedback,first:true};
      if(urgent)waiting.splice(Math.min(2,waiting.length),0,entry);
      else waiting.push(entry);
      if(!timer)timer=setTimeout(pump,0);
    },
    drop(matches){
      for(let i=waiting.length-1;i>=0;i--)if(matches(waiting[i].job))waiting.splice(i,1);
      for(let i=ready.length-1;i>=0;i--)if(matches(ready[i]))ready.splice(i,1);
    },
    take(ok){
      for(let i=ready.length-1;i>=0;i--)if(!ok(ready[i]))ready.splice(i,1);
      if(!ready.length)return null;
      turn++;
      const score=x=>x.quality-1.6*(tried.get(x.key)??0)+(turn%3===0&&x.loop>0?2:0);
      const direct=turn%3===0?ready.findIndex(x=>x.direct):-1;
      const at=turn%5===0?0:direct>=0?direct:ready.reduce((a,b,i)=>score(b)>score(ready[a])?i:a,0);
      const x=ready.splice(at,1)[0];
      tried.set(x.key,(tried.get(x.key)??0)+1);
      if(tried.size>4096)tried.delete(tried.keys().next().value);
      return x;
    },
    close(){closed=true;clearTimeout(timer);waiting.length=ready.length=0;}
  };
}

