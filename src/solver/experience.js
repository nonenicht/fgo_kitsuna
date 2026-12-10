import {mixedPairs,PARTNER_WEIGHTS} from './mixed.js';
// 队伍提名只改变搜索次序。强制角色、助战、礼装和成本仍由正式编队器核对。
import {faceEstimate,canForce,vector,damage,plans,evaluateOrder,projected,blank} from './margins.js';
import {model,opportunity} from './temporal.js';
// 不设写死的辅助名单（SPEC 第 10 节 2026-12-08）。队友帮不帮得上忙只看技能数据和试伤：
// 增伤：队友的团队增益让出手者关底主目标的伤害多出的倍数（用 margins.js 的估算，0 表示没有；几名队友时先合起来再算）；
// 充能：全队和单体充能，满槽 100% 记 1；减冷却：全队减冷却每回合记 0.35；锁卡记 0.3。
// 后三项的权重沿用本文件挑搭档时已有的写法。只决定先试谁，不参与可行性、上界或剪枝。
export function aidValue(a,d,waves){
  return aidTeam([a],d,waves);
}
// 几名队友一起帮出手者：增益先合在一起再算伤害（宝具威力和威力增幅这类会相乘，分开算再相加会低估），
// 充能、减冷却、锁卡本来就能相加。
export function aidTeam(as,d,waves){
  const helpers=(as??[]).filter(a=>a&&d&&a!==d);
  if(!helpers.length)return 0;
  const w=(waves?.length??0)-1,hp=waves?.[w];
  if(!hp?.length)return 0;
  const j=hp.indexOf(Math.max(...hp)),m=d.matchup?.[w]?.[j],base=d.damage?.[w]?.[j]||0;
  const vs=helpers.map(a=>vector(a,m?.color));
  const all=blank();
  for(const v of vs)for(const k of Object.keys(all))all[k]+=v[k]||0;
  const gain=base>0?Math.max(0,damage(base,m,all)/base-1):0;
  return gain+helpers.reduce((s,a,k)=>s+((a.party||0)+(a.target||0))/100+.35*vs[k].cd+.3*vs[k].force,0);
}
// 队友 a 在这几名队友里的实际帮助：有他时几人合起来的帮助，减去没有他时（只有威力增幅、单独算是 0 的人，
// 遇到队里已有宝具威力时也能算出贡献）。
export function aidAdded(a,team,d,waves){
  return aidTeam(team,d,waves)-aidTeam((team??[]).filter(x=>x!==a),d,waves);
}
const token=a=>a.borrowed?'support':a.id;
// 主力先后（SPEC 第 10 节 2026-12-09，用户定的顺序）。
// 能力档：0 五星宝具 ≥3，1 五星宝具 1–2，2 四星及以下。没有宝具等级（旧数据）按宝具 5 算。
export const driverTier=a=>a?.rarity===5?((a.tdLv??5)>=3?0:1):2;
// 对最后一面血最多的敌人：0 克制 + 宝具特攻，1 克制 + 技能特攻（C 类特攻），2 只有克制，3 只有宝具特攻，
// 4 只有技能特攻，5 都没有。克制对所有卡和宝具都乘，宝具特攻只乘宝具，C 类特攻在威力括号里会被稀释。
// 先上状态再对这个状态特攻（万物特攻）由引擎试伤直接算出，状态按概率门槛上得去才算。
export function driverClass(m){
  const red=m?.relation>1000,np=m?.special>1000,skill=(m?.skillSpecial??0)>0;
  return red?(np?0:skill?1:2):np?3:skill?4:5;
}
export function bossSignal(p,waves){
  const w=(waves?.length??0)-1,hp=waves?.[w];
  if(!hp?.length||!p)return {group:'other',rank:0,boss:0,cls:5};
  const j=hp.indexOf(Math.max(...hp)),m=p.matchup?.[w]?.[j]??{};
  const red=m.relation>1000,special=m.special>1000;
  const group=red&&special?'both':red?'advantage':special?'special':'other';
  const boss=Math.max(0,p.damage?.[w]?.[j]??0)/Math.max(1,hp[j]);
  return {group,rank:(red&&special?3:red||special?2:1)+boss/(1+boss),boss,color:m.color,cls:driverClass(m)};
}
// 严格档位只约束主力首次扫描，搭档和已开始的复核不受限制。
export function matchPriority(m){
  const r=m?.relation>1000,n=m?.special>1000,c=m?.skillSpecial>0;
  return r&&n&&c?0:r&&n?1:r&&c?2:n&&c?3:r?4:n?5:c?6:7;
}
// 排序参数（第四阶段调参用）。默认值就是现在的做法；调参时通过 o.tuning 覆盖，不改变任何过不过关的判断。
//   segment：主力分段宽度（段内与段首估伤之比不低于它就算同一段，段内再按类别排）；
//   score：主力估伤用哪种（one＝配一位辅助，two＝配两位辅助的短名单参考，solo＝单人试伤）；
//   useClass：段内是否按克制、特攻类别排；reps：搭档扫描时每个方向放在最前的代表人数；laneKeep：每块每个方向留几对。
// 2026-12-09 第四阶段调参（共享配队数据集，按活动分训练 / 验证 / 测试）：laneKeep 6→12，其余保持。
//   训练集网格里最好的组合（segment .6、score two、起点 10%）在验证集上没有超过现行值，所以主力排序参数不变。
//   laneKeep 12：真实三人组在其主力生成顺序前 300 个出现的比例，训练 38%→40%、验证 31%→39%、测试 49%→52%。
//   搭档打分（pairs 的 core）：wRatio 关底伤害、wJoint 合打、wEarly 前几面、wSupply 供能（supplyCap 封顶）；
//   wForce / w5 / w4：锁卡、五星、四星的用处加分（决定谁进各方向代表）；fallback：每块补回几个落选的。
export const TUNE={segment:.9,score:'one',useClass:true,reps:8,laneKeep:12,
  wRatio:2,wJoint:1,wEarly:1,wSupply:1,supplyCap:100,wForce:.3,w5:.1,w4:.05,fallback:4,
  wLoop:0,loopCap:2};
