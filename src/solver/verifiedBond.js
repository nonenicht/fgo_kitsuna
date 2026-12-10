// 实验引擎的满配试伤只提供打法。只有合法编成按相同最弱牌口径通过才能建立下界。
// 每次运行独享缓存。未知上界为 Infinity，未证实的下界为 -Infinity。
import {appearances} from './appearances.js';
import {searchSettings} from './search.js';
import {buildInput} from '../core/input.js';
import {optimize} from '../core/optimizer.js';
import {evaluateLayout} from '../core/bond.js';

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

export function verified(r){
  return r?.ok===true && !r.forced && ['np','any','pick'].includes(r.level) &&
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
// 换礼装后的验算完全照搬找到的打法：选哪个敌人、技能和目标、宝具、指令卡（哪几张、暴不暴击）都按记录，
// 不重新挑牌（用户 2026-12-10）。每一面的级别沿用原打法的。
function fixedPlan(route,ids,order,critAll){
  const pos=i=>order.indexOf(ids[i]);
  const {turns,waves}=route;
  return {critAll,waves:turns.map(t=>({np:t.attack.cards.filter(c=>c.np).map(c=>pos(c.svt))})),
    fixedTurns:turns.map((t,w)=>({target:t.attack.target,level:waves[w].level,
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
    return {wave:w+1,
      skills:(t.proofSkills??t.skills).map(m=>({...m,...(m.svt!=null&&{svt:pos(m.svt)}),...(m.target!=null&&{target:pos(m.target)})})),
      nps:t.attack.cards.filter(c=>c.np).map(c=>pos(c.svt)),
      ...(t.attack.target!=null&&{enemyTarget:t.attack.target}),
      level:route.waves?.[w]?.level??route.level,
      chain:t.attack.cards.map(c=>c.np?{np:pos(c.svt)}:{svt:pos(c.svt),card:c.card,
        type:shown.find(x=>x.svt===c.svt&&x.card===c.card)?.type??null,...(c.critical&&{critical:true})})};
  });
}
// 只算一个三人组的羁绊上限（给后台线程用）。和 bondRace 里的算法是同一份。
export function bondUpper({data,account,quest,settings={},scope='global',supports={},front=[]}){
  const race=bondRace({data,account,quest,options:{},settings,scope,supports,front,build:()=>null});
  return {upper:ids=>race.upperNow(ids),single:id=>race.singleUpper(id),setTable:t=>race.setTable(t)};
}
// upperAsync(ids) 给了的话，剪枝用的上限交给它在后台算，没算出来之前不剪（见 ensure / beaten）。
// 榜单（用户 2026-12-10）：剪枝只跟第 1 名比（targetRank，默认 1）；已经算完、确认打得过的结果都按羁绊排，
// 前 boardSize 名是羁绊榜，其余（被挤出的、本来就排不进的）进备选榜；找到打法但实际编成都没过的也进备选。
export function rankBoard(passed,failed,boardSize){
  const all=[...passed].sort((a,b)=>b.score-a.score);
  const board=all.slice(0,boardSize);
  const backup=[
    ...all.slice(boardSize).map((x,i)=>({...x,rank:boardSize+i+1,reason:`羁绊排第 ${boardSize+i+1} 名，榜只列前 ${boardSize} 名`})),
    ...[...failed].sort((a,b)=>(b.score??-Infinity)-(a.score??-Infinity)),
  ];
  return {board:board.map((x,i)=>({...x,rank:i+1})),backup};
}
export function bondRace({data,account,quest,options,settings={},scope='global',targetRank=1,boardSize=5,supports={},front=[],build,atk=()=>0,upperAsync=null,backgroundWidth=8,maxTries=Infinity,onWin=()=>{},onPending=()=>{},warn=()=>{}}) {
  if(!['global','front','back'].includes(scope))throw Error('scope 必须是 global、front 或 back');
  const q=data.quests.find(x=>x.id===quest.id),restr=q.r?.[quest.phase]??null;
  const ctx=searchSettings({account,settings,data,questId:q.id,phase:quest.phase});
  const s={...ctx.s,cells:Array.from({length:6},(_,i)=>ctx.s.cells?.[i]??null)},obj=bondObjective(s),cache=new Map(),wins=new Map();
  const forms=appearances(data,account,s,{profile:id=>supports[id]??{}});
  const stats={bounds:0,skipped:0,checks:0,unknown:0,improvements:0};
  if(!Number.isSafeInteger(targetRank)||targetRank<1)throw Error('目标名次必须为正整数');
  if(!Number.isSafeInteger(boardSize)||boardSize<1)throw Error('榜单名次数必须为正整数');
  let best=null,threshold=-Infinity;
  stats.reused=0;stats.fixedFailed=0;
  const pending=[],proofCache=new Map(),ceilings=new Map(),side=new Map(),inflight=new Map();
  const byId=new Map(data.servants.map(v=>[v.id,v]));
  const wantForm=p=>p?.battleForm??p?.limitCount??4;
  const MAX_TRIES=maxTries; // 找到打法后最多照搬核对几种（去重后），默认不限
  // 羁绊礼装在战斗里只有攻击力起作用：60 种羁绊礼装的技能效果全是加羁绊、经验、QP、友情点
  // （servantFriendshipUp、expUp、userEquipExpUp、qpDropUp、friendPointUpDuplicate，2026-12-10 按引擎数据核对）；
  // HP 对结果没有影响，只看攻击力（用户 2026-12-10）。所以前排每一位礼装攻击力都相同的编成只核对一次。
  // 查不到攻击力时退回按礼装本身区分。
  const statOf=ce=>{if(!ce)return null;const a=atk(ce.id,ce.lv??100);return a!=null?{atk:a}:{id:ce.id,lv:ce.lv??100,limitBreak:ce.limitBreak??true}};
  const statId=team=>JSON.stringify(team.map(t=>{const {ce,...rest}=t;return [JSON.parse(battleId([rest]))[0],statOf(ce)]}));
  const bondIds=new Set(ctx.data.ces.filter(c=>c.bond).map(c=>c.id));
  const stock=[...ctx.inv.builds].filter(([id])=>bondIds.has(id)&&s.ownedCE[id]!==false)
    .sort((a,b)=>(atk(b[1].id,b[1].lv)??0)-(atk(a[1].id,a[1].lv)??0));
  const supported=!s.battleCEs?.length&&q.kind!=='grand'&&!restr?.npcSupport&&!restr?.front?.length&&!restr?.grand?.length&&!restr?.notes?.length;
  if(!supported)warn('此类编成继续保留基准路线，不使用实验羁绊剪枝');
  const arrangements=ids=>frontArrangements(ids,s.cells,scope,supports);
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
  function solve(a,n=1,wants=null,more=null){
    const b=buildInput(ctx.data,{...s,...more,forms:pinForms(a.order,wants),cells:a.cells,topN:n},restr);
    if(b.error)return null;
    const res=optimize(b.inp); // 剪枝需要可靠的羁绊上界，单次配装计算不设时限。
    if(res.error||!res.results?.length)return null;
    return res.results.map(r=>{
      const v=evaluateLayout(b.inp,r.layout);
      if(v.problems.length||v.value!==r.score||!Number.isSafeInteger(r.score))throw Error('羁绊编成核对失败');
      return {...a,exact:!res.stats?.timedOut,score:r.score,layout:ctx.inv.restore(r.layout.cells),raw:r.layout.cells,input:b.inp};
    });
  }
  function bounds(ids){
    const key=ids.join('/');
    if(cache.has(key))return cache.get(key);
    let certain=supported,top=[];
    if(supported)for(const a of arrangements(ids)){
      try{stats.bounds++;const rows=solve(a);if(rows)top.push(rows[0]);if(!rows?.[0]?.exact)certain=false}
      catch(e){certain=false;warn(e.message)}
    }
    top.sort((a,b)=>b.score-a.score);
    const result={top,upper:certain&&top.length?top[0].score:Infinity};
    if(cache.size>=12)cache.delete(cache.keys().next().value);
    cache.set(key,result);ceilings.set(key,result.upper);return result;
  }
  // 只要上限这个数，不留编成（后台线程用）
  // 助战前排的便宜上限（SPEC 第 10 节 2026-12-10）：每位从者“只把他钉在前排、助战也在前排、其余随便”算一次，存成表。
  // 三人组里借走一位 X 放前排时，留在前排的两位 a、b 各自的表值都不会被超过，所以这种坐法 ≤ min(表[a], 表[b])。
  // 剪枝用的上限 = max(助战在后排的准确值, 能借的每一位 X 对应的 min(表[a], 表[b]))。表里没有就当未知（不剪）。
  let table=new Map();
  function setTable(t){table=new Map(Object.entries(t??{}).map(([k,v])=>[+k,v]))}
  // 前排第三位可能是任何一位参与的从者（front，己方的 id）。前后排分开以后（用户 2026-12-11），候选只放后排范围，
  // 不一定有他们；这张表要是真的上限，候选得加上他们（账号里没有的也当作有）。
  // 绊 15 的参与者也可能坐前排（锁在格子里，不受“允许程序加入绊15从者”限制），所以表里也允许绊 15。
  // 多出来的人只会让表值更大，不会更小。
  const frontOwn=front.filter(id=>!isSupportEntity(id));
  const wide={allowB15:true,...(frontOwn.length&&{
    candidates:Object.fromEntries(Object.entries(s.candidates??{}).map(([k,v])=>[k,[...new Set([...v,...frontOwn])]])),
    ownedSvt:{...s.ownedSvt,...Object.fromEntries(frontOwn.map(id=>[id,true]))},
  })};
  function singleUpper(id){
    if(!supported)return Infinity;
    const cells=s.cells.slice();
    if(cells.slice(0,3).some(Boolean))return Infinity; // 前排有锁时不用这张表
    cells[0]={kind:'own',id,ces:['auto',null]};cells[1]={kind:'support',ces:['auto',null]};
    try{const rows=solve({cells,order:[id],borrow:null},1,null,wide);return rows?.[0]?.exact?rows[0].score:Infinity}catch{return Infinity}
  }
  function upperNow(ids){
    if(!supported)return Infinity;
    // 自己两位 + 单独编号的助战：只有“助战在前排”一种坐法，上限直接查表，不算
    const entity=ids.find(isSupportEntity);
    if(entity!=null){
      if(scope==='back'||!arrangements(ids).length)return -Infinity;
      const [a,b]=ids.filter(y=>y!==entity);
      return Math.min(table.get(a)??Infinity,table.get(b)??Infinity);
    }
    // 一种坐法都没有（例：助战限定前排，三人里又没有能借的）：这组不用试
    if(!arrangements(ids).length)return -Infinity;
    let certain=true,best=null;
    for(const a of arrangements(ids)){
      if(a.borrow!=null)continue; // 助战在前排的坐法不准确算，用表
      try{const rows=solve(a);if(rows?.[0]){if(best==null||rows[0].score>best)best=rows[0].score;if(!rows[0].exact)certain=false}}
      catch{certain=false}
    }
    if(scope!=='back')for(const x of ids){
      if(!supports[x])continue;
      const [a,b]=ids.filter(y=>y!==x);
      const v=Math.min(table.get(a)??Infinity,table.get(b)??Infinity);
      if(!Number.isFinite(v))return Infinity;
      if(best==null||v>best)best=v;
    }
    return certain&&best!=null?best:Infinity;
  }
  const known=ids=>ceilings.has(ids.join('/'));
  // 让这一组的上限算出来。有后台入口就交给后台，同一组只算一次。
  function ensure(ids){
    const key=ids.join('/');
    if(ceilings.has(key))return Promise.resolve();
    if(!upperAsync){bounds(ids);return Promise.resolve()}
    let p=inflight.get(key);
    if(!p){
      p=Promise.resolve().then(()=>upperAsync(ids)).then(u=>{if(!ceilings.has(key))ceilings.set(key,u??Infinity)},
        e=>{warn(e.message);ceilings.set(key,Infinity)}).finally(()=>inflight.delete(key));
      inflight.set(key,p);
    }
    return p;
  }
  function beaten(ids){
    // 同分保留，避免丢掉平分时的偏好。只有严格更低才跳过。上限还没算出来（后台在算）时不剪。
    if(!Number.isFinite(threshold))return false;
    const u=ceilings.get(ids.join('/'));
    if(u===undefined)return upperAsync?false:bounds(ids).upper<threshold;
    return u<threshold;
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
      const layout=ctx.inv.restore(structuredClone(cells));
      const attack=layout.slice(0,3).map(c=>c.ceBuilds?.[0]).filter(Boolean).map(b=>atk(b.id,b.lv)??0);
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
    // 礼装照旧必须是账号里有的。
    if(row.layout.some(c=>c?.kind==='own'&&c.ces.some(v=>v!=null&&!(account.ces[v]?.count>0))))return null;
    return row.layout.slice(0,3).map((c,i)=>{
      if(c.kind==='support'){
        // 助战是别人的从者，本来就不是找打法时的那一位，按调用者给的实际配置。
        // ce 为 'auto'：礼装由羁绊计算器挑（助战礼装按满破、预设等级），这里换成编成里挑的那张
        const {ceLv,ceMlb,...p0}=supports[row.borrow],id=c.ces[0];
        const p=p0.ce==='auto'?{...p0,ce:id!=null?{id,lv:ceLv??100,limitBreak:true}:undefined}:p0;
        if(p.svtId!==realOf(row.borrow))throw Error("助战身份不符");
        if((p.ce?.id??null)!==(id??null)||id!=null&&!p.ce.limitBreak)throw Error('实际助战礼装与编成不符');
        const look=p.battleForm==null?forms(row.layout,realOf(row.borrow)).next().value?.[i]:null;
        return {...p,support:true,...(look!=null&&{battleForm:look})};
      }
      const base=baseline?.[ids.indexOf(row.order[i])];
      if(!base||base.svtId!==row.order[i])throw Error('找不到找打法时的这位从者');
      const ce=c.ceBuilds?.[0];
      if(c.ces[0]!=null&&!ce)throw Error('缺少实际礼装副本');
      const {ce:drop,...rest}=base;
      return ce?{...rest,ce:{...ce}}:rest;
    });
  }
  // 硬检查：除礼装外，和找打法时的队伍必须一模一样（助战那一格除外）
  const sameButCe=(team,expect,skip)=>{
    const strip=t=>JSON.stringify(t,(k,v)=>k==='ce'?undefined:v);
    return team.every((t,i)=>i===skip||strip(t)===strip(expect[i]));
  };
  // 找到打法以后：这三个人的实际编成按羁绊从高到低，把这条打法完全照搬（技能、目标、宝具、指令卡都不变）
  // 逐份核对，第一份通过的就是这组的结果。超得过榜线就上榜；找到了但比榜线低、或实际编成都没过，另存一份。
  // 不管哪种，这组都到此为止（外面不再试别的安排）。
  async function accept(ids,route,mc,ask,expired,baseline){
    if(!verified(route))return false;
    const key=ids.join('/');
    const keep=(x)=>side.set(key,{ids,scope,mysticCode:mc,level:route.level,turns:route.turns,waves:route.waves,...x});
    if(!supported){keep({score:null,bond:null,reason:'这类关卡不核对实际编成'});return false}
    const {top,upper}=bounds(ids);
    const candidates=[];
    // L0 固定原战斗礼装，只在库存真有对应副本时才允许这一条。
    for(const a of top){
      if(a.borrow!=null)continue;
      const cells=structuredClone(a.cells),used=new Set(cells.flatMap(c=>c?.kind==='own'||c?.kind==='ownAny'?c.ces??[]:[]).filter(Number.isInteger));
      let ok=true;
      for(let i=0;i<3;i++){
        const ce=baseline[ids.indexOf(a.order[i])]?.ce,lock=cells[i].ces[0];
        if(lock!=='auto'&&lock!==undefined)continue;
        const v=ce?(stock.find(([id,b])=>!used.has(id)&&b.id===ce.id&&b.lv===ce.lv&&b.limitBreak===ce.limitBreak)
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
      const sig=JSON.stringify([statId(team),mc,plan]);
      const result={ids,scope,options,score:row.score,bond:obj.primary(row.score),
        upper:Number.isFinite(upper)?obj.primary(upper):null,layout:row.layout,
        support:row.borrow!=null?realOf(row.borrow):s.cells.find(c=>c?.kind==='support')?.id??null,
        team,mysticCode:mc,
        // 给原来的结果区用：羁绊明细、每面的技能安排（站位按这份编成）
        scoreDetails:row.scoreDetails??evaluateLayout(row.input,{cells:row.raw}),hintPlan:hintPlanOf(route,ids,row.order),
        // 精细降配按新规则判断（SPEC 第 10 节 2026-12-10）：照搬这套固定打法，过不了就算过不了，不重新找打法
        fixedPlan:plan};
      const same=sig===JSON.stringify([statId(baseline),mc,fixedPlan(route,ids,ids,options.critAll??42)]);
      const prior=seen.get(sig);
      if(!prior||prior.result.score<result.score)seen.set(sig,{req,result,sig,same});
    }
    // 前排三人一样、每位的礼装攻击力一样的编成只核对一次，取其中羁绊最高的那份。按羁绊从高到低逐种试。
    const jobs=[...seen.values()].sort((a,b)=>b.result.score-a.result.score);
    let tried=0,passed=null;
    for(const job of jobs){
      let plan;
      if(job.same){stats.reused++;plan=route} // 和找打法时是同一场战斗，不用再打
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
      const left=jobs.length-tried-(jobs.some(j=>j.same)?1:0);
      keep({score:null,bond:null,tried,reason:!jobs.length?'没有凑得出来的实际编成':
        `实际编成按前排礼装攻击力去重后有 ${jobs.length} 种，照搬核对了 ${tried} 种都没过`+(left>0?`（到时间，还有 ${left} 种没核对）`:'')});
      return false;
    }
    const {job,plan}=passed;
    // 算完了、打得过，就按羁绊排进榜（不因为低于第 1 名就丢掉）；排不进前 boardSize 名的在备选榜
    publish(job.result,plan);
    return wins.has(key);
  }
  function publish(result,r){
    const k=result.ids.join('/');
    if(result.score<=(wins.get(k)?.score??-Infinity))return;
    if(wins.has(k))stats.improvements++;
    const win={...result,coverage:100,coverageModel:'weak-hand-v1',level:r.level,turns:r.turns,waves:r.waves};
    wins.set(k,win);
    if(!best||win.score>best.score)best=win;
    const order=[...wins.values()].sort((a,b)=>b.score-a.score);
    if(wins.size>=targetRank)threshold=order[targetRank-1].score; // 剪枝门槛：第 targetRank 名（默认第 1 名）
    onWin(win,best,order.indexOf(win)+1,boardSize);
  }
  // 把这份实际编成交给引擎照搬打一遍。返回引擎的结果（过没过用 verified 判）；引擎不支持时返回 null。
  async function tryLayout({req,sig},ask){
    stats.checks++;
    const q=await ask(req);
    if(!q.ok||!q.plan?.fixedWeakHand||!q.plan?.fixedCards){
      stats.unknown++;warn(q.error??'请重新编译引擎，旧版不支持照搬指令卡的固定打法核对');return null;
    }
    if(proofCache.size>=128)proofCache.delete(proofCache.keys().next().value);
    proofCache.set(sig,q.plan);
    if(!verified(q.plan))stats.fixedFailed++;
    return q.plan;
  }
  // 以前留给“待核”任务用。现在找到打法当场核对完，不再留待核，保留这个入口只为不改调用方。
  async function resume(){}
  return {beaten,accept,ensure,known,upperNow,singleUpper,setTable,hasLine:()=>Number.isFinite(threshold),count:()=>wins.size,stats,resume,pending,background:upperAsync?backgroundWidth:0,
    won:ids=>wins.has(ids.join('/')),settled:ids=>wins.has(ids.join('/'))||side.has(ids.join('/')),
    report:()=>({scope,targetRank,boardSize,best,stats,pending:pending.length,
      wins:[...wins.values()].sort((a,b)=>b.score-a.score),
      ...rankBoard(wins.values(),side.values(),boardSize)})};
}
