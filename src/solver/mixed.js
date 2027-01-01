// 只供提名。没有试伤时不凭空增加伤害，也不排除该队。
import {add,blank,damage,codeEffects,vector} from './margins.js';
import {model,start,cast,delta,endTurn,affects,availableNp} from './temporal.js';

const seats=[0,1,2],unit=x=>Math.max(0,Math.min(1,x));
const sum=a=>a.reduce((s,x)=>s+x,0);
const active=(b,w)=>b.from<=w&&w<b.end&&b.left!==0;

// 多敌面没有独立首卡样本。借同一人的单敌面，按该敌职阶倍率折算，不套用宝具特攻。
function sample(p,w,j){
  if(p.faces?.[w]?.length&&j===(p.faceTarget?.[w]??0))return [p.faces[w],1];
  const k=p.faces?.findIndex(a=>a?.length)??-1;
  const a=p.matchup?.[k]?.[p.faceTarget?.[k]??0]?.relation,b=p.matchup?.[w]?.[j]?.relation;
  return k>=0&&a>0&&b>0?[p.faces[k],b/a]:[[],0];
}

// 一段普通卡只追一个剩余目标，不把溢伤分给其他敌人。
// 强制出卡只在同一人整条指令链时计一次 EX。自然发牌不预支 EX。
export function follow(team,w,j,nps,stars,opts,buff,forced=-1,focus=()=>false){
  const n=3-nps.length,all=stars>=(opts.critAll??42),hits=[];
  if(n<=0)return 0;
  let ex=0;
  for(const i of forced<0?seats:[forced]){
    const [rows,scale]=sample(team[i],w,j);
    let count=0;
    for(const m of rows){
      const crit=all||stars>=(opts.critFocus??25)&&focus(i,m.color);
      if(!!m.critical!==crit)continue;
      const z=buff(i,m.color);
      const hit=scale*damage(m.damage,m,{...z,n:0,g:0,p:z.p+(crit?z.critDamage:0)});
      for(let k=0;k<(m.count??1);k++){hits.push(hit);count++}
      if(forced===i&&nps.every(x=>x===i))ex=Math.max(ex,scale*(m.extra||0));
    }
    if(count!==5)return 0;
  }
  return sum(hits.sort((a,b)=>forced<0?a-b:b-a).slice(0,n))+ex;
}
// 与引擎的集星规则一致。强制五张时只计严格高于共同底值、整档放得下的卡。
export function focused(rows,s,w,i){
  const groups=new Map(),out=new Set();
  for(const m of rows)if(!m.critical){
    const v=sum(s.active.filter(b=>active(b,w)&&b.e.type==='upStarweight'&&
      (!b.e.colors?.length||b.e.colors.includes(m.color))&&affects(b.e,b.owner,b.target,i)).map(b=>b.e.v));
    if(!groups.has(v))groups.set(v,[]);
    for(let n=0;n<(m.count??1);n++)groups.get(v).push(m.color);
  }
  const floor=Math.max(0,Math.min(...groups.keys()));
  let room=Math.floor(s.stars/10);
  for(const [v,colors] of [...groups].sort((a,b)=>b[0]-a[0])){
    if(v<=floor||colors.length>room)break;
    room-=colors.length;
    for(const c of colors)out.add(c);
  }
  return out;
}
function output(ctx,s,w,actors){
  const hp=ctx.waves[w],left=hp.slice(),memo=new Map();
  const buff=(i,c)=>{
    const k=i*16+(c||0);
    if(!memo.has(k))memo.set(k,delta(ctx,s,w,i,c));
    return memo.get(k);
  };
  for(const i of actors){
    const p=ctx.team[i],target=left.indexOf(Math.max(...left));
    for(let j=0;j<hp.length;j++)if(p.aoe||j===target){
      const m=p.matchup?.[w]?.[j];
      left[j]=Math.max(0,left[j]-damage(p.damage?.[w]?.[j],m,buff(i,m?.color)));
    }
  }
  const j=left.indexOf(Math.max(...left)),before=left[j];
  if(before>0&&actors.length<3){
    let forced=-1;
    for(const b of s.active)if(active(b,w)&&b.e.type.startsWith('force'))
      forced=b.e.type==='forceSelf'?b.owner:b.target;
    const colors=forced>=0&&s.stars<(ctx.opts.critAll??42)&&s.stars>=(ctx.opts.critFocus??25)?
      focused(sample(ctx.team[forced],w,j)[0],s,w,forced):null;
    left[j]=Math.max(0,before-follow(ctx.team,w,j,actors,s.stars,ctx.opts,buff,forced,
      (_,c)=>colors?.has(c)));
  }
  const deficits=left.map((x,k)=>x/Math.max(1,hp[k]));
  const gap=sum(actors.map(i=>unit(1-availableNp(s,i)/100)));
  return {actors,gap,stars:s.stars,loss:Math.max(...deficits)+sum(deficits)/hp.length+2*gap,
    finish:before>0&&!left.some(Boolean),left};
}

