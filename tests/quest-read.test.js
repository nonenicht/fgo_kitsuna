// 读本模块（SPEC 第 10 节 2026-12-09）：只看每面血量和单人试伤，判断每一面的形状、难易、可选打法和骨架。
// 用编造的从者，不用任何真实关卡编号或从者编号，防止只对个别关卡有效。
import { it, expect } from 'vitest';
import { readQuest, describeReading } from '../src/solver/questRead.js';

// 一位从者：aoe 是不是光炮；dmg 是宝具对任意敌人的伤害；adv 克制、sp 宝具特攻；crit 是单张暴击卡伤害；self 是自充
const svt = (id, { aoe = false, dmg = 100000, adv = false, sp = false, crit = 20000, effects = [], rarity = 5, tdLv = 5, self = 30 } = {}) => ({
  id, rarity, tdLv, aoe, effects, initial: 20, self,
  damage: Array.from({ length: 3 }, () => Array(6).fill(dmg)),
  matchup: Array.from({ length: 3 }, () => Array(6).fill({ relation: adv ? 2000 : 1000, special: sp ? 1500 : 1000, color: 2 })),
  faces: Array.from({ length: 3 }, () => [{ color: 2, count: 5, critical: true, damage: crit, extra: crit }, { color: 2, count: 5, critical: false, damage: crit / 3 }]),
});
const buff = (type, v, turn) => ({ type, v, turn, count: -1, target: 'ptAll', skill: 1 });
// 12 位普通光炮（各 10 万）、3 位克制单体（25 万，其中一位自充满）、2 位克制光炮（20 万）、
// 1 位给 50 星的人、1 位能锁队友卡的人、1 位三回合群体加攻 50% 的辅助、1 位一回合群体宝具威力 100% 的辅助
const base = [
  ...Array.from({ length: 12 }, (_, i) => svt(100 + i, { aoe: true, dmg: 100000 })),
  ...Array.from({ length: 3 }, (_, i) => svt(200 + i, { dmg: 250000, adv: true, self: i ? 30 : 80 })),
  ...Array.from({ length: 2 }, (_, i) => svt(300 + i, { aoe: true, dmg: 200000, adv: true, sp: true })),
  svt(400, { dmg: 50000, effects: [{ type: 'gainStar', v: 50, skill: 2, target: 'self' }] }),
  svt(500, { dmg: 50000, effects: [{ type: 'forceTarget', skill: 1 }] }),
];
const lasting = svt(600, { dmg: 30000, effects: [buff('upAtk', 500, 3)] });
const burst = svt(601, { dmg: 30000, effects: [buff('upNpdamage', 1000, 1)] });
const roster = [...base, lasting, burst];
const kinds = (w) => w.options.map((o) => o.kind);

it('队友的加成要算进去：持续加成不和后面抢，爆发加成用在这一面后面就没有了', () => {
  const r = readQuest({ waves: [[300000], [35000, 36000, 49000], [56000, 750000]], roster });
  const w = r.waves[0];
  // 30 万单怪：没人能单独清；带三回合加攻，克制单体 25×1.5=37.5 万、克制光炮 20×1.5=30 万，5 位能清；
  // 再把一回合的宝具威力也压上，普通光炮 10×1.5×2=30 万也够，一共 17 位
  expect([w.clear, w.clearKeep, w.clearFull]).toEqual([0, 5, 17]);
  // 只带一位队友时清得掉的人比带两位少
  expect(w.clearOne).toBeLessThan(w.clearFull);
  expect(w.pressure).toBe('hard');
  // 账号里没有辅助时，同一面一发宝具谁也清不掉
  expect(readQuest({ waves: [[300000], [35000], [750000]], roster: base }).waves[0].pressure).toBe('beyond');
  // 血量降到 14 万：带持续加成就有 17 位能清，算“中”，不和后面的面抢
  expect(readQuest({ waves: [[140000], [35000], [750000]], roster }).waves[0].pressure).toBe('medium');
  // 最后一面没有“后面”，持续和爆发一起算
  expect(r.waves[2].clearKeep).toBe(r.waves[2].clearFull);
});

