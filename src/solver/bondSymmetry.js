import { condMatches, evaluateLayout } from '../core/bond.js';

// 仅用于同一次无锁定搜索、全队总分、自由礼装。固定冠位和强制成员各自单独成类。
// 对每种可用礼装，逐形态保留是否吃到加成。类内置换保持合法性和每格得分，
// 逆置换也成立，所以能转移最优值和一个最优布局。不能转移战斗结果。
export function shareBondBounds(inp, solve) {
  if (inp.mode !== 'team' || inp.cells?.some(Boolean)) return solve;
  const fixed = new Set([...inp.forced, inp.grandId]);
  const conditions = [...inp.ownAuto.map(id => inp.ceEff[id]), ...inp.supAuto.map(id => inp.supEff[id])]
    .map(e => e?.cond).filter(Boolean);
  const classes = new Map();
  for (const s of Object.values(inp.servants)) {
    const effects = s.forms.map(form => {
      const traits = new Set(form.t);
      return conditions.map(c => condMatches(c, traits));
    });
    classes.set(s.id, fixed.has(s.id) ? 'fixed-' + s.id : JSON.stringify([s.cost, s.b15, effects, inp.allowedGroups?.[s.id]]));
  }
  const cache = new Map();
  return async (front, supFront) => {
    if (front.some(id => !classes.has(id))) return solve(front, supFront);
    const key = JSON.stringify([supFront, front.map(id => classes.get(id)).sort()]);
    if (!cache.has(key)) {
      const result = solve(front, supFront);
      cache.set(key, { front, result });
      return result;
    }
    const source = cache.get(key);
    const best = await source.result;
    if (!best || source.front.every((id, i) => id === front[i])) return best;

    // 逐次交换同类身份，后排也必须同时交换，避免重复上阵。
    const ids = [...source.front];
    const cells = best.layout.map(c => c && { ...c });
    for (const wanted of front) {
      const i = ids.findIndex(id => classes.get(id) === classes.get(wanted));
      const old = ids.splice(i, 1)[0];
      if (old === wanted) continue;
      const swap = id => id === old ? wanted : id === wanted ? old : id;
      for (let j = 0; j < ids.length; j++) ids[j] = swap(ids[j]);
      for (const c of cells) if (c?.kind === 'own') c.id = swap(c.id);
    }
    const prefix = cells.slice(0, front.length);
    const ordered = front.map(id => prefix.find(c => c?.kind === 'own' && c.id === id));
    if (ordered.some(c => !c)) return solve(front, supFront);
    cells.splice(0, front.length, ...ordered);
    const scored = evaluateLayout(inp, { cells });
    if (scored.problems.length || scored.total !== best.score) return solve(front, supFront);
    return { score: best.score, layout: cells };
  };
}