// 有界贪心试排。先用要刷新的技能，再减冷却。没有刷新的对照保留相同队伍和衣服。
export function sketch(team,waves,order,mc,opts={},repeat=true,prepared=model(team,mc)){
  const normal=timeline(team,waves,order,opts,repeat,prepared,-1);
  const all=opts.critAll??42;
  // 只在早交过给星技能、后面仍缺伤害时试留星。比较整场，不能为补后面而忽略前面。
  const spent=normal.steps.filter(x=>prepared.skills.some(k=>k.owner===x.owner&&k.skill===x.skill&&
    k.actions.some(a=>a.effects.some(directStar))));
  if(!spent.length)return normal;
  let best=normal;
  for(let w=1;w<waves.length;w++){
    const r=normal.rows[w];
    if(r.stars>=all||!r.left.some(Boolean)||!spent.some(x=>x.wave<=w))continue;
    const alt=timeline(team,waves,order,opts,repeat,prepared,w);
    if(alt.score>best.score)best=alt;
  }
  return best;
}
const directStar=e=>!e.np&&!e.delay&&e.type==='gainStar'&&e.v>0;
function timeline(team,waves,order,opts,repeat,prepared,reserve){
  const ctx={...prepared,waves,order,opts};
  const skills=ctx.skills.map((k,j)=>({k,j,reduce:k.actions.some(a=>a.effects.some(e=>e.type==='shortenSkill'))}))
    .sort((a,b)=>Number(a.reduce)-Number(b.reduce));
  let s=start(ctx);
  const rows=[];
  for(const [w,i] of order.entries()){
    const needStars=waves[w].some((h,j)=>(team[i].damage?.[w]?.[j]||0)<h);
    for(let pass=0;pass<2;pass++)for(const {k,j} of skills){
      if(s.cd[j]||(!repeat&&s.uses[j])||pass&&!s.uses[j])continue;
      // 刷新后留到下一次需要该人的回合，避免满槽立即浪费第二次充能。
      if(s.uses[j]&&w<order.lastIndexOf(k.owner)&&availableNp(s,k.owner)>=100)continue;
      let best=0,choice;
      for(const a of k.actions){
        if(w<reserve&&a.effects.some(directStar))continue;
        let value=0;
        for(const e of a.effects){
          const applies=h=>affects(e,k.owner,a.target,h);
          if(e.type==='regainNp'&&order.includes(k.owner,w+1))value+=e.v/500;
          else if(e.type==='shortenSkill'){
            for(const [l,r] of ctx.skills.entries())if(r.owner!=null&&applies(r.owner)&&(!e.only||e.only===r.skill+1)&&s.cd[l]>0)
              value+=Math.min(e.v,s.cd[l])*(r.owner===i?2:1);
          }else if(e.type==='gainNp'){
            for(const h of seats)if(applies(h)&&order.includes(h,w))
              value+=Math.min(e.v/100,Math.max(0,100-availableNp(s,h)))*(h===i ? .1 : .025);
          }else if(e.type==='gainStar')value+=needStars?e.v/10:0;
          else if(applies(i)&&(needStars||e.turn>1||w===waves.length-1))value+=1;
        }
        if(value>best){best=value;choice=a}
      }
      if(choice)s=cast(ctx,s,j,choice.target,w,choice)??s;
    }
    let row=output(ctx,s,w,[i]);
    if(row.left.some(Boolean))for(const h of seats)if(h!==i&&availableNp(s,h)>=100){
      for(const chain of [[i,h],[h,i]]){
        const alt=output(ctx,s,w,chain);
        if(alt.loss<row.loss)row=alt;
      }
    }
    rows.push(row);
    s=endTurn(ctx,s,w,row.actors.map(h=>[h,team[h].refund?.[w]||0]));
  }
  const losses=rows.map(r=>r.loss);
  return {order,rows,steps:s.steps,recasts:s.recasts,score:4-Math.max(...losses)-sum(losses)/waves.length};
}