it('第一面和最后一面要专门安排出手者、第二面小怪群：读成 B 类，第二面随便一个光炮', () => {
  const r = readQuest({ waves: [[300000], [35000, 36000, 49000], [56000, 750000]], roster });
  expect(r.waves.map((w) => w.shape)).toEqual(['single', 'small', 'bigSmall']);
  expect(r.waves.map((w) => w.pressure)).toEqual(['hard', 'easy', 'hard']);
  expect(r.kind).toBe('B');
  expect(r.key).toEqual([0, 2]);
  expect(kinds(r.waves[1])).toEqual(['anyAoe']);
  // 30 万的单怪：高伤宝具，或宝具加普通卡补刀；锁卡暴击带上队友也只有 11 万，不列
  expect(kinds(r.waves[0])).toEqual(['strongNp', 'npPlusCards', 'doubleNp']);
  expect(kinds(r.waves[2])).toEqual(['stPlusAoe', 'aoePlusFinish']);
  expect(r.skeletons.map((s) => s.kind)).toEqual(['same', 'two']);
  // 同一人打两面的人选只来自克制或特攻的人
  expect(r.skeletons[0].top.every((id) => id >= 200 && id < 400)).toBe(true);
  // 能量：合格出手者里只有一位靠自己就能充满
  expect(r.waves[0].ready).toBe(1);
  expect(describeReading(r).join('\n')).toMatch(/第 1 面：单怪.*难/);
});

it('第二面和最后一面：C 类；前两面都好清：A 类；前两面都要安排：D 类', () => {
  const c = readQuest({ waves: [[60000, 50000, 60000], [430000, 70000], [1000000]], roster });
  expect(c.kind).toBe('C');
  expect(c.waves[1].shape).toBe('bigSmall');
  expect(c.key).toEqual([1, 2]);
  const a = readQuest({ waves: [[90000], [60000, 70000], [1000000]], roster });
  expect(a.kind).toBe('A');
  expect(a.skeletons[0].kind).toBe('finalFocus');
  const d = readQuest({ waves: [[400000], [400000, 300000], [900000]], roster });
  expect(d.kind).toBe('D');
  expect(d.waves[1].shape).toBe('multiBig');
  expect(kinds(d.waves[1])).toEqual(['strongAoe', 'doubleNp']);
});

it('锁卡五张暴击按“被锁的人 + 锁卡的人 + 一位加成”估，够线才列，并给出人选', () => {
  // 单人三张 2 万加 EX 2 万 = 8 万；带三回合加攻 50% 后 11 万
  const r = readQuest({ waves: [[100000], [60000, 70000], [1000000]], roster });
  const o = r.waves[0].options.find((x) => x.kind === 'cardsLocked');
  expect(o.lock).toMatchObject({ by: 500, with: 600 });
  expect(o.lock.solo).toBeCloseTo(0.8);
  expect(o.lock.team).toBeCloseTo(1.1);
  // 前面的关键面能锁卡过：多一种“这一面不放宝具”的骨架
  // 11 万：普通光炮单独清不掉，只有 5 位克制的人能清，是关键面；锁卡估计 11 万够线
  const k = readQuest({ waves: [[110000], [60000, 70000], [1000000]], roster });
  expect(k.key).toEqual([0, 2]);
  expect(k.skeletons.map((s) => s.kind)).toContain('lockFront');
  // 没有人能锁卡：不列
  expect(kinds(readQuest({ waves: [[100000], [60000], [1000000]], roster: roster.filter((p) => p.id !== 500) }).waves[0])).not.toContain('cardsLocked');
  // 30 万：估计只有 37%，不列
  expect(kinds(readQuest({ waves: [[300000], [60000], [1000000]], roster }).waves[0])).not.toContain('cardsLocked');
  // 多怪面和打不到线的末面不列
  expect(kinds(r.waves[1])).not.toContain('cardsLocked');
  expect(kinds(r.waves[2])).not.toContain('cardsLocked');
});

