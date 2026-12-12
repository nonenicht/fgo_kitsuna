// Recover distinct physical CE IDs before evaluating an exported layout.
// Prefer a locked matching copy. For identical unlocked copies any unused ID
// is equivalent. Missing, duplicated and stale build records are rejected.
// 编队锁定的礼装（ceBuilds 带 locked，SPEC 第 10 节 2026-12-11）按格子里填的值，和账号无关：
// 原样接受；库存里有同样的锁定副本时用它的编号，没有就留真实编号。
export function auditInventoryLayout(inv,layout,locked=[]){
  const used=new Set();
  const byId=new Map();
  for(const [id,build] of inv.builds){
    const ids=byId.get(build.id)??[];
    ids.push(id);byId.set(build.id,ids);
  }
  locked=locked??[];
  const reserved=new Set(locked.flatMap(c=>c?.kind==='own'?(c.ces??[]).filter(Number.isInteger):[]));
  return layout.map((c,p)=>{
    if(c?.kind!=='own') return c;
    const ces=c.ces.map((raw,k)=>{
      const b=c.ceBuilds?.[k];
      if(raw==null){
        if(b) throw Error('空位带有礼装记录');
        return raw;
      }
      if(b?.locked){
        if(b.id!==raw) throw Error('锁定礼装记录与站位不符 '+raw);
        const v=(byId.get(raw)??[]).find(id=>{
          const copy=inv.builds.get(id);
          return copy.locked&&!used.has(id)&&copy.lv===b.lv&&copy.limitBreak===b.limitBreak&&copy.limitCount===b.limitCount;
        });
        if(v==null) return raw;
        used.add(v);
        return v;
      }
      const pinned=locked[p]?.ces?.[k];
      const candidates=(byId.get(raw)??[]).filter(id=>{
        const copy=inv.builds.get(id);
        if(copy.locked||used.has(id)||(Number.isInteger(pinned)?id!==pinned:reserved.has(id))) return false;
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
