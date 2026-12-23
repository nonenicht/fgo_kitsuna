// 一次只联动一个活动关卡。先去掉从者与 Cost 约束求局数下界。
// 各队在同一个下界上填回真实礼装和队员。能核验全部阶段的队伍才证实可达。
// 空位和换装时机只产生候选排程，不能拿来证明累计羁绊最优。
import {supportOf, supportRow, isSupport} from '../core/support.js';
import {prepareOptions,dropOptions} from './bond.js';
import {preparePlan,accountStock,gainFor,optionsFor,solvePlan,solveFixed} from './plan.js';
import {compactSlots,alternatives} from './linked-slots.js';
import {validateLinked} from './linked-audit.js';
import {linkedLocks} from './linked-locks.js';
export {validateLinked};

const fixed=id=>id!==undefined&&id!=='auto';
const byBond=(a,b)=>b.bond-a.bond||a.steps.length-b.steps.length;
const free=r=>r.steps.reduce((n,s)=>n+(s.o?s.n*s.o.free:0),0);
const key=(r,actual)=>JSON.stringify(r.steps.map(s=>s.o?
  [s.n,actual?s.o.layout.cells:[s.o.add,s.o.pct,s.o.uses]]:s));
const runOnly=r=>r.steps.flatMap(s=>s.o?[s.o]:[]);

// 两页锁定同时生效。不能让活动页的空格清除战斗页的锁定，反过来也一样。
function mergeCell(a,b,i){
  if(!a&&!b)return null;
  const conflict=()=>{throw Error((i<0?'助战条件':'第 '+(i+1)+' 格')+'与已有锁定冲突，请检查从者、助战位置、形态和礼装。')};
  if(a&&b&&(a.kind==='support')!==(b.kind==='support'))conflict();
  for(const k of ['id','form','battleForm'])
    if(a?.[k]!=null&&b?.[k]!=null&&a[k]!==b[k])conflict();
  const x=a?.ces?.[0],y=b?.ces?.[0];
  if(fixed(x)&&fixed(y)&&x!==y)conflict();
  const st=a?.ceStats?.[0],other=b?.ceStats?.[0];
  if(st&&other&&(st.limitCount>=4)!==(other.limitCount>=4))conflict();
  const id=a?.id??b?.id;
  const cell={...b,...a,kind:(a??b).kind==='support'?'support':id?'own':'ownAny',
    id,form:a?.form??b?.form,battleForm:a?.battleForm??b?.battleForm,
    ces:[fixed(x)?x:fixed(y)?y:'auto',null]};
  if(st||other)cell.ceStats=[st??other,null];
  return cell;
}

function lockFront(ctx,w){
  if(w.team?.length!==3)throw Error('缺少战斗前排三人。');
  const cells=ctx.cells.slice(),layout=w.layout?.cells??w.layout;
  for(const [i,m] of w.team.entries()){
    const c=layout?.[i],sv=ctx.servants.get(m.svtId);
    const look=m.battleForm??m.limitCount??4;
    const kind=m.support?'support':'own';
    const pin=ctx.settings.battleForms?.[(m.support?'s':'o')+m.svtId];
    if(!sv||!Number.isInteger(look)||look<0||look<=4&&look>(m.limitCount??4)||
        pin!=null&&pin!==look||c&&(c.kind!==kind||c.id!=null&&c.id!==m.svtId||
        c.battleForm!=null&&c.battleForm!==look))
      throw Error('战斗前排与编成记录或形态锁定不符。');
    // 灵衣与再临分别匹配。灵衣编号不能误作该外观对应的再临编号。
    let form=sv.forms.findIndex(f=>f.appearances?.some(x=>look<=4?x.lc===look:x.costume===look));
    if(form<0&&sv.forms.length===1&&!sv.forms[0].appearances?.length&&look<=4)form=0;
    const group=m.support?null:cells[i]?.form??ctx.settings.forms?.[m.svtId];
    if(form<0||c?.form!=null&&c.form!==form||group!=null&&group!==form)
      throw Error('战斗形态与羁绊形态不匹配，请更新战斗榜。');
    const lock=cells[i]??(m.support?ctx.settings.supportLock:null);
    cells[i]=mergeCell(lock,{kind,id:m.svtId,form,battleForm:look},i);
  }
  const front=cells.slice(0,3).some(c=>c.kind==='support');
  const row=supportRow(ctx.settings);
  if(row && front!==(row==='front')||front&&cells.slice(3).some(c=>c?.kind==='support')||
    !front&&cells.slice(3).every(c=>c&&c.kind!=='support'))
    throw Error('这支队伍的助战位置和锁定不符。');
  if(cells.filter(c=>c?.kind==='support').length>1)
    throw Error('战斗前排只能有一位助战。');
  return cells;
}

