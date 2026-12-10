// 后排和不影响战斗的形态由羁绊优化器补全。同排换位不改变羁绊，按位置锁筛选后逐个返回。
const orders = [[0,1,2], [0,2,1], [1,0,2], [1,2,0], [2,0,1], [2,1,0]];
const support = c => c?.kind === 'support';
const actor = c => support(c) ? 'S' : c.id;
const frontKey = cells => JSON.stringify(cells.slice(0, 3).map(c =>
  [actor(c),c.form??0, c.ces?.[0] ?? null, c.ces?.[1] ?? null]));

function pin(cells, i, slot, id) {
  const out = cells.slice(), ces = [...cells[i].ces];
  ces[slot] = id;
  out[i] = { ...cells[i], ces };
  return out;
}

// 后排集合按“第一位与最优补全不同的成员”分区。成员次序由已有解决定，
// 每次排除一人，并要求此前的人仍在。若还可多带人，另按第一个新增成员分区。
function* splitRear(node,inp){
  let cells=node.cells.slice(),excluded=[...(node.excluded??[])];
  // 后排的“程序选从者”格（SPEC 第 10 节 2026-12-07）：先按站这一格的是谁分区，每个可能的人一个分支。
  // 各分支互不重叠，合起来就是全部可能，所以不会漏掉最优解。
  // 最优补全里站这一格的那位（w0）：这个分支的最优就是手上的最优补全，它已经交出去证明过了。
  // 不再重算、重证一遍，直接在它下面接着分区（和其他分支一样，只是省掉重复的那一次）。
  const anyIdx=cells.findIndex((c,i)=>i>=3&&c?.kind==='ownAny');
  if(anyIdx>=0){
    const taken=new Set(cells.filter(c=>c&&!support(c)&&c.kind!=='ownAny').map(c=>c.id));
    const w0=node.layout[anyIdx]?.kind==='own'&&node.layout[anyIdx].ces?.[0]===cells[anyIdx].ces[0]?node.layout[anyIdx].id:null;
    const cands=[...new Set([...(inp.forced??[]),...inp.pool])].filter(id=>id!=null&&!taken.has(id)&&!excluded.includes(id));
    const pinned=id=>{
      const b=cells.slice();
      b[anyIdx]={kind:'own',id,ces:[cells[anyIdx].ces[0],inp.grandQuest!==false&&id===inp.grandId?'auto':null]};
      return b;
    };
    for(const id of cands)if(id!==w0)yield {cells:pinned(id),excluded:[...excluded]};
    if(w0!=null&&cands.includes(w0))yield* splitRear({...node,cells:pinned(w0),excluded:[...excluded]},inp);
    return;
  }
  const fixed=new Set(cells.filter(c=>c&&!support(c)).map(c=>c.id));
  const add=(a,id)=>{
    const b=a.slice(),i=b.findIndex((c,i)=>i>=3&&!c);
    if(i<0)throw Error('后排没有空位');
    b[i]={kind:'own',id,ces:['auto',inp.grandQuest!==false&&id===inp.grandId?'auto':null]};
    return b;
  };
  for(const c of node.layout.slice(3)){
    if(c?.kind!=='own'||fixed.has(c.id))continue;
    if(!(inp.forced??[]).includes(c.id))yield {cells,excluded:[...excluded,c.id]};
    cells=add(cells,c.id);fixed.add(c.id);
  }
  if(!node.closedRear && cells.slice(3).some(c=>!c) && fixed.size<(inp.maxOwn??5)){
    const skip=new Set([...fixed,...excluded]);
    for(const id of inp.pool){
      if(skip.has(id))continue;
      yield {cells:add(cells,id),excluded:[...excluded]};
      excluded.push(id);
    }
  }
  // 到这里成员已固定。下一级不允许再补入其他成员。
  yield* splitEquipment(cells,node.layout,inp,true);
}