it('不锁卡只出卡守住原有规则：非末面、单怪、十万以内，还要有人一次给够星', () => {
  const r = readQuest({ waves: [[90000], [60000, 70000], [1000000]], roster });
  expect(kinds(r.waves[0])).toContain('cardsNatural');
  expect(kinds(r.waves[1])).not.toContain('cardsNatural');
  expect(kinds(r.waves[2])).not.toContain('cardsNatural');
  expect(kinds(readQuest({ waves: [[90000], [60000], [1000000]], roster: roster.filter((p) => p.id !== 400) }).waves[0])).not.toContain('cardsNatural');
  expect(kinds(readQuest({ waves: [[100001], [60000], [1000000]], roster }).waves[0])).not.toContain('cardsNatural');
});

it('难易跟着账号走；出手者按主手规则排，什么都没有的不算合格', () => {
  const strong = [...roster, ...Array.from({ length: 10 }, (_, i) => svt(700 + i, { dmg: 400000, adv: true }))];
  expect(readQuest({ waves: [[300000], [35000, 36000], [750000]], roster }).kind).toBe('B');
  const rich = readQuest({ waves: [[300000], [35000, 36000], [750000]], roster: strong });
  expect(rich.waves[0].pressure).toBe('easy');
  expect(rich.kind).toBe('A');
  const r = readQuest({ waves: [[90000], [60000], [1000000]], roster: [...roster, svt(800, { dmg: 900000, rarity: 4 })] });
  const final = r.waves[2].attackers;
  // 克制 + 宝具特攻的光炮排在只有克制的单体前面，四星排在五星后面
  expect(final[0].id).toBeGreaterThanOrEqual(300);
  expect(final[0].id).toBeLessThan(400);
  expect(final.at(-1).id).toBe(800);
  expect(r.waves[2].qualified).toBe(5);
});

it('要求单：能量按人记，两发宝具是两个人各要 100%；只出卡的打法不要能量；加成分持续和爆发', () => {
  const d = readQuest({ waves: [[400000], [400000, 300000], [900000]], roster });
  const pair = d.waves[1].options.find((o) => o.kind === 'doubleNp').needs;
  // 两发宝具合打：两个角色，各 100%，一定要放的宝具是 2 发
  expect(pair.roles.map((r) => r.np)).toEqual([100, 100]);
  expect(pair.roles.every((r) => r.np <= 100)).toBe(true);
  expect(pair.nps).toBe(2);
  expect(pair.roles[1].label).toMatch(/另一个人/);
  const r = readQuest({ waves: [[90000], [430000, 70000], [1000000]], roster });
  // 任意三张全暴击：不用能量，只要一位给星的人，星要 42 颗
  const nat = r.waves[0].options.find((o) => o.kind === 'cardsNatural').needs;
  expect(nat).toMatchObject({ nps: 0, stars: 42, buff: 'cards' });
  expect(nat.roles.map((x) => [x.role, x.np])).toEqual([['stars', 0]]);
  expect(nat.roles[0].who).toEqual([400]);
  // 锁卡：被锁的人和锁卡的人两个角色，都不用能量
  const lock = r.waves[0].options.find((o) => o.kind === 'cardsLocked').needs;
  expect(lock.roles.map((x) => [x.role, x.np])).toEqual([['cards', 0], ['lock', 0]]);
  expect(lock.roles[1].who).toEqual([500]);
  // 单体打大怪加光炮清小怪：单体那位按主手规则、要 100%；光炮那位也要 100%，但可以换成普通卡，所以一定要放的只有 1 发
  const st = r.waves[1].options.find((o) => o.kind === 'stPlusAoe').needs;
  expect(st.roles[0]).toMatchObject({ role: 'attack', np: 100, rule: true });
  expect(st.roles[0].who.every((id) => id >= 200 && id < 300)).toBe(true);
  expect(st.roles[1]).toMatchObject({ role: 'clear', np: 100, optional: '也可以用普通卡' });
  expect(st.nps).toBe(1);
  // 随便一发宝具不用加成；30 万单怪要爆发加成；14 万单怪持续的就够
  expect(r.waves[0].options.find((o) => o.kind === 'anyNp').needs.buff).toBe('none');
  expect(readQuest({ waves: [[300000], [35000], [750000]], roster }).waves[0].options[0].needs.buff).toBe('burst');
  expect(readQuest({ waves: [[140000], [35000], [750000]], roster }).waves[0].options.find(o=>o.kind==='strongNp').needs.buff).toBe('lasting');
  // 每个角色都记了几位靠自己充得满
  expect(r.waves[2].options[0].needs.roles[0]).toMatchObject({ count: 5, ready: 1 });
});