// 搭档打分的多开收益（用户 2026-12-09：把组内规划里减冷却的做法提到挑搭档这一步）。
// 直接用 temporal.js 的 opportunity：每个技能按冷却、自身回冷、到最后一面前自然转掉的回合数，
// 看队里能作用到这个人的减冷却（技能和前几面出手者宝具附带的）够不够让它再开一次；够就按充能人数和量、减冷却量计收益。
// 分工按“主力收最后一面、前几面由那一面最能打的人出手”估。三人都没有减冷却或回冷时记 0，不用算。
const clocked=p=>(p?.effects??[]).some(e=>/^(shorten|extend)(UserEquip)?Skill$/.test(e.type))||(p?.reload??[]).length>0;
export function loopGain(t,waves){
  if(!t.some(clocked))return 0;
  const w=waves.length-1;
  const order=waves.map((_,i)=>i===w?0:t.reduce((j,x,k)=>(x.early?.[i]??0)>(t[j].early?.[i]??0)?k:j,0));
  return opportunity(model(t,null),order);
}
const scoreOf=(d,t=TUNE)=>(t.score==='two'?d.twoDamage:t.score==='solo'?d.boss:d.partnerDamage)??d.partnerDamage??d.boss??0;
// 返回四层：三个能力档里对关底有克制或特攻的主力，最后一层是三项都没有的（不论档位）。
// 用户 2026-12-09：三项都没有的人当宝具主力几乎不可能，放在整个宝具队列最后；
// 他们只可能靠单怪末面的强制五张暴击当主力，那条队列另排（driverLists 的 cards）。
export function driverLevels(drivers,t=TUNE){
  const rank=d=>d.priority??([1,2,4,5,6,7][d.cls]??7);
  const ordered=rows=>{
    rows=[...rows].sort((a,b)=>scoreOf(b,t)-scoreOf(a,t));
    const out=[];
    // 每段以第一名锚定，避免两两比较 10% 造成不传递。
    for(let i=0;i<rows.length;){
      let j=i+1;
      while(j<rows.length&&scoreOf(rows[j],t)>=t.segment*scoreOf(rows[i],t))j++;
      out.push(...rows.slice(i,j).sort((a,b)=>(t.useClass?rank(a)-rank(b):0)||scoreOf(b,t)-scoreOf(a,t)||
        (b.twoDamage||0)-(a.twoDamage||0)||b.boss-a.boss||Number(a.borrowed)-Number(b.borrowed)));
      i=j;
    }
    return out;
  };
  const tiers=[0,1,2].map(k=>drivers.filter(d=>driverTier(d)===k));
  return [...tiers.map(l=>ordered(l.filter(d=>rank(d)<7))),
    tiers.flatMap(l=>ordered(l.filter(d=>rank(d)>=7)))];
}
// 锁卡（用户 2026-12-09）。forceSelf：让其他队员不能选卡，只能锁自己；
// forceTarget：指定一名队友、让其他人不能选卡，能锁队友。按技能效果判断，不写名字。
const lockFx=p=>[...(p?.effects??[]),...(p?.variants??[])];
export const locksSelf=p=>lockFx(p).some(e=>e.type==='forceSelf');
export const locksOthers=p=>lockFx(p).some(e=>e.type==='forceTarget');
// 暴击主力的名额按试跑成绩调整（用户 2026-12-09）。下面是初值，以后调参。
// start：两边成绩不够时的比例（每 5 位里 1 位）；low/high：上下限；minTrials：两边各试几次后才调；
// priorN/priorMean：开头假设已有几次、平均几分；clear：试跑打完整场的分；pass：正式通过的分。
// high 取 0.5：离线估算（GUNMA、江户城的共享配队）显示暴击占 80% 时两个本都明显变差，50% 时 GUNMA 前 10 位变好、前 20 位变差。
// low 0.2→0.1（2026-12-09 第四阶段）：有暴击收尾的关卡里，各本最合适的固定比例多在 0–20%，只有一本高于 50%。
//   起点保持 0.2：验证集上起点 10% 让暴击收尾的覆盖从 27% 降到 7%。
export const CARD_QUOTA={start:.2,low:.1,high:.5,minTrials:3,priorN:3,priorMean:.5,clear:1,pass:1.2};
// 一次逐面试跑的成绩：打完整场记 clear；没打完按（已清面数 + 卡住那一面打掉的血量比例）÷ 总面数；
// 卡在宝具放不出来时那一面没有伤害数据，记 0。
export function trialScore(r,waves){
  const W=waves?.length||1;
  if(r?.ok&&r.status==='hint'&&r.plan?.length===W)return CARD_QUOTA.clear;
  const cleared=Math.max(0,Math.min(W,r?.clearedWaves??0)),x=r?.obstacle;
  const hp=waves?.[Math.min(W,x?.wave??cleared+1)-1];
  let part=0;
  if(x&&x.reason!=='np'&&Array.isArray(x.remainingHp)&&hp?.length){
    const total=hp.reduce((a,b)=>a+b,0),left=x.remainingHp.reduce((a,h)=>a+Math.max(0,h||0),0);
    part=Math.max(0,Math.min(1,1-left/Math.max(1,total)));
  }
  return Math.min(1,(cleared+part)/W);
}
// 暴击名额：两边平均分（带先验）的比例，限制在上下限之间。
export function cardShare(stats){
  const q=CARD_QUOTA,c=stats?.card??{sum:0,n:0},n=stats?.np??{sum:0,n:0};
  if(c.n<q.minTrials||n.n<q.minTrials)return q.start;
  const avg=s=>(s.sum+q.priorN*q.priorMean)/(s.n+q.priorN),a=avg(c),b=avg(n);
  return Math.min(q.high,Math.max(q.low,a/Math.max(1e-9,a+b)));
}
// 只读最终见证。分支同时含两种收尾时平分奖励。没有证据就不猜。
export function finishLanes(pass){
  const program=Object.entries(pass.strategy?.program??{}).filter(([,v])=>v?.cards?.length);
  const last=Math.max(0,...program.map(([k])=>parseInt(k,10)));
  const lane=cards=>cards.some(c=>c.np!=null)?'np':'card';
  if(last)return [...new Set(program.filter(([k])=>parseInt(k,10)===last).map(([,v])=>lane(v.cards)))];
  const end=pass.trace?.at(-1),cards=end?.action?.cards??end?.cards;
  if(cards?.length)return [lane(cards)];
  // 简明模式的 plan 可能只是最初的建议，缺少正式出牌记录时不归类。
  if(pass.strategy?.program)return [];
  const nps=pass.plan?.at(-1)?.nps;
  return Array.isArray(nps)?[nps.length?'np':'card']:[];
}

