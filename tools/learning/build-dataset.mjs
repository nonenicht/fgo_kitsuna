// 由共享配队整理调参用的数据集（SPEC 第 10 节 2026-12-09，第三阶段）。
// 规则：不换人（没有后备从者）；礼装只允许不带、只加羁绊、本期活动不带特攻也不带 NP 加成。
// 每套记下每回合谁放宝具、谁出普通卡、暴击和 EX、用了哪些技能（对谁、什么效果）、御主礼装技能，以及多标签特征。
// 按活动（war）划分训练 / 验证 / 测试，同一活动的关卡不跨组。
// 用法：node tools/learning/build-dataset.mjs [共享配队目录] [Chaldea 数据目录] [输出文件]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const shared = process.argv[2] ?? '.cache/learning/shared';
const dist = process.argv[3] ?? 'D:/dev/chaldea-data/dist';
const outFile = process.argv[4] ?? '.cache/learning/dataset.json';
const data = JSON.parse(fs.readFileSync('public/data/data.json', 'utf8'));
const nice = JSON.parse(fs.readFileSync('.cache/nice_servant.json', 'utf8'));
const equips = JSON.parse(fs.readFileSync('.cache/nice_equip.json', 'utf8'));
const wars = JSON.parse(fs.readFileSync('.cache/nice_war.json', 'utf8'));
const load = (n) => JSON.parse(fs.readFileSync(path.join(dist, n), 'utf8'));
const BS = new Map(load('baseSkills.json').map((x) => [x.id, x]));
const BF = new Map(load('baseFunctions.json').map((x) => [x.funcId, x]));
const MC = new Map(load('mysticCodes.json').map((x) => [x.id, x]));
const rarity = new Map(nice.map((s) => [s.id, s.rarity]));
const eventOfWar = new Map(wars.map((w) => [w.id, w.eventId]));

// 技能编号 → 函数（从者技能取 Atlas nice 数据，御主礼装和延迟发动的子技能取 Chaldea 基础数据）
const skillFns = new Map();
for (const s of nice) for (const sk of [...(s.skills ?? []), ...(s.classPassive ?? [])]) skillFns.set(sk.id, sk.functions ?? []);
const fnsOf = (id) => skillFns.get(id) ?? (BS.get(id)?.functions ?? []).map((f0) => ({ ...(BF.get(f0.funcId) ?? {}), ...f0 }));
// 效果类别（多标签）
function cats(fns, depth = 0) {
  const out = new Set();
  for (const f of fns) {
    const t = f.funcTargetType ?? '', ally = /^pt|^self/.test(t);
    if (f.funcType === 'gainNp' && ally) out.add('charge');
    if (f.funcType === 'shortenSkill') out.add('cd');
    if (f.funcType === 'gainStar') out.add('star');
    for (const b of f.buffs ?? []) {
      const x = b.type;
      if (x === 'donotSelectCommandcard') out.add(t === 'ptOneOther' ? 'lockOther' : 'lockSelf');
      else if (x === 'delayFunction' && depth < 2) {
        const sub = (f.svals ?? []).map((v) => v.Value).find(Boolean);
        for (const c of cats(fnsOf(sub), depth + 1)) out.add(c);
      } else if (/^upAtk$|^downDefence$/.test(x)) out.add('atk');
      else if (/^upCommand|^downDefenceCommand/.test(x)) out.add('card');
      else if (x === 'upNpdamage') out.add('np');
      else if (/^upDamage/.test(x)) out.add('power');
      else if (/Criticaldamage/.test(x)) out.add('critDamage');
      else if (/Starweight|Criticalpoint|regainStar|Criticalrate/.test(x)) out.add('star');
      else if (/Dropnp|GainNp|NpGain|regainNp/.test(x)) out.add('refund');
    }
  }
  return [...out].sort();
}
// 礼装分类（同 SPEC：只加羁绊 / 本期活动不带特攻不带 NP 加成 / 其他）
const eqById = new Map(equips.map((e) => [e.id, e]));
const NO_BATTLE = new Set(['servantFriendshipUp', 'qpDropUp', 'expUp', 'userEquipExpUp', 'friendPointUp', 'qpUp']);
const npUp = (f) => f.funcType === 'gainNp' || (f.buffs ?? []).some((b) => /NpGain|Dropnp|GainNp|chargeTd/i.test(b.type));
const special = (f) => (f.buffs ?? []).some((b) => /^(upDamageIndividuality|upDamageEventPoint|upDamageSpecial)/.test(b.type) ||
  /^(upDamage|upAtk|upNpdamage)$/.test(b.type) && (b.ckOpIndv ?? []).length > 0);