it('辅助表：每个人能给队友什么、自己能打哪几面都记；出手和辅助不是两类人', () => {
  // 一位又打又辅助的人：克制单体 25 万，同时给全队三回合加攻 30%
  const both = svt(650, { dmg: 250000, adv: true, effects: [buff('upAtk', 300, 3)] });
  const r = readQuest({ waves: [[300000], [35000, 36000, 49000], [56000, 750000]], roster: [...roster, both] });
  const row = (id) => r.sheet.find((x) => x.id === id);
  // 结果是程序能读的数据，带版本号；每位从者一行
  expect(r.version).toBe(1);
  expect(r.sheet).toHaveLength(roster.length + 1);
  // 加成每一面各量一次，不只量最后一面（用户 2026-12-09）
  expect(row(600).buff).toHaveLength(3);
  // 三回合加攻 50%：哪一面放都是 1.5 倍，而且一直持续到最后
  expect(row(600).buff[0]).toEqual({ lasting: 1.5, all: 1.5 });
  expect(row(600).buff[2]).toEqual({ lasting: 1.5, all: 1.5 });
  // 一回合宝具威力 100%：用在第一面能翻倍，但到不了后面（持续算 1 倍）；留到最后一面用，就全算上
  expect(row(601).buff[0]).toEqual({ lasting: 1, all: 2 });
  expect(row(601).buff[2]).toEqual({ lasting: 2, all: 2 });
  // 这两位哪一面都不出手（纯辅助）；能量照样记
  expect(row(600).npWaves).toEqual([]);
  expect(row(601).npWaves).toEqual([]);
  expect(row(600).energy).toMatchObject({ own: 50, give: 0 });
  // 又打又辅助的人：加成 1.3 倍，同时能在第一面和最后一面当出手者（他是单体，第二面小怪群轮不到他）
  expect(row(650).buff[0].lasting).toBeCloseTo(1.3);
  expect(row(650).npWaves).toEqual([0, 2]);
  expect(row(650).fills[0]).toContain('attack');
  // 给星、锁卡的人各自记在自己那一行
  expect(row(400).stars).toBe(50);
  expect(row(500).lockOther).toBe(true);
  expect(row(400).fills[2]).toEqual([]);
  // 要求单里每个角色都有完整名单，辅助表的 fills 和它对得上
  const attack = r.waves[2].options[0].needs.roles[0];
  expect(attack.all).toContain(650);
  expect(attack.all.length).toBe(attack.count);
  // 中性光炮单人 10 万，叠队友两项增伤后达到 30 万，第一面也应列为候选。
  const neutral=r.waves[0].attackers.find(x=>x.id===100);
  expect(neutral).toMatchObject({cls:5,full:1,clear:[false,false,true,false]});
  expect(row(100).npWaves).toEqual([0, 1, 2]);
  expect(row(100).fills[1]).toEqual(['clear']);
});

