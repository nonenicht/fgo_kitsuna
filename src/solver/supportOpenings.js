// 只靠伤害来分配宝具会漏掉不造成伤害的全队充能宝具。这里的数值只用来
// 安排试打顺序。实际的充能时点、宝具顺序、技能和通关仍由引擎判定。
const damage = p => p?.damage?.some(row => row.some(x => x > 0));
const aid = p => p?.npParty > 0 && p.npBuff > 0 && p.damage?.length && !damage(p);
const charge = p => p.party ?? 0;
const ready = (p, shared) => (p.initial ?? 0) + shared + Math.max(0, (p.self ?? 0) - charge(p));

export function supportOpening(script, party) {
  const [first,...rest] = script.waves;
  if (first?.np?.length !== 1 || !rest.some(t => t.np?.length) || party.some(p => !p)) return null;
  const caster = first.np[0];
  const i = party.findIndex((p,j) => j !== caster && aid(p) && !rest.some(t => t.np.includes(j)));
  if (i < 0) return null;
  const shared = party.reduce((v,p) => v + charge(p),0);
  if (ready(party[i],shared) < 100 || ready(party[caster],shared) + party[i].npParty < 100) return null;
  return {...script,waves:[{...first,np:[i,caster]},...rest]};
}

// 在既有候选中优先试一次“全队开局已充满、前两面连发、末面交棒”。
// 先按充能和试伤排序，限量查阅原分工。没有合适人选时不增加战斗试算。
export function firstRelay(reading, roster, rules, assess, compare, scriptOf) {
  if (reading.waves?.length !== 3 || !assess || !roster.some(aid)) return null;
  const [start, mid, end] = reading.waves;
  const rate = (p,w) => (p.damage?.[w.index]?.[w.top] ?? 0) / Math.max(1,w.H1);
  const score = p => Math.min(1,rate(p,start)) + Math.min(1,rate(p,mid));
  const owner = rules.owner ?? (x => x);
  const leads = roster.filter(p => damage(p) && (p.aoe || start.n === 1 && mid.n === 1) &&
    rate(p,start) >= 1 && (p.self ?? 0) - charge(p) + (p.refund?.[0] ?? 0) + (p.npParty ?? 0) > 0)
    .sort((a,b) => score(b)-score(a)).slice(0,16);
  if (!leads.length) return null;
  const finishers = roster.filter(p => damage(p) && rate(p,end) > 0 && (p.aoe || end.n <= 3))
    .sort((a,b) => rate(b,end)-rate(a,end)).slice(0,32);
  const candidates = [];
  for (const h of roster.filter(aid)) for (const a of leads) for (const b of finishers) {
    if (a === b) continue;
    const shared = charge(h) + charge(a) + charge(b);
    if (Math.min(h.initial,a.initial,b.initial) + shared < 100) continue;
    const second = (a.self ?? 0) - charge(a) + (a.refund?.[0] ?? 0) + (a.npParty ?? 0) + h.npParty;
    if (second < 100) continue;
    const party = [h,a,b].sort((x,y) => owner(x.id)-owner(y.id));
    const ids = party.map(p => p.id);
    if (rules.allowTrio?.(ids) === false) continue;
    const tier = Math.max(...ids.map(id => rules.tierOf?.(id) ?? 0));
    if (tier > (rules.maxTier ?? Infinity)) continue;
    const value = score(a) * Math.min(1,rate(b,end)) * (1 + h.npBuff / 100);
    candidates.push({party,ids,tier,value,lead:party.indexOf(a),last:party.indexOf(b)});
  }
  for (const c of candidates.sort((a,b) => b.value-a.value || a.tier-b.tier).slice(0,6)) {
    for (const row of assess(c.ids,{viableOnly:true}).sort(compare)) {
      if (!row.ok || rules.planAllowed?.(row.plan) === false) continue;
      const s = scriptOf(row);
      if (s.unsupported || !s.waves.every((w,i) => w.np.length===1 && w.np[0]===(i<2?c.lead:c.last))) continue;
      const p = supportOpening(s,c.party);
      if (p && row.mcTry?.length) return {x:{...row,tier:c.tier}, p, code:row.mcTry[0]};
    }
  }
  return null;
}
