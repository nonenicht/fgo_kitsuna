// 将不同实体副本仅在求解内部拆成不同编号。助战始终使用原礼装库。
// 编队里锁定的己方礼装（SPEC 第 10 节 2026-12-11）：按格子里填的突破和等级另建一张“锁定副本”，和账号有什么礼装无关。
// 账号里有同名礼装时，锁定占用其中一张（有几张按几张算），别人就不能再用这张；账号里没有就只按填的值。
// 没填突破和等级的锁定（内部调用、旧测试）照旧：按 copyIndex 或第一张空闲副本。
import { ceStatsOf, ceStatsError } from './ceStats.js';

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
  const used=new Set(),reserved=new Set(),lockedIds=new Set();
  // “程序选从者 + 指定礼装”的格子（ownAny）和指定从者的格子一样锁定礼装
  const pinsCE=c=>c?.kind==='own'||c?.kind==='ownAny';
  for(const c of settings.cells??[])if(pinsCE(c))c.ces?.forEach((id,k)=>{
    if(c.copyIndex?.[k]!=null&&!ceStatsOf(c,k))reserved.add(copies.get(id)?.[c.copyIndex[k]]);
  });
  // 锁定占用账号里的哪一张：突破相同且等级相同的优先，其次突破相同（等级高的先），再其次突破高的、等级高的
  function consume(id,st){
    const rank=x=>{const b=builds.get(x),same=b.limitCount===st.limitCount;return [same?1:0,same&&b.lv===st.lv?1:0,b.limitCount,b.lv];};
    const free=(copies.get(id)??[]).filter(x=>!used.has(x)&&!reserved.has(x));
    if(!free.length)return;
    const better=(a,b)=>{const ra=rank(a),rb=rank(b);for(let i=0;i<ra.length;i++)if(ra[i]!==rb[i])return ra[i]>rb[i];return false;};
    const x=free.reduce((a,b)=>better(b,a)?b:a);
    used.add(x);ownedCE[x]=false;
  }
  const cells=(settings.cells??[]).map((c,i)=>{
    if(!pinsCE(c))return c;
    return {...c,ces:c.ces?.map((id,k)=>{
      if(!Number.isInteger(id))return id;
      const st=ceStatsOf(c,k);
      if(st){
        const ce=byId.get(id);
        if(!ce)throw Error('未知礼装 '+id);
        const why=ceStatsError(data,id,st);
        if(why)throw Error('第 '+(i+1)+' 格锁定的礼装 '+(ce.cn||ce.jp||id)+'：'+why);
        consume(id,st);
        const v=next++;
        original.set(v,id);extra.push({...ce,id:v});lockedIds.add(v);
        builds.set(v,{id,lv:st.lv,limitCount:st.limitCount,limitBreak:st.limitCount>=4,locked:true});
        ceMlb[v]=st.limitCount>=4;ownedCE[v]=false;
        return v;
      }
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
  // restore 的反向：结果里存的是真实礼装编号和副本练度（ceBuilds），换回这次的内部编号。
  // 编队锁定的格子直接用这次锁定的编号（锁定副本只属于那一格）；其余按突破和等级找同一种副本，
  // 不用锁定副本，也不用别的格子锁定的副本，账号里能用的副本优先。找不到时留真实编号。
  const pinned=new Set(cells.flatMap(c=>pinsCE(c)?(c.ces??[]).filter(Number.isInteger):[]));
  function internal(layout){
    const taken=new Set();
    return layout.map((c,i)=>{
      if(c?.kind!=='own')return c;
      const lock=pinsCE(cells[i])?cells[i]:null;
      return {...c,ces:(c.ces??[]).map((id,k)=>{
        if(id==null)return id;
        const v=lock?.ces?.[k];
        if(Number.isInteger(v)&&real(v)===id&&!taken.has(v)){taken.add(v);return v;}
        const b=c.ceBuilds?.[k];
        const fits=[...builds].filter(([x,copy])=>copy.id===id&&!copy.locked&&!pinned.has(x)&&!taken.has(x)&&
          (!b||(copy.lv===b.lv&&copy.limitBreak===b.limitBreak)));
        const x=(fits.find(([x])=>ownedCE[x]!==false)??fits[0])?.[0];
        if(x==null)return id;
        taken.add(x);return x;
      })};
    });
  }
  const friendCEs=settings.supportMode==='list'?settings.friendCEs:data.ces.filter(c=>c.bond).map(c=>c.id);
  return {data:extra.length?{...data,ces:[...data.ces,...extra]}:data,
    settings:{...settings,cells,ownedCE,ceMlb,...(extra.length?{extraCE:extra,supportMode:'list',friendCEs}:{})},
    real,builds,restore,internal,auto,extra,lockedIds};
}