it('辅助表的增伤分“对宝具”和“对暴击卡”，各按卡色、按持续多久记', () => {
  const critUp = svt(602, { dmg: 30000, effects: [buff('upCriticaldamage', 1000, 3)] });
  const blueOnly = svt(603, { dmg: 30000, effects: [{ ...buff('upCommandall', 500, 3), colors: [1] }] });
  const r = readQuest({ waves: [[300000], [35000, 36000, 49000], [56000, 750000]], roster: [...roster, critUp, blueOnly] });
  // 每一面各一张表，这里看第一面
  const row = (id) => r.sheet.find((x) => x.id === id).boost[0];
  // 每格三个数：全算上、只算持续两回合以上的、只算持续三回合以上的。编造的出手者都是红卡（卡色 2）
  // 三回合加攻 50%：宝具和暴击卡都是 1.5 倍，怎么算都在
  expect(row(600).np[2]).toEqual([1.5, 1.5, 1.5]);
  expect(row(600).crit[2]).toEqual([1.5, 1.5, 1.5]);
  // 一回合宝具威力 100%：只加宝具，不加普通卡；而且只在“全算上”那一格
  expect(row(601).np[2]).toEqual([2, 1, 1]);
  expect(row(601).crit[2]).toEqual([1, 1, 1]);
  // 三回合暴击威力 100%：只加暴击卡，不加宝具
  expect(row(602).np[2]).toEqual([1, 1, 1]);
  expect(row(602).crit[2]).toEqual([2, 2, 2]);
  // 只加蓝卡的人：对蓝卡宝具 1.5 倍，对红卡没用
  expect(row(603).np[1]).toEqual([1.5, 1.5, 1.5]);
  expect(row(603).np[2]).toEqual([1, 1, 1]);
});

it('带敌人特性条件的加成只在对那个敌人生效时才算（引擎试伤按每面每个敌人记 foes）', () => {
  // 一位给全队“对某种敌人威力 +100%”的辅助：第一面的敌人不满足，最后一面只有大怪（第 2 个敌人）满足
  const special = { ...svt(604, { dmg: 30000, effects: [{ ...buff('upDamage', 1000, 3), foe: [2001], foes: [[false], [true, true, true], [false, true]] }] }), probe: 2 };
  const waves = [[300000], [35000, 36000, 49000], [56000, 750000]];
  const r = readQuest({ waves, roster: [...roster.map((p) => ({ ...p, probe: 2 })), special] });
  const row = r.sheet.find((x) => x.id === 604);
  // 第一面不生效：1 倍；最后一面对大怪生效：2 倍
  expect(row.boost[0].np[2]).toEqual([1, 1, 1]);
  expect(row.boost[2].np[2]).toEqual([2, 2, 2]);
  expect(row.buff[0].all).toBe(1);
  expect(row.buff[2].all).toBe(2);
  // 没有这一项的旧数据：当作都生效（偏高），并标出试伤版本是 1
  const old = readQuest({ waves, roster: [...roster, svt(605, { dmg: 30000, effects: [buff('upDamage', 1000, 3)] })] });
  expect(old.sheet.find((x) => x.id === 605).boost[0].np[2]).toEqual([2, 2, 2]);
  expect(old.probe).toBe(1);
  expect(r.probe).toBe(2);
  expect(describeReading(old).join('\n')).toMatch(/旧版数据/);
  expect(describeReading(r).join('\n')).not.toMatch(/旧版数据/);
});

it('只对 EX 攻击、只对宝具、只对普通卡生效的加成各算各的', () => {
  const waves = [[300000], [35000, 36000, 49000], [56000, 750000]];
  // 卡色 4 是 EX：不算进宝具和红蓝绿普通卡（引擎试伤把 Extra Attack 加成记成 [4]）
  const ex = svt(606, { dmg: 30000, effects: [{ ...buff('upCommandall', 1000, 3), colors: [4] }] });
  const npOnly = svt(607, { dmg: 30000, effects: [{ ...buff('upAtk', 500, 3), on: 'np' }] });
  const faceOnly = svt(608, { dmg: 30000, effects: [{ ...buff('upAtk', 500, 3), on: 'face' }] });
  const k = readQuest({ waves, roster: [...roster, ex, npOnly, faceOnly] });
  const b = (id) => k.sheet.find((x) => x.id === id).boost[0];
  expect([b(606).np[2][0], b(606).crit[2][0]]).toEqual([1, 1]);
  expect([b(607).np[2][0], b(607).crit[2][0]]).toEqual([1.5, 1]);
  expect([b(608).np[2][0], b(608).crit[2][0]]).toEqual([1, 1.5]);
});

