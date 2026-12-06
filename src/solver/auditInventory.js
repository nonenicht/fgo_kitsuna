// Recover distinct physical CE IDs before evaluating an exported layout.
// Prefer a locked matching copy. For identical unlocked copies any unused ID
// is equivalent. Missing, duplicated and stale build records are rejected.
export function auditInventoryLayout(inv,layout,locked=[]){
  const used=new Set();
  const byId=new Map();
  for(const [id,build] of inv.builds){
    const ids=byId.get(build.id)??[];
    ids.push(id);byId.set(build.id,ids);
  }
  locked=(locked??[]).map(c=>c?.kind!=='own'?c:{...c,ces:c.ces?.map((id,k)=>{
    const index=c.copyIndex?.[k];
    return index==null || !byId.has(id)?id:(byId.get(id)[index]??-1);
  })});
  const reserved=new Set(locked.flatMap(c=>c?.kind==='own'?(c.ces??[]).filter(Number.isInteger):[]));
  return layout.map((c,p)=>{
    if(c?.kind!=='own') return c;
    const ces=c.ces.map((raw,k)=>{
      const b=c.ceBuilds?.[k];
      if(raw==null){
        if(b) throw Error('空位带有礼装记录');
        return raw;
      }
      const pinned=locked[p]?.ces?.[k];
      const candidates=(byId.get(raw)??[]).filter(id=>{
        if(used.has(id)||(Number.isInteger(pinned)?id!==pinned:reserved.has(id))) return false;
        const copy=inv.builds.get(id);
        return b?b.id===raw&&b.lv===copy.lv&&b.limitBreak===copy.limitBreak&&
          (b.limitCount==null||b.limitCount===copy.limitCount):id===raw;
      });
      if(!candidates.length) throw Error('未找到相符且未重复使用的礼装副本 '+raw);
      used.add(candidates[0]);
      return candidates[0];
    });
    return {...c,ces};
  });
}
