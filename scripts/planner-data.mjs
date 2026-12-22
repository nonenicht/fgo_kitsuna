// 只读取该次发布的 Chaldea 分片。掉落键含关卡阶段，商店、奖励、技能均按实际编号关联。
import { matchingLimits } from './event-bond.mjs';

const byId = rows => new Map(rows.map(x => [x.id, x]));
const pos = n => Number.isSafeInteger(n) && n > 0;
function group(map, key, row) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(row);
}
function bonus() { return { add: {}, pct: {} }; }
function apply(eff, id, val) {
  if (val.AddCount) eff.add[id] = (eff.add[id] ?? 0) + val.AddCount;
  if (val.RateCount) eff.pct[id] = ((eff.pct[id] ?? 0) * 1000 + val.RateCount) / 1000;
}

// 复刻的图标和原活动可能一样。用效果指定的活动和物品特性关联，不按图标、文案或礼装稀有度猜。
function indexEffects({ servants, craftEssences, baseSkills, baseFunctions }) {
  const effects = new Map(), skills = byId(baseSkills);
  const funcs = new Map(baseFunctions.filter(f => ['eventDropUp', 'eventPointUp', 'eventDropRateUp'].includes(f.funcType))
    .map(f => [f.funcId, f]));
  for (const [ce, owners] of [[true, craftEssences], [false, servants]]) {
    for (const owner of owners) for (const sk of (ce ? owner.skills : owner.extraPassive) ?? []) {
      for (const x of skills.get(sk.id)?.functions ?? []) {
        const fn = funcs.get(x.funcId), val = x.svals?.[0];
        if (!fn || !pos(val?.EventId)) continue;
        group(effects, val.EventId, { owner, ce, sk, fn, val, multi: x.svals.length !== 1 });
      }
    }
  }
  return effects;
}

function eventEffects(event, tracked, rows, ceInfo, warnings) {
  const ceRows = new Map(), svtRows = new Map();
  for (const { owner, ce, sk, fn, val, multi } of rows ?? []) {
    const targets = tracked.filter(item => item.individuality?.some(t => t.id === val.Individuality));
    if (fn.funcType === 'eventDropRateUp') {
      warnings.add('额外掉落概率和每堆加成不同，没有折算成固定掉落。');
      continue;
    }
    if (!targets.length) continue;
    const traits = fn.functvals ?? [];
    const conditions = sk.extraPassive?.filter(t => t.eventId === event.id) ?? [];
    // 定向特性仅用于筛选该从者的再临，不能当作物品特性。
    if (multi || fn.funcquestTvals?.length || fn.overWriteTvalsList?.some(x => x.length) ||
        fn.traitVals?.length || !(pos(val.AddCount) || pos(val.RateCount)) || val.DropRateCount ||
        Object.keys(val).some(k => !['Individuality','EventId','AddCount','RateCount','ApplySupportSvt'].includes(k)) ||
        (ce && (traits.length || (sk.condLimitCount && sk.condLimitCount !== 4))) ||
        (!ce && !conditions.some(c => !Object.keys(c).some(k => !['eventId','startedAt','endedAt','priority','num'].includes(k))))) {
      warnings.add('部分加成另有生效条件，未计入。');
      continue;
    }
    let eff;
    if (ce) {
      const info = ceInfo.get(owner.id);
      if (!info) { warnings.add('个别加成礼装缺少图鉴记录，未计入。'); continue; }
      if (!ceRows.has(owner.id)) ceRows.set(owner.id, { ...info, normal: bonus(), mlb: bonus() });
      eff = ceRows.get(owner.id)[sk.condLimitCount === 4 ? 'mlb' : 'normal'];
    } else {
      const limits = traits.length ? matchingLimits(owner, event.id, new Set(traits.map(t => t.id))) : undefined;
      if (limits && !limits.length) { warnings.add('部分从者的适用再临不明确，未计入。'); continue; }
      const noSupport = val.ApplySupportSvt === 0;
      const key = [owner.id, limits, noSupport].join('/');
      if (!svtRows.has(key)) svtRows.set(key, { id: owner.id, ...(limits && { limits }), ...(noSupport && { noSupport }), ...bonus() });
      eff = svtRows.get(key);
    }
    for (const target of targets) apply(eff, target.id, val);
  }
  return { ces: [...ceRows.values()], servantEffects: [...svtRows.values()] };
}

function questData(q, drops, ids) {
  const warnings = [], phase = q.ph?.at(-1)?.[0] ?? 1;
  const sample = drops[q.id * 100 + phase];
  const items = [];
  const runs = pos(sample?.runs) ? sample.runs : 0;
  if (runs) for (const id of ids) {
    const total = sample.items?.[id], stacks = sample.groups?.[id];
    if (total == null) continue;
    if (!pos(total) || !pos(stacks)) { warnings.push('部分物品的数量或掉落堆数不完整，不能估算。'); continue; }
    items.push({ id, amount: total / runs, stacks: stacks / runs });
  }
  if (!runs) warnings.push('暂无该阶段的周回统计。');
  else if (!items.length) warnings.push('样本里没有本活动的商店材料或点数。');
  else if (runs < 100) warnings.push('样本不足 100 次，实际掉落可能和均值相差很大。');
  return { id: q.id, phase, ap: q.ap, runs, items, warnings };
}