function input(ctx,cells){
  const {data,event,quest,settings,account,plan,p,restr}=ctx;
  return {data,event,quest,settings:{...settings,cells},account,restr,
    inventory:plan.maxInventory,variableIds:plan.actions.map(a=>a.id),
    supports:p.supports,allowBondSupport:p.allowBondSupport!==false};
}

const solve=(ctx,options,seconds)=>solveFixed(ctx.solver,ctx.plan,
  [{quest:ctx.q,options}],ctx.N,seconds);

export function setupLinkedPlan({solver,data,event,settings={},account,p={},q,restr,deep=false,onProgress=()=>{}}){
  const quest=data.quests.find(x=>x.id===q?.id);
  if(!quest||!event?.quests?.some(x=>x.id===q.id&&x.phase===q.phase))
    throw Error('战斗关卡与活动关卡或阶段不一致。');
  if(!q.runs||!q.items?.length||q.items.some(x=>!Number.isFinite(x.amount)||!Number.isFinite(x.stacks)))
    throw Error('本关缺少可用的平均掉落样本，不能证明最少局数。');
  if(restr===undefined)restr=quest.r?.[q.phase]??null;
  const cells=Array.from({length:6},(_,i)=>mergeCell(settings.cells?.[i],p.cells?.[i],i));
  if(cells.filter(isSupport).length>1)throw Error('配队和活动固定了不同的助战格，请统一位置。');
  const rows=new Set([supportRow(settings),supportRow(p),restr?.supportRow].filter(Boolean));
  if(rows.size>1)throw Error('配队、活动和关卡要求的助战位置冲突，请统一设置。');
  const friend=mergeCell(supportOf(settings),supportOf(p),-1);
  const at=cells.findIndex(isSupport);
  if(at>=0)cells[at]=friend;
  const supportLock=at<0&&friend?{...friend,row:supportRow(settings)||supportRow(p)}:null;
  p={...p,supports:p.supports??[],inventory:p.inventory??accountStock(event,account)};
  const config={...settings,cells,supportLock,questId:q.id,questPhase:q.phase,mode:'team',targetId:null,teapot:false,
    rearRange:p.rearRange??settings.rearRange,plannerOwnCEs:p.plannerOwnCEs,plannerSupportCEs:p.plannerSupportCEs,
    costLimit:p.costLimit??settings.costLimit??115,topN:1,bondAsOf:settings.bondAsOf??Date.now()/1000};
  delete config.planner;
  const plan=preparePlan(event,p);
  // 活动页的等级 1 只表示指定突破。只有战斗页的明确等级用于实际战斗。
  const fixedStats=cells.map((c,i)=>Number.isInteger(settings.cells?.[i]?.ces?.[0])
    ?settings.cells[i].ceStats?.[0]:null);
  const supportStats=supportOf(settings)?.ceStats?.[0]??null;
  const ctx={solver,data,event,e:event,quest,q,settings:config,account,p,restr,cells,fixedStats,supportStats,plan,
    items:new Set(event.ces.map(c=>c.id)),servants:new Map(data.servants.map(s=>[s.id,s])),samples:[],notes:[]};
  // 下界不挑选后排。即使后排名单为空，战斗榜已经确定的前排仍能上场。
  const relaxed=input(ctx,cells);
  relaxed.settings.rearRange={base:'all'};
  const options=dropOptions(relaxed);
  // 保持同一库存下的排列顺序稳定，便于复用各队的共同排程。
  const order=event.ces.flatMap(c=>['mlb','normal'].map(k=>[c.id,k]));
  options.sort((a,b)=>{
    for(const [id,k] of order){
      const d=(a.uses[id]?.[k]??0)-(b.uses[id]?.[k]??0);
      if(d)return d;
    }
    return 0;
  });
  const groups=[{quest:q,options}];
  for(const limit of deep?[180]:[15,40]){
    onProgress('按活动库存和兑换目标计算最少局数');
    try{ctx.floor=solvePlan(solver,plan,groups,{limit,simplify:0})}
    catch(e){if(limit===15&&e.message.includes('秒上限'))continue;throw e}
    if(ctx.floor.minimal)break;
  }
  const floor=ctx.floor;
  if(!floor?.minimal||!Number.isSafeInteger(floor.runs)||floor.runs<0)
    throw Error('最少局数尚未证实。已暂停联动，请延长计算时间后重试。');
  ctx.N=floor.runs;
  validateLinked(ctx,floor.steps);
  if(!ctx.N)return ctx;
  onProgress('固定 '+ctx.N+' 局，比较可留出的羁绊礼装位置');
  ctx.slotOptions=options.map(o=>({...o,bond:o.free}));
  const pool=optionsFor(plan,[{quest:q,options:ctx.slotOptions}]);
  ctx.raw=pool.length;
  // 不带活动礼装是否也能达到同一局数。只看实际目标、库存及允许的助战，不根据活动名或张数推定。
  // 交易次序可能不同，固定局数独立求出一份零加成排程并重新核对。
  if(!event.servantEffects?.length&&!plan.actions.length&&options.some(o=>o.free===6)){
    const plain={uses:{},add:{},pct:{},bond:0,free:6,left:5};
    try{
      const zero=solve(ctx,[plain],.25);
      validateLinked(ctx,zero.steps);
      ctx.plain=zero;
    }catch{/* 不可行或没算完都保留活动排程。 */}
  }
  const seen=new Set();
  function add(label,fn){
    try{
      const r=fn();
      validateLinked(ctx,r.steps);
      const k=key(r,false);
      if(!seen.has(k)){
        seen.add(k);
        ctx.samples.push({...r,label});
      }
      return r;
    }catch(e){ctx.notes.push(e.message)}
  }
  if(ctx.plain){
    add('无需掉落加成',()=>ctx.plain);
    if(options.every(o=>o.free===6)){ctx.pool=pool;return ctx}
  }
  add('原始排程',()=>floor);
  let extra=[];
  try{extra=alternatives(ctx)}catch(e){ctx.notes.push(e.message)}
  const compact=extra.some(r=>free(r)>free(floor));
  const slots=add('空位优先',()=>solve(ctx,pool,compact ? 0.25 : pool.length<130?3:2));
  if(plan.actions.length){
    if(!slots?.poolOptimal||pool.length>120)
      add('保留兑换时机',()=>compactSlots(ctx,floor,pool,compact ? 0.18 : 1.6));
    if(!compact){
      // 同样多的空位，尽量分散到更多周回，并保留助战礼装位置。
      const spread=pool.map(o=>({...o,bond:100*o.free-3*o.free*o.free+10*(o.free-o.left)}));
      add('分散空位',()=>compactSlots(ctx,floor,spread,1.2));
    }
  }
  for(const r of extra)if(add('调整满破时机',()=>r))ctx.hasAlternative=true;
  ctx.pool=pool;
  return ctx;
}

