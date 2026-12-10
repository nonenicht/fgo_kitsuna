// 搜索途中已经验证过、但没占名次的方案，按羁绊插在名次之间（SPEC 第 10 节 2026-12-07）。
// ranked：榜上的名次（羁绊从高到低）；archive：结束或停止后才有的已验证方案（verifiedArchive）。
// 返回 between[k]：放在第 k+1 名下面的（羁绊不高于第 k+1 名、高于第 k+2 名；和某一名同分的放在同分那几名的最后一名下面），
// above：比第 1 名还高的（一般不会有），below：比最后一名还低的。只是显示，不改名次和证明。
import { TIERS } from '../solver/tiers.js';

const cmp = (a, b) => a.bond - b.bond || (a.totalBond ?? 0) - (b.totalBond ?? 0);

export function placeArchive(ranked, archive, scope, tier, grouped=false) {
  const shown = new Set(ranked.flatMap((e) => [e, ...(e.alternatives ?? [])]).map((e) => e.archiveId));
  let extra = (archive ?? []).filter((e) => e.scopes.includes(scope) &&
    TIERS.indexOf(e.lowestTier) <= TIERS.indexOf(tier) && !shown.has(e.archiveId));
  if(grouped){
    const byTeam=new Map(),onBoard=new Set(ranked.map(x=>x.key));
    for(const x of extra.slice().sort((a,b)=>cmp(b,a))){
      const key=x.key??x.archiveId;
      if(onBoard.has(key))continue;
      if(!byTeam.has(key))byTeam.set(key,{...x,alternatives:[]});
      else byTeam.get(key).alternatives.push(x);
    }
    extra=[...byTeam.values()];
  }
  const between = ranked.map(() => []), above = [], below = [];
  for (const x of extra) {
    if (!ranked.length || cmp(x, ranked.at(-1)) < 0) { below.push(x); continue; }
    if (cmp(x, ranked[0]) > 0) { above.push(x); continue; }
    let k = 0;
    while (k + 1 < ranked.length && cmp(ranked[k + 1], x) >= 0) k++;
    between[k].push(x);
  }
  return { between, above, below };
}
