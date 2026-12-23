// 活动编号和章节编号都不能代表开放顺序。预载的活动排在已开始的活动后面。
function compareStart(a, b, now) {
  const started = t => t > 0 && t <= now;
  if (started(a) !== started(b)) return started(a) ? -1 : 1;
  if (started(a)) return b - a;
  return (a || Infinity) - (b || Infinity) || 0;
}

export function activityOptions(events, now) {
  return [...events].sort((a, b) => compareStart(a.startedAt, b.startedAt, now));
}

// 只排显示顺序，不修改数据源。按完整章节定日期，筛选等级、输入关键词不会让老活动变成最新。
export function orderQuests(data, now) {
  const starts = new Map((data.farming ?? []).map(e => [e.id, e.startedAt]));
  const chapters = new Map();
  for (const q of data.quests) {
    if (!chapters.has(q.w)) {
      const war = data.wars[q.w] ?? {};
      chapters.set(q.w, { id: q.w, cat: war.cat, start: starts.get(war.ev), first: 0, rows: [] });
    }
    const chapter = chapters.get(q.w);
    if (q.o > 0 && (!chapter.first || q.o < chapter.first)) chapter.first = q.o;
    chapter.rows.push(q);
  }
  const groups = [...chapters.values()];
  let latest = 0;
  const repeat = q => q.ac === 'repeatLast' && (q.o == null || q.o <= now) && (q.c == null || q.c >= now);
  for (const g of groups) {
    if (g.cat !== 'event') continue;
    if (!(g.start > 0)) g.start = g.first;
    if (g.start <= now) latest = Math.max(latest, g.start);
    // 可周回的新关卡在前，其余关卡保留原来的剧情顺序。
    g.rows.sort((a, b) => Number(repeat(b)) - Number(repeat(a)) ||
      (repeat(a) ? (b.o ?? 0) - (a.o ?? 0) : 0));
  }
  const featured = new Set(groups.filter(g => g.cat === 'event' && latest > 0 && g.start === latest).map(g => g.id));
  const rank = g => featured.has(g.id) ? 0 : g.cat === 'main' ? 1 : g.cat === 'event' ? 3 : 2;
  groups.sort((a, b) => rank(a) - rank(b) ||
    (a.cat === 'event' ? compareStart(a.start, b.start, now) : a.id - b.id));
  return { quests: groups.flatMap(g => g.rows), featured };
}
