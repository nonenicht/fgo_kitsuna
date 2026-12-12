// 三人组键只用于名次和打法移植。实际复核仍须区分助战、站位、装备和培养。
// 原来拼两条清场建议的 combinePlans 随旧搜索的多面分支在 2026-12-11 删掉了。
export const rosterKey=ids=>JSON.stringify([...ids].sort((a,b)=>a-b));

// 仅移植操作。即使三人相同，换配置也必须重新验证。双同名尝试两种对应。
export function* transferPrograms(strategy,from,to){
 if(strategy?.model!=='simple-1'||from.length!==3||to.length!==3)return;
 const seen=new Set();
 for(const m of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]){
  if(!from.every((id,i)=>id===to[m[i]]))continue;
  const q=structuredClone(strategy);
  for(const a of Object.values(q.program)){
   for(const x of [a.skill,...(a.test??[]),...(a.cards??[])].filter(Boolean)){
    for(const k of ['svt','target','np'])if(Number.isInteger(x[k])&&m[x[k]]!=null)x[k]=m[x[k]];
   }
  }
  const id=JSON.stringify(q);
  if(!seen.has(id)){seen.add(id);yield q}
 }
}