// 只有普通编队的可用范围没有因周回设置发生变化，才自动走普通搜索。
export function ordinaryEquivalent(ctx,settings){
  const {p}=ctx;
  return !!ctx.plain&&settings.mode!=='target'&&!settings.battleCEs?.length&&
    !p.cells?.some(Boolean)&&!p.supportLock?.id&&!supportRow(p)&&!fixed(p.supportLock?.ces?.[0])&&p.allowBondSupport!==false&&
    !Array.isArray(p.plannerOwnCEs)&&!Array.isArray(p.plannerSupportCEs)&&
    (p.costLimit==null||p.costLimit===(settings.costLimit??115))&&
    (!p.rearRange||JSON.stringify(p.rearRange)===JSON.stringify(settings.rearRange));
}

// 库存不变时材料、点数可以多拿。会兑换或合并时，多拿可能提前触发奖励，
// 必须同时保持掉落向量和会变化的礼装用量。
function matcher(plan,options){
  const ids=plan.resources.map(r=>r.id);
  const changing=[...new Set(plan.actions.map(a=>a.id))];
  if(!changing.length)return g=>options.some(o=>ids.every(id=>
    (g.add?.[id]??0)>=(o.add?.[id]??0)&&(g.pct?.[id]??0)>=(o.pct?.[id]??0)));
  const signature=(g,uses)=>JSON.stringify([
    ...ids.map(id=>[g.add?.[id]??0,g.pct?.[id]??0]),
    ...changing.map(id=>[uses?.[id]?.normal??0,uses?.[id]?.mlb??0])
  ]);
  const wanted=new Set(options.map(o=>signature(o,o.uses)));
  return (g,uses)=>wanted.has(signature(g,uses));
}

