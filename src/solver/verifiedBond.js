import {signature,moveEquipment,moveTeam,moveLayout} from './cePlacement.js';
import {attackRoles,attackWeight,bestFrontOrder} from './frontCe.js';
import {changedNpPlans} from './npChanges.js';
import {alignedCode} from './alignedCode.js';
import {sprint} from './manualSprint.js';
import {createHash} from 'node:crypto';
import {alternateAsk,nextRepair} from './manualPriority.js';
// 实验引擎的满配试伤只提供打法。只有合法编成按相同最弱牌口径通过才能建立下界。
// 每次运行独享缓存。未知上界为 Infinity，未证实的下界为 -Infinity。
import {searchSettings} from './search.js';
import {buildInput} from '../core/input.js';
import {optimize} from '../core/optimizer.js';
import {evaluateLayout} from '../core/bond.js';
import { supportOf, supportMoves } from '../core/support.js';
import {prepareSupport,lockedSupportMlb} from './supportLayouts.js';
import {ceUseLevel,lockedCeBuild} from './ceStats.js';

import {bondObjective} from './bondObjective.js';

// 这是用户约定的最弱手牌模型，不宣称枚举了真实牌库。单条幸运发牌重放不满足此条件。
// 锁定三位时所有助战均单独编号。未锁定时仍只为己方候选以外的助战单独编号。
import {lockedFront,locksForParty,SUPPORT_BASE,isSupportEntity,realOf} from './lockedFront.js';
export {SUPPORT_BASE,isSupportEntity,realOf};

// 同一三人组的不同战斗形态各自有试算、核验和上界断点。只有正式榜按三人合并。
// formChoice 按原 ids 排列，每位的 own / support 分别是该身份的战斗外观，null 表示不可用。
const trioKey=ids=>ids.slice().sort((a,b)=>a-b).join('/');
const branchKey=(ids,choice)=>choice==null?ids.join('/'):
  ids.map((id,i)=>id+':'+(choice[i]?.own??'-')+':'+(choice[i]?.support??'-')).join('/');

// 单独编号只约束谁必须是助战。锁的是实际格子，技能和卡牌由 fixedPlan 按 order 映射。
export function frontArrangements(ids,slots,scope,supports,friend=null,projected=false){
  // 只在实际落位时放入助战，未指定格子时不能拿编辑格限制前排排列。
  if(friend?.row){
    if(scope!=='global' && scope!==friend.row)return [];
    scope=friend.row;
  }
  const variants=projected?[]:supportMoves(slots,friend,scope,true);
  if(variants.length){
    const all=frontArrangements(ids,slots,scope,supports,friend,true);
    for(const move of variants)all.push(...frontArrangements(ids,move.cells,scope,supports,friend,true));
    return all;
  }
  const entity=ids.find(isSupportEntity);
  if(entity!=null&&(scope==='back'||ids.filter(isSupportEntity).length!==1))return [];
  const pins=lockedFront(slots);
  if(pins && entity!=null)slots=locksForParty(slots,ids.map(id=>({id:realOf(id),support:isSupportEntity(id)})),friend);
  const orders=pins?[slots.slice(0,3).map(c=>c.kind==='support'?entity:c.id)].filter(order=>order.every(id=>ids.includes(id))&&new Set(order).size===3):
    slots.slice(0,3).some(Boolean)?
    ids.flatMap(a=>ids.filter(b=>b!==a).map(b=>[a,b,ids.find(c=>c!==a&&c!==b)])):[ids];
  const out=[];
  for(const order of orders)for(const pos of [-1,0,1,2]){
    if(entity!=null&&(pos<0||order[pos]!==entity))continue;
    if(pos<0?scope==='front':scope==='back')continue;
    // 助战顶替前排某一位：没给这位的实际助战配置就凑不出来，不算进上限也不去试
    if(pos>=0&&!supports[order[pos]])continue;
    const cells=slots.slice();let allowed=true;
    for(let i=0;i<3;i++){
      const sup=i===pos,c=cells[i]??(sup?friend:null);
      if(c&&(sup?c.kind!=='support'||(c.id!=null&&c.id!==realOf(order[i])):!['own','ownAny'].includes(c.kind)||c.kind==='own'&&c.id!==realOf(order[i]))){allowed=false;break}
      cells[i]={...c,kind:sup?'support':'own',...(!sup&&{id:order[i]}),ces:c?.ces??['auto',null]};
    }
    if(!allowed)continue;
    if(pos<0&&!cells.some(c=>c?.kind==='support')){
      const i=cells.findIndex((c,j)=>j>=3&&!c);
      if(i<0)continue;
      cells[i]={kind:'support',ces:['auto',null],...friend};
    }
    if(cells.filter(c=>c?.kind==='support').length!==1)continue;
    out.push({cells,order,borrow:order[pos]??null});
  }
  return out;
}

