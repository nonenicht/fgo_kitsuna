import {changedNpPlans} from './npChanges.js';
// 实验引擎的满配试伤只提供打法。只有合法编成按相同最弱牌口径通过才能建立下界。
// 每次运行独享缓存。未知上界为 Infinity，未证实的下界为 -Infinity。
import {appearances} from './appearances.js';
import {searchSettings} from './search.js';
import {buildInput} from '../core/input.js';
import {optimize} from '../core/optimizer.js';
import {evaluateLayout} from '../core/bond.js';
import {prepareSupport,lockedSupportMlb} from './supportLayouts.js';
import {ceUseLevel,lockedCeBuild} from './ceStats.js';

import {bondObjective} from './bondObjective.js';

// 这是用户约定的最弱手牌模型，不宣称枚举了真实牌库。单条幸运发牌重放不满足此条件。
// 可借助战里不在“参与的从者”里的那几位（大多是账号里没有的），组队时用单独的编号：真实编号 + SUPPORT_BASE。
// 这位必须借来放前排，具体格子按锁位排列，另外两位是自己的（SPEC 第 10 节 2026-12-10）。
export const SUPPORT_BASE=1e9;
export const isSupportEntity=id=>id>=SUPPORT_BASE;
export const realOf=id=>id!=null&&id>=SUPPORT_BASE?id-SUPPORT_BASE:id;

// 单独编号只约束谁必须是助战。锁的是实际格子，技能和卡牌由 fixedPlan 按 order 映射。
export function frontArrangements(ids,slots,scope,supports){
  const entity=ids.find(isSupportEntity);
  if(entity!=null&&(scope==='back'||ids.filter(isSupportEntity).length!==1))return [];
  const orders=slots.slice(0,3).some(Boolean)?
    ids.flatMap(a=>ids.filter(b=>b!==a).map(b=>[a,b,ids.find(c=>c!==a&&c!==b)])):[ids];
  const out=[];
  for(const order of orders)for(const pos of [-1,0,1,2]){
    if(entity!=null&&(pos<0||order[pos]!==entity))continue;
    if(pos<0?scope==='front':scope==='back')continue;
    // 助战顶替前排某一位：没给这位的实际助战配置就凑不出来，不算进上限也不去试
    if(pos>=0&&!supports[order[pos]])continue;
    const cells=slots.slice();let allowed=true;
    for(let i=0;i<3;i++){
      const c=cells[i],sup=i===pos;
      if(c&&(sup?c.kind!=='support'||(c.id!=null&&c.id!==realOf(order[i])):!['own','ownAny'].includes(c.kind)||c.kind==='own'&&c.id!==realOf(order[i]))){allowed=false;break}
      cells[i]={...c,kind:sup?'support':'own',...(!sup&&{id:order[i]}),ces:c?.ces??['auto',null]};
    }
    if(!allowed)continue;
    if(pos<0&&!cells.some(c=>c?.kind==='support')){
      const i=cells.findIndex((c,j)=>j>=3&&!c);
      if(i<0)continue;
      cells[i]={kind:'support',ces:['auto',null]};
    }
    if(cells.filter(c=>c?.kind==='support').length!==1)continue;
    out.push({cells,order,borrow:order[pos]??null});
  }
  return out;
}

