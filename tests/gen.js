// 随机小规模用例生成器（对拍用）
// 可复现的随机数
export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

export function randomInstance(seed) {
  const r = rng(seed);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const servants = {};
  const nSvt = 2 + Math.floor(r() * 3); // 2–4 骑
  const ids = [];
  for (let i = 0; i < nSvt; i++) {
    const id = 100 + i;
    ids.push(id);
    const nForms = r() < 0.3 ? 2 : 1;
    const forms = [];
    for (let f = 0; f < nForms; f++) forms.push({ label: 'f' + f, t: [1, 2, 3].filter(() => r() < 0.5) });
    servants[id] = { id, cost: pick([0, 3, 4, 7, 9, 12, 16]), b15: r() < 0.2 ? pick([1, 2]) : 0, forms };
  }
  const effPool = [
    () => ({ kind: 'pct', v: pick([20, 25, 50, 100, 200]), to: 'pt', cond: null }),
    () => ({ kind: 'pct', v: 200, to: 'pt', cond: [[pick([1, 2, 3])]] }),
    () => ({ kind: 'pct', v: 200, to: 'pt', cond: [[1, 2], [3]] }),
    () => ({ kind: 'flat', v: 50, to: 'pt', cond: null }),
    () => ({ kind: 'flat', v: 50, to: 'self', cond: null }),
  ];
  const ceEff = {}, supEff = {}, ceCost = {};
  const nCE = 1 + Math.floor(r() * 3);
  const ownAuto = [];
  for (let i = 0; i < nCE; i++) {
    const id = 900 + i;
    ceEff[id] = pick(effPool)();
    ceCost[id] = pick([5, 9, 12]);
    ownAuto.push(id);
  }
  // 一张非羁绊礼装（锁定时用）
  ceEff[999] = null; ceCost[999] = 12;
  const supAuto = [];
  const nSup = 1 + Math.floor(r() * 2);
  for (let i = 0; i < nSup; i++) { const id = 800 + i; supEff[id] = pick(effPool)(); supAuto.push(id); }

  const cells = Array(6).fill(null);
  const pool = ids.slice();
  const forced = [];
  if (r() < 0.3) { cells[Math.floor(r() * 6)] = { kind: 'support', ces: ['auto', 'auto'] }; }
  if (r() < 0.35) {
    const free = cells.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0);
    const cell = pick(free);
    const id = pool.shift();
    const lockCE = pick(['auto', 'auto', null, 999, ownAuto[0]]);
    cells[cell] = { kind: 'own', id, form: null, ces: [lockCE, 'auto'] };
    if (lockCE === ownAuto[0]) ownAuto.shift();
  }
  // 程序选从者、礼装指定的格子（SPEC 第 10 节 2026-12-07）：0–2 格，礼装是非羁绊礼装、羁绊礼装或不带
  if (r() < 0.4) {
    const n = 1 + Math.floor(r() * 2);
    for (let k = 0; k < n; k++) {
      const free = cells.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0);
      if (!free.length) break;
      const cell = pick(free);
      const used = new Set(cells.flatMap((c) => (c?.kind === 'own' || c?.kind === 'ownAny' ? c.ces.filter((x) => x != null && x !== 'auto') : [])));
      const opts = [null, 999, ...ownAuto].filter((x) => x == null || !used.has(x));
      const ce = pick(opts);
      cells[cell] = { kind: 'ownAny', ces: [ce, null] };
      const at = ownAuto.indexOf(ce);
      if (at >= 0) ownAuto.splice(at, 1);
    }
  }
  const grandQuest = r() < 0.35;
  let grandId = null;
  if (grandQuest) { grandId = ids[ids.length - 1]; if (!cells.some((c) => c?.id === grandId)) forced.push(grandId); }
  const mode = r() < 0.35 ? 'target' : 'team';
  let targetId = null;
  if (mode === 'target') {
    targetId = ids.find((id) => servants[id].b15 !== 1) ?? ids[0];
    if (!cells.some((c) => c?.id === targetId) && !forced.includes(targetId)) forced.push(targetId);
  }
  // 关卡限制：NPC 占格、己方从者数上限、助战必须在某一排
  let maxOwn, supportRow;
  if (r() < 0.15) { const empty = cells.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0); if (empty.length > 2) cells[pick(empty)] = { kind: 'npc' }; }
  if (r() < 0.2) maxOwn = 1 + Math.floor(r() * 4);
  if (r() < 0.2) supportRow = r() < 0.7 ? 'front' : 'back';
  const inp = {
    maxOwn, supportRow,
    base: pick([2636, 3164, 3797, 4748]), grandQuest, grandId, costLimit: 15 + Math.floor(r() * 50),
    mode, targetId, topN: 3, servants, ceCost, ceEff, supEff, cells,
    supportSlots: grandQuest && r() < 0.5 ? 2 : 1,
    ownAuto, supAuto, pool: pool.filter((id) => !forced.includes(id)), forced,
  };
  // 保留原种子生成的阵容和限制，再随机加入活动加成。其余用例沿用无活动字段的旧输入。
  if (r() < 0.65) for (const id of ids) {
    servants[id].eventSelf = pick([0, 0, 100, 200, 300, 500, 1000]);
    servants[id].eventParty = pick([0, 0, 0, 25, 50, 100, 200]);
    if (servants[id].forms.length > 1) pick(servants[id].forms).eventSelf = pick([0, 100, 200, 500]);
  }
  // 保留原有抽样顺序，最后给部分多形态角色加入独立费用与锁格。
  for (const id of ids) {
    const sv = servants[id];
    if (sv.forms.length < 2 || r() >= 0.45) continue;
    pick(sv.forms).cost = pick([0, 4, 7, 12, 16]);
    const lock = cells.find(c => c?.kind === 'own' && c.id === id);
    if (lock && r() < 0.5) lock.form = pick([0, 1]);
  }
  if (!cells.some(c => c?.kind === 'support') && r() < 0.45) {
    const ces = Array.from({ length: inp.supportSlots }, () => pick([null, 'auto', ...supAuto]));
    inp.supportPick = { kind: 'support', ces, ...(r() < 0.5 && {id: 88001}) };
    if (Number.isInteger(ces[0]) && r() < 0.5) inp.supPinnedEffects = {0: pick(effPool)()};
  }
  if(inp.supportPick && cells.some(c=>c?.kind==='ownAny') && r()<.45)
    inp.supportRow=pick(['front','back']);
  return inp;
}

export function priorityInstance(seed){
  const inp=randomInstance(seed),rand=rng(1017+seed*519);
  const ids=Object.keys(inp.servants).map(Number);
  // 独立抽取允许上前排的己方从者，后排仍可选择其余人。
  const priorityFront=new Set(ids.filter(()=>rand()>.25));
  if(seed%3===0)for(const id of ids)priorityFront.add(id);
  return {...inp,priorityFront,mode:'team',topN:10,showExamples:10,
    ownAuto:inp.ownAuto.slice(0,seed%9===1?2:1),supAuto:inp.supAuto.slice(0,1)};
}