function schedule(ctx,r){
  const verified=validateLinked(ctx,r.steps);
  if(verified.bond!==r.bond||verified.runs!==r.runs)throw Error('复算后累计羁绊或局数不符。');
  return {...verified,steps:r.steps,minimal:true,maxBond:false};
}

export function linkedRemix(ctx,pool,seconds=1.2){
  if(!pool.length||!ctx.N)return null;
  try{return schedule(ctx,solve(ctx,pool,seconds))}
  catch{return null}
}

// 尝试保留本轮已经核过的战斗前排。这里只占用现有副本，不创建锁定练度或放宽借用名单。
// 若存在更多可选的活动礼装，仍按普通方案处理本队，保留其他编成的提分机会。
function keepEquipment(ctx,w,cells){
  const {p,settings:s}=ctx;
  const allowed=(list,id)=>!Array.isArray(list)||list.includes(id);
  for(let i=0;i<3;i++){
    const c=cells[i],b=w.team[i].ce,id=b?.id??null;
    if(fixed(c.ces[0])){
      if(c.ces[0]!==id)return false;
      continue;
    }
    if(id!=null){
      if(ctx.items.has(id)||!ctx.equipMap?.get(id)?.bond)return false;
      if(c.kind==='support'){
        if(p.allowBondSupport===false||b.limitBreak===false||
           !allowed(s.plannerSupportCEs??(s.supportMode==='list'?s.friendCEs:null),id))return false;
      }else{
        if(!allowed(s.plannerOwnCEs,id)||!s.plannerOwnCEs&&s.ownedCE?.[id]===false)return false;
      }
    }
    cells[i]={...c,ces:[id,null]};
  }
  return true;
}