it('有引擎实测的“出手者 + 辅助”就用实测，不用程序自己的估算', () => {
  const waves = [[300000], [35000, 36000, 49000], [56000, 750000]];
  const dmg = (x) => [[x], [x, x, x], [x, x]];
  // 实测：200 号带 600 号打 40 万（估算是 25×1.5=37.5 万）；201 号带 600 号只有 26 万（估算以为能到 37.5 万）
  const pairs = { '200/600': { damage: dmg(400000) }, '201/600': { damage: dmg(260000) } };
  const plain = readQuest({ waves, roster });
  const r = readQuest({ waves, roster, pairs });
  const at = (x, id) => x.waves[0].attackers.find((a) => a.id === id);
  // 200 号：用实测的 40 万 ÷ 30 万，并记下是带谁测的
  expect(at(r, 200).one).toBeCloseTo(400000 / 300000);
  expect(at(r, 200)).toMatchObject({ tested: 1, oneBy: 600 });
  // 201 号：估算说带一位队友能清，实测清不掉，以实测为准
  expect(at(plain, 201).clear[3]).toBe(true);
  expect(at(r, 201).clear[3]).toBe(false);
  expect(r.waves[0].clearOne).toBe(plain.waves[0].clearOne - 1);
  expect(r.waves[0].testedAttackers).toBe(2);
  // 没实测过的人照旧用估算
  expect(at(r, 202)).toMatchObject({ tested: 0, oneBy: null });
  expect(at(r, 202).one).toBeCloseTo(at(plain, 202).one);
  // 辅助表：600 号的实测增伤是两位出手者的中位数（40÷25=1.6、26÷25=1.04，取较大的那个位置），并记了实测人数；没实测的人是 null
  const row = r.sheet.find((x) => x.id === 600);
  expect(row.real[0]).toMatchObject({ n: 2 });
  expect([1.04, 1.6]).toContain(row.real[0].x);
  expect(r.sheet.find((x) => x.id === 601).real[0]).toBeNull();
  expect(plain.sheet.find((x) => x.id === 600).real[0]).toBeNull();
  expect(describeReading(r).join('|')).toMatch(/引擎实测的宝具增伤/);
  expect(describeReading(plain).join('|')).toMatch(/还没有引擎实测/);
});

