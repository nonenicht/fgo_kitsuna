// 换位只传六个来源格。副本、突破、等级随卡走，人物、助战和锁格不动。
export const identityOrder=()=>[0,1,2,3,4,5];
export const signature=p=>JSON.stringify(p.map(s=>[s.kind,s.id,s.ce?.id,s.ce?.lv,s.ce?.limitBreak,s.free]));
export function assertOrder(p,order){
  if(!Array.isArray(p)||p.length!==6||!Array.isArray(order)||order.length!==6||
    new Set(order).size!==6||identityOrder().some(i=>{
      const j=order[i];
      return !Number.isInteger(j)||j<0||j>=6||i!==j&&(!p[i].free||!p[j].free||p[i].kind!=='own'||p[j].kind!=='own');
    }))throw Error('换位无效。请保留助战、锁定位置和每张礼装的数量。');
}
export function moveEquipment(p,order){
  assertOrder(p,order);
  return p.map((s,i)=>({...s,ce:p[order[i]].ce,atk:p[order[i]].atk,effect:p[order[i]].effect,eventCe:p[order[i]].eventCe}));
}
export function moveLayout(cells,order){
  return cells.map((c,i)=>{
    if(i===order[i])return c;
    const from=cells[order[i]];
    return {...c,ces:[from?.ces?.[0]??null,...(c.ces?.slice(1)??[])],
      ceBuilds:[from?.ceBuilds?.[0]??null,...(c.ceBuilds?.slice(1)??[])]};
  });
}
export function moveTeam(team,p,layout){
  return team.map((t,i)=>{
    if(i>=3||!t||!p[i].free)return t;
    const {ce:old,...rest}=t,ce=p[i].ce;
    if(!ce)return rest;
    const lv=layout?.[i]?.ceBuilds?.[0]?.lv??ce.lv;
    return {...rest,ce:{...ce,lv}};
  });
}
export function moveEntry(e,order){
  const placement=moveEquipment(e.placement,order),layout=moveLayout(e.layout,order);
  const battleTeam=moveTeam(e.battleTeam,placement),currentTeam=moveTeam(e.currentTeam,placement,layout);
  return {...e,placement,layout,battleTeam,currentTeam,verification:{...e.verification,request:{...e.verification.request,team:battleTeam}}};
}

// 逐张处理。按前排占用的三位掩码保留最佳分配。纯白值先取前排最高总 ATK，再看培养成本与交换次数。
export function assignFront(p,cost,highFirst=false){
  const targets=[0,1,2].filter(i=>p[i].free);
  const dp=Array(8);dp[0]={atk:0,cost:0,moves:0,order:identityOrder()};
  for(let j=0;j<6;j++){
    if(!p[j].free)continue;
    const c=targets.map(i=>cost(i,j));
    for(let mask=7;mask>=0;mask--){
      const prev=dp[mask];if(!prev)continue;
      for(const [k,i] of targets.entries()){
        const bit=1<<i;
        if(mask&bit||!Number.isFinite(c[k]))continue;
        const total=prev.cost+c[k],moves=prev.moves+(i===j?0:1),best=dp[mask|bit];
        const atk=prev.atk+(highFirst?p[j].atk:0);
        if(best&&(best.atk>atk||best.atk===atk&&(best.cost<total||best.cost===total&&best.moves<=moves)))continue;
        const order=prev.order.slice();order[i]=j;
        dp[mask|bit]={atk,cost:total,moves,order};
      }
    }
  }
  const best=dp[targets.reduce((n,i)=>n|(1<<i),0)];
  if(!best)return null;
  const used=best.order.slice(0,3),spare=targets.filter(i=>!used.includes(i));
  for(let i=3;i<6;i++)if(used.includes(i))best.order[i]=spare.shift();
  assertOrder(p,best.order);
  return best;
}

export function placeStages(entry,orders){
  const activityStages=entry.activityStages.map((stage,i)=>{
    if(orders[i].every((v,k)=>v===k))return stage;
    const placement=moveEquipment(stage.placement,orders[i]);
    const v=stage.verification,team=moveTeam(v.request.team,placement);
    return {...stage,placement,layout:moveLayout(stage.layout,orders[i]),verification:{...v,request:{...v.request,team}}};
  });
  const verification=activityStages[0].verification;
  const battleTeam=verification.request.team;
  const currentTeam=entry.currentTeam.map((t,i)=>t&&i<3?{...t,ce:battleTeam[i].ce}:t);
  return {...entry,activityStages,verification,battleTeam,currentTeam};
}
