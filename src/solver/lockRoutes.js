// 这里只提名少量完整打法。伤害、冷却、发牌和实际编成都要由引擎核验。
const buff = new Set(['upCommandall','upCommandatk','upAtk','upDamage','upNpdamage','upCriticaldamage','upDropnp']);
const applies = (e,self)=>self ? ['ptOne','ptAll','ptFull','self'].includes(e.target) :
  ['ptOne','ptAll','ptFull','ptOther','ptOtherFull','ptAnother'].includes(e.target);
const sum=(xs,type)=>xs.reduce((v,e)=>v+(e.type===type?e.v:0),0);
const baseCharge = p=>sum((p.effects??[]).filter(e=>e.skill===4&&applies(e,true)),'gainNp')/100;
function skills(p,owner,lead,rules,mainColor) {
  return (p.timing??[]).map(({cd,ready},i)=>{
    const fx=(p.effects??[]).filter(e=>e.skill===i+1&&!e.delay);
    const useful=fx.filter(e=>applies(e,owner===lead));
    const lock=fx.some(e=>e.type==='forceSelf'&&owner===lead||e.type==='forceTarget'&&owner!==lead);
    const boost=useful.filter(e=>buff.has(e.type)&&(!e.colors?.length||e.colors.includes(mainColor)||e.colors.includes(4)));
    return {owner,i,lock,cd,left:ready,used:0,stars:sum(fx,'gainStar'),cut:sum(useful,'shortenSkill'),
      critical:sum(boost,'upCriticaldamage')/1000,
      charge:sum(useful,'gainNp')/100,need:rules.costOfSkill?.(p.skillIds?.[i])??0,
      refund:(p.reload??[]).reduce((v,r)=>v+(r.left&&r.slots?.[i]?r.value:0),0),
      duration:Math.min(...boost.map(e=>e.turn||1)),value:boost.reduce((v,e)=>v+Math.min(500,e.v),0),
      move:{svt:owner,skill:i,target:lead}};
  });
}
const codeskills=(mc,lead)=>[...new Set(mc.effects.map(e=>e.slot))].map(i=>{
  const fx=mc.effects.filter(e=>e.slot===i);
  const val=k=>fx.reduce((v,e)=>v+(e.key.startsWith(k+'|')?e.value:0),0);
  return {owner:3,i,cd:99,left:0,used:0,refund:0,cut:val('shortenSkill'),charge:val('gainNp')/100,
    stars:val('gainStar'),duration:1,value:fx.some(e=>e.offense)?300:0,move:{mc:i,target:lead}};
});
function sequence(party,lead,active,need,code,rules,reading,skip=-1) {
  const skills0=party.flatMap((x,i)=>skills(x,i,lead,rules,party[lead].color));
  const pool=[...skills0,...codeskills(code,lead)];
  const hero=party[lead], recovery=baseCharge(hero);
  const hard=need.reduce((i,w)=>reading.waves[w].H1>reading.waves[i].H1?w:i);
  let np=hero.initial??0,prevLock=false,score=0,usedMC=false;
  const fixedTurns=[],reserve=[];
  for(let w=0;w<3;w++){
    const wv=reading.waves[w], locked=active.includes(w), moves=[];
    const avail=f=>!f.left&&f.last!==w;
    const play=f=>{
      moves.push(f.move);
      if(f.owner===3)usedMC=true;
      f.left=Math.max(0,f.cd-(f.used?0:f.refund));f.used++;f.last=w;
      if(f.need)np=0;
      np+=f.charge;
      if(f.cut)for(const g of skills0)if(g.owner===lead)g.left=Math.max(0,g.left-f.cut);
      if(f.value)score+=f.value*Math.min(f.duration,3-w)/1000+(f.critical??0)*3;
    };
    // 长效增益提前用，短效增益留给缺口最大的面。
    for(const f of pool)if(avail(f)&&!f.lock&&!f.charge&&!f.cut&&!f.need&&
        ((f.value&&(f.duration>=3-w&&w<=hard||w===hard))||f.stars&&locked))play(f);
    if(locked){
      const f=pool.find(f=>f.lock&&avail(f));
      if(!f)return;
      play(f);
    }
    const recharge=pool.find(f=>f.owner===lead&&f.charge>=100);
    const burst=pool.find(f=>f.owner===lead&&f.need>0&&avail(f)&&!f.lock&&f.value);
    const cuts=pool.filter(f=>avail(f)&&f.cut&&!f.lock);
    const canRefill=recharge&&recharge.last!==w&&recharge.left<=cuts.reduce((a,f)=>a+f.cut,0);
    const reset=locked&&burst&&canRefill&&skip!==w;
    const want=skip===w?0:reset?burst.need:100;
    if(!(prevLock&&!reset)&&!(canRefill&&avail(recharge)&&!reset)){
      for(const f of pool)if(avail(f)&&!f.lock&&!f.need&&!f.cut&&f!==recharge&&f.charge&&np<want)play(f);
    }
    // 先开需要再次施放的技能，再给它减冷却。
    for(const f of cuts)if(avail(f)&&((np<want&&(!prevLock||reset)&&!(recharge&&avail(recharge)&&!reset))||
        (locked&&active.includes(w+1)&&pool.some(z=>z.lock&&z.owner===lead&&z.left>1))))play(f);
    if(reset&&np>=want){
      if(w<2&&np>=100)reserve[w]=[burst.move,recharge.move];
      play(burst);score+=3;
    }
    if(skip!==w&&np<100&&recharge&&avail(recharge))play(recharge);
    if(skip!==w&&np<100&&!prevLock)return;
    if(skip!==w&&np<100)score-=(100-np)/100;
    const target=hero.targetFields?.[w]??(wv.n===1?1:wv.n===2?wv.top*2:wv.top);
    const pattern=skip===w?[0,0,0]:!hero.aoe&&wv.n===3?[0,-lead-1,0]:[-lead-1,0,0];
    fixedTurns.push({target,skillTarget:target,skills:moves,pattern});
    if(skip!==w)np=recovery;
    prevLock=locked;
    for(const f of pool)if(f.left>0)f.left--;
  }
  return {fixedTurns,active,reserve,score:score+active.length*12+(usedMC?0.01:0)};
}
export function lockRoutes(reading,roster,codes,rules,{pairsTried=0}={}){
  if(reading.waves?.length!==3||!reading.plans?.length||!codes?.length||!roster?.some(p=>p.effects?.some(e=>e.type==='forceTarget'||e.type==='forceSelf')))return [];
  const bottlenecks=reading.waves.filter(w=>w.clearKeep<=1&&w.clear===0).map(w=>w.index);
  const severe=bottlenecks.length>=2 && reading.waves.some(w=>w.clearFull===0);
  // 全队试伤足够时，某个主手仍可能需要锁卡。搭档试伤量较大时才为此预留一次尝试。
  const portfolio=!severe&&pairsTried>=32;
  if(!bottlenecks.length&&!portfolio)return [];
  const supporters=roster.map(p=>({p,fx:(p.effects??[]).filter(e=>e.skill<=3&&!e.delay)})).map(({p,fx})=>{
    const other=fx.filter(e=>applies(e,false));
    const help=other.reduce((v,e)=>v+(buff.has(e.type)?Math.min(500,e.v):0),0);
    return {p,other,rank:help+sum(other,'shortenSkill')*900+sum(other,'gainNp')/5,lock:fx.some(e=>e.type==='forceTarget')};
  }).sort((a,b)=>b.rank-a.rank);
  const candidates=[];
  const limited=reading.plans.some((p,i)=>rules.planAllowed?.(i)===false);
  const hands=supporters.filter(x=>x.lock);
  const heavy=reading.waves.filter(w=>!bottlenecks.length||bottlenecks.includes(w.index)).sort((a,b)=>b.H1-a.H1)[0];
  const leaders=roster.filter(p=>p.damage?.every((ds,w)=>ds.some(v=>v>0)&&(p.aoe||reading.waves[w].n<=3))&&
    (p.effects??[]).some(e=>e.type==='forceSelf'&&!e.delay||hands.length&&e.type==='gainNp'&&e.v>=5000)).sort((a,b)=>
      b.damage[heavy.index][heavy.top]-a.damage[heavy.index][heavy.top]);
  const strongest=leaders.filter(p=>p.effects.some(e=>e.type==='forceSelf'&&!e.delay));
  if(hands.length)strongest.push(...leaders.filter(p=>!strongest.includes(p)).slice(0,3));
  for(const p of strongest){
    const self=p.effects.some(e=>e.type==='forceSelf'&&!e.delay);
    const personal=portfolio?reading.waves.filter(w=>
      p.damage[w.index][w.top]<w.H1).sort((a,b)=>p.damage[a.index][a.top]/a.H1-p.damage[b.index][b.top]/b.H1)
      .slice(0,2).map(w=>w.index).sort((a,b)=>a-b):[];
    const extra=personal.length===2&&self;
    if(!extra&&(!bottlenecks.length||(!severe&&p.damage[heavy.index][heavy.top]<heavy.H1*.35)))continue;
    const needs=extra?personal:bottlenecks;
    const templates=[];
    for(const skip of [-1,...needs.filter(w=>reading.waves[w].n===1)]){
      reading.plans.forEach((t,plan)=>{
        if(rules.planAllowed?.(plan)===false||t.nps!==(skip<0?3:2)||t.picks.length!==3)return;
        if(t.also?.some(Boolean)||t.slots?.some(s=>s.wave===skip||limited&&!s.all.includes(p.id)))return;
        if(t.picks.every((k,w)=>w===skip?k==='cardsLocked':!['doubleNp','cardsLocked','cardsNatural'].includes(k)&&
           (p.aoe?k!=='stPlusAoe':!['anyAoe','strongAoe','aoePlusFinish'].includes(k))))templates.push({skip,plan});
      });
    }
    if(!templates.length)continue;
    const other=supporters.filter(x=>(x.p.person??x.p.id)!==(p.person??p.id));
    const crit=x=>x.other.filter(e=>!e.colors?.length||e.colors.includes(p.color)).reduce((v,e)=>
        v+(e.type==='upCriticaldamage'?e.v*2:e.type==='upCommandall'?e.v:0),0);
    const bestCrit=other.slice().sort((a,b)=>crit(b)-crit(a)).slice(0,2);
    const pool=[...new Set([...other.slice(0,5),...bestCrit,...hands])];
    for(let a=0;a<pool.length;a++)for(let b=0;b<a;b++){
      if(!self&&!pool[a].lock&&!pool[b].lock)continue;
      const party=[p,pool[a].p,pool[b].p].sort((x,y)=>(rules.owner?.(x.id)??x.id)-(rules.owner?.(y.id)??y.id));
      const ids=party.map(x=>x.id), lead=party.indexOf(p);
      if(new Set(ids).size<3||rules.allowTrio?.(ids)===false)continue;
      const tier=Math.max(...ids.map(id=>rules.tierOf?.(id)??0));
      if(tier>(rules.maxTier??Infinity))continue;
      const usable=templates.filter(({plan})=>reading.plans[plan].extra?.every(e=>e.optional||
        (e.role==='cards'?e.all.includes(p.id):ids.some(id=>e.all.includes(id))))??true);
      const firstForShape=usable.filter(({skip},i)=>usable.findIndex(t=>t.skip===skip)===i);
      const variants=bottlenecks.map(w=>[w]);
      if(needs.length>1)variants.unshift(needs);
      for(const active of variants) {
        let best;
        for(const {plan,skip} of firstForShape)for(const m of codes){
          if(skip>=0&&!active.includes(skip))continue;
          const r=sequence(party,lead,active,active===needs?needs:bottlenecks,m,rules,reading,skip);
          if(!r)continue;
          if(extra&&active===needs&&!r.reserve.some(Boolean))continue;
          const score=r.score+Math.min(1,p.damage[heavy.index][heavy.top]/heavy.H1)+(active.includes(heavy.index)?1:0);
          if(!best||score>best.score)best={score,x:{ids,tier,plan,picks:reading.plans[plan].picks},m,
            p:{waves:reading.waves.map((_,w)=>({np:skip===w?[]:[lead]}))},fixedTurns:r.fixedTurns,active:r.active,reserve:r.reserve,severe};
        }
        if(best)candidates.push(best);
      }
    }
  }
  return candidates.sort((a,b)=>a.x.tier-b.x.tier||b.score-a.score).slice(0,severe?2:1);
}
