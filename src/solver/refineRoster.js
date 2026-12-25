// 同一条榜单原解可能是按培养上限计算的。比较时用本人的宝具等级另做起点，
// 保留原解可达的上限，不改变借用、手填的更低宝具或原榜单。
export function withRoster(entry,account) {
  if(!entry.currentTeam||!account?.servants)return entry;
  const currentTeam=entry.currentTeam.map((t,i)=>{
    if(!t||i>=3||entry.layout[i]?.kind!=='own')return t;
    const n=account.servants[t.svtId]?.tdLv;
    const cap=entry.battleTeam[i]?.tdLv??t.tdLv;
    if(!Number.isInteger(n)||n<1||n>5||!cap)return t;
    return {...t,tdLv:Math.min(cap,n)};
  });
  return {...entry,currentTeam};
}
export function rosterModel(model) {
  return model.map(m=>m.own&&m.tdMin!=null?{...m,tdLv:m.tdMin}:m);
}
export function applyTraining(entry,row) {
  if(!row?.model||!entry.battleTeam)return entry;
  const battleTeam=entry.battleTeam.map((t,i)=>{
    const m=row.model[i];
    return t&&m?.own&&m.tdLv!=null?{...t,tdLv:m.tdLv}:t;
  });
  const v=entry.verification;
  return {...entry,battleTeam,verification:v&&{...v,request:{...v.request,team:battleTeam.slice(0,3)}}};
}
export const npCost=model=>model.reduce((n,m)=>n+(m.own&&m.tdMin?Math.max(0,m.tdLv-m.tdMin):0),0);