export function buildFarming({ quests, wars, events, items, dropData, mapping = {}, ces, entities = [], commandCodes = [], ...parts }) {
  if (!dropData?.freeDrops || !Object.keys(dropData.freeDrops).length ||
      [items, events, parts.baseSkills, parts.baseFunctions, parts.servants, parts.craftEssences].some(r => !r?.length))
    throw Error('周回数据分片缺失，未生成更新。');
  const drops = dropData.freeDrops, questGroups = new Map(), byItem = byId(items);
  const eff = indexEffects(parts);
  const ceNames = byId(ces), entityMap = byId(entities), codeMap = byId(commandCodes);
  const ceInfo = new Map();
  for (const x of parts.craftEssences) {
    const info = ceNames.get(x.id);
    if (info) ceInfo.set(x.id, { id: x.id, name: info.cn || info.jp || x.name,
      icon: x.extraAssets?.equipFace?.equip?.[x.id] || x.extraAssets?.faces?.equip?.[x.id] || info.img || '' });
  }
  for (const q of quests) {
    const id = wars[q.w]?.ev;
    if (id && ['90+','90++'].includes(q.lv) && q.ac === 'repeatLast' && q.t === 'event') group(questGroups, id, q);
  }
  const card = x => ({ id: x.id, name: mapping.item_names?.[x.name]?.CN || x.name, icon: x.icon || '' });
  const list = [];
  for (const event of events) {
    const eventQuests = questGroups.get(event.id);
    if (!eventQuests?.length) continue;
    const warnings = new Set();
    const sampledIds = new Set();
    for (const q of eventQuests) {
      const stats = drops[q.id * 100 + (q.ph?.at(-1)?.[0] ?? 1)];
      for (const id of Object.keys(stats?.items ?? {})) sampledIds.add(Number(id));
    }
    const offers = (event.shop ?? []).filter(s => s.payType === 'eventItem' && pos(s.cost?.amount));
    const payIds = new Set(offers.map(s => s.cost.itemId));
    const sampled = [...sampledIds].map(id => byItem.get(id)).filter(Boolean).sort((a,b) => a.id - b.id);
    const money = sampled.filter(x => payIds.has(x.id));
    const score = sampled.filter(x => x.type === 'eventPoint');
    if (!money.length && !score.length) continue;
    const groupItems = new Map();
    for (const point of score) {
      const groupId = point.eventGroupId ?? point.script?.eventGroupId ?? (score.length === 1 ? 0 : null);
      if (groupId != null) group(groupItems, groupId, point);
    }
    const moneyIds = new Set(money.map(x => x.id));
    const tracked = [...money, ...score];
    const bonuses = eventEffects(event, tracked, eff.get(event.id), ceInfo, warnings);
    const bonusIds = new Set(bonuses.ces.map(x => x.id));
    const shop = [], trades = [], omitted = new Set();
    for (const s of offers) {
      const from = s.cost.itemId, to = s.targetIds?.[0];
      if (!moneyIds.has(from)) {
        if (pos(s.limitNum)) omitted.add(byItem.get(from)?.name || String(from));
        continue;
      }
      const unit = s.setNum ?? 1;
      if (s.limitNum === 0) {
        if (s.purchaseType === 'item' && from !== to && moneyIds.has(to) && pos(unit))
          trades.push({ from, to, pay: s.cost.amount, get: unit });
        continue;
      }
      if (!pos(s.limitNum) || !pos(unit)) { warnings.add('有商品限购数或数量不明确，未列入。'); continue; }
      const offeredItem = s.purchaseType === 'item' ? byItem.get(to) : null;
      const ce = s.purchaseType === 'servant' ? ceInfo.get(to) : null;
      const entity = s.purchaseType === 'servant' ? entityMap.get(to) : null;
      const code = s.purchaseType === 'commandCode' ? codeMap.get(to) : null;
      const info = offeredItem ? card(offeredItem) : ce;
      const name = info?.name || mapping.entity_names?.[s.name]?.CN || mapping.cc_names?.[s.name]?.CN || s.name;
      const icon = info?.icon || entity?.face || code?.extraAssets?.faces?.cc?.[to] || s.image || '';
      shop.push({ id: s.id, name, icon,
        limit: s.limitNum, unit, cost: { [from]: s.cost.amount }, ...(ce && bonusIds.has(to) && { ceId: to }) });
    }
    if (omitted.size) warnings.add('未计入这两档副本没有掉落记录的兑换券等货币及对应商品（' + [...omitted].join('、') + '）。');
    const targets = new Map(), rewards = [];
    for (const r of event.rewards ?? []) {
      const pts = groupItems.get(r.groupId ?? 0);
      if (pts?.length !== 1) {
        warnings.add('有活动点数不从这些副本直接掉落或与奖励档位无法对应，未计入这部分点数及奖励。');
        continue;
      }
      const pointId = pts[0].id;
      targets.set(pointId, Math.max(targets.get(pointId) ?? 0, r.point));
      for (const gift of r.gifts ?? []) {
        if (!pos(gift.num)) continue;
        if (gift.type === 'servant' && bonusIds.has(gift.objectId))
          rewards.push({ pointId, at: r.point, ceId: gift.objectId, qty: gift.num });
        else if ((!gift.type || gift.type === 'item') && moneyIds.has(gift.objectId))
          rewards.push({ pointId, at: r.point, itemId: gift.objectId, qty: gift.num });
      }
    }
    const points = score.map(p => ({ ...card(p), target: targets.get(p.id) ?? 0 }));
    if (points.some(p => !p.target)) warnings.add('部分点数没有可确认的最后奖励档位，请自行核对目标。');
    const qs = eventQuests.map(q => questData(q, drops, tracked.map(t => t.id)))
      .sort((a,b) => b.runs - a.runs || a.id - b.id);
    const name = mapping.event_names?.[event.name]?.CN || mapping.event_names?.[event.shortName]?.CN || event.shortName || event.name;
    list.push({ id: event.id, name, startedAt: event.startedAt, quests: qs, currencies: money.map(card), points,
      shop, trades, rewards, ...bonuses, warnings: [...warnings] });
  }
  return list.sort((a,b) => b.startedAt - a.startedAt || b.id - a.id);
}
