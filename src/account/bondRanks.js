// 读取本机记录。未知和羁绊 0 有区别；可借名单也只按本人账号里同一位的等级筛选。
export function readRank(value) {
  if(typeof value==='string'&&/^\d+$/.test(value))value=Number(value);
  return Number.isInteger(value)&&value>=0&&value<=99?value:null;
}
export const rankOf=(bond,id)=>readRank(bond?.[id]?.rank);
export function bondValue(rank,cap=10){
  const n=readRank(rank);
  if(n==null)throw Error('羁绊等级无效');
  return {rank:n,max:Math.max(n,readRank(cap)??10)};
}
export const emptyBondFilter=()=>({mode:'all',min:0,max:9,ranks:[],owned:true,onlyOpen:false});
export function matchesBond(bond,id,owned,f){
  if(!f||f.mode==='all')return true;
  if(f.owned&&!owned)return false;
  const n=rankOf(bond,id);
  if(f.mode==='missing')return n==null;
  if(n==null)return false;
  const cap=readRank(bond[id].max);
  if(f.mode==='cap')return cap!=null&&n>=cap;
  if(f.mode==='open'||f.onlyOpen){
    if(cap==null||n>=cap)return false;
    if(f.mode==='open')return true;
  }
  switch(f.mode){
    case 'lte':return n<=f.max;
    case 'gte':return n>=f.min;
    case 'eq':return n===f.max;
    case 'range':return n>=f.min&&n<=f.max;
    case 'pick':return f.ranks.includes(n);
    default:return false;
  }
}
// 一次选人只更新一次名单，保留本次筛选之外的手工增删和原有排序。
export function batchIds(ids,more,action){
  if(action==='only')return [...new Set(more)];
  const keys=new Set(more);
  if(action==='remove')return ids.filter(id=>!keys.has(id));
  return [...new Set([...ids,...more])];
}
export function batchRange(range,more,action,owned){
  if(action==='only'||range.base==='custom'){
    return {base:'custom',ids:batchIds(range.ids??[],more,action)};
  }
  const inBase=id=>range.base==='all'||owned(id);
  const yes=action!=='remove';
  const add=batchIds(range.add??[],more,'remove');
  const remove=batchIds(range.remove??[],more,'remove');
  for(const id of new Set(more)){
    if(yes&&!inBase(id))add.push(id);
    if(!yes&&inBase(id))remove.push(id);
  }
  return {base:range.base,add,remove};
}
