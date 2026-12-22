// 仅全程通过的行能降配。合并战斗输入完全相同的区间，保留覆盖范围。
export function refinementEntry(row) {
  if(row.status!=='verified'||!row.runs||row.runs!==row.covered||!row.entry?.currentTeam)return null;
  const unique=new Map();
  let n=0;
  for(const step of row.steps??[]){
    if(step.type!=='run')continue;
    const cert=step.o?.cert, req=cert?.request;
    if(!Number.isSafeInteger(step.n)||step.n<=0||!req?.team||!cert.fixedPlan?.fixedTurns?.length)return null;
    const {quest,mysticCode,options}=req;
    const verification={request:{quest,mysticCode,options,team:req.team.slice(0,3)},fixedPlan:cert.fixedPlan};
    // 后排变化不产生新的战斗。合并的阶段只能自动使用各段共有的可调位置。
    const key=JSON.stringify(verification);
    if(!unique.has(key))unique.set(key,{ranges:[],verification,...(step.o.placement&&{placement:step.o.placement,layout:step.o.layout.cells,manualPlacement:step.o.manualPlacement})});
    const group=unique.get(key);
    if(group.ranges.length&&group.placement){
      if(!step.o.placement)delete group.placement;
      else group.placement=group.placement.map((s,i)=>{
        const other=step.o.placement[i];
        if(!other.free||s.id!==other.id||s.effect!==other.effect||s.atk!==other.atk||
            JSON.stringify(s.ce)!==JSON.stringify(other.ce))return {...s,free:false};
        return s;
      });
    }
    if(step.o.manualPlacement)group.manualPlacement=true;
    group.ranges.push([n+1,n+step.n]);n+=step.n;
  }
  if(!n||n!==row.runs)return null;
  const activityStages=[...unique.values()],verification=activityStages[0].verification;
  const battleTeam=verification.request.team;
  // 前排固定，每段只替换原来已验证的礼装；不能把战斗榜礼装拿来顶替。
  return {...row.entry,manualPlacement:activityStages.some(s=>s.manualPlacement),activityStages,battleTeam,verification,activityRuns:n,ceLocked:[true,true,true],
    mysticCode:verification.request.mysticCode,currentTeam:row.entry.currentTeam.slice(0,3).map((m,i)=>m&&({...m,ce:battleTeam[i].ce}))};
}
export const rangesOf=s=>s.ranges.map(([a,b])=>a===b?String(a):a+'–'+b).join('、');