// 所有合法搭档都可参与原扫描。这里从全名册补入互补方向，避免受首批三角块限制。
const gearCache=new WeakMap();
function garments(codes){
  if(!gearCache.has(codes))gearCache.set(codes,codes.filter(Boolean).map(m=>{
    const es=codeEffects(m),total=t=>sum(es.filter(e=>e.type===t).map(e=>e.v));
    return {m,es,byColor:new Map(),cd:total('shortenSkill'),np:total('gainNp')/100,stars:total('gainStar'),
      hit:sum(es.filter(e=>/^upAtk|^upCommand|^upNpdamage|^upCriticaldamage/.test(e.type)).map(e=>e.v))};
  }));
  return gearCache.get(codes);
}
function top(rows,f,n){
  return rows.map(x=>[x,f(x)]).sort((a,b)=>b[1]-a[1]).slice(0,n).map(x=>x[0]);
}
const total=(p,t)=>sum((p.effects??[]).filter(e=>!e.np&&e.type===t).map(e=>e.v));
// 按实际出手者、敌人和卡色比较边际增伤。仅挑出试排对象，之后逐技能消耗。
function gearFit(g,team,order,base,waves){
  let best=0;
  for(const [w,row] of base.rows.entries()){
    const i=order[w],p=team[i];
    for(const [j,left] of row.left.entries()){
      if(!left)continue;
      const m=p.matchup?.[w]?.[j],color=m?.color;
      if(!g.byColor.has(color)){
        const z=blank();
        for(const e of g.es)add(z,e,color);
        g.byColor.set(color,z);
      }
      const z=g.byColor.get(color);
      const x=vector(team[(i+1)%3],m?.color),y=vector(team[(i+2)%3],m?.color);
      const d=p.damage?.[w]?.[j]||0;
      const gain=damage(d,m,x,y,z)-damage(d,m,x,y);
      best=Math.max(best,unit(gain/left)*(.5+left/Math.max(1,waves[w][j])));
    }
  }
  return best;
}
// 同一按钮的互斥给星分支只取最大值。只有实际试排选中对应目标才到账。
const supplyCache=new WeakMap();
export function starSupply(p){
  if(supplyCache.has(p))return supplyCache.get(p);
  const bySkill=new Map();
  const effects=p.variants?.length?[...(p.effects??[]).filter(e=>!e.branch),...p.variants]:p.effects??[];
  for(const e of effects.filter(directStar)){
    const byBranch=bySkill.get(e.skill)??new Map(),k=e.branch||'';
    byBranch.set(k,(byBranch.get(k)||0)+e.v);bySkill.set(e.skill,byBranch);
  }
  let stars=0;
  for(const branches of bySkill.values()){
    stars+=branches.get('')||0;branches.delete('');
    stars+=Math.max(0,...branches.values());
  }
  supplyCache.set(p,stars);
  return stars;
}
// 可离线校准的软排序参数。禁止用作入榜条件。
export const PARTNER_WEIGHTS=Object.freeze({
  prior:.22,hybrid:.18,recast:.35,finish:.2,spread:.22,interval:4
});
export function mixedPairs(o,d,rest,legal){
  const weights={...PARTNER_WEIGHTS,...o.partnerWeights};
  const waves=o.waves,last=waves.length-1,all=o.critAll??42;
  if(!last||rest.length<2)return [];
  const gear=garments(o.codes??[]),maxStars=Math.max(0,...gear.map(g=>g.stars));
  const boss=waves[last].indexOf(Math.max(...waves[last])),m=d.matchup?.[last]?.[boss];
  const affinity=p=>damage(100,m,vector(p,m?.color))/100-1;
  const stats=p=>({p,star:starSupply(p),cd:total(p,'shortenSkill'),charge:(p.party||0)*2+(p.target||0),fit:affinity(p),
    crit:Math.max(...seats.map(i=>vector(p,i+1).critDamage)),force:vector(p,1,true).force||vector(p,1).force});
  const main=stats(d),pool=rest.map(stats);
  if(![main,...pool].some(x=>x.star||x.cd||x.force)&&!gear.some(g=>g.cd||g.stars))return [];
  const dirs=[x=>x.star,x=>x.cd,x=>x.charge,x=>x.fit+x.charge/180,x=>x.fit,x=>x.crit,x=>x.force,
    ...waves.slice(0,last).map((_,w)=>x=>x.p.early[w]+x.charge/500+x.cd/10)];
  const reps=new Set(pool.filter(x=>o.fixed?.includes(x.p.id)||o.grand===x.p.id));
  for(const f of dirs)for(const x of top(pool,f,5))if(f(x)>0)reps.add(x);
  const list=[...reps],pairs=[];
  for(let k=1;k<list.length;k++)for(let j=0;j<k;j++){
    const a=list[j],b=list[k],team=[d,a.p,b.p];
    if(!legal(o,team))continue;
    const stars=main.star+a.star+b.star,cd=main.cd+a.cd+b.cd;
    const early=sum(waves.slice(0,last).map((_,w)=>Math.max(...team.map(p=>p.early[w]))))/last;
    const charge=unit((a.charge+b.charge)/150),crit=unit((a.crit+b.crit)/500);
    const cover=Number(stars>=all)+.45*Number(stars<all&&stars+maxStars>=all);
    const base=early+charge+.8*(a.fit+b.fit);
    const hybrid=Math.max(...[a,b].map((x,i)=>{
      const y=i?a:b;
      return Math.max(0,...x.p.early)+unit(x.star/Math.max(1,all))+.35*x.cd+
        y.fit+unit(y.charge/90)+.3*Number(!!x.p.aoe&&waves.some(h=>h.length>1));
    }));
    const cards=cover*(1+.35*crit)+.25*(a.force+b.force)+.2*unit(stars/Math.max(1,all));
    pairs.push({team,stars,cd,base,cards,early,charge,hybrid});
  }
  const chosen=new Set();
  for(const f of [x=>x.hybrid,x=>x.base+x.cards+.35*x.cd,x=>x.cards+x.early+x.charge+.4*x.cd,
    x=>x.base+.6*x.cd])for(const x of top(pairs,f,3))chosen.add(x);
  // 单独比较能清前面又给星/回冷的副手与适配主手的支援。避免两位高分副手争用同一面。
  const anchors=top([...reps],x=>Math.max(0,...x.p.early)+unit(x.star/Math.max(1,all))+
    .35*x.cd+.3*Number(!!x.p.aoe&&waves.some(h=>h.length>1)),2);
  for(const a of anchors){
    // 固定混合副手后，从全部合法队友中比较可重开的充能和增伤。
    // 单人榜落选的第三人也有机会。此处只估冷却机会，具体目标、时机交给试排。
    const options=[];
    const gearCd=Math.max(0,...gear.map(x=>x.cd));
    for(const b of pool){
      const team=[d,a.p,b.p];
      if(a===b||!legal(o,team))continue;
      const extra=blank();
      let charge=0;
      for(const e of b.p.effects??[]){
        if(e.np||e.target==='self')continue;
        const k=e.skill-1,info=b.p.timing?.[k];
        const reload=sum((b.p.reload??[]).filter(x=>x.left&&x.slots?.[k]!==0).map(x=>x.value));
        if(!info||info.cd+(info.ready||0)>last+a.cd+main.cd+gearCd+reload)continue;
        if(e.type==='gainNp')charge+=e.v/100;
        if(e.turn<0||e.turn>last)add(extra,e,m?.color);
      }
      const combined=damage(100,m,vector(a.p,m?.color),vector(b.p,m?.color),extra)/100;
      const early=sum(waves.slice(0,last).map((_,w)=>Math.max(...team.map(p=>p.early[w]))))/last;
      const prior=early+unit((a.charge+b.charge)/150)+.8*(a.fit+b.fit);
      options.push({team,stars:main.star+a.star+b.star,base:prior,hybrid:prior,
        gain:combined-damage(100,m,vector(a.p,m?.color),vector(b.p,m?.color))/100+charge/100,
        fit:combined+unit((b.charge+charge)/100)+.3*early});
    }
    for(const x of [...top(options,x=>x.fit,10),...top(options,x=>x.gain,3).filter(x=>x.gain>0)])if(![...chosen].some(y=>y.team.includes(x.team[1])&&y.team.includes(x.team[2])))chosen.add(x);
  }
  const result=[];
  for(const {team,stars,base:prior,hybrid} of chosen){
    // 先试不依赖御主的分工，再分别试能补冷却、星数和当前缺口的衣服。
    const order=waves.map((hp,w)=>w===last?0:seats.reduce((i,h)=>{
      const fit=p=>p.early[w]+.25*unit(Math.max(...hp.map((v,j)=>(p.damage?.[w]?.[j]||0)/v)))+
        .1*Number(hp.length>1&&!!p.aoe);
      return fit(team[h])>fit(team[i])?h:i;
    },0));
    const base=sketch(team,waves,order,null,o);
    const need=base.rows.some(r=>r.gap>0),short=base.rows.some(r=>r.left.some(Boolean));
    const pick=new Set([gear.length===1?gear[0].m:null]);
    for(const f of [x=>x.cd,x=>x.stars>0&&x.stars+stars>=all&&base.rows.some(r=>r.stars<all&&r.left.some(Boolean))?1+x.hit/5000:0,
      x=>need?x.np:0,x=>short?gearFit(x,team,order,base,waves):0]){
      const g=top(gear,f,1)[0];if(g&&f(g)>0)pick.add(g.m);
    }
    let best;
    for(const m of pick){
      const prepared=m||base.recasts?model(team,m):null;
      const q=m?sketch(team,waves,order,m,o,true,prepared):base;
      const lift=q.recasts?Math.max(0,q.score-sketch(team,waves,order,m,o,false,prepared).score):0;
      const value=q.score+weights.prior*prior+weights.hybrid*hybrid+weights.recast*Math.min(2,lift)+weights.finish*Number(q.rows.some(r=>r.finish));
      if(!best||value>best.value)best={...q,value,lift,mc:m?.id};
    }
    if(best.lift>0||best.rows.some(r=>r.finish||r.actors.length>1&&r.loss===0))result.push({team,q:best});
  }
  return result.sort((a,b)=>b.q.value-a.q.value).slice(0,10);
}
