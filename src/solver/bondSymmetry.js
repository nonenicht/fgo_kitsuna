import { condMatches, evaluateLayout } from '../core/bond.js';

// 仅用于同一次无锁定搜索、全队总分、自由礼装。固定冠位和强制成员各自单独成类。
// 对每种可用礼装，逐形态保留是否吃到加成。类内置换保持合法性和每格得分，
// 逆置换也成立，所以能转移最优值和一个最优布局。不能转移战斗结果。
// 唯一的例外是“己方从者由程序选、礼装指定”的格子（SPEC 第 10 节 2026-12-07）：inp.cells 里只有这种格子时也能共用。
// 互换同类从者不改变“这一格站己方从者、带这张礼装”，这张礼装的条件也算进分类。
// 转移后照样用 evaluateLayout 复算（它也检查这种格子），不对就回到原来的求解。
export function shareBondBounds(inp, solve) {
  const anyCells = (inp.cells ?? []).flatMap((c, i) => c?.kind === 'ownAny' ? [i] : []);
  if (inp.mode !== 'team' || inp.cells?.some(c => c && c.kind !== 'ownAny')) return solve;
  const fixed = new Set([...inp.forced, inp.grandId]);
  const conditions = [...inp.ownAuto.map(id => inp.ceEff[id]), ...inp.supAuto.map(id => inp.supEff[id]),
    ...anyCells.map(i => inp.ceEff[inp.cells[i].ces?.[0]])]
    .map(e => e?.cond).filter(Boolean);
  const classes = new Map();
  for (const s of Object.values(inp.servants)) {
    const effects = s.forms.map(form => {
      const traits = new Set(form.t);
      return [form.cost ?? s.cost, form.eventSelf ?? 0, ...conditions.map(c => condMatches(c, traits))];
    });
    // 活动的自身和全队加成要分别相同，换到后排也不能改变其他人的得分。
    classes.set(s.id, fixed.has(s.id) ? 'fixed-' + s.id : JSON.stringify([
      s.cost, s.b15, s.eventSelf ?? 0, s.eventParty ?? 0, effects, inp.allowedGroups?.[s.id],
    ]));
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
    if (!anyCells.length) {
      const prefix = cells.slice(0, front.length);
      const ordered = front.map(id => prefix.find(c => c?.kind === 'own' && c.id === id));
      if (ordered.some(c => !c)) return solve(front, supFront);
      cells.splice(0, front.length, ...ordered);
    } else {
      // 前排的程序选从者格子：站的人留在原格；其余前排按这套前排的顺序放进剩下的己方前排格（和直接求解的摆法一样）
      const own = i => cells[i]?.kind === 'own';
      const slots = [0, 1, 2].filter(i => own(i) && !anyCells.includes(i));
      const pinned = new Set([0, 1, 2].filter(i => own(i) && anyCells.includes(i)).map(i => cells[i].id));
      const rest = front.filter(id => !pinned.has(id));
      const byId = new Map(slots.map(i => [cells[i].id, cells[i]]));
      if (rest.length !== slots.length || rest.some(id => !byId.has(id))) return solve(front, supFront);
      slots.forEach((i, k) => { cells[i] = byId.get(rest[k]); });
    }
    const scored = evaluateLayout(inp, { cells });
    if (scored.problems.length || scored.total !== best.score) return solve(front, supFront);
    return { score: best.score, layout: cells };
  };
}