it('全程方案：每面选一种打法合成总账，分工按人记，出手的人不够一人一面时必有人打两面', () => {
  const r = readQuest({ waves: [[300000], [35000, 36000, 49000], [56000, 750000]], roster });
  // 第一面 2 种打法 × 第二面 1 种 × 第三面 2 种；第三面两种打法各有一发可选的宝具，放和不放各算一套
  const variants = (w) => w.options.reduce((n, o) => n + 1 + o.needs.roles.filter((x) => x.np && x.optional).length, 0);
  expect(r.plans).toHaveLength(r.waves.reduce((n, w) => n * variants(w), 1));
  // 第一面 3 种（高伤宝具、宝具加补刀、两发合打）× 第二面 1 种 × 第三面 4 套
  expect(r.plans).toHaveLength(12);
  const p = r.plans.find((x) => x.picks.join() === 'strongNp,anyAoe,stPlusAoe');
  // 三面各一发一定要放的宝具（第三面清小怪的光炮可以换普通卡，不算）
  expect(p.nps).toBe(3);
  expect(p.slots.map((s) => [s.wave, s.role, s.np])).toEqual([[0, 'attack', 100], [1, 'clear', 100], [2, 'attack', 100]]);
  expect(p.extra.map((s) => [s.wave, s.role])).toEqual([[2, 'clear']]);
  expect(p.burst).toEqual([0, 2]);
  // 分工三种：克制光炮打一、二面 + 单体打三面；克制单体打一、三面 + 光炮清二面；三个人各打一面
  expect(p.patterns.map((t) => t.people.map((x) => x.waves.join(''))).map((x) => x.join('+'))).toEqual(['01+2', '02+1', '0+1+2']);
  for (const t of p.patterns) {
    // 每个人每次放宝具各记一次，总数等于要放的发数；一个人不会在同一面放两次
    expect(t.people.reduce((n, x) => n + x.nps, 0)).toBe(p.nps);
    for (const x of t.people) expect(new Set(x.waves).size).toBe(x.nps);
    expect(t.seats).toBe(3 - t.attackers);
    // 出手的人少于三个：有位置给纯辅助，同时必有人打两面
    if (t.attackers < 3) expect(t.people.some((x) => x.nps >= 2)).toBe(true);
  }
  // 单体不能清小怪群，所以没有“一个人打三面”和“一人打二、三面”
  expect(p.patterns.some((t) => t.attackers === 1)).toBe(false);
  // 打一、三面的只能是克制单体
  expect(p.patterns[1].people[0].all.every((id) => id >= 200 && id < 300)).toBe(true);
});

it('全程方案：不放宝具的面省一发宝具并排在前面；同一面的两发宝具必须是两个人', () => {
  const r = readQuest({ waves: [[90000], [60000, 70000], [1000000]], roster });
  // 第一面任意三张全暴击或锁卡的方案只要 2 发宝具，排在要 3 发的前面
  expect(r.plans[0].nps).toBe(2);
  // 第一面和第三面的单怪均可两发合打，第二面一发。
  expect(r.plans.at(-1).nps).toBe(5);
  const nat = r.plans.find((x) => x.picks[0] === 'cardsNatural');
  expect(nat).toMatchObject({ nps: 2, stars: [0] });
  expect(nat.extra.some((s) => s.role === 'stars' && s.wave === 0)).toBe(true);
  expect(r.plans.find((x) => x.picks[0] === 'cardsLocked').lock).toEqual([0]);
  // 两发宝具合打：同一面的两个角色不会分给同一个人
  const d = readQuest({ waves: [[400000], [400000, 300000], [900000]], roster });
  const two = d.plans.find((x) => x.picks[1] === 'doubleNp');
  expect(two.slots.filter((s) => s.wave === 1)).toHaveLength(2);
  for (const t of two.patterns) for (const x of t.people) expect(new Set(x.waves).size).toBe(x.waves.length);
  expect(two.patterns.every((t) => t.attackers >= 2)).toBe(true);
});

it('光炮还是单体以试伤实测为准：资料标光炮、实测只打到一个敌人的人按单体算', () => {
  const waves = [[300000], [35000, 36000, 49000], [56000, 750000]];
  // 900 号：资料标的是光炮，但开技能后宝具变成单体，试伤在多敌人的面只打到血最多的那一个
  const changed = svt(900, { aoe: true, dmg: 250000, adv: true });
  changed.damage = [[250000], [0, 0, 250000], [0, 250000]];
  const r = readQuest({ waves, roster: [...roster, changed] });
  const w3 = r.waves[2], a = w3.attackers.find((x) => x.id === 900);
  expect(a.aoe).toBe(false);
  const role = (kind, name) => w3.options.find((o) => o.kind === kind).needs.roles.find((x) => x.role === name);
  // 第三面：他进“单体打大怪”的名单，不进“高伤光炮”的名单；第二面清小怪群的光炮名单里也没有他
  expect(role('stPlusAoe', 'attack').all).toContain(900);
  expect(role('aoePlusFinish', 'attack').all).not.toContain(900);
  expect(r.waves[1].options[0].needs.roles[0].all).not.toContain(900);
  // 资料和实测一致的人不受影响
  expect(w3.attackers.find((x) => x.id === 300).aoe).toBe(true);
  expect(w3.attackers.find((x) => x.id === 200).aoe).toBe(false);
});

