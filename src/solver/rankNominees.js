import {frontBands} from './frontBands.js';
import {pureBondInput} from './pureBond.js';
import {rankBondScores} from '../core/optimizer.js';
import {evaluateLayout} from '../core/bond.js';
// 所有条目均为正向排序线索，缺失、并列、不可替换都不产生剪枝。
export function collectHints({q,st,data,o,account,stats,limit=160}){
  const time=performance.now(),selected=new Set(st.ids);
  if(st.pins||q.kind==='grand'||o.restr?.npcSupport||o.onActivity)return;
  const s=st.bondSettings??o.bondSettings;
  if (!s) return;
  const missing=st.ids.filter(id=>s.ownedSvt?.[id]===false);
  if (s.cells?.filter(c=>c?.kind==='ownAny').length===5 && !missing.length && !s.simulatedFront?.length) {
    const exact=pureBondInput(data,s,q,o.restr,account);
    const grouped=frontBands(exact.inp,selected,st.supports);
    if (grouped) {
      Object.assign(stats,{hintMs:+(performance.now()-time).toFixed(1),projectedMax:grouped.top,bands:grouped.bands});
      return grouped;
    }
  }
  const {inp}=pureBondInput(data,{...s,topN:30,candidates:{},forms:{},ownedSvt:{...s.ownedSvt,...Object.fromEntries(missing.map(id=>[id,true]))}},q,o.restr,account);
  if(!inp||!st.ids.every(id=>inp.pool.includes(id)))return;
  const r=rankBondScores({...inp,showExamples:30,priorityFront:selected},{timeLimitMs:limit});
  stats.hintMs=+(performance.now()-time).toFixed(1);
  if(!r.examples?.length)return;
  const cards=new Map(),pairs=new Map(),full=ids=>ids.slice().sort((a,b)=>a-b).join('/');
  let checked=0;
  const until=performance.now()+75;for(const a of r.examples){
    if(performance.now()>until)break;
    const template=a.layout.cells,slots=template.slice(0,3);
    if(!slots.every(c=>c?.kind==='support'||c?.kind==='own'))continue;
    const toUse=slots.map((c,i)=>({c,i})).filter(q=>q.c.kind==='own');
    const d=toUse.length===3?cards:pairs;
    const used=new Set(template.slice(3).filter(c=>c?.kind==='own').map(c=>c.id));
    const next=toUse.map(({c,i})=>[c.id,...(a.alts[i]?.svtAlts??[])].filter(id=>selected.has(id)).map(id=>({id,form:id===c.id?c.form:a.alts[i].altForms[id]})));
    const copy=template.slice();
    let quota=64;
    function visit(i){
      if(quota<=0)return;
      if(i===toUse.length){
        const key=full(toUse.map(e=>copy[e.i].id));
        quota--;
        if(d.has(key))return;
        checked++;
        const ver=evaluateLayout(inp,{cells:copy});
        if(!ver.problems.length&&ver.value===a.score)d.set(key,a.score);
        return;
      }
      const {i:k,c}=toUse[i];
      for(const variant of next[i]){
        if(used.has(variant.id))continue;
        copy[k]={...c,...variant};used.add(variant.id);visit(i+1);used.delete(variant.id);
        if(quota<=0)return;
      }
    }
    visit(0);
  }
  Object.assign(stats,{hintMs:+(performance.now()-time).toFixed(1),projectedMax:r.scores[0],seenRanks:r.scores.length,measured:checked,distinctTriples:cards.size,distinctPairs:pairs.size});
  if(!pairs.size&&!cards.size)return;
  const find=ids=>{
    let v=cards.get(full(ids))??0;
    if(pairs.size)for(let i=0;i<ids.length;i++)if(st.supports[ids[i]])v=Math.max(v,pairs.get(full(ids.filter((id,j)=>i!==j)))??0);
    return v;
  };
  return {find,top:r.scores[0],mark:r.scores.at(-1),cards,pairs};
}
export function prioritySet(hints,ids,count=320,supports=null){
 if(!hints||count<=0)return null;
 const ordered=new Map(),put=t=>{
   if(ordered.size===count||new Set(t).size!==3)return;
   const k=t.toSorted((a,b)=>a-b).join('/');
   if(!ordered.has(k))ordered.set(k,t);
 };
 // 助战在前排时，同一对己方成员可搭配多个不同助战。
 if (supports && hints.pairs?.size) {
   const guests=Object.keys(supports).map(Number);
   for(const key of hints.pairs.keys()){
     const pair=key.split('/').map(Number);
     for(const id of guests.slice(0,8))put([...pair,id]);
     if (ordered.size>=Math.min(64,count))break;
   }
 }
 let heads=[];
 for(const [k,v] of hints.cards){
   const t=k.split('/').map(Number);
   if((v===hints.top||hints.separate&&!heads.length)&&heads.length<4)heads.push(t);
   if(ordered.size<12||hints.separate)put(t);
   if(heads.length>=4||ordered.size>=12&&v<hints.top)break;
 }
 // 保留两人，轮换另一人。仅使用候选池。上场是否合法仍由原规则判定。
 for(const id of ids)for(const t of heads)for(let i=0;i<3;i++){
   if(ordered.size>=count)break;
   const pick=t.slice();pick[i]=id;put(pick);
 }
 for(const k of hints.cards.keys()){
   if(ordered.size>=count)break;
   put(k.split('/').map(Number));
 }
 return ordered.size?[...ordered.values()]:null;
}
// 仅改变普通战斗的候选顺序和榜线。建议列表提前结束、缺失、同分替换不全，都不会丢掉原始搜索入口。
export function buildRankingPolicy(o,st,stats={}){
  if(o.onActivity||o.s?.mode==="target"||o.bondSettings?.mode==="target"||o.s?.rankMode==="target"||
    (o.waves!=null&&o.waves!==3)||st.q?.kind==="grand"||o.restr?.npcSupport)return null;
  let hints,prefer;
  try{
    const s=st.bondSettings, input={q:st.q,st,data:o.data,o,account:o.account,stats};
    hints=collectHints(input);
    // 助战可移动时，纯榜前列有可能全是两个己方加一个助战。
    // 同时提名后排助战的前三人，避免其中一类挤占所有早期机会。
    if(st.directEquipment&&st.scope==='global'&&s?.supportLock&&s.cells?.some(c=>c?.kind==='ownAny')){
      const rows={};
      for(const row of ['back','front']){
        const scoped={...st,bondSettings:{...s,supportLock:{...s.supportLock,row}}};
        rows[row]=collectHints({...input,st:scoped,stats:{},limit:100});
      }
      const {back,front}=rows;
      if(back?.cards.size&&front?.pairs.size){
        const top=Math.max(front.top,back.top);
        const values=[...back.cards.values(),...front.pairs.values()];
        hints={cards:back.cards,pairs:front.pairs,find:ids=>Math.max(front.find(ids),back.find(ids)),
          top,mark:Math.min(...values),separate:true};
      }
    }
    prefer=prioritySet(hints,st.ids,320,st.supports);
  }catch{stats.fallback=true;}
  return {stats,hints,prefer,ceiling:o.verifiedPureScore,switch:true,cost:1,tailGap:.55,compareReady:true,
          pace:1,gap:.55,stride:4,width:32,every:2,share:.10,idle:18000,margin:.10};
}
