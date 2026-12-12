// 冷却资源估算器中的乐观上界。第一次从第一面施技算起，自然推进到截止面。
// 单体资源可分别全给每个目标。能重开的减 CD 来源不设次数上限，避免漏计连锁。
// 返回 true 表示仍值得保留。这个表只用于简化同一资源模型里的目标枚举。
export function possibleCutTargets(members,master,horizon=2){
  if(!(master>0)||members.some(p=>p.skills.length!==3||!p.complete))return members.map(()=>true);
  const sources=members.flatMap((p,owner)=>p.cutList.map(c=>({...c,owner})));
  if(sources.some(c=>!Number.isInteger(c.skill)||!members[c.owner].skills[c.skill-1]||
    !Number.isFinite(c.v)||c.v<0||!['self','others','one','all'].includes(c.to)))return members.map(()=>true);
  const reaches=(s,i)=>s.to==='all'||s.to==='one'||(s.to==='self'?s.owner===i:s.owner!==i);
  const upper=members.map((_,i)=>master+sources.reduce((n,c)=>n+(reaches(c,i)?c.v:0),0));
  const renewed=new Set();
  for(let pass=0;pass<=sources.length;pass++){
    let changed=false;
    sources.forEach((c,j)=>{
      if(renewed.has(j)||!c.v)return;
      const sk=members[c.owner].skills[c.skill-1];
      if(sk.cd-sk.reload>horizon+upper[c.owner])return;
      renewed.add(j);changed=true;
      for(let i=0;i<members.length;i++)if(reaches(c,i))upper[i]=Infinity;
    });
    if(!changed)break;
  }
  return members.map((p,i)=>p.skills.some(s=>s.ready>0||s.cd-s.reload<=horizon+upper[i]));
}
