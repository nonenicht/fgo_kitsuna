// 将不同实体副本仅在求解内部拆成不同编号。助战始终使用原礼装库。
// 保留原始下标，使指定副本在同练度副本很多时仍可准确锁定。
export function inventory(data,account,settings){
  const byId=new Map(data.ces.map(c=>[c.id,c])),original=new Map(),builds=new Map(),copies=new Map();
  const extra=[],ownedCE={...settings.ownedCE},ceMlb={...settings.ceMlb};
  let next=800000000;
  for(const [key,c] of Object.entries(account.ces??{})){
    const id=+key,ce=byId.get(id);
    if(!ce || !(c.count>0))continue;
    const list=[];
    for(let i=0;i<c.count && i<(c.copies?.length||1);i++){
      const copy=c.copies?.[i]??c,lv=copy.lv??1,limitCount=copy.limitCount??(ceMlb[id]===false?0:4);
      const v=i===0?id:next++;
      list.push(v);original.set(v,id);
      builds.set(v,{id,lv,limitCount,limitBreak:limitCount>=4});
      ceMlb[v]=limitCount>=4;
      if(i){extra.push({...ce,id:v});ownedCE[v]=ownedCE[id]!==false;}
    }
    copies.set(id,list);
  }
  const real=id=>original.get(id)??id;
  const used=new Set(),reserved=new Set();
  // “程序选从者 + 指定礼装”的格子（ownAny）和指定从者的格子一样，占用一张实际副本
  const pinsCE=c=>c?.kind==='own'||c?.kind==='ownAny';
  for(const c of settings.cells??[])if(pinsCE(c))c.ces?.forEach((id,k)=>{
    if(c.copyIndex?.[k]!=null)reserved.add(copies.get(id)?.[c.copyIndex[k]]);
  });
  const cells=(settings.cells??[]).map(c=>{
    if(!pinsCE(c))return c;
    return {...c,ces:c.ces?.map((id,k)=>{
      if(!Number.isInteger(id))return id;
      const list=copies.get(id);
      if(!list)return id;
      const v=c.copyIndex?.[k]!=null?list[c.copyIndex[k]]:list.find(x=>!used.has(x)&&!reserved.has(x));
      if(v==null||used.has(v))throw Error('锁定礼装超过可用副本数量或重复使用同一副本 '+id);
      used.add(v);return v;
    })};
  });
  const extras=new Set(settings.battleCEs??[]);
  for(const id of extras)if(!copies.has(id))throw Error('参战礼装未持有 '+id);
  const auto=[...extras].flatMap(id=>copies.get(id)).filter(id=>ownedCE[id]!==false);
  const restore=layout=>layout.map(c=>c?.kind!=='own'?c:{...c,ces:c.ces.map(real),
    ceBuilds:c.ces.map(id=>builds.get(id)??null)});
  const friendCEs=settings.supportMode==='list'?settings.friendCEs:data.ces.filter(c=>c.bond).map(c=>c.id);
  return {data:extra.length?{...data,ces:[...data.ces,...extra]}:data,
    settings:{...settings,cells,ownedCE,ceMlb,...(extra.length?{extraCE:extra,supportMode:'list',friendCEs}:{})},
    real,builds,restore,auto,extra};
}