export function searchFeedback(saved={}){
  const lanes=saved.lanes?structuredClone(saved.lanes):{np:{sum:0,n:0},card:{sum:0,n:0}};
  const rewarded=new Set(saved.rewarded),driverYield=new Map(saved.drivers),cardTurns=new Map(saved.turns);
  const rotation={credit:saved.credit??0};
  return {lanes,driverYield,cardTurns,rotation,
    trial(which,value){lanes[which].sum+=value;lanes[which].n++},
    win(key,pass){
      if(rewarded.has(key))return false;
      const kinds=finishLanes(pass);
      if(!kinds.length)return false;
      rewarded.add(key);
      for(const k of kinds)lanes[k].sum+=(CARD_QUOTA.pass-CARD_QUOTA.clear)/kinds.length;
      return true;
    },
    snapshot(){return {lanes:structuredClone(lanes),drivers:[...driverYield],turns:[...cardTurns],credit:rotation.credit,rewarded:[...rewarded]}}
  };
}

// 宝具主力和暴击主力交错取。share() 是暴击主力应占的比例：每取一位累加 share()，攒满 1 就取一位暴击主力。
// 比例只对之后生效，不补以前的差（比例突然变大时不会连着给一串暴击主力）。
export function driverQueue(drivers,cards=[],share=()=>CARD_QUOTA.start,t=TUNE,rotation={credit:0}){
  const np=driverLevels(drivers,t).flat(),face=Array.isArray(cards)?cards.slice():[];
  let credit=rotation.credit??0;
  return {get size(){return np.length+face.length},next(){
    credit+=share();
    const useCard=face.length>0&&(!np.length||credit>=1-1e-9);
    if(useCard&&np.length)credit-=1;
    rotation.credit=credit%1;
    return (useCard?face:np).shift()??null;
  }};
}
// 多怪按各目标有效伤害计分。单怪保留击杀余量。双辅助只检查短名单，供同分参考。
export function driverLists(all,waves,options={}){
  const w=waves.length-1,hp=waves[w],j=hp.indexOf(Math.max(...hp)),np=[],cards=[];
  for(const d of all){
    const helpers=all.filter(a=>a!==d&&(!a.borrowed||!d.borrowed)&&
      (!options.fixed?.length||options.fixed.filter(id=>![a,d].some(p=>!p.borrowed&&p.id===id)).length<=1));
    const value=(a,b)=>hp.reduce((sum,h,k)=>{
      const m=d.matchup?.[w]?.[k],x=damage(d.damage?.[w]?.[k],m,vector(a,m?.color),vector(b,m?.color));
      return sum+(hp.length===1?x:Math.min(h,x));
    },0);
    if(d.boss>0||d.damage?.[w]?.some(x=>x>0)||d.rarity===5&&['both','advantage'].includes(d.group)){
      const best=helpers.map(a=>({a,v:value(a)})).sort((a,b)=>b.v-a.v).slice(0,8);
      d.priority=matchPriority(d.matchup?.[w]?.[j]);
      d.partnerDamage=Math.max(value(),best[0]?.v||0);
      d.twoDamage=d.partnerDamage;
      for(const [i,x] of best.entries())for(const y of best.slice(0,i))
        if(legal(options,[d,x.a,y.a]))d.twoDamage=Math.max(d.twoDamage,value(x.a,y.a));
      np.push(d);
    }
    // 暴击主力：自己能锁自己的卡，或者有能锁队友卡的人帮他锁（按技能效果，不写名字）。
    if(hp.length===1&&(locksSelf(d)||helpers.some(locksOthers))){
      let best=locksSelf(d)?faceEstimate([d],w,0):0;
      for(const a of helpers)if(locksOthers(a))best=Math.max(best,faceEstimate([d,a],w,0));
      cards.push({source:d,id:d.id,faceScore:best});
    }
  }
  cards.sort((a,b)=>Number(b.source.rarity===5)-Number(a.source.rarity===5)||b.faceScore-a.faceScore);
  return {np,cards};
}
export function roster(o){
  return [[o.own,false],[o.allowFront===false?[]:o.support,true]].flatMap(([map,borrowed])=>
    [...(map??[])].filter(([id,p])=>p&&(borrowed||!o.back?.includes(id))).map(([id,p])=>({
      ...p,id,borrowed,...bossSignal(p,o.waves),early:o.waves.slice(0,-1).map((hp,w)=>
        Math.min(1,...hp.map((h,j)=>(p.damage?.[w]?.[j]||0)/Math.max(1,h))))
    })));
}
export function legal(o,t){
  const b=t.filter(a=>a.borrowed).length;
  return b<=1&&(b||o.allowBack!==false)&&(!o.grand||b||t.some(a=>a.id===o.grand))&&
    (o.fixed??[]).every(id=>t.some(a=>!a.borrowed&&a.id===id));
}
export function seed(t,q,why){
  const d=t[q.order.at(-1)];
  return {P:t.filter(a=>!a.borrowed).map(a=>a.id).sort((a,b)=>a-b),
    sup:t.find(a=>a.borrowed)?.id??null,supFront:t.some(a=>a.borrowed),
    actors:q.order.map(i=>token(t[i])),driver:d.id,group:d.group,quality:q.score,why};
}
const key=x=>JSON.stringify([x.P,x.sup,x.actors,x.cardWaves]);
function keep(l,x,v,n=6){
  if(!Number.isFinite(v)||l.length>=n&&v<=l.at(-1).v)return;
  let i=l.length;while(i&&l[i-1].v<v)i--;
  l.splice(i,0,{x,v});if(l.length>n)l.pop();
}
// 搭档扫描顺序。爆发、清杂、供能、锁卡、减冷却、回收各取前 8 位代表放在最前，不论星级。
// 其余搭档先五星、再四星、再其他（SPEC 第 10 节 2026-12-09），同星级按用处排。扫描按三角顺序，
// 所以“代表和五星两两”全部扫完才轮到第一位四星。
export function partnerOrder(rest,reps=TUNE.reps){
  const first=new Set();
  for(const f of [x=>x.utility,x=>x.early,x=>x.supply,x=>x.v.force,x=>x.v.cd,x=>x.v.refund]){
    for(const x of [...rest].sort((a,b)=>f(b)-f(a)).slice(0,reps))first.add(x);
  }
  const star=x=>x.a.rarity===5?0:x.a.rarity===4?1:2;
  return [...first,...rest.filter(x=>!first.has(x)).sort((x,y)=>star(x)-star(y)||y.utility-x.utility)];
}
// 分块扫描每个主手的合法搭档对。不同资源方向分别保留代表，不用同色奖励。
// 实际分页在首批预取后独立轮转。单主手离线诊断用固定间隔合并两个方向。
function insertMixed(batch,o,all,d,start){
  const rest=all.filter(a=>a!==d&&(!a.borrowed||!d.borrowed));
  const extra=mixedPairs(o,d,rest,legal);
  for(const [i,{team,q}] of extra.entries()){
    const row={...seed(team,q,'逐面补刀与技能再开'),partnerHint:true,relay:true,preferredCode:q.mc,fit:q.value,
      driverTier:driverTier(d),steps:q.steps,seats:team.map(token),lift:q.lift,finish:q.rows.map(r=>r.finish),recasts:q.recasts};
    batch.splice(Math.min(batch.length,start+(i<2?6*i:15+4*(i-2))),0,row);
  }
}
function* pairs(o,all,d,face=false){
  const original=legacyPairs(o,all,d,face);
  const first=original.next();
  if(first.done)return;
  const batch=first.value;
  if(!face&&o.waves.length>1&&all.some(p=>p.timing?.length)){
    if(o.lazyMixed)batch.expand=out=>insertMixed(out,o,all,d,0);
    else insertMixed(batch,o,all,d,3);
  }
  yield batch;
  yield* original;
}
function* legacyPairs(o,all,d,face=false){
  const tune={...TUNE,...o.tuning};
  const w=o.waves.length-1,hp=o.waves[w],j=hp.indexOf(Math.max(...hp)),m=d.matchup?.[w]?.[j];
  const base=d.damage?.[w]?.[j]||0,c=m?.color;
  const T=tune;
  const rest=all.filter(a=>a!==d&&(!d.borrowed||!a.borrowed)).map(a=>{
    const v=vector(a,c),solo=(face?faceEstimate([d,a],w,0):damage(base,m,v))/hp[j];
    return {a,v,solo,supply:(a.party||0)+(a.target||0),early:Math.max(0,...a.early),
      utility:solo+T.wForce*v.force+T.w5*(a.rarity===5)+T.w4*(a.rarity===4)};
  });
  const arr=partnerOrder(rest,tune.reps);
  const lanes=Array.from({length:18},()=>[]),seen=new Set(),ties=new Map();
  // 每个扫描块只记一次。三角序号对应第 k 个队友和第 i 个队友。
  const signed=a=>a.borrowed?-a.id:a.id;
  // 只保存三角索引。每块首批仍保留各方向代表，其余按综合得分分批回取。
  const reserves=[];let block=[];
  function fallback(limit){
    const rows=[];
    while(reserves.length&&rows.length<limit){
      const q=reserves[0],n=q.ids[q.pos++];
      if(q.pos===q.ids.length)reserves.shift();
      const k=Math.floor((1+Math.sqrt(1+8*n))/2),i=n-k*(k-1)/2;
      const t=[d,arr[i].a,arr[k].a];
      rows.push(make(t,plans(t,o.waves,0,face?[w+1]:[])[0],'搭档候补'));
    }
    return rows;
  }
  function make(t,q,why){
    const row=seed(t,q,why);
    if(face)Object.assign(row,{cardWaves:[w+1],why:'末面强制出卡 · '+why,
      quality:q.score+Math.min(2,faceEstimate(t,w,0)/Math.max(1,hp[0]))});
    row.driverTier=face?Number(d.rarity!==5):driverTier(d);
    row.driverInfo={档:row.driverTier+1,方向:face?'强制五张':'宝具',类别:d.priority,普通卡参考:face?faceEstimate(t,w,0):undefined,
      单人关底比:d.boss,一搭档:d.partnerDamage,双搭档参考:d.twoDamage};
    return row;
  }
  // 暴击主力不能锁自己时，三人里必须有一位能锁队友卡的人（用户 2026-12-09）。
  // 直接把这类人放进一个位置，只枚举剩下的一个位置（几百个），不再从全部搭档对里过滤。
  // 只能锁自己的人帮不了别的主力，不放进这个位置。
  if(face&&!locksSelf(d)){
    const rows=[],done=new Set();
    for(const L of rest.filter(x=>locksOthers(x.a)))for(const x of rest){
      if(x===L)continue;
      const t=[d,L.a,x.a],id=[L.a,x.a].map(a=>a.id+'/'+a.borrowed).sort().join(',');
      if(done.has(id)||!legal(o,t))continue;
      done.add(id);
      const ratio=faceEstimate(t,w,0)/Math.max(1,hp[0]);
      let early=0;for(let h=0;h<w;h++)early+=Math.max(L.a.early[h],x.a.early[h],d.early[h]);
      rows.push({t,score:T.wRatio*Math.min(1,ratio)+T.wEarly*early/Math.max(1,w)+T.wSupply*Math.min(1,(L.supply+x.supply)/T.supplyCap)+
        (T.wLoop?T.wLoop*Math.min(T.loopCap,loopGain(t,o.waves)):0)});
    }
    rows.sort((a,b)=>b.score-a.score);
    for(let i=0;i<rows.length;){
      const n=i?64:24;
      yield rows.slice(i,i+n).map(r=>make(r.t,plans(r.t,o.waves,0,[w+1])[0],'锁队友卡'));
      i+=n;
    }
    return;
  }
  let start=0,bits='';
  function flush(){
    const chosen=new Map();
    for(let k=0;k<tune.laneKeep;k++)for(const lane of lanes){
      const pair=lane[k]?.x;if(pair&&!chosen.has(pair))chosen.set(pair,true);
    }
    // 多个方向都同分时，原先只取扫描开头。补入同分末尾的不同搭档，保留原候选。
    for(const {pairs} of ties.values())for(const pair of pairs)chosen.set(pair,true);
    if(o.tracePairs&&count>start){
      o.tracePairs({driver:signed(d),face,reserve:block.length-chosen.size,order:arr.slice(0,Math.ceil((1+Math.sqrt(1+8*count))/2)).map(x=>signed(x.a)),
        start,bits,kept:[...chosen.keys()].map(([a,b])=>[signed(a),signed(b)])});
      start=count;bits='';
    }
    const ids=Uint32Array.from(block.filter(x=>!chosen.has(x.pair)).sort((a,b)=>b.core-a.core),x=>x.id);
    block=[];
    if(ids.length)reserves.push({ids,pos:0});
    for(const lane of lanes)lane.length=0;
    ties.clear();
    const list=[];
    for(const [a,b] of chosen.keys()){
      const t=[d,a,b],id=t.map(x=>x.id+'/'+x.borrowed).join(',');
      if(seen.has(id))continue;seen.add(id);
      const q=plans(t,o.waves,0,face?[w+1]:[]);
      list.push(make(t,q[0],'末面与逐面资源'));
      const repeat=q.find(x=>x.order.slice(0,-1).includes(0)&&new Set(x.order).size>1);
      // 备选分工和主选同档（粗筛只在同档内挑，没档位的会被一直推后）。
      if(!face&&repeat&&repeat!==q[0])list.push(make(t,repeat,'主手再次出宝具'));
      // 双重命中者也可负责前面，由副手收尾。
      if(!face&&d.group==='both'&&w)for(const i of [1,2])if(t[i].boss>0){
        const alt=plans(t,o.waves,i).find(x=>x.order.includes(0));
        // 保留提名该队的双重命中者，实际每面出手者由 actors 记录。
        if(alt)list.push({...make(t,alt,'交换分工'),driver:d.id,group:d.group});
      }
    }
    list.sort((a,b)=>Number(a.why==='交换分工')-Number(b.why==='交换分工')||b.quality-a.quality);
    return list;
  }
  let count=0;
  for(let k=1;k<arr.length;k++)for(let i=0;i<k;i++){
    const x=arr[i],y=arr[k],a=x.a,b=y.a;
    const valid=legal(o,[d,a,b])&&(!face||canForce([d,a,b],0));
    if(o.tracePairs)bits+=valid?'1':'0';
    if(valid){
      const ratio=(face?faceEstimate([d,a,b],w,0):damage(base,m,x.v,y.v))/Math.max(1,hp[j]);
      let early=0;for(let h=0;h<w;h++)early+=Math.max(a.early[h],b.early[h],d.early[h]);
      const supply=x.supply+y.supply,force=x.v.force+y.v.force+vector(d,c,true).force;
      // 把第二、第三发宝具只计到每个敌人的剩余血量为止。充能仍须逐面验证。
      const team=[d,a,b];
      let joint=0;
      if(!face)for(let e=0;e<hp.length;e++){
        let left=hp[e];
        for(let i=0;i<3&&left>0;i++)left=Math.max(0,left-projected(team,w,i,e));
        joint+=(1-left/Math.max(1,hp[e]))/hp.length;
      }
      const core=T.wRatio*Math.min(1,ratio)+T.wJoint*joint+T.wEarly*early/Math.max(1,w)+T.wSupply*Math.min(1,supply/T.supplyCap)+
        (T.wLoop?T.wLoop*Math.min(T.loopCap,loopGain(team,o.waves)):0);
      const pair=[a,b],offset=a.borrowed||b.borrowed||d.borrowed?9:0;
      block.push({id:count,pair,core});
      let tail=ties.get(offset);
      if(!tail||core>tail.score){tail={score:core,pairs:[]};ties.set(offset,tail);}
      if(core===tail.score){tail.pairs.push(pair);if(tail.pairs.length>6)tail.pairs.shift();}
      const scores=[ratio,core,early+Math.min(1,ratio),supply+core,x.v.refund+y.v.refund+core,
        x.v.cd+y.v.cd+core,force*10+core,x.v.star+y.v.star+core,
        Math.min(2,ratio)+early+Number(a.rarity===5)+Number(b.rarity===5)+.4*(Number(a.rarity===4)+Number(b.rarity===4))];
      for(let h=0;h<scores.length;h++)keep(lanes[offset+h],pair,scores[h],tune.laneKeep);
    }
    if(++count===256||count%8192===0){
      const front=flush(),more=fallback(T.fallback);
      front.splice(Math.min(2,front.length),0,...more);
      yield front;
    }
  }
  yield flush();
  while(reserves.length)yield fallback(12);
}
// 单独轮换有再次释放机会的搭档。按关卡和实际技能动态生成，不依赖姓名。
export function* cycleSeeds(o){
  const all=roster(o),seen=new Set(),w=o.waves.length-1;
  const cd=a=>(a.effects??[]).reduce((n,e)=>n+(e.type==='shortenSkill'?e.v:0),0);
  const charge=a=>(a.party||0)+(a.target||0),early=a=>Math.max(0,...a.early);
  const sources=all.filter(a=>cd(a)>0).sort((a,b)=>cd(b)-cd(a)||early(b)-early(a));
  const drivers=driverLevels(all.filter(a=>a.boss>0)).flat();
  const top=f=>[...all].sort((a,b)=>f(b)-f(a)).slice(0,8);
  const pool=[...new Set([...top(early),...top(charge),...sources.slice(0,8),...top(a=>a.buff||0)])];
  // 按不同主手轮转。御主单独减冷却时，普通队也能从时序规划受益。
  for(let round=0;round<Math.min(16,sources.length*2);round++)for(const d of drivers){
    const a=sources[round% sources.length];if(a===d)continue;
    let best;
    for(const b of pool){
      const t=[d,a,b];if(b===a||b===d||!legal(o,t))continue;
      const tag=t.map(x=>x.id+'/'+x.borrowed).sort().join(',');
      if(seen.has(tag))continue;
      const order=o.waves.map((_,i)=>i===w?0:t.reduce((j,x,k)=>x.early[i]>t[j].early[i]?k:j,0));
      const q=evaluateOrder(t,o.waves,order),value=q.score+charge(b)/100+cd(b)*.35;
      if(!best||value>best.value)best={value,tag,row:seed(t,q,'跨回合冷却协同')};
    }
    if(best){seen.add(best.tag);yield best.row;}
    else yield null;
  }
}
export function* experiencePages(o={}){
  if(!o.waves?.length||o.waves.some(w=>!w.length))return;
  const all=roster(o),seen=new Set(),size=Math.max(1,o.pageSize??96);
  const {np,cards}=driverLists(all,o.waves,o);
  // 暴击主力的比例由调用方按试跑成绩给出（search.js 的 cardShare），没有就用起点。
  const todo=driverQueue(np,cards,o.cardShare,{...TUNE,...o.tuning},o.rotation);
  // 新主力至少占一半扫描机会。已开主力按收益与轮转交替。
  let deep=0;
  const yieldOf=d=>o.driverYield?.(d.id)??0;
  // 每次最多推进少量扫描，空批次让调用方有机会处理停止、证明和验证。
  const weights={...PARTNER_WEIGHTS,...o.partnerWeights};
  const active=[],ready=[],pending=[],extras=[],served=new Map();
  let debt=0,delivered=0,mixedTurn=0,extraTurn=0;
  // 独立轮转，不把同一主手的第二组埋回数百个普通候选之后。
  function nextExtra(){
    if(pending.length){
      const rows=[];
      pending.shift()(rows);
      extras.push(...rows);
    }
    if(!extras.length)return null;
    const score=x=>x.fit-weights.spread*(served.get(x.driver)||0);
    const at=++extraTurn%5===0?0:extras.reduce((i,x,j)=>score(x)>score(extras[i])?j:i,0);
    const [x]=extras.splice(at,1);
    served.set(x.driver,(served.get(x.driver)||0)+1);
    return x;
  }
  while(todo.size||active.length||ready.length||pending.length||extras.length){
    const out=[];
    for(let step=0;step<4;step++){
      const best=active.reduce((v,x)=>Math.max(v,yieldOf(x.d)),0);
      let fresh=todo.size>0&&!active.length;
      if(!fresh&&todo.size>0){debt+=best>=.5?1/2:1/3;if(debt>=1)debt-=1;else fresh=true;}
      let g=null;
      if(ready.length>=192){fresh=false;}
      else if(fresh){const pick=todo.next(),d=pick.source??pick;g={d,it:pairs(o,all,d,!!pick.source)};}
      else if(active.length){
        let at=0;if(++deep%2)for(let i=1;i<active.length;i++)if(yieldOf(active[i].d)>yieldOf(active[at].d))at=i;
        g=active.splice(at,1)[0];
      }
      if(g){
        const r=g.it.next();
        if(!r.done){
          active.push(g);
          if(r.value.expand){pending.push(r.value.expand);delete r.value.expand}
          if(r.value.length)ready.unshift(r.value);
        }
      }
      for(let k=0;k<(fresh?1:4)&&out.length<size;k++){
        // 首批预取完全沿用原次序。之后每四个机会给补选一次，队列空时不空转。
        let x=null;
        const warm=o.warming?.()&&(todo.size||active.length||ready.length);
        if(!warm&&(pending.length||extras.length)&&(!ready.length||++mixedTurn%weights.interval===0))x=nextExtra();
        if(!x){
          if(!ready.length)break;
          const q=!fresh&&++delivered%3===0?ready.pop():ready.shift();
          x=q.shift();
          if(q.length)ready.push(q);
        }
        // 新建议不能吞掉旧分工，具体重复配置仍由派发层去重。
        const id=key(x)+(x.partnerHint?'@'+(x.preferredCode??'auto'):'');
        if(!seen.has(id)){
          seen.add(id);
          while(seen.size>32768)seen.delete(seen.values().next().value);
          out.push(x);
        }

      }
      if(out.length>=size||out.length>=4)break;
    }
    yield out;
  }
}
// 已清面或接近清面的分工保留出手位置，每次换一个队友，也允许替换出手者。
// 仅传递分工，每个新队重新核算羁绊并独立验证。
export function neighboursFor(o,ids,supIndex,actors,feedback){
  if(!o?.waves?.length||!actors?.length)return [];
  const all=roster(o),base=ids.map((id,i)=>all.find(a=>a.id===id&&a.borrowed===(supIndex===i)));
  if(base.some(x=>!x))return [];
  const lanes=[],repairs=[];
  const observed=feedback?.byWave??(feedback?[feedback]:[]);
  // 换人只计相对原队的增量，按实际未补足的部分封顶。允许换掉出手者。
  const close=(gap,delta)=>gap>0?Math.max(-1,Math.min(1,delta/gap))+Number(delta>=gap):0;
  function repair(t,slot){
    let value=0;
    for(const x of observed){
      const w=x.wave-1,i=actors[w];
      if(i==null||x.actor!=null&&x.actor!==i)continue;
      const supply=a=>slot===i?(a.initial||0)+(a.self||0):(a.party||0)+(a.target||0);
      if(x.reason==='np')value+=close((x.gap??10000)/100,supply(t[slot])-supply(base[slot]));
      for(const [j,h] of (x.remainingHp??[]).entries())if(h>0&&o.waves[w]?.[j]){
        value+=close(h,projected(t,w,i,j,undefined,actors)-projected(base,w,i,j,undefined,actors));
      }
      const resources=a=>vector(a,t[i].matchup?.[w]?.[0]?.color,i===slot);
      const a=resources(t[slot]),b=resources(base[slot]);
      if(x.remainingHp?.some(h=>h>0))value+=close((x.critAll??42)-(x.stars??0),a.star-b.star);
      if(a.cd>b.cd&&x.cooldowns?.some(row=>row.some(n=>n>0&&n<=a.cd-b.cd)))value+=1;
    }
    return value;
  }
  for(let i=0;i<3;i++){
    const gains=[],supply=[],cards=[],burst=[],allies=[];
    for(const a of all){
      if(base.includes(a))continue;
      const t=base.slice();t[i]=a;if(!legal(o,t))continue;
      const w=o.waves.length-1,d=t[actors[w]],hp=o.waves[w],j=hp.indexOf(Math.max(...hp));
      if(!d)continue;
      const m=d.matchup?.[w]?.[j],v=vector(a,m?.color),others=t.filter(x=>x!==d);
      const ratio=damage(d.damage?.[w]?.[j],m,...others.map(x=>vector(x,m?.color)))/hp[j];
      const q=evaluateOrder(t,o.waves,actors);
      if(!q)continue;
      const x=seed(t,q,'沿用分工换队友');
      if(observed.length){const gain=repair(t,i);if(gain>0)keep(repairs,x,2*gain+q.score)}
      keep(gains,x,q.score);keep(burst,x,ratio);keep(supply,x,(a.party||0)+(a.target||0)+q.score);
      if(v.force||vector(a,m?.color,true).force)keep(cards,x,q.score);
      // 实际帮得上出手者的队友单独一路（原来是写死的辅助名单）。新队友和留下的队友合起来算（SPEC 第 10 节 2026-12-08）
      const help=aidAdded(a,others,d,o.waves);
      if(help>0)keep(allies,x,help+q.score);
    }
    lanes.push(burst,allies,gains,supply,cards);
  }
  if(repairs.length)lanes.unshift(repairs);
  return Array.from({length:6},(_,k)=>lanes.map(l=>l[k]?.x).filter(Boolean)).flat();
}

