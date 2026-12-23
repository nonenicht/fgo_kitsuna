// 借用身份与己方身份分开编号。战斗外观的临时编号先经 owner 解回身份。
export const SUPPORT_BASE=1e9;
export const isSupportEntity=id=>id>=SUPPORT_BASE;
export const realOf=id=>isSupportEntity(id)?id-SUPPORT_BASE:id;

// 三个己方前排全锁时，保留三人的入队要求。助战上前，空出的后排格接收原从者及其锁定装备。
// 外观、礼装副本号和突破数据均随整个格子移动。已有的后排锁位不会被覆盖。
export function lockedFront(cells) {
  const front=cells?.slice(0,3);
  return front?.length===3 && front.every(c=>c?.kind==='own' && Number.isSafeInteger(c.id)) ?
    front.map(c=>c.id) : null;
}
export function benchSlot(cells) {
  if (cells?.some(c=>c?.kind==='support')) return -1;
  for(let i=3;i<6;i++)if(!cells?.[i])return i;
  return -1;
}
export function replaceFront(cells,i,friend) {
  const j=benchSlot(cells);
  if (j<0 || i<0 || i>=3 || friend?.row==='back' || !lockedFront(cells))return null;
  const next=Array.from({length:6},(_,k)=>cells[k]??null);
  next[j]=cells[i];
  next[i]={kind:'support',ces:['auto',null],...friend};
  return next;
}

// 只由两名仍在前排的己方从者判定让位者，借用的同名从者不占用己方身份。
export function locksForParty(cells,team,friend) {
  const pins=lockedFront(cells);
  if (!pins) return cells;
  const front=team.slice(0,3);
  const mine=front.filter(m=>m&&m.kind!=='support'&&!m.support).map(m=>m.svtId??m.id);
  if(mine.length!==2||!front.some(m=>m?.kind==='support'||m?.support))return cells;
  const left=pins.filter(id=>!mine.includes(id));
  if (left.length!==1) return cells;
  return replaceFront(cells,pins.indexOf(left[0]),friend)??cells;
}

// 只枚举 A/B/C 和助战替换其中一位的合法来源。先按三人身份，再展开实际可用的战斗形态。
// 借来的从者始终有独立编号，即使己方持有同名从者，也有自己的宝具、追加技能和礼装。
export function* fixedTriples(tokens,pins,owner,scope) {
  const mine=pins.map(()=>[]),guests=[];
  for(const t of tokens) {
    const id=owner(t),k=pins.indexOf(id);
    if(k>=0)mine[k].push(t);
    else if(isSupportEntity(id))guests.push(t);
  }
  function* product([xs,ys,zs]) {
    for(const a of xs)for(const b of ys)for(const c of zs)yield [a,b,c];
  }
  if(scope!=='front')yield* product(mine);
  if(scope!=='back') for(const guest of guests)for(let i=0;i<3;i++)
    yield* product(mine.map((xs,j)=>i===j?[guest]:xs));
}

export function matchesFixedTrio(owners,pins) {
  return owners.length===3 && new Set(owners).size===3 &&
    owners.every(id=>pins.includes(id)||isSupportEntity(id)) && owners.filter(isSupportEntity).length<=1;
}
