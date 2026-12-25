import {npMultiplier} from './gearRules.js';
import {identityOrder} from './cePlacement.js';

// 只交换两次出手。保持每面出手次数及普通卡位置，避免单独改一面后
// 强迫一人多打一发，或者撤掉两面联动中不可少的那次宝具。
export function exchangePlans(base) {
  const old=base.waves.map(w=>w.np);
  const key=a=>a.map(g=>g.join('')).join('/');
  const seen=new Set([key(old)]),out=[];
  function add(order){
    if(order.some(g=>new Set(g).size!==g.length)||seen.has(key(order)))return;
    seen.add(key(order));
    const waves=base.waves.map((w,i)=>({...w,np:order[i]}));
    const fixedTurns=base.fixedTurns.map((t,i)=>{
      if(String(old[i])===String(order[i]))return t;
      let k=0;
      const pattern=t.pattern?.filter(n=>n<0).length===order[i].length
        ?t.pattern.map(n=>n<0?-1-order[i][k++]:n)
        :order[i].map(n=>-1-n).concat(Array(3-order[i].length).fill(0));
      return {...t,level:undefined,cards:undefined,pattern};
    });
    out.push({...base,waves,fixedTurns,flexTarget:true,repairMulti:true});
  }
  for(let w=old.length-1;w>=0;w--){
    for(let v=w-1;v>=0;v--)for(let i=old[w].length-1;i>=0;i--)for(let j=0;j<old[v].length;j++){
      if(old[w][i]===old[v][j])continue;
      const a=old.map(g=>g.slice());
      [a[w][i],a[v][j]]=[a[v][j],a[w][i]];
      add(a);
      for(const pos of [w,v])if(a[pos].length===2)add(a.map((g,k)=>k===pos?[...g].reverse():g));
    }
    if(old[w].length===2)add(old.map((g,k)=>k===w?[...g].reverse():g));
  }
  return out;
}
const damage=e=>/^(upAtk|upDamage|upDamageSpecial|upCommandall|upCommandatk|upNpdamage|downDefence|downDefenceNpdamage)$/.test(e.type);
const party=e=>e.range==='ptAll'||e.range==='ptFull';
const charge=e=>e.type==='gainNp'&&e.value>0;
const matches=(e,color)=>!e.colors?.length||e.colors.includes(color);
const unique=xs=>[...new Set(xs)];

// 只生成一个优先提案，不作为可行性判据。多次重开的技能保留原顺序。
// 严格保留玩家的选卡条件，实际充能、CD、星数、持续回合由整场重放决定。
export function retimed(plan,base,meta,{early=true,retarget=true,saveBurst=false}={}) {
  const turns=plan.fixedTurns.map(t=>({...t,skills:[]}));
  const shots=i=>plan.waves.flatMap((w,k)=>w.np.includes(i)?[k]:[]);
  const fires=[0,1,2].map(shots);
  const diff=plan.waves.findIndex((w,i)=>String(w.np)!==String(base.waves[i].np));
  const first=plan.waves.findIndex(w=>w.np.length);
  const all=plan.fixedTurns.flatMap(t=>t.skills).filter(a=>a.mc==null);
  const key=a=>a.svt+'/'+a.skill;
  const multi=new Set(all.filter((a,i)=>all.findIndex(b=>key(a)===key(b))!==i).map(key));
  for(const [w,t] of plan.fixedTurns.entries())for(const a of t.skills){
    if(a.mc!=null)continue;
    const es=meta[a.svt]?.skills?.[a.skill]??[];
    let when=w,move=a;
    if(es.length&&!multi.has(key(a))){
      const mine=fires[a.svt]??[],fired=base.waves[w].np.includes(a.svt);
      const buffs=es.filter(damage);
      const partyEnergy=es.some(e=>party(e)&&charge(e));
      const window=es.some(e=>e.type==='gainStar'||e.type==='regainStar');
      if(early&&partyEnergy&&first>=0&&first<w&&
        buffs.every(e=>(e.turn??1)>w-first)){
        when=first;
      }else if(fired&&mine.length&&!mine.includes(w)&&
        es.some(e=>e.range==='self'&&(charge(e)||damage(e)))){
        when=mine.reduce((i,j)=>Math.abs(i-w)<=Math.abs(j-w)?i:j);
      }else if(!saveBurst&&buffs.some(e=>party(e)&&e.colors?.length&&(e.turn??1)===1)){
        const fits=(x)=>x.np.some(i=>buffs.some(e=>party(e)&&matches(e,meta[i]?.color)));
        if(!fits(plan.waves[w])){
          const pos=plan.waves.findIndex(fits);
          if(pos>=0)when=pos;
        }
      }else if(diff>=0&&w>diff&&window&&buffs.some(e=>party(e)&&(e.turn??1)>w-diff)){
        // 提前放长效全体增伤，让两面都能吃到。兼有集星、持续出星时优先给后面仍需补刀的出手者。
        when=diff;
        if(retarget&&es.some(e=>e.range==='ptOne'&&/^(upStarweight|regainStar|upCriticalrate)$/.test(e.type))
           &&!es.some(e=>e.range==='ptOne'&&charge(e))){
          const last=plan.waves.at(-1).np;
          const target=last.find(i=>fires[i].length>1)??last[0];
          if(target!=null)move={...a,target};
        }
      }
    }
    turns[when].skills.push(move);
  }
  return {...plan,fixedTurns:turns,flexTarget:true};
}

export function targetsFor(code,slot,actors,meta) {
  const effects=code.effects.filter(e=>e.slot===slot);
  const choices=unique(actors);
  if(!choices.length)return [0];
  if(!effects.some(e=>e.key.includes('|ptOne|')))return choices.slice(0,1);
  const score=i=>npMultiplier({effects},meta[i]?.color);
  const ordered=choices.sort((a,b)=>score(b)-score(a));
  // 卡色已经对上其中一人时，这个提案不沿用“总给最后一人”的备选。
  // 没有匹配颜色时，公共宝威仍可能有用，原解和深算可以保留。
  const colors=new Set(effects.filter(e=>/upCommandall|upCommandatk/.test(e.key))
    .flatMap(e=>[...e.key.matchAll(/"id":400([123])\b/g)].map(m=>Number(m[1]))));
  if(!colors.size)return ordered;
  const matched=ordered.filter(i=>colors.has(meta[i]?.color));
  return matched.length?matched:ordered;
}

export function freeCeOrders(entry) {
  const p=entry.placement;
  if(entry.activityStages||entry.manualPlacement||p?.length!==6)return [];
  const can=i=>p[i]?.kind==='own'&&p[i].free&&(i>=3||entry.ceLocked?.[i]===false);
  const sig=c=>[c.ce?.id,c.ce?.lv,c.ce?.limitBreak,c.ce?.limitCount,c.atk].join('.');
  const seen=new Set(),orders=[];
  for(let i=0;i<3;i++)for(let j=i+1;j<p.length;j++){
    if(!can(i)||!can(j)||sig(p[i])===sig(p[j]))continue;
    // 不将普通白值礼装的六格排列乘进试算；白值优化仍由已有的分配器负责。
    if(!p[i].effect&&!p[j].effect&&!p[i].eventCe&&!p[j].eventCe&&p[i].ce?.id!==p[j].ce?.id)continue;
    const order=identityOrder();
    [order[i],order[j]]=[j,i];
    const key=order.slice(0,3).map(n=>sig(p[n])).join('/');
    if(!seen.has(key)){orders.push(order);seen.add(key);}
  }
  return orders;
}
