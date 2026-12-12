// Build one witness under the original restrictions. Never assign these cells
// to the search settings, frontier, support pool or proof requests.
export function referenceInput(ref,{s,inv,locks,layouts,base,pool,grandId,config,mcOrder,catalog}){
  const raw=ref.cells;
  if(!Array.isArray(raw)||raw.length!==6||!raw.slice(0,3).every(c=>c?.id)||
     raw.filter(c=>c?.kind==='support').length!==1)throw Error('请指定前排三人和唯一的助战位置');
  const pos=raw.findIndex(c=>c?.kind==='support'),sup=raw[pos].id,supFront=pos<3;
  const P=raw.slice(0,3).filter(c=>c.kind!=='support').map(c=>c.id);
  if(grandId&&!supFront&&!P.includes(grandId))throw Error('冠位战助战后排时，己方冠位必须在前排');
  if(!sup||!locks.cells(P,supFront))throw Error('参考前排或助战位置不符合本次设置');
  const fixed=locks.requested.cells??[],any=locks.anyCells??{};
  const pick=(c,k)=>c?.ces?.[k]===undefined?'auto':c.ces[k];
  const merge=(a,b)=>{
    if(a!=='auto'&&b!=='auto'&&a!==b)throw Error('参考礼装与正式锁位冲突');
    return a==='auto'?b:a;
  };
  const variant=layouts.find(v=>v.ids.includes(sup)&&v.ces.every((id,k)=>{
    const x=pick(raw[pos],k);
    return x==='auto'||x===id||(id==='auto'&&(x==null||base.supAuto.includes(x)));
  }));
  if(!variant)throw Error('助战或助战礼装不在本次允许范围');
  const taken=new Set(s.cells.flatMap(c=>c?.kind!=='support'?(c?.ces??[]).filter(Number.isInteger):[]));
  const cells=raw.map((c,i)=>{
    const lock=fixed[i]??s.cells[i];
    if(!c?.id){
      if(c?.ces?.some(Number.isInteger))throw Error('参考栏指定礼装时请同时选择佩戴者');
      if(c?.kind==='support')throw Error('请指定助战');
      return s.cells[i]??null;
    }
    const borrowed=i===pos;
    if(!borrowed&&!pool.includes(c.id))throw Error('第 '+(i+1)+' 位不在本次己方候选中');
    if(lock && ((lock.kind==='support')!==borrowed || (lock.id!=null&&lock.id!==c.id)))
      throw Error('参考编队与第 '+(i+1)+' 格锁位冲突');
    const slots=borrowed?base.supportSlots:c.id===grandId?2:1;
    const ces=[0,1].map(k=>{
      let x=pick(c,k);
      if(k>=slots){
        if(Number.isInteger(x))throw Error('第 '+(i+1)+' 格没有此礼装位');
        return null;
      }
      if(borrowed)return merge(x,variant.ces[k]);
      const pinned=k===0&&Object.hasOwn(any,i)?any[i]:pick(lock,k);
      if(Number.isInteger(x)){
        if(Number.isInteger(pinned)&&inv.real(pinned)===x)return pinned;
        const eligible=id=>!taken.has(id)&&(base.ownAuto.includes(id)||(i<3&&inv.auto.includes(id)));
        const id=[...inv.builds.keys()].find(id=>inv.real(id)===x&&eligible(id));
        if(id==null)throw Error('第 '+(i+1)+' 格礼装不可用。请检查持有数量及实战礼装候选');
        taken.add(id);x=id;
      }
      return merge(x,pinned);
    });
    return borrowed?{kind:'support',ces}:{kind:'own',id:c.id,form:lock?.form??s.forms?.[c.id]??null,ces};
  });
  const mc=mcOrder.find(m=>m.id===ref.mc)??(Object.hasOwn(catalog??{},ref.mc)?{id:ref.mc,level:10}:null);
  if(!mc && (ref.mc!=null||mcOrder.length))throw Error('请选择图鉴中的御主礼装');
  const mode=config.profile(sup).bondMode;
  const combo={sup,mc,ownNp50:!!grandId&&!!ref.ownNp50,supNp50:!!grandId&&(mode==='auto'?!!ref.supNp50:mode==='np50')};
  return {P,supFront,v:variant.id,combo,cells,mlb:variant.mlb};
}

// The existing prefix certifier is much faster for NP-first attacks. Accept
// only a literal match, never its mixed/alternate plan, then try the general
// constrained hand tree for other orders, redraws and conditional targets.
export function prefixPlan(waves){
  if(!Array.isArray(waves)||!waves.length)return null;
  const plan=[];
  for(const w of waves){
    if(w.cards?.length!==3||!Array.isArray(w.skills))return null;
    const nps=[];
    for(const [i,c] of w.cards.entries()){
      if(Number.isInteger(c.np)&&i===nps.length)nps.push(c.np);
      else if(!c.any && (c.np!=null||c.svt!=null||c.color!=null))return null;
    }
    if(!nps.length)return null;
    plan.push({wave:plan.length+1,skills:w.skills,nps,...(w.enemyTarget!=null&&{enemyTarget:w.enemyTarget})});
  }
  return plan;
}