export function isCandidate(r){
  return r?.candidate===true && r.ok===true && !r.forced && r.turns?.length>0 && r.waves?.length===r.turns.length;
}
export function verified(r){
  return r?.proof==="cards-v2" && r.ok===true && !r.forced && ['np','any','pick'].includes(r.level) &&
    r.turns?.length>0 && r.waves?.length===r.turns.length &&
    r.waves.every(w=>['np','any','pick'].includes(w.level));
}
// 与引擎 svtFromJson 的默认值一致。只忽略不参与战斗的礼装副本元数据。
function battleId(team){
  return JSON.stringify(team.map(s=>({...s,battleForm:s.battleForm??s.limitCount??4,
    ce:s.ce?{id:s.ce.id,lv:s.ce.lv??100,limitBreak:s.ce.limitBreak??true}:null})),
    (_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
      Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
}
// 固定技能与宝具位置。每次重新验证普通卡。
export function fixedPlan(route,ids,order,critAll){
  const pos=i=>order.indexOf(ids[i]);
  const {turns,waves}=route;
  return {critAll,waves:turns.map(t=>({np:t.attack.cards.filter(c=>c.np).map(c=>pos(c.svt))})),
    fixedTurns:turns.map((t,w)=>({...(route.anyOnly&&{anyOnly:true}),target:t.attack.target,skillTarget:t.skillTarget??t.attack.target,level:waves[w].level,
      pattern:waves[w].pattern?.map(i=>i<0?-1-pos(-1-i):0),
      skills:t.skills.map(m=>({...m,...(m.svt!=null&&{svt:pos(m.svt)}),target:pos(m.target)})),
      cards:t.attack.cards.map(c=>c.np?{svt:pos(c.svt),np:true}:
        {svt:pos(c.svt),card:c.card,...(c.critical&&{critical:true})})}))};
}
// 每面的技能安排（打法栏和引擎 certifyHands 的 hintPlan 格式）：[{ wave（从 1 起）, skills, nps, enemyTarget, level, chain }]。
// 站位按 order（这份编成的前排顺序）；技能取路线里只留必要目标的写法（proofSkills）。结果交给原来的结果区时用（SPEC 第 10 节 2026-12-10）。
// level：这一面的级别（np 宝具清场 / any 任意指令卡都能补 / pick 要挑卡）；chain：出卡顺序，宝具 { np: 站位 }，
// 普通卡 { svt: 站位, card: 第几张, type: 1 蓝 2 红 3 绿, critical }。引擎读 hintPlan 时不看 level 和 chain。
export function hintPlanOf(route,ids,order){
  const pos=i=>order.indexOf(ids[i]);
  return route.turns.map((t,w)=>{
    const shown=route.waves?.[w]?.cards??[];
    return {wave:w+1,...(t.skillTarget!=null&&t.skillTarget!==t.attack.target?{skillTarget:t.skillTarget}:{}),
      skills:(t.proofSkills??t.skills).map(m=>({...m,...(m.svt!=null&&{svt:pos(m.svt)}),...(m.target!=null&&{target:pos(m.target)})})),
      nps:t.attack.cards.filter(c=>c.np).map(c=>pos(c.svt)),
      ...(t.attack.target!=null&&{enemyTarget:t.attack.target}),
      level:route.waves?.[w]?.level??route.level,
      ...(typeof route.waves?.[w]?.crit==='boolean'&&{critAll:route.waves[w].crit}),
      ...(route.waves?.[w]?.choices&&{choices:route.waves[w].choices.map(row=>row.map(x=>{const [i,c]=x.split('/');return {svt:pos(+i),color:+c}}))}),
      chain:t.attack.cards.map(c=>c.np?{np:pos(c.svt)}:{svt:pos(c.svt),card:c.card,
        type:shown.find(x=>x.svt===c.svt&&x.card===c.card)?.type??null,...(c.critical&&{critical:true})})};
  });
}
/**
 * 参考打法的羁绊（SPEC 第 10 节 2026-12-11）：前排就是这三人时，羁绊计算能排出的最高分。和 bondRace 里的算法是同一份。
 * variants：referenceFront.js 的 referenceCells 排好的几种六格（前排三格已填，参考里选的礼装按锁定、带突破和等级，
 * 编队里其他锁定照旧）；每种都重新做一次礼装库存（锁定的礼装占用账号里的同名礼装）。
 * ids：三人在组队里的编号（单独编号的助战是 SUPPORT_BASE + 真实编号）；borrow：借的那位的编号，助战在后排为 null。
 * 返回 { score, bond, layout, support, ... } 或 null（凑不出合法的编成）。
 */
export function referenceBond({data,account,quest,settings={},scope='global',supports={},variants=[],ids,borrow=null}){
  let best=null;
  for(const cells of variants){
    const race=bondRace({data,account,quest,options:{},settings:{...settings,cells},scope,supports,build:()=>null});
    const r=race.bestFront(ids,borrow);
    if(r&&(!best||r.score>best.score))best=r;
  }
  return best;
}
// 只算一个三人组的羁绊上限（给后台线程用）。和 bondRace 里的算法是同一份。
export function bondUpper({data,account,quest,settings={},scope='global',supports={}}){
  const race=bondRace({data,account,quest,options:{},settings,scope,supports,build:()=>null});
  return {upper:race.upperNow,screen:race.screenUpper};
}
// upperAsync(ids) 给了的话，剪枝用的上限交给它在后台算，没算出来之前不剪（见 ensure / beaten）。
// 榜单（用户 2026-12-10）：剪枝只跟第 1 名比（targetRank，默认 1）；已经算完、确认打得过的结果都按羁绊排，
// 前 boardSize 名是羁绊榜，其余（被挤出的、本来就排不进的）进备选榜；找到打法但实际编成都没过的也进备选。
// 备选榜每条带 kind（用户 2026-12-11，页面按它决定给不给“手动核验”）：
//   below 打得过、羁绊排不进榜；layoutsFailed 基准队伍找到打法、实际编成没过；unsupported 这类编成不核对实际编成。
export function rankBoard(passed,failed,boardSize){
  const all=[...passed].sort((a,b)=>b.score-a.score);
  const board=all.slice(0,boardSize);
  const backup=[
    ...all.slice(boardSize).map((x,i)=>({...x,kind:'below',rank:boardSize+i+1,reason:`羁绊排第 ${boardSize+i+1} 名，榜只列前 ${boardSize} 名`})),
    ...[...failed].sort((a,b)=>(b.score??-Infinity)-(a.score??-Infinity)),
  ];
  return {board:board.map((x,i)=>({...x,rank:i+1})),backup};
}
// 手动核验第一步照搬原打法时的试算上限。原来按引擎默认（1500 次），用完记为没核完；
// 同一份再按 1500 次打一遍结论不会变，所以放宽到 4 倍。
export const RECHECK_SIMS=6000;
// 手动核验第二步用实际礼装重新找打法，额度和补搜（practicalRace.js 的 g.deep）一样
export const RECHECK_SEARCH={extended:true,maxSims:2400,runSims:600,maxRuns:128,maxInvest:3};
// 备选榜里记下“哪几份实际编成已经有确定结论”用的短指纹（53 位）。撞了只会让手动核验少照搬一份，
// 第二步重新找打法时这一份照样会试。
export function digest(str){
  let h1=0xdeadbeef,h2=0x41c6ce57;
  for(let i=0;i<str.length;i++){const ch=str.charCodeAt(i);h1=Math.imul(h1^ch,2654435761);h2=Math.imul(h2^ch,1597334677)}
  h1=Math.imul(h1^(h1>>>16),2246822507)^Math.imul(h2^(h2>>>13),3266489909);
  h2=Math.imul(h2^(h2>>>16),2246822507)^Math.imul(h1^(h1>>>13),3266489909);
  return (4294967296*(2097151&h2)+(h1>>>0)).toString(36);
}
// 备选榜要留的路线：手动核验照搬它、按它的每面宝具位置重新找打法
const routeOf=r=>({proof:r.proof,ok:r.ok,candidate:r.candidate,forced:r.forced,level:r.level,turns:r.turns,waves:r.waves});
// floor：参考打法的下限（排名分数，SPEC 第 10 节 2026-12-11）。给了就从一开始生效：只收分数严格高于它的结果，
// 上限不超过它（≤）的三人组直接跳过，实际编成也只核对高于它的。上限照旧是真的上限，所以不会丢掉比它高的解。
export function bondRace({data,account,quest,options,settings={},scope='global',targetRank=1,boardSize=5,supports={},refineCodes=null,codeProfiles=[],build,atk=()=>0,upperAsync=null,backgroundWidth=8,maxTries=Infinity,floor=null,manualBest=null,onBackup=()=>{},onWin=()=>{},warn=()=>{}}) {
  if(!['global','front','back'].includes(scope))throw Error('scope 必须是 global、front 或 back');
  if(floor!=null&&typeof floor!=='number')throw Error('参考打法的下限必须是数');
  const low=Number.isFinite(floor)?floor:-Infinity;
  const q=data.quests.find(x=>x.id===quest.id),restr=q.r?.[quest.phase]??null;
  const ctx=searchSettings({account,settings,data,questId:q.id,phase:quest.phase});
  const s={...ctx.s,cells:Array.from({length:6},(_,i)=>ctx.s.cells?.[i]??null)},obj=bondObjective(s),cache=new Map(),wins=new Map();
  const forms=appearances(data,account,s,{profile:id=>supports[id]??{}});
  const stats={bounds:0,skipped:0,checks:0,unknown:0,improvements:0};
  if(!Number.isSafeInteger(targetRank)||targetRank<1)throw Error('目标名次必须为正整数');
  if(!Number.isSafeInteger(boardSize)||boardSize<1)throw Error('榜单名次数必须为正整数');
  let best=null,threshold=-Infinity;
  stats.reused=0;stats.fixedFailed=0;
  const partialBounds=new Map();
  const proofCache=new Map(),ceilings=new Map(),side=new Map(),inflight=new Map();
  // 实际编成的羁绊都不高于参考打法的三人组：换打法、换御主礼装也一样（实际编成只看三人和找打法时的队伍），不再试
  const hopeless=new Set();
  const byId=new Map(data.servants.map(v=>[v.id,v]));
  const wantForm=p=>p?.battleForm??p?.limitCount??4;
  const MAX_TRIES=maxTries; // 找到打法后最多照搬核对几种（去重后），默认不限
  // 实际编成里礼装按几级算（SPEC 第 10 节 2026-12-11）：锁定的按格子里填的；没锁定的己方礼装，培养面板勾了
  // “礼装等级 · 允许升级”时按账号里那张的突破次数能升到的最高等级，不勾按账号的等级（ceStats.js 的 ceUseLevel）。
  // 库存（ctx.inv.builds）里留的是账号那张的等级，培养清单要用；这里的排序、照搬匹配、同分挑强和实际队伍都按同一个等级。
  const ceOpts={raise:!!settings?.training?.limits?.ce,training:account.training};
  const useLv=b=>ceUseLevel(data,b,ceOpts);
  const battleCe=b=>({id:b.id,lv:useLv(b),limitBreak:b.limitBreak});
  // 相同攻击力的礼装也可能有不同效果。证明按完整配置复用。
  const bondIds=new Set(ctx.data.ces.filter(c=>c.bond).map(c=>c.id));
  const stock=[...ctx.inv.builds].filter(([id,b])=>bondIds.has(id)&&s.ownedCE[id]!==false&&!b.locked)
    .sort((a,b)=>(atk(b[1].id,useLv(b[1]))??0)-(atk(a[1].id,useLv(a[1]))??0));
  // 助战格锁定的礼装（SPEC 第 10 节 2026-12-11）：战斗按格子里填的等级和突破，羁绊按填的满不满破。
  // 没满破时用 prepareSupport 换成只在这次羁绊求值里用的编号（效果取未满破的），上限和实际编成都按它算，上限仍是真的上限。
  const supSlots=q.kind==='grand'&&s.grandSupport2?2:1;
  const supportMlbOf=cells=>lockedSupportMlb(cells,supSlots);
  // 前排三格的礼装是不是编队里锁定的：己方格填了礼装或“不带”、“程序选人”格、助战格（精细降配和培养清单不动这些礼装）。
  // 看编队设置（s.cells），不看 row.cells：照搬原礼装的那一份（L0）把没锁的格子也填上了礼装
  const ceLock=row=>[0,1,2].map(i=>{
    const c=s.cells[i],pin=c?.ces?.[0];
    return row.cells[i]?.kind==='support'||c?.kind==='support'||c?.kind==='ownAny'||c?.kind==='own'&&pin!==undefined&&pin!=='auto';
  });
  const supported=!s.battleCEs?.length&&q.kind!=='grand'&&!restr?.npcSupport&&!restr?.front?.length&&!restr?.grand?.length&&!restr?.notes?.length;
  if(!supported)warn('此类编成继续保留基准路线，不使用实验羁绊剪枝');
  const rearOwn=new Set(s.cells.slice(3).filter(c=>c?.kind==='own').map(c=>c.id));
  const arrangements=ids=>frontArrangements(ids,s.cells,scope,supports).filter(a=>
    a.cells.slice(0,3).every(c=>c.kind==='support'||(s.ownedSvt?.[c.id]!==false&&!rearOwn.has(c.id))));

  // 找打法时前排三人用的是哪个再临形态（基准是满破，再临 4），羁绊就按这个形态算：
  // 有的从者不同再临技能不一样（例：U-奥尔加玛丽 再临 0–2 和 3–4），换了形态原来的打法就不能照搬。
  // 用户自己指定了形态的不动。wants 不给就按再临 4。
  function pinForms(order,wants){
    const forms={...(s.forms??{})};
    order.forEach((id,i)=>{
      const groups=byId.get(id)?.forms;
      if(forms[id]!=null||!groups||groups.length<2)return;
      const want=wants?.[i]??4,g=groups.findIndex(f=>f?.appearances?.some(x=>x.lc===want));
      if(g>=0)forms[id]=g;
    });
    return forms;
  }
  // raw / input 是羁绊求值用的编号（锁了未满破的助战礼装是临时编号），layout 换回实际礼装；unprep 把 raw 换回来
  function solve(a,n=1,wants=null){
    const p=prepareSupport(ctx.data,{...s,forms:pinForms(a.order,wants),cells:a.cells,topN:n,supportMlb:supportMlbOf(a.cells)});
    const b=buildInput(p.data,p.settings,restr);
    if(b.error)return null;
    const res=optimize(b.inp); // 剪枝需要可靠的羁绊上界，单次配装计算不设时限。
    if(res.error||res.stats?.timedOut&&!res.results?.length)return null;
    return res.results.map(r=>{
      const v=evaluateLayout(b.inp,r.layout);
      if(v.problems.length||v.value!==r.score||!Number.isSafeInteger(r.score))throw Error('羁绊编成核对失败');
      return {...a,exact:!res.stats?.timedOut,score:r.score,layout:ctx.inv.restore(p.restore(r.layout.cells)),raw:r.layout.cells,input:b.inp,unprep:p.restore};
    });
  }
  function bounds(ids){
    const key=ids.join('/');
    if(cache.has(key))return cache.get(key);
    let certain=supported,top=[];
    if(supported)for(const a of arrangements(ids)){
      try{stats.bounds++;const rows=solve(a);if(rows?.length)top.push(rows[0]);if(!rows||rows.length&&!rows[0].exact)certain=false}
      catch(e){certain=false;warn(e.message)}
    }
    top.sort((a,b)=>b.score-a.score);
    const result={top,upper:certain?(top[0]?.score??-Infinity):Infinity};
    if(cache.size>=12)cache.delete(cache.keys().next().value);
    cache.set(key,result);partialBounds.delete(key);ceilings.set(key,Math.min(ceilings.get(key)??Infinity,result.upper));return result;
  }
  // 固定这三名参战者。只在合法的己方／助战站位之间取最大值；后排和礼装仍按用户设置优化。
  // 后台只返回分数，不留存完整布局。任一合法站位未算清时，整组暂不能剪。
  function screenUpper(ids,line=Infinity,progress=null){
    if(!supported)return Infinity;
    const seats=arrangements(ids);
    let upper=progress?.best??-Infinity;
    for(let i=progress?.next??0;i<seats.length;i++){
      const a=seats[i];
      try{
        const rows=solve(a);
        if(!rows||rows.length&&!rows[0].exact)return Infinity;
        if(rows.length)upper=Math.max(upper,rows[0].score);
      }catch{return Infinity}
      // 一种合法编成够高就能放行。这里返回已达到的分数和断点，绝不把它当作整组上界。
      if(Number.isFinite(upper)&&upper>=line&&i+1<seats.length)return {best:upper,next:i+1};
    }
    return upper;
  }
  const upperNow=ids=>screenUpper(ids);
  // 分数是整数。普通榜首允许同分，用户启用的参考打法要求严格超过。
  const required=()=>Math.max(leader(),Number.isFinite(low)?low+1:-Infinity);
  const known=ids=>{
    const key=ids.join('/');
    return ceilings.has(key)||(partialBounds.has(key)&&partialBounds.get(key).best>=required());
  };
  // 让这一组的上限算出来。有后台入口就交给后台，同一组只算一次。
  function ensure(ids){
    const key=ids.join('/');
    if(known(ids))return Promise.resolve();
    if(!upperAsync){bounds(ids);return Promise.resolve()}
    let p=inflight.get(key);
    if(!p){
      p=Promise.resolve().then(()=>upperAsync(ids,required(),partialBounds.get(key))).then(u=>{
        if(u&&typeof u==='object'){
          if(!ceilings.has(key))partialBounds.set(key,u);
        }else{
          partialBounds.delete(key);
          ceilings.set(key,Math.min(ceilings.get(key)??Infinity,u??Infinity));
        }
      },e=>{warn(e.message);if(!ceilings.has(key))ceilings.set(key,Infinity)}).finally(()=>inflight.delete(key));
      inflight.set(key,p);
    }
    return p;
  }
  // 同分保留，避免丢掉平分时的偏好。只有严格更低才跳过。
  // 参考打法的下限不一样：只要严格高于它的，上限等于它也跳过。
  // 只追第一名时，已在同轮实际编成核验过的手动榜首也是真实下界。同分仍保留。
  const leader=()=>targetRank===1 ? Math.max(threshold,manualBest?.()??-Infinity) : threshold;
  const below=u=>u<leader()||(Number.isFinite(low)&&u<=low);
  function beaten(ids){
    const key=ids.join('/');
    if(hopeless.has(key))return true;
    // 上限还没算出来（后台在算）时不剪。
    if(!Number.isFinite(leader())&&!Number.isFinite(low))return false;
    const u=ceilings.get(key);
    if(u===undefined)return upperAsync?false:below(bounds(ids).upper);
    return below(u);
  }
  // 同分时只交换未锁的己方礼装，固定副本随礼装移动。总分和合法性逐次重新核对。
  function dress(row){
    const slots=row.raw.flatMap((c,i)=>{
      const pin=row.cells[i]?.ces?.[0];
      return c?.kind==='own'&&(pin===undefined||pin==='auto')?[i]:[];
    });
    const cells=structuredClone(row.raw),seen=new Set(),out=[];
    function visit(j){
      if(j<slots.length){
        const a=cells[slots[j]].ces;
        for(let k=j;k<slots.length;k++){
          const b=cells[slots[k]].ces;
          [a[0],b[0]]=[b[0],a[0]];visit(j+1);[a[0],b[0]]=[b[0],a[0]];
        }
        return;
      }
      const sig=cells.slice(0,3).map(c=>c.ces[0]).join('/');
      if(seen.has(sig))return;
      const v=evaluateLayout(row.input,{cells});
      if(v.problems.length||v.value!==row.score)return;
      seen.add(sig);
      const layout=ctx.inv.restore((row.unprep??(x=>x))(structuredClone(cells)));
      const attack=layout.slice(0,3).map(c=>c.ceBuilds?.[0]).filter(Boolean).map(b=>atk(b.id,useLv(b))??0);
      out.push({...row,layout,strength:attack.reduce((a,b)=>a+b,0),scoreDetails:v});
    }
    visit(0);
    return out.sort((a,b)=>b.strength-a.strength);
  }
  // 验算用的队伍：把找打法时的那支队伍原样拿来，只把礼装换成这份编成里的实际礼装。
  // 从者、等级、技能、再临形态……礼装以外一概不动（用户 2026-12-10：“除了礼装变了以外，其他任何东西都不变”）。
  // 以前这里是照编成重新拼一支队伍（形态取自羁绊编成），拼出来的形态可能和找打法时不同，是错的。
  function realTeam(row,ids,baseline){
    // 不能把模拟满配默认为实际助战。前排助战必须由调用者明确给出。
    if(row.borrow!=null&&!supports[row.borrow])return null;
    const pinned=s.cells.find(c=>c?.kind==='support')?.id;
    if(pinned!=null&&row.borrow!=null&&pinned!==realOf(row.borrow))return null;
    if(row.borrow==null&&pinned!=null&&!data.servants.some(x=>x.id===pinned))return null;

    // 己方从者不要求账号里有（用户 2026-12-11）：前排可能是分层里自己加的、填了配置的从者；后排可能是后排范围里“全角色”或自己加的。
    // 礼装照旧必须是账号里有的；编队里锁定的礼装例外，按格子里填的算，不看账号（用户 2026-12-11）。
    if(row.layout.some(c=>c?.kind==='own'&&c.ces.some((v,k)=>v!=null&&!c.ceBuilds?.[k]?.locked&&!(account.ces[v]?.count>0))))return null;
    return row.layout.slice(0,3).map((c,i)=>{
      if(c.kind==='support'){
        // 助战是别人的从者，本来就不是找打法时的那一位，按调用者给的实际配置。
        // ce 为 'auto'：礼装由羁绊计算器挑（助战礼装按满破、预设等级），这里换成编成里挑的那张。
        // 助战格锁了礼装：按格子里填的等级和突破（可以没满破）
        const {ceLv,ceMlb,...p0}=supports[row.borrow],id=c.ces[0];
        const fixed=lockedCeBuild(row.cells[i],0);
        const pinned=fixed&&fixed.id===id?{id,lv:fixed.lv,limitBreak:fixed.limitBreak}:null;
        const p=p0.ce==='auto'?{...p0,ce:id!=null?pinned??{id,lv:ceLv??100,limitBreak:true}:undefined}:p0;
        if(p.svtId!==realOf(row.borrow))throw Error("助战身份不符");
        if((p.ce?.id??null)!==(id??null)||id!=null&&!pinned&&!p.ce.limitBreak)throw Error('实际助战礼装与编成不符');
        const look=p.battleForm==null?forms(row.layout,realOf(row.borrow)).next().value?.[i]:null;
        return {...p,support:true,...(look!=null&&{battleForm:look})};
      }
      const base=baseline?.[ids.indexOf(row.order[i])];
      if(!base||base.svtId!==row.order[i])throw Error('找不到找打法时的这位从者');
      const ce=c.ceBuilds?.[0];
      if(c.ces[0]!=null&&!ce)throw Error('缺少实际礼装副本');
      const {ce:drop,...rest}=base;
      // 只交 { id, lv, limitBreak }，和找打法时的写法一样（battleId 才对得上）
      return ce?{...rest,ce:battleCe(ce)}:rest;
    });
  }
  // 硬检查：除礼装外，和找打法时的队伍必须一模一样（助战那一格除外）
  const sameButCe=(team,expect,skip)=>{
    const strip=t=>JSON.stringify(t,(k,v)=>k==='ce'?undefined:v);
    return team.every((t,i)=>i===skip||strip(t)===strip(expect[i]));
  };
  // 找到打法以后：这三个人的实际编成按羁绊从高到低，把这条打法完全照搬（技能、目标、宝具、指令卡都不变）
  // 逐份核对，第一份通过的就是这组的结果。超得过榜线就上榜；找到了但比榜线低、或实际编成都没过，另存一份。
  // 只有实际编成通过才停止该组。
  const completed = new Map();
  async function accept(ids,route,mc,ask,expired,baseline){
    if(!verified(route) && !isCandidate(route))return false;
    const key=ids.join('/');
    // 备选榜的一条。layoutsFailed 带上路线和已有确定结论的实际编成（指纹），手动核验要用（用户 2026-12-11）
    const keep=(x)=>{
      side.set(x.position ? key+'|'+x.position : key,{ids,scope,mysticCode:mc,level:route.level,route:routeOf(route),...x,preview:hintPlanOf(x.route??route,ids,ids)});
      if(x.kind==='layoutsFailed')onBackup();
    };
    if(!supported){
      const plan=fixedPlan(route,ids,ids,options.critAll??42);
      Object.assign(plan,{critFocus:options.critFocus??25,repairMulti:isCandidate(route)});
      const req={mode:'planCheck',quest,team:baseline,mysticCode:mc,options,plan};
      const checked=verified(route)?route:await tryLayout({req,sig:JSON.stringify(req),route},ask);
      if(verified(checked)){
        completed.set(key,checked);
        keep({kind:'unsupported',score:null,bond:null,level:checked.level,route:routeOf(checked),reason:'战斗打法已复核，此模式仅记录打法'});
      }else keep({kind:'unsupported',score:null,bond:null,reason:checked?.reason??'清场候选待复核'});
      return false;
    }
    const {jobs,cut,upper}=layoutJobs(ids,route,mc,baseline);
    // 实际编成都不高于参考打法：这组怎么打都进不了榜，以后跳过（不进备选榜，和按上限剪掉的一样）
    if(!jobs.length&&cut>0&&upper<=low){hopeless.add(key);return false}
    const positions=new Map();
    // jobs 已按羁绊降序，各分区首次出现的就是该区最高候选。
    for(const job of jobs){
      const position=job.req.team.some(t=>t.support)?'front':'back';
      if(!positions.has(position))positions.set(position,[]);
      positions.get(position).push(job);
    }
    if(!positions.size)keep({kind:'layoutsFailed',score:null,bond:null,jobs:0,reason:'没有凑得出来的实际编成'});
    for(const [position,group] of positions){
      const top=group[0].result;
      if((wins.get(key)?.score??-Infinity)>=top.score)continue;
      let tried=0,passed=null;
      for(const job of group){
        let plan;
        if(job.same&&verified(route)){stats.reused++;plan=route} // 和找打法时是同一场战斗，不用再打
        else{
          plan=proofCache.get(job.sig);
          if(!plan){
            if(expired()||tried>=MAX_TRIES)break;
            tried++;plan=await tryLayout(job,ask);
          }
        }
        if(plan&&verified(plan)){passed={job,plan};break}
      }
      if(!passed){
        const done=group.filter(j=>proofCache.has(j.sig)).map(j=>digest(j.sig));
        keep({kind:'layoutsFailed',position,score:top.score,bond:top.bond,tried,jobs:group.length,
          left:group.length-done.length,done,reason:'实际编成待核验，显示本分组的候选羁绊'+(group.length>done.length?`，还有 ${group.length-done.length} 种未取得确定结论`:'')});
        continue;
      }
      const {job}=passed;
      const plan=await simplifyCut(job,passed.plan,ask,expired);
      side.delete(key+'|'+position);
      if(job.result.score>(wins.get(key)?.score??-Infinity))completed.set(key,plan);
      publish(job.result,plan);
    }
    return wins.has(key);
  }
  // 对已通过的真实编成最多额外核验一次。删除御主的纯减冷却操作后必须重新过同一手牌证明。
  async function simplifyCut(job, proof, ask, expired) {
    if (expired()) return proof;
    const code = codeProfiles.find(c => c.id === job.req.mysticCode?.id);
    const effects = code?.effects ?? [];
    const cuts = new Set(effects.filter(e => e.key.startsWith('shortenSkill|') &&
      effects.every(other => other.slot !== e.slot || other.key.startsWith('shortenSkill|'))).map(e => e.slot));
    if (!cuts.size || !proof.turns.some(t => t.skills.some(a => a.mc != null && cuts.has(a.mc)))) return proof;
    const slots = [0,1,2];
    const plan = {...job.req.plan,...fixedPlan(proof,slots,slots,options.critAll??42)};
    for (const t of plan.fixedTurns) t.skills = t.skills.filter(a => a.mc == null || !cuts.has(a.mc));
    const req = {...job.req,plan};
    try {
      const q = await ask(req);
      return q?.ok && q.plan?.fixedWeakHand && verified(q.plan) ? q.plan : proof;
    } catch { return proof; } // 可选化简失败时仍保留已经通过的打法。
  }
  // 备选榜的手动核验（用户 2026-12-11）：只给“基准队伍找到打法、实际编成都没过”的三人组，用户点了才跑，不限时，expired() 为真就停。
  // ① 先把没核完的实际编成核完：照搬原打法，跳过上次已有确定结论的（done，accept 记下的指纹），
  //    试算上限放宽到 RECHECK_SIMS（上次用完的，同样的上限再打一遍结论不变）。
  // ② 都不过：按羁绊从高到低，用每份实际编成的真实礼装重新找打法（planSearch，只出候选、当场完整证明；
  //    每面谁放宝具照原打法，额度同补搜）。第一份证明通过的就是这组的结果，照常进榜。
  // 返回 { ok: true, win } 或 { ok: false, reason, tried, jobs, left, stopped }。left：还没重新找过打法的实际编成。
  async function recheck(ids,route,mc,ask,expired,baseline,{done=[],onProgress=()=>{},position=null,varyNp=position!=null,alternatives=[],includeOriginal=true}={}){
    if(!supported)throw Error('这类编成不核对实际编成，不能手动核验');
    if(!verified(route)&&!isCandidate(route))throw Error('这条打法没有在基准队伍上通过，不能手动核验');
    const key=ids.join('/');
    const {jobs:all,cut}=layoutJobs(ids,route,mc,baseline);
    const original=all.filter(j=>!position||(j.req.team.some(t=>t.support)?'front':'back')===position);
    const outfits=[...(includeOriginal?[mc]:[]),...alternatives.filter(c=>c.id!==mc?.id)];
    let total=0, last=null;
    for(const [index,outfit] of outfits.entries()){
      if(index && (expired() || !original.length))break;
      const changed=outfit?.id!==mc?.id;
      const jobs=changed?original.map(job=>{
        // 不把旧衣服的技能槽用在新衣服上；新衣服的技能由 planSearch 重新选择。
        const plan={...job.req.plan,fixedTurns:job.req.plan.fixedTurns.map(t=>({...t,skills:t.skills.filter(a=>a.mc==null)}))};
        const req={...job.req,mysticCode:outfit,plan};
        return {...job,req,result:{...job.result,mysticCode:outfit},sig:JSON.stringify(req),same:false};
      }):original;
      const trialRoute=changed?{...route,turns:route.turns.map(t=>({...t,cuts:[]}))}:route;
      last=await tryOutfit(jobs,outfit,trialRoute,changed?new Set():new Set(done),index);
      if(last.ok)return last;
      total+=last.tried;
    }
    return {...last,tried:total,stopped:expired()};

    async function tryOutfit(jobs,mc,route,known,index){
      let checks=0,copied=0,unsure=0,searched=0,broken=0,passed=null,stage='finish';
      const tell=(i)=>onProgress({stage,checks:total+checks,layout:i+1,of:jobs.length,
        ...(outfits.length>1&&{outfit:index+1,outfits:outfits.length,code:mc?.id??null})});
      for(const [i,job] of jobs.entries()){
        if(expired())break;
        if(job.same&&verified(route)){passed={job,plan:route};break} // 和找打法时是同一场战斗（照理到不了这里）
        if(known.has(digest(job.sig)))continue;
        tell(i);
        const req={...job.req,plan:{...job.req.plan,maxSims:RECHECK_SIMS}};
        const plan=await tryLayout({req,sig:JSON.stringify([job.sig,RECHECK_SIMS]),route},ask);
        checks++;
        if(plan&&verified(plan)){passed={job,plan};break}
        if(expired())break; // 停止时手上这一份不算核对过
        copied++;
        if(!plan||plan.budget)unsure++;
      }
      if(!passed&&!expired()){
        stage='search';
        const plan0={critFocus:options.critFocus??25,critAll:options.critAll??42,proposalOnly:true,...RECHECK_SEARCH};
        for(const [i,job] of jobs.entries()){
          if(expired())break;
          tell(i);
          // 先用已知技能时序快速验证换手、改单／双宝具，再对真实编成重找技能。
          const base=job.req.plan;
          const changed=()=>changedNpPlans(base);
          if(varyNp)for(const candidate of changed()){
            if(expired())break;
            const req={...job.req,plan:{...candidate,maxSims:RECHECK_SIMS}};
            const alt=await tryLayout({req,sig:JSON.stringify(req),route},ask);
            checks++;
            if(verified(alt)){passed={job,plan:alt};break}
          }
          if(passed||expired())break;
          const allocations=varyNp?[base,...changed()]:[base];
          for(const allocation of allocations){
            if(expired())break;
            // 宝具出手者已换算成实际站位，按当前分工重找技能。
            const q=await ask({mode:'planSearch',quest,team:job.req.team,mysticCode:mc,options,plan:{...plan0,waves:allocation.waves}});
            checks++;
            let plan=q.plan;
            if(q.ok&&isCandidate(plan)&&!verified(plan)&&!expired()){
              // 实际礼装重新找到的也可能只是一条清场路线；保留新技能顺序，再验证新路线的所有手牌。
              const slots=[0,1,2],fixed=fixedPlan(plan,slots,slots,options.critAll??42);
              const req={...job.req,plan:{...fixed,critFocus:options.critFocus??25,repairMulti:true,maxSims:RECHECK_SIMS}};
              checks++;
              plan=await tryLayout({req,sig:JSON.stringify(req),route:plan},ask);
            }
            if(!q.ok){broken++;warn(q.error??'引擎没有给出结果')}
            if(q.ok&&verified(plan)){passed={job,plan};break}
            if(expired())break;
          }
          if(passed||expired())break;
          searched++;

        }
      }
      if(passed){
        const {job}=passed;
        const plan=await simplifyCut(job,passed.plan,ask,expired);
        side.delete(position?key+'|'+position:key);
        if(job.result.score>(wins.get(key)?.score??-Infinity))completed.set(key,plan);
        publish(job.result,plan);
        return {ok:true,win:wins.get(key)};
      }
      const stopped=expired(),left=jobs.length-searched;
      const head=`实际战斗配置去重后有 ${jobs.length} 种`;
      const notes=[unsure&&`照搬原打法仍有 ${unsure} 种没有确定结论`,broken&&`重新找打法时引擎出错 ${broken} 次`].filter(Boolean);
      const reason=!jobs.length?(cut>0?'实际编成的羁绊都不高于参考打法':'没有凑得出来的实际编成'):
        stopped?`已停止：${head}，照搬原打法核对了 ${copied} 种，用实际礼装重新找打法试了 ${searched} 种，都没有通过（还有 ${left} 种没有重新找）`:
        `手动核验没有通过：${head}，照搬原打法和用实际礼装重新找打法都没有找到能过的`+(notes.length?`（${notes.join('；')}）`:'');
      return {ok:false,reason,tried:checks,jobs:jobs.length,left,stopped};
    }
  }
  // 这三个人的实际编成（按羁绊从高到低、战斗配置相同的只留一份），每份照搬这条打法的核对请求
  function layoutJobs(ids,route,mc,baseline,requested=null){
    const {top,upper}=bounds(ids);
    const candidates=[];
    // 手填队伍可以指定羁绊排序靠后的前排礼装。用真实库存副本固定这些格，
    // 再求后排；已有锁位优先。非手填搜索无须构造这些编成。
    if(requested)for(const a of top){
      if(!a.order.every((id,i)=>id===ids[i] && !!requested[i].support===(a.borrow===id)))continue;
      const cells=structuredClone(a.cells);
      const used=new Set(cells.flatMap(c=>c?.kind==='own'||c?.kind==='ownAny'?c.ces??[]:[]).filter(Number.isInteger));
      let ok=true;
      for(let i=0;i<3;i++){
        const ce=requested[i].ce,pin=cells[i].ces[0];
        if(ce===undefined||pin!==undefined&&pin!=='auto')continue;
        if(!ce){cells[i].ces=[null,null];continue;}
        if(cells[i].kind==='support'){
          if(!ce.limitBreak || !(s.supportMode==='list'?s.friendCEs?.includes(ce.id):data.ces.some(c=>c.id===ce.id&&c.bond)))continue;
          cells[i].ces=[ce.id,null];continue;
        }
        const copy=stock.find(([k,b])=>!used.has(k)&&b.id===ce.id&&useLv(b)===ce.lv&&b.limitBreak===ce.limitBreak);
        if(!copy){ok=false;break;}
        used.add(copy[0]);cells[i].ces=[copy[0],null];
      }
      if(ok)candidates.push(...(solve({...a,cells})??[]));
    }
    // L0 固定原战斗礼装，只在库存真有对应副本时才允许这一条。
    for(const a of top){
      if(a.borrow!=null)continue;
      const cells=structuredClone(a.cells),used=new Set(cells.flatMap(c=>c?.kind==='own'||c?.kind==='ownAny'?c.ces??[]:[]).filter(Number.isInteger));
      let ok=true;
      for(let i=0;i<3;i++){
        const ce=baseline[ids.indexOf(a.order[i])]?.ce,lock=cells[i].ces[0];
        if(lock!=='auto'&&lock!==undefined)continue;
        const v=ce?(stock.find(([id,b])=>!used.has(id)&&b.id===ce.id&&useLv(b)===ce.lv&&b.limitBreak===ce.limitBreak)
          ??stock.find(([id])=>!used.has(id)))?.[0]:null;
        if(ce&&v==null){ok=false;break}
        used.add(v);cells[i].ces=[v,null];
      }
      if(ok)try{candidates.push(...(solve({...a,cells})??[]))}catch(e){warn(e.message)}
    }
    function* attempts(){
      yield* candidates;
      for(const a of top)yield* dress(a);
      const own=top.find(a=>a.borrow==null&&a.order.every((v,i)=>v===ids[i]));
      if(own)for(const a of solve(own,5)??[])yield* dress(a);
    }
    const seen=new Map();
    for(const row of attempts()){
      let team;try{team=realTeam(row,ids,baseline)}catch(e){warn(e.message);continue}
      if(!team)continue;
      if(!sameButCe(team,row.order.map(id=>baseline[ids.indexOf(id)]),row.order.indexOf(row.borrow))){
        stats.mismatch=(stats.mismatch??0)+1;warn('验算用的队伍和找打法时的不一致（礼装以外），这份没有核对');continue;
      }
      const plan=fixedPlan(route,ids,row.order,options.critAll??42);
      const req={mode:'planCheck',quest,team,mysticCode:mc,options,plan};
      plan.critFocus=options.critFocus??25;
      // 实际礼装比找打法时弱，原来“宝卡卡”可能差一层血皮；多怪的面判不过时允许改试“卡宝卡”和换选敌
      // （引擎 plan_cards.dart 的 repair 规则；单怪不换、不试“卡卡宝”。用户 2026-12-11）
      plan.repairMulti=true;
      const sig=JSON.stringify([battleId(team),mc,plan]);
      const result={ids,scope,options,score:row.score,bond:obj.primary(row.score),
        upper:Number.isFinite(upper)?obj.primary(upper):null,layout:row.layout,
        support:row.borrow!=null?realOf(row.borrow):s.cells.find(c=>c?.kind==='support')?.id??null,
        team,mysticCode:mc,ceLocked:ceLock(row),supportMlb:supportMlbOf(row.cells),
        // 给原来的结果区用：羁绊明细、每面的技能安排（站位按这份编成）
        scoreDetails:row.scoreDetails??evaluateLayout(row.input,{cells:row.raw}),hintPlan:hintPlanOf(route,ids,row.order),
        // 精细降配按新规则判断（SPEC 第 10 节 2026-12-10）：照搬这套固定打法，过不了就算过不了，不重新找打法
        fixedPlan:plan};
      const same=battleId(team)===battleId(baseline)&&row.order.every((x,i)=>x===ids[i]);
      const prior=seen.get(sig);
      if(!prior||prior.result.score<result.score)seen.set(sig,{req,result,sig,same,route});
    }
    // 战斗配置完全相同（队伍、礼装、御主礼装、打法）的编成只核对一次，取其中羁绊最高的那份。按羁绊从高到低逐种试。
    // 有参考打法时，不高于它的不核对（cut：去掉了几种）
    const all=[...seen.values()].sort((a,b)=>b.result.score-a.result.score);
    const jobs=all.filter(j=>!(Number.isFinite(low)&&j.result.score<=low));
    return {jobs,upper,cut:all.length-jobs.length};
  }
  function publish(result,r){
    const k=result.ids.join('/');
    if(Number.isFinite(low)&&result.score<=low)return; // 不高于参考打法的不进榜
    if(result.score<=(wins.get(k)?.score??-Infinity))return;
    if(wins.has(k))stats.improvements++;
    const slots=[0,1,2];
    const win={...result,refineCodes,hintPlan:hintPlanOf(r,slots,slots),fixedPlan:{...fixedPlan(r,slots,slots,result.options.critAll??42),critFocus:result.options.critFocus??25},coverage:100,coverageModel:'cards-v2',level:r.level,turns:r.turns,waves:r.waves};
    wins.set(k,win);
    if(!best||win.score>best.score)best=win;
    const order=[...wins.values()].sort((a,b)=>b.score-a.score);
    if(wins.size>=targetRank)threshold=order[targetRank-1].score; // 剪枝门槛：第 targetRank 名（默认第 1 名）
    onWin(win,best,order.indexOf(win)+1,boardSize);
  }
  // 把这份实际编成交给引擎照搬打一遍。返回引擎的结果（过没过用 verified 判）；引擎不支持时返回 null。
  async function tryLayout({req,sig,route},ask){
    const cached=proofCache.get(sig);
    if(cached)return cached;
    stats.checks++;
    let q=await ask(req);
    // 仅在技能不可用时，将已实际使用过的减冷却移到该回合受益者开技之后。
    if(q.ok && q.plan?.kind==='state' && q.plan.failAt>0 && isCandidate(route)){
      const fixedTurns=structuredClone(req.plan.fixedTurns);
      let changed=false;
      for(let w=0;w<q.plan.failAt;w++){
        const acts=fixedTurns[w].skills;
        const cuts=(route.turns[w].cuts??[]).map(j=>acts[j]).filter(Boolean);
        for(const move of cuts){
          const i=acts.indexOf(move);
          const later=acts.findLastIndex(m=>m.svt===move.target && fixedTurns[q.plan.failAt].skills.some(b=>b.svt===m.svt&&b.skill===m.skill));
          if(later>i){acts.splice(i,1);acts.splice(later,0,move);changed=true;}
        }
      }
      if(changed)q=await ask({...req,plan:{...req.plan,fixedTurns}});
    }
    if(!q.ok||!q.plan?.fixedWeakHand){
      // cancelled：停止后被取消，按“尚未取得通过证明”算，不写警告（SPEC 第 10 节 2026-12-11）
      stats.unknown++;if(q.cancelled)return null;warn(q.error??'请重新编译引擎，旧版不支持照搬指令卡的固定打法核对');return null;
    }
    if(proofCache.size>=128)proofCache.delete(proofCache.keys().next().value);
    if(!q.plan.budget)proofCache.set(sig,q.plan);
    if(!verified(q.plan))stats.fixedFailed++;
    return q.plan;
  }
  // 参考打法（referenceBond 用）：前排就是这三人，借的是 borrow（null：助战在后排），其余交给羁绊计算，最高的一份。
  // 和 bounds 是同一套算法，只留这种借法的坐法。凑不出来返回 null。
  function bestFront(ids,borrow=null){
    let top=null;
    for(const a of arrangements(ids)){
      if((a.borrow??null)!==(borrow??null))continue;
      const rows=solve(a);
      if(rows?.[0]&&(!top||rows[0].score>top.score))top=rows[0];
    }
    if(!top)return null;
    return {score:top.score,bond:obj.primary(top.score),exact:top.exact,layout:top.layout,order:top.order,borrow:top.borrow,
      support:top.borrow!=null?realOf(top.borrow):s.cells.find(c=>c?.kind==='support')?.id??null,
      scoreDetails:evaluateLayout(top.input,{cells:top.raw})};
  }
  return {layoutJobs,manualPending:ids=>['','|front','|back'].some(suffix=>side.get(ids.join('/')+suffix)?.kind==='layoutsFailed'),completedRoute:ids=>completed.get(ids.join('/')),beaten,accept,recheck,ensure,known,upperNow,screenUpper,bestFront,
    // 有参考打法的下限时，从一开始就有“榜线”：没算出上限的组先等上限（practicalRace.js 的 step）
    hasLine:()=>Number.isFinite(leader())||Number.isFinite(low),count:()=>wins.size,stats,background:upperAsync?backgroundWidth:0,
    won:ids=>wins.has(ids.join('/')),
    report:()=>({scope,targetRank,boardSize,best,stats,
      wins:[...wins.values()].sort((a,b)=>b.score-a.score),
      ...rankBoard(wins.values(),side.values(),boardSize)})};
}
