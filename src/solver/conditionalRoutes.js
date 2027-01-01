// 仅给能在空槽使用宝具的队伍提名。整条时间线需要由引擎按真实三人、礼装和发牌重新结算。
// 候选都是已允许的分工，试探失败仍保留普通搜索。这里没有关卡、从者或御主礼装编号。
import {model,start,cast,endTurn,delta,currentColor,availableNp,affects} from './temporal.js';
import {damage} from './margins.js';

const charges=e=>e.type==='gainNp'&&e.v>0;
const attack=e=>/upAtk|upCommand|upNpdamage|upDamage|npScale|downDefence/.test(e.type)&&e.on!=='face';
const slots=[0,1,2];
const orderKey=p=>p.waves.map(t=>t.np.join('')).join('/');
function power(ctx,s,w){
  const wave=ctx.field[w], fire=ctx.firing[w];
  let lowest=10;
  for(const [j,hp] of wave.hp.entries()){
    let total=0;
    for(const i of fire){
      const p=ctx.team[i];
      if(!p.aoe&&j!==wave.top)continue;
      const color=currentColor(ctx,s,i),m=p.matchup?.[w]?.[j];
      total+=damage(p.damage?.[w]?.[j],m,delta(ctx,s,w,i,color));
    }
    lowest=Math.min(lowest,total/Math.max(1,hp));
  }
  return lowest;
}
function candidate(ctx,s,w){
  const fire=ctx.firing[w];
  const gap=fire.reduce((n,i)=>n+Math.max(0,100-availableNp(s,i)),0);
  const dmg=power(ctx,s,w);
  // 先补到能出手，再看最弱的敌人是否能收掉。给下一面留出充能和短效增伤。
  let stock=0;
  for(const i of ctx.next[w])if(!fire.includes(i))stock+=Math.min(s.np[i],100);
  const quality=Math.min(1,dmg)+.07*Math.min(1.5,dmg);
  // 预留给再次发动宝具的从者。已用于本面却需再次发动的充能和本回合后的空槽许可不可重复使用。
  let lack=0;
  for(const {actor,need,skills} of ctx.reserve[w]){
    let left=need-(fire.includes(actor)?0:s.np[actor]);
    for(const [j,amount] of skills)if(s.cd[j]<ctx.firing.length-w)left-=amount;
    lack+=Math.max(0,left);
  }
  // 连放时，同色有机会用末卡凑连携。只用来打破近似平局，不预支连携的收益。
  const alike=fire.length>1&&fire.every(i=>currentColor(ctx,s,i)===currentColor(ctx,s,fire[0]));
  return {s,gap,dmg,v:s.score+(alike ? .009:0)-0.045*gap+quality+.00055*stock-.033*s.steps.length-.017*lack};
}
function keep(list,n){
  const out=[],seen=new Set();
  for(const item of list.sort((a,b)=>b.v-a.v)){
    const s=item.s;
    const key=[s.np,s.zeroMask,s.cd,...slots.map(i=>s.copyColors?.[i]),s.active.map(b=>[b.owner,b.target,b.e.skill,b.from].join('.')).sort().join('/')].join('|');
    if(seen.has(key))continue;
    seen.add(key);out.push(item);
    if(out.length===n)break;
  }
  return out;
}
function timeLine(team,field,p,m){
  const firing=p.waves.map(t=>t.np),last=firing.length-1;
  const ctx={...model(team,m),field,firing,order:firing.map(f=>f.at(-1)),
    next:firing.map((_,w)=>[...new Set(firing.slice(w+1).flat())])};
  // 预先把后续还需要的能量、宝具回充、可用的充能手段算好，避免每展开一个状态都扫描技能。
  ctx.reserve=ctx.next.map((actors,w)=>actors.map(actor=>{
    const future=firing.slice(w+1).filter(row=>row.includes(actor));
    let need=future.length*100-(firing[w].includes(actor)?team[actor].refund?.[w]??0:0);
    const lastFire=firing.findLastIndex(t=>t.includes(actor));
    for(const row of firing.slice(w,lastFire))for(const f of row){
      for(const e of team[f].effects??[])if(e.np&&charges(e)&&affects(e,f,f,actor))
        need-=(e.ocValues?.[row.indexOf(f)]??e.v)/100;
    }
    const skills=[];
    ctx.skills.forEach((k,j)=>{
      const amount=k.owner===actor&&k.zeroCost!=null?100:Math.max(0,...k.actions.map(a=>a.effects.reduce((n,e)=>
        n+(charges(e)&&affects(e,k.owner,a.target,actor)?e.v/100:0),0)));
      if(amount>0)skills.push([j,amount]);
    });
    return {actor,need,skills};
  }));
  const active=ctx.skills.map((k,j)=>({k,j,battery:k.effects.some(charges),power:k.effects.some(attack)}))
    .filter(o=>o.battery||o.power||o.k.zeroCost!=null||o.k.copiesNp);
  let states=[start(ctx)];
  for(let w=0;w<=last;w++){
    const fire=firing[w],later=ctx.next[w],ready=[];
    // 在最早有把握空槽使用的回合，先给一条不浪费充能的时间线。
    const prepaid=active.filter(({k})=>k.zeroCost!=null&&fire.includes(k.owner)&&firing.slice(w+1).some(t=>t.includes(k.owner)));
    let layer=states.map(s=>{
      for(const {k,j} of prepaid)if(s.np[k.owner]<k.zeroCost+1&&!s.cd[j]){
        const action=k.actions[0];
        s=cast(ctx,s,j,action.target,w,action)??s;
      }
      return candidate(ctx,s,w);
    });
    for(let depth=0;depth<=active.length&&layer.length;depth++){
      const next=[];
      for(const row of layer){
        const {s,gap,dmg}=row;
        if(gap<=0||w===last&&gap<=10)ready.push(row);
        for(const {k,j,battery,power} of active){
          if(s.cd[j]>0||s.uses[j]>w)continue;
          const gate=k.zeroCost!=null;
          if(!gate&&!battery&&!power&&!k.copiesNp)continue;
          if(!gap&&dmg>=1.1&&!gate&&!k.copiesNp&&!k.effects.some(e=>attack(e)&&e.turn>1))continue;
          for(const a of k.actions){
            const i=a.target, owner=k.owner;
            if(k.copiesNp&&s.zeroMask&(1<<owner)&&later.includes(owner))continue;
            if(w<last&&k.effects.some(e=>e.type==='npScale')&&k.effects.some(e=>e.type==='selfturnendFunction')&&later.includes(i))continue;
            if(gate){
              const free=Math.floor(s.np[owner]-k.zeroCost)<1;
              if(free&&!fire.includes(owner))continue;
              if(!free&&fire.includes(owner)&&availableNp(s,owner)>=100)continue;
            }else if(!k.copiesNp){
              const relevant=a.effects.some(e=>fire.some(f=>affects(e,owner,i,f)&&
                ((charges(e)&&availableNp(s,f)<100)||attack(e)&&(!e.colors?.length||e.colors.includes(currentColor(ctx,s,f)))))||
                (e.turn>1||charges(e))&&later.some(f=>affects(e,owner,i,f)&&(attack(e)||charges(e)&&availableNp(s,f)<100))||
                charges(e)&&team.some((p,f)=>p.conditionalNp&&affects(e,owner,i,f)&&availableNp(s,f)<100));
              if(!relevant)continue;
            }
            const r=cast(ctx,s,j,i,w,a);
            if(!r)continue;
            const child=candidate(ctx,r,w);
            if(row.gap===child.gap&&row.dmg===child.dmg&&!gate&&!k.copiesNp&&
                !r.np.some((v,f)=>v>s.np[f]&&(later.includes(f)||team[f].conditionalNp)))continue;
            next.push(child);
          }
        }
      }
      layer=keep(next,10);
    }
    if(!ready.length)return [];
    const winners=keep(ready,8);
    if(w===last)return winners;
    states=winners.map(({s,dmg})=>{
      const refunds=fire.map(i=>[i,currentColor(ctx,s,i)===team[i].color?team[i].refund?.[w]??0:0]);
      return endTurn(ctx,s,w,refunds,{np:1,score:Math.min(1,dmg)-2*Math.max(0,1-dmg)});
    });
  }
  return [];
}
function turnsOf(s,p,field,team){
  return p.waves.map((row,w)=>{
    const target=team.find(p=>p.targetFields?.[w]!=null)?.targetFields[w]??field[w].top, pattern=row.np.map(i=>-i-1);
    while(pattern.length<3)pattern.push(0);
    const skills=s.steps.filter(a=>a.wave===w+1).map(a=>({
      ...(a.owner==null?{mc:a.skill}:{svt:a.owner,skill:a.skill}),target:a.target,
      ...(a.choice!=null&&{choice:a.choice}),...(a.tdChoice!=null&&{tdChoice:a.tdChoice})}));
    return {target,skillTarget:target,pattern,skills};
  });
}
// 只在等待第一轮实测时为一组不同分工各试一个优先方案，失败不占用常规尝试名额。
export function conditionalRoutes(entries,team,field,codeBy,scriptOf,{offset=0,width=2}={}){
  if(!team.some(p=>p?.conditionalNp)||field.length!==3||!field.every(w=>w.hp?.length))return [];
  const options=[],seen=new Set();
  for(const x of entries){
    const p=scriptOf(x),key=orderKey(p);
    if(seen.has(key)||p.unsupported||p.waves.some(w=>!w.np.length)||!x.mcTry?.length)continue;
    seen.add(key);
    const actors=p.waves.flatMap(w=>w.np),conditional=team.findIndex(t=>t.conditionalNp);
    const affinity=actors.reduce((v,i)=>v+Number(i===conditional),0);
    const solo=p.waves.reduce((v,t,w)=>v+Number(t.np.length===1&&team[t.np[0]].aoe===(field[w].n>1)),0);
    const fit=p.waves.reduce((v,t,w)=>v+Math.min(1.15,t.np.reduce((r,i)=>
      r+(team[i].damage?.[w]?.[field[w].top]??0)/Math.max(1,field[w].H1),0)),0);
    const need=p.waves.filter((t,w)=>field[w].n>1&&!t.np.some(i=>team[i].aoe)).length;
    const score=fit+.26*solo+.45*Math.min(2,affinity)+.18*Number(new Set(actors).size===2)
      -.18*actors.length-.65*Number(actors.length>4)-.7*Number(team.some((_,i)=>actors.filter(j=>j===i).length>2))-need;
    options.push({x,p,key,score});
  }
  // 少量提前试探，不改变普通队伍的预算。相同三人不同再临轮换装备，避免重复相同的第一手。
  const jobs=[];
  for(const {x,p,key,score} of options.sort((a,b)=>b.score-a.score).slice(0,width)){
    const choices=x.mcTry.filter(id=>id==null||codeBy.has(id));
    if(!choices.length)continue;
    const m=codeBy.get(choices[offset%choices.length])??null;
    const best=timeLine(team,field,p,m)[0];
    jobs.push({x,p,m,key,conditional:true,score:score+(best?.v??0),
      ...(best&&{fixedTurns:turnsOf(best.s,p,field,team)})});
  }
  return jobs.sort((a,b)=>b.score-a.score);
}