it('方案里写清宝具之后指令卡要做的事', () => {
  const r = readQuest({ waves: [[300000], [35000, 36000, 49000], [56000, 750000]], roster });
  const p = r.plans.find((x) => x.picks.join() === 'strongNp,anyAoe,stPlusAoe');
  // 第三面单体打大怪：按设计剩一只 5.6 万的小怪，还能出两张卡，出卡时 42 星就全体暴击
  expect(p.finish).toEqual([null, null, { left: [56000], rest: false, cards: 2, crit: 42 }]);
  // 高伤光炮加补刀：大怪剩多少看出手者
  const q = r.plans.find((x) => x.picks[2] === 'aoePlusFinish');
  expect(q.finish[2]).toEqual({ left: [], rest: true, cards: 2, crit: 42 });
  // 大怪带三只小怪：小怪比能出的卡多，清小怪的光炮就不是可选的了
  const many = readQuest({ waves: [[300000], [35000, 36000, 49000], [56000, 57000, 58000, 750000]], roster });
  const st = many.waves[2].options.find((o) => o.kind === 'stPlusAoe');
  expect(st.needs.roles.find((x) => x.role === 'clear').optional).toBeUndefined();
  // 这时这一面一定要放两发宝具，小怪由光炮清，不留给指令卡
  expect(st.needs.nps).toBe(2);
  expect(st.needs.finish).toBeNull();
});

it('可选的第二发宝具放和不放各是一套方案：第三面光炮和单体可以一起放', () => {
  const r = readQuest({ waves: [[300000], [35000, 36000, 49000], [56000, 750000]], roster });
  const both = r.plans.find((x) => x.picks.join() === 'strongNp,anyAoe,stPlusAoe' && x.also[2] === 'clear');
  // 第三面两发：单体打大怪、光炮清小怪。一共四发宝具，小怪不再留给指令卡
  expect(both.nps).toBe(4);
  expect(both.slots.filter((s) => s.wave === 2).map((s) => s.role)).toEqual(['attack', 'clear']);
  expect(both.finish[2]).toBeNull();
  // 分工里有“一人打第一、三面，另一人清第二面并在第三面补光炮”；同一面的两发不会是同一个人
  const shapes = both.patterns.map((t) => t.people.map((x) => x.waves.join('')).sort().join('+'));
  expect(shapes).toContain('02+12');
  for (const t of both.patterns) for (const x of t.people) expect(new Set(x.waves).size).toBe(x.waves.length);
  // 不放的那一套还在，而且排在前面（宝具少）
  const base = r.plans.findIndex((x) => x.picks.join() === 'strongNp,anyAoe,stPlusAoe' && !x.also[2]);
  expect(base).toBeGreaterThanOrEqual(0);
  expect(base).toBeLessThan(r.plans.indexOf(both));
  expect(describeReading(r).join('|')).toMatch(/清小怪的光炮也放/);
});

it('队外第十人跨过单清线时，常规档保留单清、队友增益和两发宝具', () => {
  const make = dmg => [
    ...Array.from({length:9}, (_,i)=>svt(10+i,{dmg:100000})),
    svt(19,{dmg}), svt(20,{adv:true,dmg:90000}), lasting
  ];
  for(const dmg of [99999,100000]){
    const w=readQuest({waves:[[100000]],roster:make(dmg)}).waves[0];
    expect(w.band).toBe('regular');
    expect(w.clear).toBe(dmg===100000?10:9);
    expect(w.options.find(o=>o.kind==='anyNp').needs.roles[0].all).toContain(10);
    expect(w.options.find(o=>o.kind==='strongNp').needs.roles[0].all).toContain(20);
    expect(w.options.find(o=>o.kind==='doubleNp').needs.roles).toHaveLength(2);
  }
});