function ceKind(id, eventId) {
  if (!id) return 'none';
  const e = eqById.get(id);
  if (!e) return 'other';
  const fs_ = (e.skills ?? []).flatMap((s) => s.functions ?? []);
  if (fs_.some(npUp)) return 'np';
  if (fs_.length && fs_.every((f) => NO_BATTLE.has(f.funcType))) return 'bond';
  if (!fs_.some((f) => (f.svals ?? []).some((v) => v.EventId === eventId))) return 'other';
  if (e.flag === 'svtEquipEventReward') return 'eventReward';
  return fs_.some(special) ? 'eventSpecial' : 'event';
}
const ALLOW = new Set(['none', 'bond', 'event']);
const dec = (s) => JSON.parse(zlib.gunzipSync(Buffer.from(s.slice(1).replace(/-/g, '+').replace(/_/g, '/'), 'base64')).toString());
// 稳定的活动分组：按 war 编号的哈希，6 成训练、2 成验证、2 成测试
const fnv = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } return h; };
const splitOf = (war) => { const k = fnv('kitsuna-' + war) % 10; return k < 6 ? 'train' : k < 8 ? 'val' : 'test'; };

const quests = [];
const drop = {};
for (const file of fs.readdirSync(shared).filter((f) => /^q\d+\.json$/.test(f))) {
  const src = JSON.parse(fs.readFileSync(path.join(shared, file), 'utf8'));
  const q = data.quests.find((x) => x.id === src.questId);
  const eventId = eventOfWar.get(q.w);
  const teams = [];
  for (const row of src.teams) {
    let t;
    try { t = dec(row.data); } catch { drop.decode = (drop.decode ?? 0) + 1; continue; }
    const front = (t.team?.onFieldSvts ?? []).filter((x) => x?.svtId);
    if ((t.team?.backupSvts ?? []).some((x) => x?.svtId)) { drop.swap = (drop.swap ?? 0) + 1; continue; }
    const ceKinds = front.map((m) => ceKind(m.equip1?.id ?? m.ceId, eventId));
    if (!ceKinds.every((k) => ALLOW.has(k))) { drop.ce = (drop.ce ?? 0) + 1; continue; }
    const mcId = t.team?.mysticCode?.mysticCodeId ?? null;
    const turns = [];
    let cur = { skills: [] };
    for (const a of t.actions ?? []) {
      if (a.type === 'skill') {
        const by = a.svt == null ? 'mc' : front[a.svt]?.svtId;
        const id = a.svt == null ? MC.get(mcId)?.skills?.[a.skill]?.id : front[a.svt]?.skillIds?.[a.skill];
        const target = front[a.options?.playerTarget ?? -1]?.svtId ?? null;
        cur.skills.push({ by, slot: a.skill, id: id ?? null, target, cats: id ? cats(fnsOf(id)) : [] });
      } else if (a.type === 'attack') {
        const atk = a.attacks ?? [];
        const np = [...new Set(atk.filter((x) => x.isTD).map((x) => front[x.svt]?.svtId).filter(Boolean))];
        const cards = atk.filter((x) => !x.isTD).map((x) => front[x.svt]?.svtId).filter(Boolean);
        const owners = new Set(atk.map((x) => front[x.svt]?.svtId));
        turns.push({ ...cur, np, cards, crit: atk.filter((x) => !x.isTD && x.critical).length, ex: atk.length === 3 && owners.size === 1 });
        cur = { skills: [] };
      }
    }
    if (!turns.length) { drop.empty = (drop.empty ?? 0) + 1; continue; }
    const last = turns.at(-1);
    const final = last.np.length === 0 ? 'card' : last.np.length === 1 ? 'np1' : 'npMulti';
    const allSkills = turns.flatMap((x) => x.skills);
    const used = new Map();
    for (const s of allSkills) if (s.by !== 'mc') used.set(s.by + '/' + s.slot, (used.get(s.by + '/' + s.slot) ?? 0) + 1);
    const has = (c) => allSkills.some((s) => s.cats.includes(c));
    teams.push({
      id: row.id, up: row.up, down: row.down, enemyHash: row.enemyHash,
      members: front.map((m, i) => ({ svtId: m.svtId, tdLv: m.tdLv, lv: m.lv, support: !!m.supportType && m.supportType !== 'none', ce: ceKinds[i] })),
      trio: front.map((m) => m.svtId).sort((a, b) => a - b),
      allFive: front.length === 3 && front.every((m) => rarity.get(m.svtId) === 5),
      mc: mcId, turns,
      final, drivers: final === 'card' ? [...new Set(last.cards)] : last.np,
      labels: {
        cardTurns: turns.flatMap((x, i) => (x.np.length ? [] : [i + 1])),
        multiNpTurns: turns.flatMap((x, i) => (x.np.length > 1 ? [i + 1] : [])),
        lockSelf: has('lockSelf'), lockOther: has('lockOther'), crit: turns.some((x) => x.crit > 0), ex: turns.some((x) => x.ex),
        recast: [...used.values()].some((n) => n > 1), cd: has('cd'),
        mcCats: [...new Set(allSkills.filter((s) => s.by === 'mc').flatMap((s) => s.cats))].sort(),
        buffs: allSkills.filter((s) => s.by !== 'mc' && s.target != null && s.target !== s.by).map((s) => ({ from: s.by, to: s.target, cats: s.cats })),
      },
    });
  }
  quests.push({ questId: q.id, war: q.w, eventId: eventId ?? null, kind: q.t, split: null, shared: src.teams.length, kept: teams.length, teams });
}
quests.sort((a, b) => a.questId - b.questId);
// 按活动分组：活动按哈希排好，再按有数据的关卡数依次填满训练 6 成、验证 2 成、测试 2 成（同一活动的关卡不跨组）。
{
  const withData = quests.filter((q) => q.kept);
  const wars = [...new Set(withData.map((q) => q.war))].sort((a, b) => fnv('kitsuna-' + a) - fnv('kitsuna-' + b));
  let filled = 0;
  const target = withData.length, cut = new Map();
  for (const w of wars) {
    const n = withData.filter((q) => q.war === w).length;
    cut.set(w, filled < 0.6 * target ? 'train' : filled < 0.8 * target ? 'val' : 'test');
    filled += n;
  }
  for (const q of quests) q.split = cut.get(q.war) ?? splitOf(q.war);
}
fs.writeFileSync(outFile, JSON.stringify({ built: new Date().toISOString(), rules: 'no-swap; ce in none/bond/event(no special, no np)', drop, quests }));
const sum = (f) => quests.reduce((n, q) => n + f(q), 0);
const bySplit = ['train', 'val', 'test'].map((s) => `${s} ${quests.filter((q) => q.split === s && q.kept).length} 本 / ${sum((q) => (q.split === s ? q.kept : 0))} 套`).join('，');
console.log(`关卡 ${quests.length}（有共享配队 ${quests.filter((q) => q.shared).length}），共享配队 ${sum((q) => q.shared)} 套，符合规则 ${sum((q) => q.kept)} 套；${bySplit}；去掉：`, drop);
