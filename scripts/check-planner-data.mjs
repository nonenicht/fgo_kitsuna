// 发布前独立核对上游数字。CI 和本地均可运行，不读账号或网络。
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_FORMAT } from '../src/dataFormat.js';

const [engine, file] = process.argv.slice(2);
if (!engine || !file) throw Error('用法：node scripts/check-planner-data.mjs <引擎数据目录> <data.json 路径>');
const load = name => JSON.parse(readFileSync(path.join(engine, name), 'utf8'));
const ver = load('version.json'), data = JSON.parse(readFileSync(file, 'utf8'));
assert.equal(data.format, DATA_FORMAT);
assert.equal(data.chaldea.timestamp, ver.timestamp);
const events = new Map(Object.keys(ver.files).filter(f => /^events(?:\.\d+)?\.json$/.test(f)).flatMap(load).map(e => [e.id, e]));
const raw = load('dropData.json').freeDrops;
const quests = new Map(data.quests.map(q => [q.id, q]));
const ceIds = new Set(data.ces.map(c => c.id));
const svts = new Map(data.servants.map(s => [s.id, s]));
const checked = new Set();
let offers = 0, records = 0;
for (const event of data.farming) {
  const src = events.get(event.id);
  assert(src, '缺少活动分片 ' + event.id);
  const ids = new Set([...event.currencies, ...event.points].map(x => x.id));
  const bonuses = new Set(event.ces.map(c => c.id));
  for (const ce of event.ces) {
    assert(ceIds.has(ce.id), '未知礼装 ' + ce.id);
    for (const effect of [ce.normal, ce.mlb]) for (const field of [effect.add, effect.pct]) {
      for (const [id, amount] of Object.entries(field)) assert(ids.has(+id) && amount > 0 && Number.isFinite(amount));
    }
  }
  for (const row of event.servantEffects) if (row.limits) {
    const forms = svts.get(row.id)?.forms;
    assert(forms?.length, '从者再临缺失 ' + row.id);
    for (const form of forms)
      assert(new Set(form.appearances.map(f => row.limits.includes(f.lc))).size === 1, '掉落不同的再临被合并 ' + row.id);
  }
  for (const offer of event.shop) {
    const base = src.shop.find(row => row.id === offer.id);
    assert(base && offer.limit > 0 && offer.limit === base.limitNum && (base.setNum ?? 1) === offer.unit);
    assert.deepEqual(offer.cost, { [base.cost.itemId]: base.cost.amount });
    if (offer.ceId) assert(bonuses.has(offer.ceId) && base.targetIds.includes(offer.ceId));
    offers++;
  }
  for (const quest of event.quests) {
    const original = quests.get(quest.id);
    assert(['90+', '90++'].includes(original.lv));
    assert.equal(data.wars[original.w].ev, event.id);
    assert.equal(quest.ap, original.ap);
    const source = raw[100 * quest.id + quest.phase];
    assert.equal(quest.runs, source?.runs ?? 0);
    if (quest.items.length) checked.add(quest.id);
    for (const item of quest.items) {
      assert(ids.has(item.id));
      assert.equal(item.amount, source.items[item.id] / source.runs);
      assert.equal(item.stacks, source.groups[item.id] / source.runs);
      records++;
    }
  }
}
// 避免某个活动有直接兑换货币且上游已有周回统计，却遗漏了整条关卡。
for (const quest of quests.values()) {
  if (!['90+', '90++'].includes(quest.lv) || quest.ac !== 'repeatLast' || quest.t !== 'event') continue;
  const sample = raw[100 * quest.id + (quest.ph.at(-1)?.[0] ?? 1)];
  if (!sample?.runs) continue;
  const event = events.get(data.wars[quest.w]?.ev);
  if (event?.shop?.some(row => row.payType === 'eventItem' && row.limitNum > 0 &&
      sample.items?.[row.cost?.itemId] && sample.groups?.[row.cost?.itemId]))
    assert(checked.has(quest.id), '遗漏有可兑换掉落的关卡 ' + quest.id);
}
assert(checked.size && offers && records);
console.log('周回数据核对通过。活动 ' + data.farming.length + '，有统计的关卡 ' + checked.size + '，掉落 ' + records + '，限购 ' + offers + '。');
