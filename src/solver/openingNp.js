// 与 BattleUtils.getShownTds 的主宝具分组、优先级和外观隐藏规则一致。
// 变色按钮的宝具也会有高优先级，不能把它当成开场宝具。
export function openingNp(s,hidden=[]){
  let current;
  for(const n of s?.noblePhantasms??[]){
    if((n.num??1)!==1||hidden.some(r=>r.tds?.includes(n.id))||
        s.svtChange?.some(c=>c.beforeTreasureDeviceIds?.includes(n.id)))continue;
    if(current==null||(n.priority??0)>=(current.priority??0))current=n;
  }
  return current;
}
