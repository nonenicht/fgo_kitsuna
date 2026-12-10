// 两条清场建议组成一份可观察策略。只拼接同一个战斗输入，整份候选必须独立通过。
// 只用于名次。实际复核仍须区分助战、站位、装备和培养。
export const rosterKey=ids=>JSON.stringify([...ids].sort((a,b)=>a-b));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function* tests(){
 for(const n of [1,2,3,4,5]){
  for(const color of [1,2,3])yield {color,n};
  for(const svt of [0,1,2])yield {svt,n};
  for(const svt of [0,1,2])for(const color of [1,2,3])yield {svt,color,n};
 }
}
function row(p,k,w,lane,skip=0,restrict){
 for(const skill of w.skills.slice(skip)){p[k]={skill};k+='s'}
 const shape=w.cardPattern;
 const explicit=Array.isArray(shape)&&shape.length===3&&shape.every(i=>Number.isInteger(i)&&i>=-1)&&same(shape.filter(i=>i>=0),w.nps);
 const cards=w.fixedCards?[...w.fixedCards]:explicit?shape.map(i=>i<0?{}:{np:i}):w.nps.map(np=>({np}));
 while(cards.length<3)cards.push({});
 const slot=cards.findIndex(x=>x.np==null);
 if(restrict&&slot>=0){const {n,...pattern}=restrict;cards[slot]=pattern}
 p[k]={cards,enemy:w.enemyTarget??0,lane};
}
export function* combinePlans(a,b){
 if(!a.length||a.length!==b.length)return;
 const diff=a.findIndex((w,i)=>!same(w,b[i]));
 if(diff<0)return;
 // 判断可早于首次不同的技能。两支在后续各面分别走甲、乙，不偷看未来手牌。
 for(const t of tests())for(let at=0;at<=diff;at++)for(const [yes,no] of [[a,b],[b,a]]){
  const x=yes[at],y=no[at];let common=0;
  while(common<x.skills.length&&same(x.skills[common],y.skills[common]))common++;
  for(const restrict of x.nps.length<3?[null,t]:[null])for(const skip of common?[common,0]:[0]){
   const p={};for(let i=0;i<at;i++)row(p,(i+1)+':0',a[i],0);
   let k=(at+1)+':0';for(const skill of x.skills.slice(0,skip)){p[k]={skill};k+='s'}
   p[k]={test:[t]};row(p,k+'y',x,0,skip,restrict);row(p,k+'n',y,1,skip);
   for(let i=at+1;i<a.length;i++){row(p,(i+1)+':0',yes[i],0);row(p,(i+1)+':1',no[i],1)}
   yield p;
  }
 }
}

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
