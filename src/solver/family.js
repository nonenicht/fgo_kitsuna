// 旧搜索的复核键和反例库。战斗见证仍按完整输入隔离。
// 原来的组内重排（replans）和多面派发随旧搜索的多面分支在 2026-12-11 删掉了。
// 与引擎 _seed 的默认三卡位置一致。只归一对象字段和明确定义的默认值，绝不排序操作。
const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?
 Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
export function reviewKey(input,plan,finishCards=false){
 const rows=plan.map(w=>{
  const n=w.nps??[];
  return {...w,enemyTarget:w.enemyTarget??0,cardPattern:w.cardPattern??[...n,...Array(Math.max(0,3-n.length)).fill(-1)]};
 });
 return JSON.stringify([input,stable(rows),!!finishCards]);
}
// 反例不包含结论。相同站位可以借用发牌提示，目标、出卡、实际牌库均须重新验证。
export function challengeBank(limit=256){
 const exact=new Map(),near=new Map();
 function put(map,key,trace){
  const id=JSON.stringify(trace),old=map.get(key)??[];
  map.delete(key);map.set(key,[{id,trace},...old.filter(x=>x.id!==id)].slice(0,8));
  if(map.size>limit)map.delete(map.keys().next().value);
 }
 return {
  add(input,slots,trace){if(trace?.length){put(exact,input,trace);put(near,slots,trace)}},
  get(input,slots){
   const a=exact.get(input)??[],b=near.get(slots)??[];
   return [...new Map([...a.slice(0,2),...b,...a.slice(2)].map(x=>[x.id,x.trace])).values()].slice(0,3);
  },
  get size(){return exact.size}
 };
}