import { isCandidate, verified, fixedPlan, hintPlanOf } from './proofPlan.js';
export { isCandidate, verified, fixedPlan, hintPlanOf };
// 与引擎 svtFromJson 的默认值一致。只忽略不参与战斗的礼装副本元数据。
function battleId(team){
  return JSON.stringify(team.map(s=>({...s,battleForm:s.battleForm??s.limitCount??4,
    ce:s.ce?{id:s.ce.id,lv:s.ce.lv??100,limitBreak:s.ce.limitBreak??true}:null})),
    (_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
      Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
}
/**
 * 参考打法的羁绊（SPEC 第 10 节 2026-12-11）：前排就是这三人时，羁绊计算能排出的最高分。和 bondRace 里的算法是同一份。
 * variants：referenceFront.js 的 referenceCells 排好的几种六格（前排三格已填，参考里选的礼装按锁定、带突破和等级，
 * 编队里其他锁定照旧）；每种都重新做一次礼装库存（锁定的礼装占用账号里的同名礼装）。
 * ids：三人在组队里的编号（单独编号的助战是 SUPPORT_BASE + 真实编号）；borrow：借的那位的编号，助战在后排为 null。
 * 返回 { score, bond, layout, support, ... } 或 null（凑不出合法的编成）。
 */
export function referenceBond({data,account,quest,settings={},scope='global',supports={},variants=[],ids,borrow=null,build,formChoices}){
  let best=null;
  for(const cells of variants){
    const race=bondRace({data,account,quest,options:{},settings:{...settings,cells},scope,supports,build});
    for(const choice of formChoices??[undefined]){
      const r=race.bestFront(ids,borrow,choice);
      if(r&&(!best||r.score>best.score))best=r;
    }
  }
  return best;
}
// 只算一个三人组的羁绊上限（给后台线程用）。和 bondRace 里的算法是同一份。
export function bondUpper({data,account,quest,settings={},scope='global',supports={},build}){
  const race=bondRace({data,account,quest,options:{},settings,scope,supports,build});
  return {upper:race.upperNow,screen:race.screenUpper};
}
// upperAsync(ids) 给了的话，剪枝用的上限交给它在后台算，没算出来之前不剪（见 ensure / beaten）。
// 普通三面榜用第一名安排先后，满榜后用末位分数剪枝。其余流程保留 targetRank。
// 前 boardSize 名是羁绊榜，其余（被挤出的、本来就排不进的）进备选榜；找到打法但实际编成都没过的也进备选。
// 备选榜每条带 kind（用户 2026-12-11，页面按它决定给不给“手动核验”）：
//   below 打得过、羁绊排不进榜；layoutsFailed 基准队伍找到打法、实际编成没过；unsupported 这类编成不核对实际编成。
export function rankBoard(passed,failed,boardSize){
  const all=[...passed].sort((a,b)=>b.score-a.score);
  const board=all.slice(0,boardSize);
  const backup=[
    ...all.slice(boardSize).map((x,i)=>({...x,kind:'below',rank:boardSize+i+1,reason:`羁绊排第 ${boardSize+i+1} 名，榜只列前 ${boardSize} 名`})),
    ...[...failed].filter(x=>x.kind!=='layoutsFailed'||x.jobs!==0).sort((a,b)=>(b.score??-Infinity)-(a.score??-Infinity)),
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
// 主搜索只保留本分区最高羁绊那份实际编成的失败提示。只用于提名，绝不写进证明或 done。
// 绑定实际请求（关卡、前排、御主礼装、战斗设置、换算后的打法）、编成和原路线中的减冷却标记。
const layoutLimit=job=>job.req.plan.maxSims??1500; // plan_check.dart 里 planCheck 的默认值
function hintFingerprint(job,position) {
  const {ids,scope,layout,score}=job.result;
  const input=[1,position,ids,scope,layout,score,job.req,layoutLimit(job),job.route.turns.map(t=>t.cuts??[])];
  const canonical=JSON.stringify(input,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)
    ?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
  return createHash('sha256').update(canonical).digest('hex');
}
function compactFailure(job,position,p) {
  if(!p||p.ok!==false||p.fixedWeakHand!==true||p.budget||p.forced||p.cancelled||
      !Number.isSafeInteger(p.sims)||p.sims<0||
      !['damage','np','state'].includes(p.kind)||!Number.isInteger(p.failAt)||
      p.failAt<0||p.failAt>=job.req.plan.waves.length)return null;
  const hint={ok:false,fixedWeakHand:true,kind:p.kind,failAt:p.failAt,maxSims:layoutLimit(job),
    fingerprint:hintFingerprint(job,position)};
  if(typeof p.reason==='string')hint.reason=p.reason.slice(0,512);
  if(Number.isInteger(p.actor)&&p.actor>=0&&p.actor<3)hint.actor=p.actor;
  if(Number.isFinite(p.gap))hint.gap=p.gap;
  if(Number.isSafeInteger(p.sims)&&p.sims>=0)hint.sims=p.sims;
  return hint;
}
export function matchPrimaryHint(job,position,hint) {
  if(!job||!position||!hint||hint.maxSims!==layoutLimit(job))return null;
  const checked=compactFailure(job,position,hint);
  return checked&&checked.fingerprint===hint.fingerprint?checked:null;
}
// floor：参考打法的下限（排名分数，SPEC 第 10 节 2026-12-11）。给了就从一开始生效：只收分数严格高于它的结果，
// 上限不超过它（≤）的三人组直接跳过，实际编成也只核对高于它的。上限照旧是真的上限，所以不会丢掉比它高的解。
export function bondRace({data,account,quest,options,settings={},scope='global',balance=null,targetRank=1,boardSize=5,supports={},refineCodes=null,codeProfiles=[],build,atk=()=>null,upperAsync=null,backgroundWidth=8,maxTries=Infinity,floor=null,manualBest=null,manualLayout=false,onBackup=()=>{},onWin=()=>{},warn=()=>{}}) {
  if(!['global','front','back'].includes(scope))throw Error('scope 必须是 global、front 或 back');
  if(floor!=null&&typeof floor!=='number')throw Error('参考打法的下限必须是数');
  let low=Number.isFinite(floor)?floor:-Infinity;
  const q=data.quests.find(x=>x.id===quest.id),restr=q.r?.[quest.phase]??null;
  const ctx=searchSettings({account,settings,data,questId:q.id,phase:quest.phase});
  const s={...ctx.s,cells:Array.from({length:6},(_,i)=>ctx.s.cells?.[i]??null)},obj=bondObjective(s),cache=new Map(),wins=new Map();
  const stats={bounds:0,skipped:0,checks:0,unknown:0,improvements:0};
  if(!Number.isSafeInteger(targetRank)||targetRank<1)throw Error('目标名次必须为正整数');
  if(!Number.isSafeInteger(boardSize)||boardSize<1)throw Error('榜单名次数必须为正整数');
  let best=null,threshold=-Infinity,fullLine=-Infinity;
  stats.reused=0;stats.fixedFailed=0;
  const partialBounds=new Map();
  const proofCache=new Map(),ceilings=new Map(),side=new Map(),inflight=new Map();
  const reorderedFailures=new WeakSet();
  // 实际编成的羁绊都不高于参考打法的三人组：换打法、换御主礼装也一样（实际编成只看三人和找打法时的队伍），不再试
  const hopeless=new Set();
  const byId=new Map(data.servants.map(v=>[v.id,v]));
  const MAX_TRIES=maxTries; // 找到打法后最多照搬核对几种（去重后），默认不限
  // 实际编成里礼装按几级算（SPEC 第 10 节 2026-12-11）：锁定的按格子里填的；没锁定的己方礼装，培养面板勾了
  // “礼装等级 · 允许升级”时按账号里那张的突破次数能升到的最高等级，不勾按账号的等级（ceStats.js 的 ceUseLevel）。
  // 库存（ctx.inv.builds）里留的是账号那张的等级，培养清单要用；这里的排序、照搬匹配、同分挑强和实际队伍都按同一个等级。
  const ceOpts={raise:!!settings?.training?.limits?.ce,training:account.training};
  const useLv=b=>ceUseLevel(data,b,ceOpts);
  const battleCe=b=>({id:b.id,lv:useLv(b),limitBreak:b.limitBreak});
  // 相同攻击力的礼装也可能有不同效果。证明按完整配置复用。
  const bondIds=new Set(ctx.data.ces.filter(c=>c.bond).map(c=>c.id));
  const eventIds=new Set(ctx.data.ces.filter(c=>c.ev).map(c=>c.id));
  const stock=[...ctx.inv.builds].filter(([id,b])=>bondIds.has(id)&&s.ownedCE[id]!==false&&!b.locked)
    .sort((a,b)=>(atk(b[1].id,useLv(b[1]))??0)-(atk(a[1].id,useLv(a[1]))??0));
  // 助战格锁定的礼装（SPEC 第 10 节 2026-12-11）：战斗按格子里填的等级和突破，羁绊按填的满不满破。
  // 没满破时用 prepareSupport 换成只在这次羁绊求值里用的编号（效果取未满破的），上限和实际编成都按它算，上限仍是真的上限。
  const supSlots=q.kind==='grand'&&s.grandSupport2?2:1;
  const supportMlbOf=cells=>lockedSupportMlb(cells,supSlots);
  // 前排三格的礼装是不是编队里锁定的：己方格填了礼装或“不带”、“程序选人”格、助战格（精细降配和培养清单不动这些礼装）。
  // 按助战落位后的原始锁判断。照搬基准的临时匹配只写入 raw，不能变成用户锁。
  const ceLock=row=>[0,1,2].map(i=>{
    const c=row.cells[i],pin=c?.ces?.[0];
    return c?.kind==='support'||(pin!==undefined&&pin!=='auto');
  });
  const supported=q.kind!=='grand'&&!restr?.npcSupport&&!restr?.notes?.length&&
    (manualLayout||!restr?.front?.length&&!restr?.grand?.length);
  if(!supported)warn('此类编成继续保留基准路线，不使用实验羁绊剪枝');
  const fixedPins=lockedFront(s.cells), simulated=new Set(settings.simulatedFront??[]);
  const rearOwn=new Set(s.cells.slice(3).filter(c=>c?.kind==='own').map(c=>c.id));
  // 一份坐法只选一次外观。换位后按参战编号找回形态，借来的同名从者不限制己方后排。
  // 默认 build 里的外观只用于没有分支的调用；显式外观锁和账号再临上限在所有路径都生效。
  function arrangements(ids,formChoice){
    const out=[];
    for(const a of frontArrangements(ids,s.cells,scope,supports,s.supportLock)){
      // 限制重复的关卡，后排的合法候选也取决于实际借用者。
      if(restr?.uniqueSvtOnly&&a.borrow!=null){
        const at=a.order.indexOf(a.borrow);
        a.cells[at]={...a.cells[at],id:realOf(a.borrow)};
      }
      const looks=[];
      for(let i=0;i<3;i++){
        const c=a.cells[i],entity=a.order[i],borrow=c.kind==='support',id=realOf(entity);
        if(!borrow&&((s.ownedSvt?.[id]===false&&!simulated.has(id))||rearOwn.has(id)))break;
        const p=borrow?supports[entity]:build?.(id)??account.servants[id];
        const max=p?.limitCount??4,groups=byId.get(id)?.forms;
        const pin=s.battleForms?.[(borrow?'s':'o')+id]??(s.actualAppearance?max:null);
        const group=borrow?null:c.form??s.forms?.[id];
        const selected=formChoice?.[ids.indexOf(entity)]?.[borrow?'support':'own'];
        if(formChoice!=null&&selected==null)break;
        let look=selected??pin??p?.battleForm??max;
        const allowed=x=>Number.isInteger(x)&&x>=0&&(x<=4?x<=max:s.costumes?.includes(x));
        if(!allowed(look)||pin!=null&&pin!==look)break;
        let form=groups?.findIndex(f=>f.appearances?.some(x=>(x.lc??x.costume)===look))??-1;
        if(groups?.length===1&&!groups[0].appearances?.length&&look<=4)form=0;
        // 旧数据只提供羁绊形态分组时，锁定的组取其中已解锁的一种外观。
        if(group!=null&&form!==group&&selected==null&&pin==null&&p?.battleForm==null){
          const first=groups?.[group]?.appearances?.map(x=>x.lc??x.costume).find(allowed);
          if(first!=null){look=first;form=group}
        }
        if(group!=null&&form!==group)break;
        if(form<0&&(groups?.length>1||look>4))break;
        if(!borrow&&form>=0&&groups.length>1)a.cells[i]={...c,form};
        looks.push(look);
      }
      if(looks.length===3)out.push({...a,looks});
    }
    return out;
  }
  // 实际结果保留具体战斗外观。形态分组相同的两个外观也可能有不同技能或宝具。
  function restoreLayout(cells,looks,input){
    // buildInput 会把全局锁定的形态压到下标 0。交给页面或其他计算器时还原原下标。
    return ctx.inv.restore(cells).map((c,i)=>{
      if(!c)return c;
      const form=c.kind==='own'?input.servants[c.id]?.formIdxMap?.[c.form]:null;
      return {...c,...(form!=null&&{form}),...(i<3&&{battleForm:looks[i]})};
    });
  }
  // raw / input 是羁绊求值用的编号（锁了未满破的助战礼装是临时编号），layout 换回实际礼装；unprep 把 raw 换回来
  function solve(a,n=1){
    const p=prepareSupport(ctx.data,{...s,cells:a.cells,topN:n,supportMlb:supportMlbOf(a.cells)});
    const b=buildInput(p.data,p.settings,restr);
    if(b.error){if(manualLayout)warn(b.error);return null}
    const res=optimize(b.inp); // 剪枝需要可靠的羁绊上界，单次配装计算不设时限。
    if(res.error||res.stats?.timedOut&&!res.results?.length){if(manualLayout&&res.error)warn(res.error);return null}
    return res.results.map((r,i)=>{
      const v=evaluateLayout(b.inp,r.layout);
      if(v.problems.length||v.value!==r.score||!Number.isSafeInteger(r.score))throw Error('羁绊编成核对失败');
      return {...a,exact:!res.stats?.timedOut,bestForFront:i===0&&!res.stats?.timedOut,score:r.score,layout:restoreLayout(p.restore(r.layout.cells),a.looks,b.inp),raw:r.layout.cells,input:b.inp,unprep:p.restore};
    });
  }
  // 保留“哪位从者实际使用哪一张礼装”，忽略携同礼装整体换位。
  // 相同的锁定副本在库存里有不同内部编号，须先还原等级、满破和真实 ID。
  // 固定打法的手动核验仍按用户指定的格子，不复用这里的搜索顺序。
  function distinctSeats(ids,choice){
    const seats=arrangements(ids,choice);
    if(seats.length<2)return seats;
    const used=new Set();
    return seats.filter(({order,cells,borrow,looks})=>{
      const sig=ids.map(id=>{
        const i=order.indexOf(id),c=cells[i],pin=c.ces?.[0];
        const b=c.kind==='support'?lockedCeBuild(c,0):ctx.inv.builds.get(pin);
        return [id===borrow,looks[i],b?[b.id,useLv(b),b.limitBreak]:pin??(pin===null?'none':'auto')];
      });
      const key=JSON.stringify(sig);
      if(used.has(key))return false;
      used.add(key);return true;
    });
  }
  function bounds(ids,formChoice,compact=false){
    const key=branchKey(ids,formChoice);
    const cacheKey=compact?key+"|search":key;
    if(cache.has(cacheKey))return cache.get(cacheKey);
    let certain=supported,top=[];
    if(supported)for(const a of compact?distinctSeats(ids,formChoice):arrangements(ids,formChoice)){
      try{
        stats.bounds++;
        const rows=solve(a);
        if(rows?.length){
          const first=rows[0];
          // 缓存跟随这一种借法、站位和形态。不同借法可能共用相同的出手顺序。
          top.push({...first,rear:{ceiling:first.exact?first.score:Infinity,byFront:new Map()}});
        }
        if(!rows||rows.length&&!rows[0].exact)certain=false;
      }
      catch(e){certain=false;warn(e.message)}
    }
    top.sort((a,b)=>b.score-a.score);
    const result={top,upper:certain?(top[0]?.score??-Infinity):Infinity};
    if(cache.size>=12)cache.delete(cache.keys().next().value);
    cache.set(cacheKey,result);partialBounds.delete(key);ceilings.set(key,Math.min(ceilings.get(key)??Infinity,result.upper));return result;
  }
  // 固定这三名参战者。只在合法的己方／助战站位之间取最大值；后排和礼装仍按用户设置优化。
  // 后台只返回分数，不留存完整布局。任一合法站位未算清时，整组暂不能剪。
  function screenUpper(ids,line=Infinity,progress=null,formChoice){
    if(!supported)return Infinity;
    const seats=distinctSeats(ids,formChoice);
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
  const upperNow=(ids,formChoice)=>screenUpper(ids,Infinity,null,formChoice);
  // 锁定三人的合法座次至多一个。相同的六格、形态组和礼装锁复用羁绊上界，
  // 助战的身份、练度、宝具和实际战斗必须按这次借的人再算。
  const fixedScores=new Map();
  function fixedUpper(ids,choice){
    if(!fixedPins||!supported)return Infinity;
    const rows=arrangements(ids,choice);
    let upper=-Infinity;
    for(const a of rows){
      const key=JSON.stringify(a.cells);
      if(!fixedScores.has(key)){
        try{
          stats.bounds++;
          const res=solve(a);
          if(!res||res.length&&!res[0].exact)return Infinity;
          fixedScores.set(key,res[0]?.score??-Infinity);
        }catch(e){warn(e.message);return Infinity}
      }
      upper=Math.max(upper,fixedScores.get(key));
    }
    ceilings.set(branchKey(ids,choice),upper);
    return upper;
  }
  // 分数是整数。普通榜首允许同分，用户启用的参考打法要求严格超过。
  const required=(ids,choice)=>Math.max(leader(),low+1,choice==null?-Infinity:(wins.get(trioKey(ids))?.score??-Infinity)+1);
  const known=(ids,formChoice)=>{
    const key=branchKey(ids,formChoice);
    return ceilings.has(key)||(partialBounds.has(key)&&partialBounds.get(key).best>=required(ids,formChoice));
  };
  // 让这一组的上限算出来。有后台入口就交给后台，同一组只算一次。
  function ensure(ids,formChoice){
    const key=branchKey(ids,formChoice);
    if(known(ids,formChoice))return Promise.resolve();
    if(!upperAsync){bounds(ids,formChoice);return Promise.resolve()}
    let p=inflight.get(key);
    if(!p){
      p=Promise.resolve().then(()=>upperAsync(ids,balance&&!balance.stats?.slow?Infinity:required(ids,formChoice),partialBounds.get(key),...(formChoice==null?[]:[formChoice]))).then(u=>{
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
  function beaten(ids,formChoice){
    const key=branchKey(ids,formChoice);
    if(hopeless.has(key))return true;
    // 上限还没算出来（后台在算）时不剪。
    const line=balance && boardSize>1 ? Math.max(fullLine,low+1,formChoice==null?-Infinity:(wins.get(trioKey(ids))?.score??-Infinity)+1) : required(ids,formChoice);
    const u=ceilings.get(key);
    if(u===-Infinity)return true;
    if(!Number.isFinite(line))return false;
    if(u===undefined)return upperAsync?false:bounds(ids,formChoice).upper<line;
    return u<line;
  }
  // 一套已知攻击力的全队羁绊礼装只选一次位置，不对后排作全排列。
  function dress(row,plan){
    const free=row.raw.map((c,i)=>{
      const pin=row.cells[i]?.ces?.[0],id=c?.ces?.[0];
      return c?.kind==='own'&&(pin===undefined||pin==='auto')&&row.input.ceEff[id]?.to!=='self';
    });
    const attack=row.layout.map(c=>{
      const b=c?.ceBuilds?.[0];
      return b?atk(b.id,useLv(b)):c?.ces?.[0]!=null?null:0;
    });
    const roles=attackRoles(plan);
    const rearrange=order=>{
      if(order.every((j,i)=>i===j))return row;
      const cells=row.raw.map((c,i)=>order[i]===i?c:{...c,ces:[row.raw[order[i]].ces[0],...c.ces.slice(1)]});
      const v=evaluateLayout(row.input,{cells});
      if(v.problems.length||v.value!==row.score)return null;
      const layout=restoreLayout(row.unprep(structuredClone(cells)),row.looks,row.input);
      // 仅在前排内交换全队礼装，不改变可用于后排的库存和最优分。
      const bestForFront=row.bestForFront&&order.slice(0,3).every(j=>j<3);
      return {...row,raw:cells,layout,scoreDetails:v,bestForFront};
    };
    if(free.every((f,i)=>!f||Number.isFinite(attack[i]))){
      const order=bestFrontOrder(free,attack,roles);
      return [rearrange(order)??row];
    }
    // 老数据缺少攻击力曲线，不能按零攻击淘汰。仅区分实际前排，后排不重复。
    const out=[],seen=new Set(),order=free.map((_,i)=>i);
    function visit(i){
      if(i===3){
        const sig=order.slice(0,3).map(j=>row.raw[j].ces[0]).join('/');
        if(!seen.has(sig)){
          const v=rearrange(order);
          if(v){seen.add(sig);out.push(v)}
        }
        return;
      }
      for(let j=i;j<order.length;j++)if(i===j||free[i]&&free[j]){
        [order[i],order[j]]=[order[j],order[i]];
        visit(i+1);
        [order[i],order[j]]=[order[j],order[i]];
      }
    }
    visit(0);
    return out;
  }
  // 排名和参考线比较之前，以真正出战的三个格子为准。上界首选本身已经最优。
  function bestRear(row) {
    const {ceiling, byFront} = row.rear;
    const front = row.raw.slice(0, 3);
    // 保留内部副本号，区分同名礼装的等级、突破和助战。空着的格子也锁定。
    const key = JSON.stringify(front.map(c => [c.kind, c.id, c.form, c.ces]));
    if (row.bestForFront || row.score === ceiling) {
      byFront.set(key, {score:row.score, cells:row.raw.slice(3)});
      return row;
    }
    let best = byFront.get(key);
    if (!best) {
      const input = { ...row.input, topN: 1, cells: [...front, ...row.input.cells.slice(3)] };
      const res = optimize(input);
      const choice = res.results?.[0];
      if (!choice || res.stats?.timedOut || choice.score < row.score || choice.score > ceiling)
        throw Error('按实际前排计算后排羁绊失败，请检查编成限制');
      best = {score:choice.score, cells:choice.layout.cells.slice(3)};
      byFront.set(key, best);
    }
    if (best.score === row.score) return row;
    const raw = [...front, ...best.cells];
    const scoreDetails = evaluateLayout(row.input, {cells: raw});
    if (scoreDetails.problems.length || scoreDetails.value !== best.score)
      throw Error('后排羁绊与六人编成不一致');
    const layout = restoreLayout(row.unprep(raw), row.looks, row.input);
    return { ...row, raw, layout, scoreDetails, score: best.score };
  }
  function placementOf(row,team){
    return row.layout.map((c,i)=>{
      const pin=row.cells[i]?.ces?.[0],id=row.raw[i]?.ces?.[0];
      const b=c?.ceBuilds?.[0];
      const ce=i<3?team[i]?.ce:b?battleCe(b):c?.ces?.[0]?{id:c.ces[0]}:null;
      return {kind:c?.kind,id:c?.id??team[i]?.svtId,ce:ce??null,
        ...(ce&&eventIds.has(ce.id)&&{eventCe:true}),
        atk:ce?.lv?atk(ce.id,ce.lv):ce?null:0,
        free:c?.kind==='own'&&(pin===undefined||pin==='auto')&&!b?.locked&&row.input.ceEff[id]?.to!=='self'};
    });
  }
  function movedJob(job,order,manual=false){
    const r=job.result,placement=moveEquipment(r.placement,order);
    const team=moveTeam(r.team,placement),layout=moveLayout(r.layout,order);
    const req={...job.req,team},result={...r,team,layout,placement,manualPlacement:manual};
    return {...job,req,result,same:false,sig:JSON.stringify([battleId(team),req.mysticCode,req.plan])};
  }
  // 验算用的队伍：把找打法时的那支队伍原样拿来，只把礼装换成这份编成里的实际礼装。
  // 从者、等级、技能、再临形态……礼装以外一概不动（用户 2026-12-10：“除了礼装变了以外，其他任何东西都不变”）。
  // 以前这里是照编成重新拼一支队伍（形态取自羁绊编成），拼出来的形态可能和找打法时不同，是错的。
  function realTeam(row,ids,baseline){
    // 不能把模拟满配默认为实际助战。前排助战必须由调用者明确给出。
    if(row.borrow!=null&&!supports[row.borrow])return null;
    const pinned=supportOf(s)?.id;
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
        return {...p,support:true,battleForm:row.looks[i]};
      }
      const base=baseline?.[ids.indexOf(row.order[i])];
      if(!base||base.svtId!==row.order[i])throw Error('找不到找打法时的这位从者');
      const ce=c.ceBuilds?.[0];
      if(c.ces[0]!=null&&!ce)throw Error('缺少实际礼装副本');
      const {ce:drop,...rest}=base;
      if((rest.battleForm??rest.limitCount??4)!==row.looks[i])rest.battleForm=row.looks[i];
      // 只交 { id, lv, limitBreak }，和找打法时的写法一样（battleId 才对得上）
      return ce?{...rest,ce:battleCe(ce)}:rest;
    });
  }
  // 硬检查：己方练度不变。外观来自本分支，外观有变必须重新核验，不能复用基准结果。
  const sameButCe=(team,expect,skip,looks)=>{
    const strip=t=>JSON.stringify(t,(k,v)=>k==='ce'?undefined:v);
    return team.every((t,i)=>(t.battleForm??t.limitCount??4)===looks[i]&&
      (i===skip||strip({...t,battleForm:looks[i]})===strip({...expect[i],battleForm:looks[i]})));
  };
  // 找到打法以后：这三个人的实际编成按羁绊从高到低，把这条打法完全照搬（技能、目标、宝具、指令卡都不变）
  // 同一三人按实际借用身份各试一份。低分先过可先入榜，后面仍核对所有能继续提分的编成。
  const completed = new Map();
  // 运行中只能提高参考下限。已剪掉的组没有保留队列，降低下限需要重新开算。
  function raiseFloor(score){
    if(!Number.isSafeInteger(score))throw Error('参考打法的排名分数无效');
    if(score<low)throw Error('本轮已有更高的参考打法。要降低参考下限，请重新计算。');
    if(score===low)return;
    low=score;
    for(const [key,w] of wins)if(w.score<=low)wins.delete(key);
    for(const [key,c] of completed)if(c.score!=null&&c.score<=low)completed.delete(key);
    // 未取得羁绊分数的记录不能按 0 处理。
    for(const [key,b] of side)if(Number.isFinite(b.score)&&b.score<=low)side.delete(key);
    const order=[...wins.values()].sort((a,b)=>b.score-a.score);
    best=order[0]??null;
    threshold=order[targetRank-1]?.score??-Infinity;
    fullLine=order[boardSize-1]?.score??-Infinity;
  }
  async function accept(ids,route,mc,ask,expired,baseline,formChoice,defer,onVerified){
    if(!verified(route) && !isCandidate(route))return false;
    const key=branchKey(ids,formChoice),trio=trioKey(ids);
    const canImprove=score=>score>low&&score>(wins.get(trio)?.score??-Infinity);
    // 备选榜的一条。layoutsFailed 带上路线和已有确定结论的实际编成（指纹），手动核验要用（用户 2026-12-11）
    const keep=(x)=>{
      const branch=formChoice==null?{}:{formChoice};
      const improveOver=wins.get(trio)?.score;
      side.set(x.position ? key+'|'+x.position : key,{ids,scope,mysticCode:mc,level:route.level,route:{...routeOf(route),...branch,...(Number.isFinite(improveOver)&&{improveOver})},...branch,...x,preview:hintPlanOf(x.route??route,ids,ids)});
      if(x.kind==='layoutsFailed')onBackup();
    };
    if(!supported){
      const plan=fixedPlan(route,ids,ids,options.critAll??42);
      Object.assign(plan,{critFocus:options.critFocus??25,repairMulti:isCandidate(route)});
      const req={mode:'planCheck',quest,team:baseline,mysticCode:mc,options,plan};
      const checked=verified(route)?route:await tryLayout({req,sig:JSON.stringify(req),route},ask);
      if(verified(checked)){
        completed.set(key,{plan:checked});
        onVerified?.(checked,false);
        keep({kind:'unsupported',score:null,bond:null,level:checked.level,route:routeOf(checked),reason:'战斗打法已复核，此模式仅记录打法'});
      }else keep({kind:'unsupported',score:null,bond:null,reason:checked?.reason??'清场候选待复核'});
      return false;
    }
    const {jobs,cut,upper}=layoutJobs(ids,route,mc,baseline,null,null,formChoice);
    // 实际编成都不高于参考打法：这组怎么打都进不了榜，以后跳过（不进备选榜，和按上限剪掉的一样）
    if(!jobs.length&&cut>0&&upper<=low){hopeless.add(key);return false}
    const positions=new Map(),first=[],rest=[],borrowers=new Set();
    // 站位分区仍是前排、后排。每个分区内部保留原顺序和原来的次数额度。
    for(const job of jobs){
      const helper=job.req.team.find(t=>t.support);
      const position=helper?'front':'back',who=helper?.svtId??null;
      if(!positions.has(position))positions.set(position,{position,group:[],attempted:new Set(),done:new Set(),failHint:null});
      const part=positions.get(position);
      part.group.push(job);
      (borrowers.has(who)?rest:first).push({job,part});
      borrowers.add(who);
    }
    if(!positions.size){
      // 没有实际队伍，手动核验也没有输入。只缓存确知无编成的结论。
      if(upper===-Infinity)hopeless.add(key);
      return false;
    }
    async function check({job,part},execute){
      if(!canImprove(job.result.score))return;
      let plan;
      if(job.same&&verified(route)){stats.reused++;plan=route}
      else{
        plan=proofCache.get(job.sig);
        if(!plan){
          if(expired()||part.attempted.size>=MAX_TRIES)return;
          part.attempted.add(job.sig);
          plan=await tryLayout(job,execute);
        }
      }
      if(proofCache.has(job.sig))part.done.add(job.sig);
      if(!canImprove(job.result.score))return;
      if(!plan||!verified(plan)){
        if(job===part.group[0]&&!reorderedFailures.has(plan))part.failHint=compactFailure(job,part.position,plan);
        return;
      }
      const proof=await simplifyMaster(job,plan,execute,expired);
      if(!canImprove(job.result.score))return;
      completed.set(key,{plan:proof,score:job.result.score});
      publish(job.result,proof);
      onVerified?.(proof,true);
    }
    let next=0,closed=false;
    function close(){
      if(closed)return;
      closed=true;
      for(const {position,group,attempted,failHint,done:finished} of positions.values()){
        const top=group[0].result;
        if(!canImprove(top.score))continue;
        const eligible=group.filter(j=>canImprove(j.result.score));
        const tried=eligible.filter(j=>attempted.has(j.sig)).length;
        const done=eligible.filter(j=>finished.has(j.sig)||proofCache.has(j.sig)).map(j=>digest(j.sig));
        // 备选预览沿用原顺序。实际编成可能移动站位或把自有编号改借为助战。
        const opening=ids.map(id=>{
          const t=top.team.find(m=>m.svtId===realOf(id)&&(!fixedPins||!!m.support===isSupportEntity(id)));
          return t?.battleForm??t?.limitCount??null;
        });
        keep({kind:'layoutsFailed',placement:top.placement,position,score:top.score,bond:top.bond,opening,support:top.support,tried,jobs:eligible.length,...(failHint&&{failHint}),
          left:eligible.length-done.length,done,reason:eligible.length>done.length
            ? `已组成 ${eligible.length} 种实际编成，还有 ${eligible.length-done.length} 种未取得确定结论`
            : `已核完 ${eligible.length} 种实际编成，原打法均未通过`});
      }
    }
    // 剩余编成仍按原分数降序。分段核验可以换引擎，不保留已退役引擎的请求入口。
    const more=()=>next<rest.length&&canImprove(rest[next].job.result.score);
    async function resume(execute,quota){
      while(!closed&&more()&&!expired()&&quota>0){
        quota--;
        await check(rest[next++],execute);
      }
      if(!closed&&more()&&!expired())return false;
      close();return true;
    }
    for(const slot of first)await check(slot,ask);
    // 首轮已经刷新榜首时，另一站位若还能提分，立即再核一份。
    // 避免它排在几十个同站位的换装之后，其他分支仍按原分数顺序续核。
    const win=wins.get(trio);
    if(win&&win===best&&completed.get(key)?.score===win.score&&!expired()){
      const opposite=win.team.some(t=>t.support)?'back':'front';
      const i=rest.findIndex(({part,job})=>part.position===opposite&&canImprove(job.result.score));
      if(i>=0)await check(rest.splice(i,1)[0],ask);
    }
    if(more()&&!expired()&&defer?.({resume,close}))return completed.has(key);
    await resume(ask,Infinity);
    return completed.has(key);
  }
  // 对已通过的真实编成最多额外核验一次。自动搜索允许修正错色，手动核验保持用户选定的御主礼装。
  async function simplifyMaster(job, proof, ask, expired, automatic=true) {
    if (expired()) return proof;
    const code = codeProfiles.find(c => c.id === job.req.mysticCode?.id);
    const effects = code?.effects ?? [];
    const cuts = new Set(effects.filter(e => e.key.startsWith('shortenSkill|') &&
      effects.every(other => other.slot !== e.slot || other.key.startsWith('shortenSkill|'))).map(e => e.slot));
    const cut=cuts.size&&proof.turns.some(t => t.skills.some(a => a.mc != null && cuts.has(a.mc)));
    if(!cut&&(!automatic||!code||!proof.turns.some(t=>t.skills.some(a=>a.mc!=null))))return proof;
    const slots = [0,1,2];
    const plan = {...job.req.plan,...fixedPlan(proof,slots,slots,options.critAll??42)};
    const match=!cut&&alignedCode(codeProfiles,code,plan);
    if(!cut&&!match)return proof;
    if(cut)for (const t of plan.fixedTurns) t.skills = t.skills.filter(a => a.mc == null || !cuts.has(a.mc));
    const req = match ? {...job.req,plan:match.plan,mysticCode:{id:match.code.id,level:match.code.level??10}} : {...job.req,plan};
    try {
      const q = await ask(req);
      if(!q?.ok||!q.plan?.fixedWeakHand||q.plan.budget||!verified(q.plan))return proof;
      if(match){
        job.result.mysticCode={...req.mysticCode,name:match.code.name};
        return {...q.plan,mysticCode:job.result.mysticCode};
      }
      return q.plan;
    } catch { return proof; } // 可选化简失败时仍保留已经通过的打法。
  }
  // 备选榜的手动核验（用户 2026-12-11）：只给“基准队伍找到打法、实际编成都没过”的三人组，用户点了才跑，不限时，expired() 为真就停。
  // 照搬分批补齐，先给最高分编成一次修补与原分工深搜。不同编成和礼装在完整请求之间轮换。
  // left 记录还有几份实际编成没有搜完全部勾选礼装。started 是已经开始重排的编成数。
  async function recheck(ids,route,mc,execute,expired,baseline,{placementChange,done=[],onProgress=()=>{},position=null,varyNp=position!=null,alternatives=[],includeOriginal=true,teamEffects,forecast,formChoice=route?.formChoice}={}){
    if(!supported)throw Error('这类编成不核对实际编成，不能手动核验');
    if(!verified(route)&&!isCandidate(route))throw Error('这条打法没有在基准队伍上通过，不能手动核验');
    const key=branchKey(ids,formChoice),trio=trioKey(ids);
    const {jobs:all,cut}=layoutJobs(ids,route,mc,baseline,null,position,formChoice);
    // 同组已有低分通过时，手动核验只追该组更高的实装，不据此设置全局剪枝线。
    let original=all.filter(j=>(!Number.isSafeInteger(route.improveOver)||j.result.score>route.improveOver)&&
      (!position||(j.req.team.some(t=>t.support)?'front':'back')===position));
    if(placementChange){
      const base=original.find(j=>signature(j.result.placement)===placementChange.key);
      if(!base)throw Error('这份编成或礼装已变化，请重新展开备选榜');
      original=[movedJob(base,placementChange.order,true)];
      done=[];
    }
    const primaryHint=includeOriginal?matchPrimaryHint(original[0],position,route.failHint):null;
    const outfits=[...(includeOriginal?[mc]:[]),...alternatives.filter(c=>c.id!==mc?.id)];
    if(!outfits.length)throw Error('请至少选择一件御主礼装');
    const known=new Set(includeOriginal?done:[]);
    let checks=0,copied=0,unsure=0,broken=0,passed=null,deep=0;
    const started=new Set(),finished=new Map();
    const ask=q=>{checks++;return execute(q)};
    const alternate=alternateAsk(ask);
    // 换衣清掉旧衣服的操作、冷却提示与原打法直接复用标志。只为已轮到的编成构造请求。
    const stripped={...route,turns:route.turns.map(t=>({...t,cuts:[]}))};
    function redress(job,outfit){
      const plan={...job.req.plan,fixedTurns:job.req.plan.fixedTurns.map(t=>({...t,skills:t.skills.filter(a=>a.mc==null)}))};
      const req={...job.req,mysticCode:outfit,plan};
      return {...job,req,result:{...job.result,mysticCode:outfit},sig:JSON.stringify(req),same:false};
    }
    const jobs=includeOriginal?original:original.map(job=>redress(job,outfits[0]));
    const firstRoute=includeOriginal?route:stripped;
    let diagnosis=primaryHint;
    let early=false,late=false,pending=null;
    async function suggest(f,after=false){
      if(expired()||!varyNp||!f||reorderedFailures.has(f)||passed||(after?late:early))return;
      if(after)late=true;else early=true;
      let suggestion;
      try{
        suggestion=after&&pending?pending:nextRepair({job:jobs[0],route:firstRoute,failure:f,outfits,codeProfiles,late:after});
      }catch(e){warn('跳过附加建议，继续原核验：'+e.message);return}
      if(!suggestion)return;
      if(!after&&suggestion.defer){pending=suggestion;return}
      const req={...suggestion.req,plan:{...suggestion.req.plan,maxSims:RECHECK_SIMS}};
      const actual=outfits.findIndex(x=>x?.id===req.mysticCode?.id);
      onProgress({stage:'search',checks,layout:1,of:jobs.length,action:suggestion.kind,
        outfit:actual+1,outfits:outfits.length,code:req.mysticCode?.id??null});
      let q;
      try{q=await ask(req)}catch(e){
        if(!expired()){broken++;warn('附加建议未完成，继续原核验：'+e.message)}
        return;
      }
      if(expired())return;
      const p=q?.plan;
      if(q?.ok&&!q.cancelled&&p?.fixedWeakHand&&!p.budget&&!p.prefixOnly&&!p.cancelled&&
         verified(p)&&p.waves.length===req.plan.waves.length&&p.waves.every(w=>w.level==='np'||w.level==='any')){
        passed={job:suggestion.job,plan:p};
      }else if(!q?.ok||p?.budget)unsure++;
    }
    const tell=(stage,i,index)=>onProgress({stage,checks,layout:i+1,of:jobs.length,
      ...(outfits.length>1&&{outfit:index+1,outfits:outfits.length,code:outfits[index]?.id??null})});
    let sprintDone=false;
    async function repair(){
      if(sprintDone||!varyNp||!jobs.length||expired()||passed)return;
      sprintDone=true;
      try{
        passed=await sprint({jobs,route:firstRoute,diagnosis,outfits,codeProfiles,data,atk,expired,teamEffects,warn,maxSims:RECHECK_SIMS,
          ask,forecast,
          proof:verified,asFixed:p=>fixedPlan(p,[0,1,2],[0,1,2],options.critAll??42),
          progress:p=>onProgress({...p,stage:'repair',of:jobs.length,checks,
            outfit:outfits.findIndex(o=>(o?.id??null)===p.code)+1,outfits:outfits.length})});
      }catch(e){
        if(!expired())warn('优先修补未完成，沿用完整搜索。'+e.message);
      }
    }
    async function copy(job,i,index,trialRoute){
      if(job.same&&verified(trialRoute)){passed={job,plan:trialRoute};return}
      tell('finish',i,index);
      const req={...job.req,plan:{...job.req.plan,maxSims:RECHECK_SIMS}};
      const plan=await tryLayout({req,sig:JSON.stringify([job.sig,RECHECK_SIMS]),route:trialRoute},ask);
      if(verified(plan)){passed={job,plan};return}
      if(expired())return;
      copied++;
      if(!plan||plan.budget)unsure++;
      if(!i&&!index&&plan&&!plan.budget&&!reorderedFailures.has(plan)){
        diagnosis=plan;
        await suggest(plan);
      }
    }

    // 仅原礼装可跳过上次已经确认的编成。每次最多补两份未决，不让长串照搬占满首轮。
    let cursor=0;
    async function copyBatch(limit){
      while(cursor<jobs.length&&limit&&!passed&&!expired()){
        const i=cursor++,job=jobs[i];
        if(known.has(digest(job.sig)))continue;
        await copy(job,i,0,firstRoute);
        limit--;
      }
    }

    const plan0={critFocus:options.critFocus??25,critAll:options.critAll??42,proposalOnly:true,...RECHECK_SEARCH};
    // 每条流只保留自己的编成、宝具分工和进度。引擎不支持中途续算，因此一次搜索与紧随的证明不可拆开。
    async function* search(i,index,stream){
      const outfit=outfits[index],lead=!i&&!index;
      const job=index?redress(original[i],outfit):jobs[i];
      const trialRoute=index?stripped:firstRoute;
      if(index){
        await copy(job,i,index,trialRoute);
        if(passed||expired())return;
      }
      const base=job.req.plan;
      const allocations=varyNp?[base,...changedNpPlans(base)]:[base];
      started.add(i);
      tell('search',i,index);
      let actualChanges=0,step=0;
      const deepRequest=k=>k<allocations.length?{mode:'planSearch',quest,team:job.req.team,mysticCode:outfit,options,
        plan:{...plan0,waves:allocations[k].waves}}:null;
      for(const candidate of allocations.slice(1)){
        if(expired())return;
        // 换装后先保留末面所有直接换手、单双宝具与先后顺序的机会。
        // changedNpPlans 从末面向前枚举。轮到前面的调整时，先用原分工重排一次技能。
        if(!lead&&step===0&&candidate.waves.at(-1).np.join('/')===base.waves.at(-1).np.join('/')){
          await deepAttempt(step++);
          if(passed||expired())return;
          yield;
          tell('search',i,index);
        }
        const req={...job.req,plan:{...candidate,maxSims:RECHECK_SIMS}};
        const alt=await tryLayout({req,sig:JSON.stringify(req),route:trialRoute},alternate);
        if(verified(alt)){passed={job,plan:alt};return}
        if(lead&&!early){
          if(!diagnosis&&alt?.ok===false&&!alt.prefixOnly&&!alt.budget&&!reorderedFailures.has(alt)
            &&alt.failAt<candidate.waves.findIndex((w,k)=>w!==base.waves[k]))diagnosis=alt;
          await suggest(diagnosis);
          if(passed||expired())return;
        }
        if(alt?.prefixOnly)continue;
        actualChanges++;
        // 首份保留原有换手与短试顺序。其他份后续的换手每四次轮换。
        if(lead&&!sprintDone&&(actualChanges>=4||diagnosis&&diagnosis.kind!=='damage')){
          await repair();
          if(passed||expired())return;
          tell('search',i,index);
        }else if(!lead&&step>0&&actualChanges%4===0){
          yield;
          tell('search',i,index);
        }
      }
      if(lead&&!sprintDone)await repair();
      // 只预告确定会出现的独立深搜，不并发操作迭代器或读写前缀证明。
      if(forecast)stream.peek=offset=>deepRequest(step+offset);
      while(step<allocations.length){
        await deepAttempt(step++);
        if(passed||expired())return;
        if(step<allocations.length)yield;
      }
      async function deepAttempt(step){
        if(passed||expired())return;
        if(lead&&step===1)await suggest(diagnosis,true);
        if(passed||expired())return;
        if(varyNp)onProgress({stage:'deep',checks,layout:i+1,of:jobs.length,
          outfit:index+1,outfits:outfits.length,code:outfit?.id??null,step:step+1,steps:allocations.length});
        deep++;
        forecast?.(upcoming(stream));
        const q=await ask(deepRequest(step));
        let plan=q.plan;
        if(q.ok&&isCandidate(plan)&&!verified(plan)&&!expired()){
          const slots=[0,1,2],fixed=fixedPlan(plan,slots,slots,options.critAll??42);
          const req={...job.req,plan:{...fixed,critFocus:options.critFocus??25,repairMulti:true,maxSims:RECHECK_SIMS}};
          plan=await tryLayout({req,sig:JSON.stringify(req),route:plan},ask);
        }
        if(!q.ok){broken++;warn(q.error??'引擎没有给出结果')}
        if(q.ok&&verified(plan)){passed={job,plan};return}
      }
      finished.set(i,(finished.get(i)??0)+1);
    }

    // 按编成下标与礼装下标之和依次入队。每轮新增一条，已有的每条前进一步。
    // 编成 i 入队前，首选礼装至少已照搬到 i。旧的不换手接口保持先全部照搬的顺序。
    const active=[];
    let nextAdmission=null;
    function* upcoming(current){
      const start=active.indexOf(current);
      for(let k=0;k<5;k++){
        if(k===1&&nextAdmission){
          // 下一轮先加入的编成会先试原分工。提前准备，不据此跳过照搬或换手。
          const [i,index]=nextAdmission,req=jobs[i].req;
          yield {mode:'planSearch',quest,team:req.team,mysticCode:outfits[index],options,
            plan:{...plan0,waves:req.plan.waves}};
        }
        for(let i=k?active.length-1:start-1;i>=0;i--){
          const req=active[i].peek?.(i<start?k:k-1);
          if(req)yield req;
        }
      }
    }
    async function round(){
      for(let n=active.length-1;n>=0&&!passed&&!expired();n--){
        if((await active[n].iterator.next()).done)active.splice(n,1);
      }
    }
    if(!varyNp)await copyBatch(Infinity);
    for(let sum=0;sum<jobs.length+outfits.length-1&&!passed&&!expired();sum++){
      const end=Math.min(sum,jobs.length-1);
      for(let i=Math.max(0,sum-outfits.length+1);i<=end&&!passed&&!expired();i++){
        if(varyNp)await copyBatch(2);
        if(passed||expired())break;
        if(forecast){
          const next=i<end?sum:sum+1;
          const row=i<end?i+1:Math.max(0,next-outfits.length+1);
          nextAdmission=row<jobs.length?[row,next-row]:null;
        }
        const stream={};stream.iterator=search(i,sum-i,stream);active.push(stream);
        await round();
      }
    }
    while(active.length&&!passed&&!expired())await round();
    if(passed){
      const {job}=passed;
      const plan=await simplifyMaster(job,passed.plan,ask,expired,false);
      side.delete(position?key+'|'+position:key);
      if(job.result.score>(wins.get(trio)?.score??-Infinity))completed.set(key,{plan,score:job.result.score});
      publish(job.result,plan);
      return {ok:true,win:wins.get(trio)};
    }
    const stopped=expired(),searched=[...finished.values()].filter(n=>n===outfits.length).length;
    const left=jobs.length-searched;
    const head=`实际战斗配置去重后有 ${jobs.length} 种`;
    const notes=[unsure&&`照搬原打法仍有 ${unsure} 种没有确定结论`,broken&&`重新找打法时引擎出错 ${broken} 次`].filter(Boolean);
    const reason=!jobs.length?(cut>0?'实际编成的羁绊都不高于参考打法':'没有凑得出来的实际编成'):
      stopped?`已停止：${head}，照搬原打法核对了 ${copied} ${outfits.length===1?'种':'次'}，已开始重排 ${started.size} 种，发起深搜 ${deep} 次，${left} 种还没搜完全部所选礼装`:
      `手动核验没有通过：${head}，照搬原打法和用实际礼装重新找打法都没有找到能过的`+(notes.length?`（${notes.join('；')}）`:'');
    return {ok:false,reason,tried:checks,jobs:jobs.length,left,started:started.size,deep,stopped};
  }
  // 这三个人的实际编成（按羁绊从高到低、战斗配置相同的只留一份），每份照搬这条打法的核对请求
  function layoutJobs(ids,route,mc,baseline,requested=null,position=null,formChoice=route?.formChoice,{fixedFirst=false}={}){
    // 编辑器已明确指定前排每个位置时，先直接解这份实装的最优后排。
    // 这不是自由配装上界，不能写入 bounds / ceilings，也不能用于剪枝。
    const fixed=requested?.length===3&&requested.every(m=>m.ce!==undefined);
    const copies=m=>stock.filter(([,b])=>b.id===m.ce.id&&useLv(b)===m.ce.lv&&b.limitBreak===m.ce.limitBreak).length;
    const direct=fixedFirst&&supported&&fixed&&!position&&requested.every(m=>!m.ce||m.support||copies(m)===1);
    let complete=false;
    const result=direct?{upper:Infinity,top:arrangements(ids,formChoice).map(a=>({...a,rear:{ceiling:Infinity,byFront:new Map()}}))}
      :bounds(ids,formChoice);
    const upper=result.upper;
    // 按助战分区的手动核验不必再为另一分区展开后排和所有礼装互换。整组上界仍共用。
    const top=position?result.top.filter(a=>(a.borrow==null?'back':'front')===position):result.top;
    const candidates=[];
    // 手填队伍可以指定羁绊排序靠后的前排礼装。用真实库存副本固定这些格，
    // 再求后排；已有锁位优先。非手填搜索无须构造这些编成。
    // 全部为自动时，top 已是同一输入的求解结果，不再无条件重算一次。
    if(requested?.some(m=>m.ce!==undefined))for(const a of top){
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
      if(ok){
        try{candidates.push(...(solve({...a,cells})??[]));}
        catch(error){
          if(!direct)throw error;
          return layoutJobs(ids,route,mc,baseline,requested,position,formChoice);
        }
      }
    }
    // 指定三张前排礼装（含不带）时，先尝试真实库存中已固定的解。
    // 只有整组身份、礼装、形态都匹配且后排已证优，才不必再从自动配装中找完全相同的前排。
    // 任一格仍自动、求解未完成、同名多份有差异或未命中时，保留原来的后续候选。
    function* attempts(){
      for(const a of candidates)yield* dress(a,planOf(a));
      if(fixed&&seen.size===1&&
          candidates.length===1&&candidates[0].bestForFront&&
          candidates[0].cells.slice(0,3).every(c=>c?.ces?.[0]!==undefined&&c.ces[0]!=='auto')&&
          candidates[0].looks.every((f,i)=>requested[i].battleForm==null||requested[i].battleForm===f)&&
          (direct||requested.every(m=>!m.ce||m.support||copies(m)<=1))){
        complete=true;
        return;
      }
      if(direct)return;
      // L0 固定原战斗礼装，只在库存真有对应副本时才允许这一条。
      const l0=[];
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
        if(ok)try{
          // L0 只是选这批副本时的临时指定，换位仍按原编队锁定和原输入复核。
          for(const row of solve({...a,cells})??[])l0.push({...row,cells:a.cells,input:a.input,unprep:a.unprep});
        }catch(e){warn(e.message)}
      }
      for(const a of [...l0,...top])yield* dress(a,planOf(a));
      const own=top.find(a=>a.borrow==null&&a.order.every((v,i)=>v===ids[i]));
      if(own)for(const a of solve(own,5)??[])yield* dress(a,planOf(a));
    }
    const plans=new Map();
    function planOf(a){
      if(!plans.has(a.order))plans.set(a.order,fixedPlan(route,ids,a.order,options.critAll??42));
      return plans.get(a.order);
    }
    const seen=new Map();
    for(let row of attempts()){
      let team;try{team=realTeam(row,ids,baseline)}catch(e){warn(e.message);continue}
      if(!team)continue;
      if(requested&&team.some((t,i)=>{
        const m=requested[i],ce=m.ce;
        return t.svtId!==m.id||!!t.support!==!!m.support||
          (ce!==undefined&&(ce?ce.id!==t.ce?.id||ce.lv!==t.ce.lv||!!ce.limitBreak!==!!t.ce.limitBreak:!!t.ce));
      }))continue;
      if(!sameButCe(team,row.order.map(id=>baseline[ids.indexOf(id)]),row.order.indexOf(row.borrow),row.looks)){
        stats.mismatch=(stats.mismatch??0)+1;warn('验算用的队伍和找打法时的不一致（礼装以外），这份没有核对');continue;
      }
      row=bestRear(row);
      const plan=fixedPlan(route,ids,row.order,options.critAll??42);
      const req={mode:'planCheck',quest,team,mysticCode:mc,options,plan};
      plan.critFocus=options.critFocus??25;
      // 实际礼装比找打法时弱，原来“宝卡卡”可能差一层血皮；多怪的面判不过时允许改试“卡宝卡”和换选敌
      // （引擎 plan_cards.dart 的 repair 规则；单怪不换、不试“卡卡宝”。用户 2026-12-11）
      plan.repairMulti=true;
      const sig=JSON.stringify([battleId(team),mc,plan]);
      const result={ids,scope,options,...(formChoice!=null&&{formChoice}),score:row.score,bond:obj.primary(row.score),
        upper:Number.isFinite(upper)?obj.primary(upper):null,layout:row.layout,
        support:row.borrow!=null?realOf(row.borrow):supportOf(s)?.id??null,
        placement:placementOf(row,team),team,mysticCode:mc,ceLocked:ceLock(row),supportMlb:supportMlbOf(row.cells),
        // 给原来的结果区用：羁绊明细、每面的技能安排（站位按这份编成）
        scoreDetails:row.scoreDetails??evaluateLayout(row.input,{cells:row.raw}),hintPlan:hintPlanOf(route,ids,row.order),
        // 精细降配按新规则判断（SPEC 第 10 节 2026-12-10）：照搬这套固定打法，过不了就算过不了，不重新找打法
        fixedPlan:plan};
      const same=battleId(team)===battleId(baseline)&&row.order.every((x,i)=>x===ids[i]);
      const prior=seen.get(sig);
      if(!prior||prior.result.score<result.score)seen.set(sig,{req,result,sig,same,route});
    }
    // 任何锁位不匹配、支持条件有歧义或未完成时，按原流程重算，不能推断没有解。
    if(direct&&!complete)return layoutJobs(ids,route,mc,baseline,requested,position,formChoice);
    // 战斗配置完全相同（队伍、礼装、御主礼装、打法）的编成只核对一次，取其中羁绊最高的那份。按羁绊从高到低逐种试。
    // 有参考打法时，不高于它的不核对（cut：去掉了几种）
    // 不同来源（含手填自动、原基准礼装）的同分编成也统一比较，避免先插入者占先。
    const ranks=new Map();
    function strength(job){
      if(!ranks.has(job)){
        const roles=attackRoles(job.req.plan);
        const a=job.req.team.map(t=>t?.ce?atk(t.ce.id,t.ce.lv)??0:0);
        ranks.set(job,[a.reduce((s,x)=>s+x,0),a.reduce((s,x,i)=>s+x*attackWeight(roles[i]),0)]);
      }
      return ranks.get(job);
    }
    const all=[...seen.values()].sort((a,b)=>b.result.score-a.result.score||
      strength(b)[0]-strength(a)[0]||strength(b)[1]-strength(a)[1]);
    const jobs=all.filter(j=>!(Number.isFinite(low)&&j.result.score<=low));
    return {jobs,upper,cut:all.length-jobs.length};
  }
  // 额外参战礼装只占未锁定的己方前排。不预展开笛卡尔积，也不把整队留在重试队列。
  // 同名同练度的副本按数量取，已被手填锁定占用的库存不能再用。
  const spares=new Map();
  for(const id of ctx.inv.auto){
    const b=ctx.inv.builds.get(id);
    if(!b||b.locked||s.ownedCE[id]===false)continue;
    const key=JSON.stringify(battleCe(b));
    if(!spares.has(key))spares.set(key,[]);
    spares.get(key).push(id);
  }
  function* combinations(slots) {
    function* choose(indices,n,start,chosen,used) {
      if(!n){yield chosen;return}
      for(let k=start;k<=indices.length-n;k++)for(const copies of spares.values()){
        const id=copies.find(x=>!used.has(x));
        if(id===undefined)continue;
        used.add(id);
        yield* choose(indices,n-1,k+1,[...chosen,[indices[k],id]],used);
        used.delete(id);
      }
    }
    for(let n=1;n<=3;n++)for(let i=0;i<slots.length;i++){
      for(const picks of choose(slots[i],n,0,[],new Set()))yield {i,picks};
    }
  }
  function extraEquipment(ids,choice){
    if(!spares.size||!supported)return null;
    const slots=bounds(ids,choice,true).top.map(a=>a.cells.slice(0,3).flatMap((c,i)=>
      c.kind==='own'&&(c.ces[0]==='auto'||c.ces[0]===undefined)?[i]:[]));
    return slots.some(x=>x.length)?combinations(slots):null;
  }
  function addEquipment(top,extra){
    const a=top[extra.i];
    if(!a)return [];
    const cells=a.cells.slice();
    for(const [i,id] of extra.picks)cells[i]={...cells[i],ces:[id,null]};
    // 临时指定只用于挑这份实装，不能变成用户在降配时的硬锁。
    return (solve({...a,cells})??[]).map(row=>({...row,original:a.cells}));
  }
  // 锁定任意礼装时，先选择合法实装，直接以这份战斗输入找打法。
  // 各种分工共用完整上界。这里只为本次派发保留后排细节，队列只记装备指纹。
  function searchTeams(ids,choice,baseline,script,extra=null){
    if(!supported)return null;
    const {top,upper}=bounds(ids,choice,true), unique=new Map();
    const prev=wins.get(trioKey(ids))?.score??-Infinity;
    for(const a of extra?addEquipment(top,extra):top){
      if(a.score<=Math.max(low,prev))continue;
      const waves=script.waves.map(w=>({...w,np:w.np.map(i=>a.order.indexOf(ids[i]))}));
      const plan={waves,fixedTurns:waves.map(()=>({}))};
      const roles=attackRoles(plan);
      for(const row of dress(a,plan)){
        const team=realTeam(row,ids,baseline);
        if(!team)continue;
        const key=JSON.stringify(ids.map(id=>{
          const t=team[row.order.indexOf(id)];
          return [!!t.support,t.battleForm,t.ce?.id,t.ce?.lv,t.ce?.limitBreak];
        }));
        if(unique.has(key)&&unique.get(key).score>=row.score)continue;
        const power=team.reduce((sum,t,i)=>sum+(t.ce?(atk(t.ce.id,t.ce.lv)??0):0)*attackWeight(roles[i]),0);
        unique.set(key,{key,team,order:row.order,score:row.score,power,row:extra?{...row,cells:a.original}:row,upper});
      }
    }
    return [...unique.values()].sort((a,b)=>b.score-a.score||b.power-a.power);
  }
  // 使用引擎已经在实际前排上完成的全手牌证明。后排不进入引擎。
  async function acceptReal(ids,choice,entry,mc,proof,ask,expired){
    if(!verified(proof))return null;
    const {team,upper}=entry,row=bestRear(entry.row);
    const result={ids,scope,options,...(choice!=null&&{formChoice:choice}),score:row.score,bond:obj.primary(row.score),
      upper:Number.isFinite(upper)?obj.primary(upper):null,layout:row.layout,
      support:row.borrow!=null?realOf(row.borrow):supportOf(s)?.id??null,
      placement:placementOf(row,team),team,mysticCode:mc,ceLocked:ceLock(row),supportMlb:supportMlbOf(row.cells),
      scoreDetails:row.scoreDetails??evaluateLayout(row.input,{cells:row.raw})};
    const req={mode:'planCheck',quest,team,mysticCode:mc,options,plan:{critFocus:options.critFocus??25}};
    const checked=await simplifyMaster({req,result},proof,ask,expired);
    if(row.score<=Math.max(low,wins.get(trioKey(ids))?.score??-Infinity))return null;
    stats.reused++;
    if(row.score>=upper)completed.set(branchKey(ids,choice),{plan:checked,score:row.score});
    publish(result,checked);
    return checked;
  }
  function publish(result,r){
    const k=trioKey(result.ids);
    if(Number.isFinite(low)&&result.score<=low)return; // 不高于参考打法的不进榜
    if(result.score<=(wins.get(k)?.score??-Infinity))return;
    if(wins.has(k))stats.improvements++;
    const slots=[0,1,2];
    const win={...result,refineCodes,hintPlan:hintPlanOf(r,slots,slots),fixedPlan:{...fixedPlan(r,slots,slots,result.options.critAll??42),critFocus:result.options.critFocus??25},coverage:100,coverageModel:'cards-v2',level:r.level,turns:r.turns,waves:r.waves};
    wins.set(k,win);
    // 换形态得到更高的已验证结果后，仍保留同三人可能更高的未核验编成。
    for(const [key,b] of side){
      if(b.score==null||trioKey(b.ids)!==k)continue;
      if(b.score<=win.score)side.delete(key);
      else if(b.kind==='layoutsFailed')side.set(key,{...b,route:{...b.route,improveOver:win.score}});
    }
    if(!best||win.score>best.score)best=win;
    const order=[...wins.values()].sort((a,b)=>b.score-a.score);
    if(wins.size>=targetRank)threshold=order[targetRank-1].score; // 优先试探的分数，普通三面榜另存第 K 名。
    fullLine=order[boardSize-1]?.score??-Infinity;
    onWin(win,best,order.indexOf(win)+1,boardSize);
  }
  // 把这份实际编成交给引擎照搬打一遍。返回引擎的结果（过没过用 verified 判）；引擎不支持时返回 null。
  async function tryLayout({req,sig,route,result},ask){
    const cached=proofCache.get(sig);
    if(cached)return cached;
    stats.checks++;
    let q=await ask(req);
    if(result?.score<=low)return null;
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
      if(changed){
        q=await ask({...req,plan:{...req.plan,fixedTurns}});
        // 调过时序的失败不代表原输入的缺口。即使命中本轮缓存也不移交。
        if(q?.plan?.ok===false)reorderedFailures.add(q.plan);
      }
    }
    if(!q.ok||!q.plan?.fixedWeakHand){
      // cancelled：停止后被取消，按“尚未取得通过证明”算，不写警告（SPEC 第 10 节 2026-12-11）
      stats.unknown++;if(q.cancelled)return null;warn(q.error??'请重新编译引擎，旧版不支持照搬指令卡的固定打法核对');return null;
    }
    if(proofCache.size>=128)proofCache.delete(proofCache.keys().next().value);
    if(!q.plan.budget&&!q.plan.prefixOnly)proofCache.set(sig,q.plan);
    if(!verified(q.plan))stats.fixedFailed++;
    return q.plan;
  }
  // 参考打法（referenceBond 用）：前排就是这三人，借的是 borrow（null：助战在后排），其余交给羁绊计算，最高的一份。
  // 和 bounds 是同一套算法，只留这种借法的坐法。凑不出来返回 null。
  function bestFront(ids,borrow=null,formChoice){
    let top=null;
    for(const a of arrangements(ids,formChoice)){
      if((a.borrow??null)!==(borrow??null))continue;
      const rows=solve(a);
      if(rows?.[0]&&(!top||rows[0].score>top.score))top=rows[0];
    }
    if(!top)return null;
    return {score:top.score,bond:obj.primary(top.score),exact:top.exact,layout:top.layout,order:top.order,borrow:top.borrow,
      support:top.borrow!=null?realOf(top.borrow):supportOf(s)?.id??null,
      scoreDetails:evaluateLayout(top.input,{cells:top.raw})};
  }
  // 活动优先沿用相同的编队和外观限制。提交待核验打法，去掉试算礼装及其证明。
  function activityCandidates(ids,route,mc,baseline,formChoice){
    const result=[];
    for(const a of arrangements(ids,formChoice)){
      const team=a.order.map((entity,i)=>{
        const source=a.borrow===entity?supports[entity]:baseline[ids.indexOf(entity)];
        const {ce,ceLv,ceMlb,...t}=source;
        if(t.svtId!==realOf(entity))throw Error('活动前排身份不一致');
        return {...t,...(a.borrow===entity&&{support:true}),battleForm:a.looks[i]};
      });
      const plan=fixedPlan(route,ids,a.order,options.critAll??42);
      plan.critFocus=options.critFocus??25;
      result.push({team,requestQuest:quest,mysticCode:mc,options,fixedPlan:plan,refineCodes,
        hint:hintPlanOf(route,ids,a.order)});
    }
    return result;
  }
  const lags=(ids,choice)=>{
    const u=ceilings.get(branchKey(ids,choice));
    return Number.isFinite(u)&&u<leader()&&!beaten(ids,choice);
  };
  const atCeiling=()=>!!balance&&Number.isSafeInteger(balance.ceiling)&&best?.score===balance.ceiling;
  return {balance,atCeiling,lags,leadScore:()=>Math.max(best?.score??-Infinity,manualBest?.()??-Infinity),filled:()=>wins.size>=boardSize,activityCandidates,layoutJobs,searchTeams,extraEquipment:spares.size?extraEquipment:null,acceptReal,fixedUpper,manualPending:(ids,choice)=>['','|front','|back'].some(suffix=>side.get(branchKey(ids,choice)+suffix)?.kind==='layoutsFailed'),completedRoute:(ids,choice)=>completed.get(branchKey(ids,choice))?.plan,beaten,accept,recheck,ensure,known,upperNow,screenUpper,bestFront,
    cachedUpper:(ids,choice)=>{const score=ceilings.get(branchKey(ids,choice));return Number.isFinite(score)?score:null},
    // 有参考打法的下限时，从一开始就有“榜线”：没算出上限的组先等上限（practicalRace.js 的 step）
    raiseFloor,hasLine:()=>Number.isFinite(leader())||Number.isFinite(low),count:()=>wins.size,stats,background:upperAsync?backgroundWidth:0,
    won:(ids,choice)=>completed.get(branchKey(ids,choice))?.score!=null,
    report:()=>({scope,targetRank,boardSize,best,stats,
      wins:[...wins.values()].sort((a,b)=>b.score-a.score),
      ...rankBoard(wins.values(),side.values(),boardSize)})};
}
