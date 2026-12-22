import {canReselect} from '../solver/refineCards.js';

// 把每套前排能覆盖的阶段记为位集，优先尝试能减少独立核验次数的前排。
export function cover(lists,prior){
 const keys=new Map(),groups=lists.map((list,i)=>list.map(x=>{
  if(!keys.has(x.key))keys.set(x.key,{key:x.key,entry:x,score:prior(x),mask:0n});
  const v=keys.get(x.key);v.mask|=1n<<BigInt(i);return v;
 }));
 const all=(1n<<BigInt(groups.length))-1n;
 function choose(uncovered,blocked){
  const memo=new Map();
  function solve(mask){
   if(!mask)return {length:0,score:0};
   if(memo.has(mask))return memo.get(mask);
   let pivot;
   for(let i=0;i<groups.length;i++)if(mask&(1n<<BigInt(i))){
    const available=groups[i].filter(x=>!blocked.has(x.key));
    if(!pivot||available.length<pivot.length)pivot=available;
   }
   if(!pivot?.length)return null;
   // 此上限只影响核验先后，贪心回退保留所有备选。
   if(memo.size>2000||groups.length>22){
    const pick=pivot.reduce((a,b)=>pop(b.mask&mask)>pop(a.mask&mask)?b:a);
    return {pick,length:pop(mask),score:pick.score};
   }
   let best=null;
   const choices=new Map();
   for(const x of pivot){const k=x.mask&mask;if(!choices.has(k)||x.score>choices.get(k).score)choices.set(k,x);}
   for(const [m,x] of choices){
    const tail=solve(mask&~m); if(!tail)continue;
    const n=1+tail.length, s=x.score+tail.score;
    if(!best||n<best.length||n===best.length&&s>best.score)best={pick:x,length:n,score:s};
   }
   memo.set(mask,best);return best;
  }
  return solve(uncovered)?.pick;
 }
 return {keys,groups,all,choose};
}
function pop(m){let n=0;while(m){m&=m-1n;n++}return n}

// 缺伤害时把后续技能调到缺口处。每个变体仍需使用完整编成经过引擎。
function move(fixed,from,slot,to,actor){
 const p=structuredClone(fixed);
 const skill=p.fixedTurns[from].skills.splice(slot,1)[0];
 if(actor!=null)skill.target=actor;
 p.fixedTurns[to].skills.push(skill);
 return p;
}
export function optionsForGap(fixed,gap){
 const w=gap-1,out=[];
 if(w<0||!fixed.fixedTurns[w])return out;
 const actor=fixed.waves[w]?.np?.[0];
 for(let from=w+1;from<fixed.fixedTurns.length;from++){
  for(const [slot,s] of fixed.fixedTurns[from].skills.entries()){
   const priority=(s.mc!=null?5:0)+(s.svt===actor?2:0)+(s.target===actor?1:0);
   const p=move(fixed,from,slot,w,actor);
   out.push({p,priority});
  }
 }
  const actorAlreadyUsed = s=>fixed.fixedTurns[w].skills.some(z=>z.svt===s.svt && z.skill===s.skill);
 const singles=[],later=[];
 for(let from=w+1;from<fixed.fixedTurns.length;from++){
   for(const [slot,s] of fixed.fixedTurns[from].skills.entries()){
     if(s.mc!=null||s.svt===actor||actorAlreadyUsed(s))continue;
     later.push([from,slot,s]); singles.push(move(fixed,from,slot,w,actor));
   }
 }
 const pairs=[];
 for(let i=0;i<later.length;i++)for(let j=i+1;j<later.length;j++){
   const [a,k,s]=later[i],[b,l,t]=later[j];
   if(s.svt!==t.svt)continue;
   pairs.push(move(move(fixed,b,l,w,actor),a,k,w,actor));
 }
 return [...singles.reverse(),...pairs.reverse(),...out.sort((x,y)=>y.priority-x.priority).map(x=>x.p)];
}
export function repairForms(original,prev){
 const forms=[];
 const relaxed=structuredClone(original);relaxed.repairMulti=true;
 let changed=false;
 for(const a of relaxed.fixedTurns)if(canReselect(a)){delete a.lockedColors;changed=true;}
 if(changed)forms.push(['sameCards',{...original,repairMulti:true}]);
 forms.push(['flex',relaxed]);
 // 原锁卡策略若末面缺 NP，也试一次锁卡纯指令卡。
 if(prev?.kind==='np'&&canReselect(original.fixedTurns.at(-1))&&original.waves.at(-1)?.np?.length){
  const z=structuredClone(relaxed);z.waves.at(-1).np=[];const t=z.fixedTurns.at(-1);t.pattern=[0,0,0];delete t.cards;
  forms.push(['cards',z]);
 }
 return forms;
}