export function experienceSeeds(options){
  const limit=options.limit??96,out=[];
  if(limit<=0)return out;
  for(const page of experiencePages({...options,pageSize:limit})){
    out.push(...page);if(out.length>=limit)break;
  }
  return out.slice(0,limit);
}

// Smoothed proxy for witnessed success per worker millisecond. A miss is
// scheduling feedback only. After a pass, favor larger remaining bond gains.
export function priority(job,history,lower,reference){
  const h=history.get(job.group)??{tries:0,wins:0,ms:0};
  const prior=1/(1+Math.exp(-Math.max(-5,Math.min(5,job.quality-3))));
  const probability=(3*prior+h.wins)/(3+h.tries);
  const cost=(3000+h.ms)/(3+h.tries);
  const gain=Number.isFinite(lower)?Math.max(0,job.f.score-lower)/Math.max(1,reference):1;
  const weight=job.group==='both'?3:job.group==='other'?1:1.5;
  return weight*probability*(.02+gain)/(cost*(1+job.penalty));
}

// 仅供离线评估（tools/learning）：某位主力的搭档扫描按生成顺序列出的三人组，最多 limit 组。
export function driverSeeds(o,id,face=false,limit=2000){
  const all=roster(o),d=all.find(a=>a.id===id&&!a.borrowed);
  if(!d)return [];
  driverLists(all,o.waves,o);
  const out=[];
  for(const batch of pairs(o,all,d,face)){out.push(...batch);if(out.length>=limit)break;}
  return out.slice(0,limit);
}
