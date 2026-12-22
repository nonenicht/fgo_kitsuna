// 只决定装备优先级。任何方案都必须用实际的战斗编成核验。
// 按出手者的宝具及确定锁卡的普通攻击分配。自然发牌的样例不是固定的出卡人。
export function attackRoles(plan) {
  const roles=Array.from({length:3},()=>({np:0,face:0,colors:[0,0,0,0]}));
  for(const [n,t] of (plan.fixedTurns??[]).entries()){
    const cards=t.cards??[];
    const nps=cards.filter(c=>c.np);
    for(const c of nps.length?nps:(plan.waves?.[n]?.np??[]).map(svt=>({svt}))){
      const r=roles[c.svt];if(!r)continue;
      r.np++;
      if(c.color>=1&&c.color<=3)r.colors[c.color]++;
    }
    if(t.lockedColors?.length){
      let k=0;
      for(const c of cards)if(!c.np){
        const color=t.lockedColors[k++],r=roles[c.svt];
        if(r&&color>=1&&color<=3){r.face++;r.colors[color]++;}
      }
    }
  }
  return roles;
}
export const attackWeight=r=>1+4*r.np+r.face;

// 不动借来的礼装和用户锁位。相同 ATK 优先沿用原装备。后排只接收换下的礼装。
export function bestFrontOrder(free,attack,roles){
  const order=free.map((_,i)=>i);
  const available=order.filter(i=>free[i]);
  const front=available.filter(i=>i<3).sort((a,b)=>attackWeight(roles[b])-attackWeight(roles[a]));
  for(const i of front){
    let best=0;
    for(let k=1;k<available.length;k++){
      const j=available[k],old=available[best];
      if(attack[j]>attack[old]||attack[j]===attack[old]&&j===i)best=k;
    }
    order[i]=available.splice(best,1)[0];
  }
  const spare=front.filter(i=>available.includes(i));
  for(const i of front)if(order[i]>=3)order[order[i]]=spare.shift();
  return order;
}