function* splitEquipment(cells,layout,inp,closedRear,frontForms=false){
  const chosen=new Map(layout.filter(Boolean).map(c=>[actor(c),c]));
  const used=new Set(cells.flatMap(c=>c&&!support(c)?c.ces.filter(Number.isInteger):[]));
  for(let i=0;i<cells.length;i++){
    const c=cells[i];if(!c)continue;
    const borrowed=support(c);
    if(i>=3&&!closedRear)continue;
    const count=borrowed?(inp.supportSlots??1):inp.grandQuest!==false&&c.id===inp.grandId?2:1;
    for(let slot=0;slot<count;slot++){
      if(c.ces[slot]!=='auto')continue;
      const best=chosen.get(actor(c)).ces[slot]??null;
      const choices=new Set([...(borrowed?inp.supAuto:inp.ownAuto),...(!borrowed&&i<3?inp.battleAuto??[]:[]),null]);
      for(const id of choices){
        if(id===best||(!borrowed&&used.has(id)))continue;
        yield {cells:pin(cells,i,slot,id),closedRear};
      }
      cells=pin(cells,i,slot,best);
      if(!borrowed&&best!=null)used.add(best);
    }
  }
  // 成员和装备完全相同时，按首个不同的羁绊形态分区。
  if((closedRear||frontForms) && inp.expandForms)for(let i=0;i<(frontForms?3:cells.length);i++){
    const c=cells[i];
    if(!c||support(c)||c.kind==='ownAny'||c.form!=null)continue;
    const sv=inp.servants[c.id],best=chosen.get(c.id).form??0;
    const pinForm=k=>cells.map((v,j)=>j===i?{...v,form:sv.formIdxMap[k]}:v);
    for(let k=0;k<sv.forms.length;k++)if(k!==best)yield {cells:pinForm(k),closedRear};
    cells=pinForm(best);
  }
}

// 最大堆。等分时先给出已经求好的解，再继续拆分。每个父节点只留一个待求值的迭代器。
const higher = (a, b) => a.score > b.score || (a.score === b.score && !!a.layout && !b.layout);
function push(q, node) {
  let i = q.length;
  q.push(node);
  while (i) {
    const p = (i - 1) >> 1;
    if (!higher(node, q[p])) break;
    q[i] = q[p];
    i = p;
  }
  q[i] = node;
}
function pop(q) {
  const head = q[0], last = q.pop();
  if (q.length) {
    let i = 0;
    while (2*i + 1 < q.length) {
      let j = 2*i + 1;
      if (j+1 < q.length && higher(q[j+1], q[j])) j++;
      if (!higher(q[j], last)) break;
      q[i] = q[j];
      i = j;
    }
    q[i] = last;
  }
  return head;
}

// f 是该前排身份集合的初始最优解。worth 只可逐步收紧，solve 必须给出精确最优或确认无解。
// 每次求值后先交还调度权。调用端须区分 stop 导致的中断与自然穷尽。
export async function* projectLayouts({ f, locks, variant, inp, solve, worth, includeRear=false, frontForms=false, orderRear=false, onUpper, stop = () => false }) {
  if (stop() || !worth(f.score)) return;
  // 前排的“程序选从者”格由谁站可能有几种摆法，每种都是一个起点（没有这种格子时只有一种，和原来一样）
  const roots = locks.cellsOptions ? locks.cellsOptions(f.P, f.supFront) : [locks.cells(f.P, f.supFront)];
  if (!roots.length || roots.some(cells => !cells || cells.slice(0, 3).some(c => !c || c.kind === 'ownAny')))
    throw Error('缺少完整前排，无法展开战斗配置');
  for (const cells of roots) cells.find(support).ces = [...variant.ces];
  const original = frontKey(f.layout);
  const q = [];
  if (roots.length === 1) q.push({ score: f.score, layout: f.layout, cells: roots[0] });
  else for (const cells of roots) {
    if (stop()) return;
    const best = await solve(cells, {});
    if (best && best.score > f.score) throw Error('前排摆法的羁绊超过这套前排的上界，不能证明最优');
    if (best && worth(best.score)) push(q, { score: best.score, layout: best.layout, cells });
  }
  let reported=f.score;
  while (q.length && !stop() && worth(q[0].score)) {
    // No layout outside the heap remains in this generator. A caller may
    // suspend here without consuming the next (lower-scoring) rear layout.
    if(onUpper && q[0].score<reported){
      reported=q[0].score;
      if(onUpper(reported))yield null;
    }
    const node = pop(q);
    if (node.layout) {
      const seen=new Set();
      for (const order of orders) for(const rear of (orderRear?orders:[orders[0]])) {
        if (stop() || !worth(node.score)) return;
        const layout = [...order.map(i => node.layout[i]), ...rear.map(i=>node.layout[i+3])];
        const id=JSON.stringify(layout);
        if(seen.has(id))continue;
        seen.add(id);
        if ((includeRear?id!==JSON.stringify(f.layout):frontKey(layout)!==original ||
          JSON.stringify(layout.slice(3).find(support))!==JSON.stringify(f.layout.slice(3).find(support))) && locks.matches(layout)) yield { score: node.score, layout };
      }
      push(q, { score: node.score, children: includeRear?splitRear(node,inp):splitEquipment(node.cells,node.layout,inp,false,frontForms) });
    } else {
      const child = node.children.next();
      if (child.done) continue;
      push(q, node);
      const best = await solve(child.value.cells,child.value);
      if (best && best.score > node.score) throw Error('固定更多礼装后超过父分支上界，不能证明最优');
      if (best && worth(best.score)) push(q, { score: best.score, layout: best.layout, ...child.value });
      yield null;
    }
  }
}