export function linkedProposals(ctx,w,{quick=false,plain=false,keep=null}={}){
  const list=[],notes=[],seen=new Set();
  if(!ctx.N)return {pool:[],list,notes};
  ctx=linkedLocks(ctx,w.team);
  const cells=lockFront(ctx,w);
  if(keep&&!keepEquipment(ctx,w,cells))return {pool:[],list,notes};
  const params=input(ctx,cells);
  const priced=options=>options.map(o=>{
    const layout={cells:o.layout.cells.map((c,i)=>{
      if(!c)return c;
      const st=isSupport(c)?ctx.supportStats:ctx.fixedStats[i],build=c.ceBuilds?.[0];
      if(i<3){
        const pin=cells[i];
        if(c.id!==pin.id||c.kind!==pin.kind||c.form!==pin.form)
          throw Error('规划时改变了出击形态或前排成员，已跳过这支队伍。');
        c={...c,battleForm:pin.battleForm};
      }
      if(!st||!build)return c;
      if(build.limitBreak!==(st.limitCount>=4))throw Error('锁定的礼装突破与实际编成冲突。');
      return {...c,ceBuilds:[{...build,limitCount:st.limitCount,lv:st.lv,locked:true},...c.ceBuilds.slice(1)]};
    })};
    return {...o,layout,questId:ctx.q.id,ap:ctx.q.ap,gain:gainFor(ctx.q,o,ctx.plan.resources)};
  });
  const quote=prepareOptions(params);
  const price=opts=>priced(quote(matcher(ctx.plan,opts)));
  if(plain){
    if(!ctx.plain)return {pool:[],list:[],notes};
    const pool=priced(quote((g,uses)=>!Object.keys(uses??{}).length&&
      !Object.keys(g.add).length&&!Object.keys(g.pct).length));
    for(const o of pool){
      if(o.layout.cells.some(c=>ctx.items.has(c?.ces?.[0])))continue;
      const steps=ctx.plain.steps.map(s=>s.o?{...s,o}:s);
      const r=schedule(ctx,{steps,bond:ctx.N*o.bond,runs:ctx.N});
      list.push({...r,label:'不占活动礼装位'});
    }
    return {pool,list:list.sort(byBond),notes};
  }
  const templates=keep??ctx.samples.slice();
  if(!quick&&ctx.hasAlternative){
    try{templates.push(...alternatives(ctx,{price,tries:1}))}
    catch(e){notes.push(e.message)}
  }
  // 分组复用掉落条件的实际配队，不跨队复用 Cost 或羁绊。
  const all=templates.flatMap(runOnly);
  let pool=price(all);
  function add(label,fn){
    try{
      const r=schedule(ctx,fn());
      const k=key(r,true);
      if(!seen.has(k)){
        seen.add(k);
        list.push({...r,label});
      }
      return r;
    }catch(e){notes.push(e.message)}
  }
  for(const sample of templates){
    add(sample.label?.startsWith('alt-')?'调整满破时机':sample.label,()=>{
      const steps=sample.steps.map(s=>{
        if(!s.o)return s;
        const match=matcher(ctx.plan,[s.o]);
        const o=pool.filter(x=>match(x,x.uses)).sort((a,b)=>b.bond-a.bond)[0];
        if(!o)throw Error('有阶段不满足本队的 Cost、锁定或礼装条件。');
        return {...s,o};
      });
      return {steps,runs:ctx.N,bond:steps.reduce((n,s)=>n+(s.o?s.n*s.o.bond:0),0)};
    });
  }
  if(quick){list.sort(byBond);return {pool,list,notes:[...new Set(notes)]}}
  if(pool.length&&(!list.length||templates.length===ctx.samples.length&&list.length>1))
    add('固定局数重排',()=>solve(ctx,pool,list.length ? 0.6 : 1.2));
  const best=[...templates].sort((a,b)=>free(b)-free(a))[0];
  const cap=free(best);
  if(!ctx.plan.actions.length||cap>=ctx.N||ctx.raw>250||templates.length>ctx.samples.length||!list.length){
    const extra=ctx.pool.filter(o=>cap>=ctx.N?o.free>=1&&o.free<=3:o.free<=1);
    const expanded=price([...all,...extra]);
    if(expanded.length){
      let solved;
      if(!ctx.plan.actions.length||expanded.length<80)
        solved=add('按实际羁绊重排',()=>solve(ctx,expanded,1.9));
      if(ctx.plan.actions.length&&!solved)
        add('按阶段重排',()=>compactSlots(ctx,best,expanded,cap<=1&&expanded.length>100?2.4:.8));
      // 已加入候选的旧编成也须保留，以便核验后重组。
      pool=[...new Set([...pool,...expanded])];
    }
  }
  // 若所有模板都与实际 Cost 冲突，放宽模板限制，仍只解相同局数。
  if(!list.length){
    pool=priced(quote());
    add('按本队可用礼装重排',()=>solve(ctx,pool,2));
  }
  list.sort(byBond);
  return {pool,list,notes:[...new Set(notes)]};
}
