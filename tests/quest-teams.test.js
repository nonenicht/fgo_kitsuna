// 按总账选人（SPEC 第 10 节 2026-12-09）：给定三个人，找分工、排加成开在哪一面、按人记能量。
// 用编造的从者，不用任何真实关卡编号或从者编号。数值都能手算。
import { it, expect } from 'vitest';
import { readQuest } from '../src/solver/questRead.js';
import { teamAssessor, pickTeams, describeTeam, planScript, teamStream } from '../src/solver/questTeams.js';

// 两个批次的并集必须等于一次性生成。每种分工保留自己的宝具、御主礼装和技能分配。
it('分批生成不会丢失估算增伤、补刀或同一三人的其他安排',()=>{
  const people=[
    svt(1,{aoe:true,dmg:80000,self:110}),svt(2,{aoe:true,dmg:128000,adv:true,self:120}),
    svt(3,{aoe:true,dmg:83000,self:120,effects:[buff('upAtk',600,3)]}),
    svt(4,{dmg:100000,self:100}),svt(5,{dmg:135000,self:120,adv:true}),
    svt(6,{aoe:true,dmg:85000,self:120,effects:[buff('upNpdamage',800,2)]})
  ];
  const waves=[[70000,70000],[98000,128000],[146000]];
  const args={roster:people,viableOnly:true,rules:{tierOf:id=>id%2}};
  const baseline=teamStream({...args,reading:readQuest({waves,roster:people})});
  const batched=teamStream({...args,reading:readQuest({waves,roster:people,rules:{staged:true}})});
  const sig=t=>JSON.stringify([t.ids,t.plan,t.pattern,t.tier,t.members,t.mcTry,t.score]);
  const unroll=g=>[...g].flat().map(sig).sort();
  const full=unroll(baseline.groups),first=[],more=[];
  for(const rows of batched.groups){
    if(!rows.length)continue;
    const {ids,tier}=rows[0];
    batched.remember(ids);
    first.push(...rows.map(sig));
    more.push(...batched.more(ids,tier).map(sig));
  }
  const late=unroll(batched.later);
  expect(first.length).toBeGreaterThan(0);
  expect(more.length+late.length).toBeGreaterThan(0);
  expect([...first,...more,...late].sort()).toEqual(full);
});

// 一位从者：开场 20、自充 self（默认 30），宝具对任意敌人打 dmg
const svt = (id, { aoe = false, dmg = 100000, adv = false, sp = false, crit = 20000, effects = [], self = 30, extra = {} } = {}) => ({
  id, rarity: 5, tdLv: 5, aoe, effects, initial: 20, self, ...extra,
  damage: Array.from({ length: 3 }, () => Array(6).fill(dmg)),
  matchup: Array.from({ length: 3 }, () => Array(6).fill({ relation: adv ? 2000 : 1000, special: sp ? 1500 : 1000, color: 2 })),
  faces: Array.from({ length: 3 }, () => [{ color: 2, count: 5, critical: true, damage: crit, extra: crit }, { color: 2, count: 5, critical: false, damage: crit / 3 }]),
});
const buff = (type, v, turn) => ({ type, v, turn, count: -1, target: 'ptAll', skill: 1 });
// 12 位普通光炮（10 万）、3 位克制单体（25 万，200 号自充满）、2 位克制光炮（20 万）、给 50 星的 400 号、能锁队友卡的 500 号、
// 三回合群体加攻 50% 的 600 号、一回合群体宝具威力 100% 的 601 号、单体充 50% 加全队充 20% 的 700 号
const roster = [
  ...Array.from({ length: 12 }, (_, i) => svt(100 + i, { aoe: true, dmg: 100000 })),
  ...Array.from({ length: 3 }, (_, i) => svt(200 + i, { dmg: 250000, adv: true, self: i ? 30 : 80 })),
  ...Array.from({ length: 2 }, (_, i) => svt(300 + i, { aoe: true, dmg: 200000, adv: true, sp: true })),
  svt(400, { dmg: 50000, effects: [{ type: 'gainStar', v: 50, skill: 2, target: 'self' }] }),
  svt(500, { dmg: 50000, effects: [{ type: 'forceTarget', skill: 1 }] }),
  svt(600, { dmg: 30000, effects: [buff('upAtk', 500, 3)] }),
  svt(601, { dmg: 30000, effects: [buff('upNpdamage', 1000, 1)] }),
  svt(700, { dmg: 30000, extra: { target: 50, party: 20 } }),
  // 800 号：克制光炮，有一个 50% 的单体充能，可以充自己也可以充队友（引擎在 self 和 target 里各记一次）
  svt(800, { aoe: true, dmg: 200000, adv: true, sp: true, self: 80, extra: { target: 50, flexible: 50 } }),
  // 810 号：克制光炮，自己只能充到 90%；820 号：克制单体，自己能充满
  svt(810, { aoe: true, dmg: 200000, adv: true, sp: true, self: 70 }),
  svt(820, { dmg: 250000, adv: true, self: 80 }),
  // 840 号：克制单体，充能是一号技能（冷却 4 回合），按技能逐个记
  svt(840, { dmg: 250000, adv: true, self: 80, effects: [{ type: 'gainNp', v: 8000, skill: 1, target: 'self' }], extra: { timing: [{ cd: 4 }, { cd: 9 }, { cd: 9 }] } }),
  // 850 号：不出手的辅助，一号技能给全队减 2 回合冷却
  svt(850, { dmg: 30000, effects: [{ type: 'shortenSkill', v: 2, skill: 1, target: 'ptAll' }], extra: { timing: [{ cd: 9 }, { cd: 9 }, { cd: 9 }] } }),
  // 860 号：克制单体，充能是一号技能，但开场要等 5 回合才能用
  svt(860, { dmg: 250000, adv: true, self: 80, effects: [{ type: 'gainNp', v: 8000, skill: 1, target: 'self' }], extra: { timing: [{ cd: 6, ready: 5 }, { cd: 9 }, { cd: 9 }] } }),
];
// 编造的御主礼装（mystic.js 的格式）：1 一次充 20% 加攻 30%；2 两个技能各充 10%；3 充 10% 加红卡 50%；5 全队技能冷却减 2
const fx = (skill, fn, target, buff, value) => ({ key: `${fn}|${target}|${buff}|[]`, skill, value, turn: 1, offense: true });
const codes = [
  { id: 1, name: '单充二十', effects: [fx(11, 'gainNp', 'ptOne', '', 2000), fx(12, 'addState', 'ptOne', 'upAtk:[]:[]', 300)] },
  { id: 2, name: '双充十', effects: [fx(21, 'gainNp', 'ptOne', '', 1000), fx(22, 'gainNp', 'ptOne', '', 1000)] },
  { id: 3, name: '红卡充十', effects: [fx(31, 'gainNp', 'ptOne', '', 1000), fx(32, 'addState', 'ptOne', 'upCommandall:[{"id":4002}]:[]', 500)] },
  { id: 5, name: '减冷却', effects: [fx(51, 'shortenSkill', 'ptAll', '', 2)] },
];
// 第一面 30 万单怪，第二面小怪群，第三面 75 万大怪带小怪
const waves = [[300000], [35000, 36000, 49000], [56000, 750000]];
const reading = readQuest({ waves, roster });

// 三位出手者各放一次宝具，比较的是同一份分工可选的每件礼装。
function chargesTrial(gauges, choices) {
  const people = gauges.map((g,i)=>svt(i+1, {aoe:true,dmg:500000,self:g-20}));
  const input = {waves:[[100000],[100000,100000],[100000]],roster:people};
  const assess = teamAssessor({...input,reading:readQuest(input),codes:choices});
  return assess.assessAll([1,2,3]).find(t=>t.members.every(m=>m.np.length===1));
}

it('群充各给一份，三人同时缺 10% 或 5% 都能补齐，不能把多余部分转让',()=>{
  for (const amount of [10,5]) for (const target of ['ptAll','ptFull','ptOther']) {
    const gain = amount*100;
    const group = {id:7,effects:[fx(71,'gainNp',target,'',gain)]};
    const single = {id:8,effects:[fx(81,'gainNp','ptOne','',gain)]};
    const t=chargesTrial(Array(3).fill(100-amount),[single,group]);
    expect(t.mcTry).toEqual([7]);
    expect(t.energy.map(x=>x.gap)).toEqual([0,0,0]);
    expect(chargesTrial([100-amount*2,100,100],[group]).mcTry).toEqual([]);
  }
});
it('群充与单充按同一件礼装各自计入，不能把两件的效果拼在一起',()=>{
  const party=fx(101,'gainNp','ptAll','',1000);
  const one=fx(102,'gainNp','ptOne','',1000);
  const choices=[{id:10,effects:[party]},{id:11,effects:[one]},{id:12,effects:[party,one]}];
  expect(chargesTrial([80,90,90],choices).mcTry).toEqual([12]);
  expect(chargesTrial([79,90,90],choices).mcTry).toEqual([]);
});
it('同额充能可共用估算，胜出的礼装仍记录本件的技能编号',()=>{
  const weak={id:21,effects:[fx(211,'gainNp','ptOne','',1000)]};
  const strong={id:22,effects:[fx(222,'gainNp','ptOne','',1000),fx(223,'addState','ptOne','upAtk:[]:[]',500)]};
  for(const list of [[weak,strong],[strong,weak]]) {
    const t=chargesTrial([90,100,100],list);
    expect(t.mcTry).toEqual([22,21]);
    expect(t.mc.id).toBe(22);
    expect(t.energy.flatMap(e=>e.used.filter(s=>s.by==='mc').map(s=>s.skill))).toEqual([222]);
  }
});
it('整份礼装名单与逐件筛选给出的可选分工相同，含多宝具、减冷却和不同颜色',()=>{
  const people=[svt(7,{aoe:true,dmg:210000,self:180}),svt(8,{aoe:true,dmg:175000,self:80}),
    svt(9,{dmg:310000,self:80})];
  for(const [i,p] of people.entries()) for (const w of p.matchup) for (const m of w) m.color=i+1;
  const role=(id,...waves)=>({all:[id],waves});
  const plan=people=>({picks:['aoe','aoe','aoe'],burst:[],lasting:[],extra:[],patterns:[{people}]});
  const read={sheet:[],rules:{finish:1},waves:[0,1,2].map(w=>({top:0,attackers:people.map((p,i)=>({
    id:p.id,color:i+1,frac:w!==2 ? 1 : [0.45,0.41,0.4][i]
  }))})),plans:[plan([role(7,0,2),role(8,1),role(9,2)]),plan([role(7,0),role(8,1),role(9,2)])]};
  const choices=[...codes,...Array.from({length:31},(_,i)=>({id:50+i,effects:[
    fx(501,'addState','ptOne','upCommandall:[{"id":400'+(1+i%3)+'}]:[]',100+50*i)]}))];
  const run=list=>teamAssessor({roster:people,reading:read,codes:list}).assessAll([7,8,9]);
  const all=run(choices);
  expect(all.some(t=>t.members.reduce((s,m)=>s+m.np.length,0)>3)).toBe(true);
  expect(all[0].mcTry.length).toBeGreaterThan(0);
  expect(all[0].mcTry.length).toBeLessThan(choices.length);
  expect(all[1].mcTry).toEqual([]);
  const key=t=>JSON.stringify([t.plan,t.pattern,t.members.map(m=>[m.id,m.np])]);
  const keys=(ts,id)=>ts.filter(t=>t.mcTry.includes(id)).map(key).sort();
  for(const m of choices)expect(keys(all,m.id)).toEqual(keys(run([m]),m.id));
});
const { assess } = teamAssessor({ reading, roster });
const member = (t, id) => t.members.find((m) => m.id === id);

it('主搜索先筛粗账，与完整算完再筛保留相同分工、得分、礼装及次序', () => {
  const input = {reading:readQuest({waves:[[200000],[35000,36000,49000],[56000,240000]],roster}),
    roster:roster.filter(p=>[200,300,600,700,800,840,850,860].includes(p.id)), codes};
  const all=teamStream(input), quick=teamStream({...input,viableOnly:true});
  const expected=Array.from(all.groups, rows=>rows.filter(r=>r.ok));
  expect(Array.from(quick.groups)).toEqual(expected);
  expect(quick.count.rows).toBe(all.count.rows);
  expect(expected.flat().length).toBeGreaterThan(0);
  expect(expected.flat().length).toBeLessThan(all.count.rows);
});

it('共享减冷却计算时，各件御主礼装的充能与增伤不能串用', () => {
  const reading=readQuest({waves:[[200000],[35000,36000,49000],[56000,240000]],roster});
  const full=teamAssessor({reading,roster,codes});
  const singles=codes.map(mc=>teamAssessor({reading,roster,codes:[mc]}));
  for (const ids of [[800,840,850],[600,800,840],[300,700,860],[200,300,800]]) {
    const rows=full.assessAll(ids);
    singles.forEach((one,i)=>{
      const id=codes[i].id;
      expect(one.assessAll(ids).map(t=>t.mcTry.includes(id))).toEqual(rows.map(t=>t.mcTry.includes(id)));
    });
  }
});

it('给定三个人：定出谁在哪几面放宝具；队里有不出手的人时，有人要打两面，能量按人按次记', () => {
  const t = assess([200, 300, 601]);
  expect(t.picks).toEqual(['strongNp', 'anyAoe', 'stPlusAoe']);
  // 克制单体打第一、三面，克制光炮清第二面，601 号不出手
  expect(member(t, 200).np).toEqual([0, 2]);
  expect(member(t, 300).np).toEqual([1]);
  expect(member(t, 601)).toMatchObject({ np: [], roles: [] });
  // 能量一发宝具一行，按先后：200 号第一面自己有 20 + 80，够；300 号第二面只有 20 + 30，差 50；200 号第三面要再充 100，没有了
  expect(t.energy.map((e) => [e.wave, e.id, e.gap])).toEqual([[0, 200, 0], [1, 300, 50], [2, 200, 100]]);
  expect(t.energy[0].used).toEqual([{ by: 200, skill: 'sum0', v: 80 }]);
  expect(t.gap).toBe(150);
  // 放宝具的总次数等于这套方案一定要放的发数
  expect(t.members.reduce((n, m) => n + m.np.length, 0)).toBe(reading.plans[t.plan].nps);
  expect(describeTeam(t)).toMatch(/200（第 1、3 面放宝具）.*601（加成开在第 3 面）/);
});

it('一回合的加成只能用在一面：开在哪一面取全队分数最高的，另一面就没有', () => {
  const t = assess([200, 300, 601]);
  // 601 号的宝具威力 +100% 开在第三面：第三面 25 万 × 2 ÷ 75 万；第一面没有这个加成，只有 25 万 ÷ 30 万
  expect(member(t, 601).spend).toBe(2);
  expect(t.raw).toEqual([0.833, 4.082, 0.667]);
  // 分数 = 0.833 + 1 + 0.667 − 能量缺口 1.5
  expect(t.score).toBe(1);
  expect(t.margin).toBe(0.667);
  // 自己没有给别人的加成的人，不排“开在哪一面”
  expect(member(t, 200).spend).toBeNull();
});

it('三回合的群体加成第一面开了，后面的面还在', () => {
  const t = assess([200, 300, 600]);
  expect(member(t, 600).spend).toBe(0);
  // 每一面都吃到加攻 50%：第三面 25 万 × 1.5 ÷ 75 万
  expect(t.raw[2]).toBe(0.5);
  expect(t.raw[0]).toBeGreaterThanOrEqual(1);
  expect(t.raw[1]).toBe(6.122);
});

it('充能的队友：全队充能人人有份；单体充能只能用一次，按先后给要放宝具的人', () => {
  const t = assess([200, 300, 700]);
  // 700 号全队充 20：每人开场变 40。第一面 200 号差 60，用自己的 80（多出 20 比差 10 好）；
  // 第二面 300 号差 60，用自己的 30 加 700 号的单体 50；第三面 200 号要再充 100，单体充能已经用掉，差 100
  expect(t.energy.map((e) => [e.wave, e.id, e.gap])).toEqual([[0, 200, 0], [1, 300, 0], [2, 200, 100]]);
  expect(t.energy[1].used.map((x) => [x.by, x.v])).toEqual([[300, 30], [700, 50]]);
  expect(t.gap).toBe(100);
  expect(member(t, 700)).toMatchObject({ np: [], spend: null });
  // 分数 = 0.833 + 1 + 0.333 − 能量缺口 1
  expect(t.score).toBe(1.167);
});

it('有引擎实测的“出手者 + 辅助”就用实测的增伤，不用程序估算', () => {
  const dmg = (x) => [[x], [x, x, x], [x, x]];
  // 实测：200 号带 601 号打 40 万（估算是 25 × 2 = 50 万）
  const pairs = { '200/601': { damage: dmg(400000) } };
  const t = teamAssessor({ reading: readQuest({ waves, roster, pairs }), roster, pairs }).assess([200, 300, 601]);
  expect(t.raw[2]).toBe(0.533);
  expect(t.measured).toBe(1);
  expect(assess([200, 300, 601]).measured).toBe(0);
});

it('三个人担不起任何一套方案时返回 null；三个人都出手也可以', () => {
  // 没有光炮清第二面
  expect(assess([400, 500, 600])).toBeNull();
  expect(assess([200, 201, 202])).toBeNull();
  const t = assess([100, 201, 300]);
  expect(t.members.every((m) => m.np.length >= 1)).toBe(true);
});

it('锁卡的面要有人锁、有人被锁；只能锁队友的人不能锁自己', () => {
  // 第一面 9 万单怪：可以任意三张全暴击（要给星的人）、锁卡五张暴击（要锁卡的人），或一发宝具
  const r = readQuest({ waves: [[90000], [60000, 70000], [1000000]], roster });
  const A = teamAssessor({ reading: r, roster });
  const locked = A.assess([200, 300, 500]);
  expect(locked.picks[0]).toBe('cardsLocked');
  expect(member(locked, 500).roles).toEqual(['lock@0']);
  expect(member(locked, 500).np).toEqual([]);
  // 只出卡的面不用宝具：只放两发
  expect(locked.members.reduce((n, m) => n + m.np.length, 0)).toBe(2);
  expect(A.assess([100, 300, 400]).picks[0]).toBe('cardsNatural');
  // 把“被锁卡的人”改成只有 500 号自己：他只能锁队友，这套方案不成立，退到第一面放宝具
  const only = structuredClone(r);
  for (const p of only.plans) for (const e of p.extra) if (e.role === 'cards') e.all = [500];
  const withoutSelf=teamAssessor({ reading: only, roster });
  const choices=withoutSelf.assessAll([100,300,500]).map(x=>x.picks[0]);
  expect(choices).toContain('anyNp');
  expect(choices).not.toContain('cardsLocked');
  // 中性宝具获得队友加成后也能参与该面，不能靠“只能锁队友”的技能强行自锁。
  expect(withoutSelf.assess([100, 300, 500]).picks[0]).toBe('strongNp');
  // 如果他能锁自己，就成立
  only.sheet.find((x) => x.id === 500).lockSelf = true;
  expect(teamAssessor({ reading: only, roster }).assess([100, 300, 500]).picks[0]).toBe('cardsLocked');
});

it('候选清单：每个三人组、每套方案、每种分工各一条，按分数排好、不重复、受条数限制；单人伤害靠后的人不会被截掉', () => {
  const teams = pickTeams({ reading, roster, rules: { limit: Infinity } });
  expect(teams.length).toBeGreaterThan(50);
  for (let i = 1; i < teams.length; i++) expect(teams[i - 1].score).toBeGreaterThanOrEqual(teams[i].score);
  const key = (t) => t.ids.join() + '|' + t.plan + '|' + t.members.map((m) => m.np.join('')).join('/');
  expect(new Set(teams.map(key)).size).toBe(teams.length);
  for (const t of teams) {
    expect(new Set(t.ids).size).toBe(3);
    expect(t.members.reduce((n, m) => n + m.np.length, 0)).toBe(reading.plans[t.plan].nps);
  }
  // 清单里既有带纯辅助的队，也有三个人都出手的队
  expect(teams.some((t) => t.members.some((m) => !m.np.length && !m.roles.length))).toBe(true);
  expect(teams.some((t) => t.members.every((m) => m.np.length))).toBe(true);
  expect(pickTeams({ reading, roster, rules: { limit: 5 } })).toHaveLength(5);
  // 靠后的人组成的队也在清单里：111 号是 12 位普通光炮里的最后一位，202 号是克制单体里的最后一位
  expect(assess([111, 202, 301])).not.toBeNull();
  expect(teams.some((t) => t.ids.join() === '111,202,301')).toBe(true);
  // 同一套方案下不同的分工都留着：200 号打第一、三面加 300 号清第二面，和 300 号打第一、二面加 200 号打第三面，是两条
  const base = reading.plans.findIndex((p) => p.picks.join() === 'strongNp,anyAoe,stPlusAoe' && !p.also[2]);
  const shapes = teams.filter((t) => t.ids.join() === '200,300,601' && t.plan === base).map((t) => member(t, 200).np.join('') + '/' + member(t, 300).np.join(''));
  expect(shapes).toContain('02/1');
  expect(shapes).toContain('2/01');
  // 同一组人有几种安排就有几条；其中分数最高的那条就是 assess 给的
  const mine = teams.filter((t) => t.ids.join() === '200,300,601');
  expect(mine.length).toBeGreaterThan(1);
  expect(mine).toHaveLength(teamAssessor({ reading, roster }).assessAll([200, 300, 601]).length);
  expect(mine[0].score).toBe(assess([200, 300, 601]).score);
  // 包括“第三面光炮和单体一起放”的那一条
  expect(mine.some((t) => t.also[2] === 'clear' && member(t, 300).np.join() === '1,2')).toBe(true);
});

it('把一队的安排变成引擎“照方案打一遍”的输入：每面谁放宝具、每个人的爆发技能开在哪一面', () => {
  const t = assess([200, 300, 601]);
  // 站位按给定的顺序：601 号在 0 号位，200 号在 1 号位，300 号在 2 号位
  const p = planScript(t, [601, 200, 300]);
  expect(p.waves).toEqual([{ np: [1] }, { np: [2] }, { np: [1] }]);
  // 601 号的加成评估时排在第三面；200 号打第一、三面，单独打第三面只有 25÷75、更吃力，自己的爆发技能留到第三面；300 号只打第二面
  expect(p.spend).toEqual([2, 2, 1]);
  // 御主礼装的爆发技能也开在出手者单独打得最少的那一面
  expect(p.mcSpend).toBe(2);
  expect(t.members.find((x) => x.id === 200).solo).toEqual([0.833, 0.333]);
  expect(p.unsupported).toBe(false);
  // 不出手也帮不上别人的人没有安排
  expect(planScript(assess([200, 300, 700])).spend[2]).toBeNull();
  // 只出卡的面：宝具名单是空的，主搜索不试，标明 unsupported
  const r = readQuest({ waves: [[90000], [60000, 70000], [1000000]], roster });
  const locked = planScript(teamAssessor({ reading: r, roster }).assess([200, 300, 500]));
  expect(locked.waves[0]).toEqual({ np: [] });
  expect(locked.unsupported).toBe(true);
});

it('既能充自己也能充队友的单体充能只算一次', () => {
  // 读本：自己能有 20 + 80，能给队友 50，其中 50 是同一个技能
  expect(reading.sheet.find((x) => x.id === 800).energy).toMatchObject({ own: 100, give: 50, flex: 50 });
  const t = assess([200, 601, 800]);
  // 三发宝具两个人放，一共要 300%。固定能用的：200 号 100、800 号 50，加上那个 50% 只能用一次，还差 100
  expect(t.energy).toHaveLength(3);
  expect(t.gap).toBe(100);
  expect(t.energy.flatMap((e) => e.used).filter((x) => x.v === 50)).toHaveLength(1);
});

it('御主礼装按缺口挑：能量差一点时选补得上的，补得上的里面取本卡色宝具增伤最高的', () => {
  // 伤害够的本：第一面 20 万单怪，第三面 24 万大怪带 5.6 万小怪。200、810、820 各打一面，只有 810 号差 10% 能量
  const easy = readQuest({ waves: [[200000], [35000, 36000, 49000], [56000, 240000]], roster });
  const bare = teamAssessor({ reading: easy, roster }).assess([200, 810, 820]);
  expect(bare.energy.map((e) => e.gap)).toEqual([0, 10, 0]);
  // 不带礼装：能量差 10%，超过容差，账面不通过
  expect(bare).toMatchObject({ mc: null, ok: false });
  const t = teamAssessor({ reading: easy, roster, codes }).assess([200, 810, 820]);
  // 三件充能礼装都补得上，取红卡宝具增伤最高的 3 号；另一件补得上的作第二选择
  expect(t).toMatchObject({ mc: { id: 3, name: '红卡充十' }, gap: 0, ok: true, tight: true });
  expect(t.energy[1].used.some((x) => x.by === 'mc')).toBe(true);
  expect(t.mcAlt).not.toBeNull();
  // 换礼装不改打法：谁在哪一面放宝具不变
  expect(t.members.map((m) => m.np)).toEqual(bare.members.map((m) => m.np));
  // 方案里写着第三面宝具之后还要用两张指令卡收一只 5.6 万的小怪（够不够由引擎量）
  expect(t.finish[2]).toMatchObject({ left: [56000], cards: 2 });
});

it('减冷却再开：用过的充能技能，冷却减去已过的回合再减去手里的减冷却，够了才能再开一次', () => {
  const withCodes = teamAssessor({ reading, roster, codes });
  // 840 号第一面用掉一号技能（冷却 4），第三面还剩 2 回合：没有减冷却开不了，差 100
  expect(assess([300, 601, 840]).energy.find((e) => e.wave === 2)).toMatchObject({ id: 840, gap: 100 });
  // 带上减 2 的礼装就能再开，补 80，只差 20
  const t = withCodes.assess([300, 601, 840]);
  expect(t.mc).toMatchObject({ id: 5 });
  expect(t.energy.find((e) => e.wave === 2)).toMatchObject({ id: 840, gap: 20, recast: true });
  // 还是不够（300 号第二面也差 50），账面不通过
  expect(t.ok).toBe(false);
});

it('第三面光炮和单体一起放的安排排得出来；照打法打时光炮先放', () => {
  // 30 万单怪 / 小怪群 / 5.6 万小怪带 75 万大怪：200 号克制单体打第一、三面，300 号克制光炮清第二面并在第三面补一发光炮
  const all = teamAssessor({ reading, roster });
  const both = reading.plans.findIndex((p) => p.picks.join() === 'strongNp,anyAoe,stPlusAoe' && p.also[2] === 'clear');
  expect(both).toBeGreaterThanOrEqual(0);
  // 直接看这套方案下的安排：把别的方案去掉再评
  const only = { ...reading, plans: [reading.plans[both]] };
  const t = teamAssessor({ reading: only, roster }).assess([200, 300, 601]);
  expect(member(t, 200).np).toEqual([0, 2]);
  expect(member(t, 300).np).toEqual([1, 2]);
  expect(t.also).toEqual([null, null, 'clear']);
  // 第三面两发宝具的伤害加在一起；小怪由光炮清，不留给指令卡
  expect(t.finish[2]).toBeNull();
  expect(t.raw[2]).toBeGreaterThan(all.assess([200, 300, 601]).raw[2]);
  // 站位 200、300、601：第三面 300 号（光炮）先放，200 号（单体）后放
  expect(planScript(t, [200, 300, 601]).waves[2]).toEqual({ np: [1, 0] });
  expect(describeTeam(t)).toMatch(/单体打大怪＋光炮清小怪/);
});

it('“说得通”按每个技能实际能开几次算，一件礼装一件礼装分开算；候选按档位排先后', () => {
  const easy = readQuest({ waves: [[200000], [35000, 36000, 49000], [56000, 240000]], roster });
  const A = teamAssessor({ reading: easy, roster, codes });
  const some = (X, ids) => X.assessAll(ids).some((t) => t.ok);
  // 840 号打第一、三面：一号技能充 80%，冷却 4 回合。过两回合还剩 2，要有人减 2 才能在第三面再开。
  // 队里 850 号能给全队减 2：再开得了，840 号有 20 + 80 × 2 = 180，差 20；800 号清第二面，自己有 50，差 50。
  // 一共差 70：800 号那个 50% 的单体充能，加上“单充二十”的礼装，正好 → 说得通
  expect(some(A, [800, 840, 850])).toBe(true);
  expect(A.assessAll([800, 840, 850]).find((t) => t.ok).mcTry).toContain(1);
  // 没有 850 号：减 2 只能靠礼装，可减冷却的礼装不带充能，带充能的礼装不减冷却，没有一件两样都有 → 明确不够
  // （以前把不同礼装的好处混在一起算，这一队会被放过）
  expect(some(A, [600, 800, 840])).toBe(false);
  // 减冷却不够就不行。冷却 5：带充能的礼装时只有 850 号的减 2，5 − 2 − 2 = 1，开不了第二次；
  // 带减冷却的礼装时一共减 4，能再开，840 号有 20 + 160，但这件礼装没有充能补那 20 → 两种都明确不够
  const quest = (r) => teamAssessor({ reading: readQuest({ waves: [[200000], [35000, 36000, 49000], [56000, 240000]], roster: r }), roster: r, codes });
  const longer = roster.map((p) => (p.id === 840 ? { ...p, timing: [{ cd: 5 }, { cd: 9 }, { cd: 9 }] } : p));
  expect(some(quest(longer), [800, 840, 850])).toBe(false);
  // 第一次用少 1 回合（技能再装填）：5 − 1 − 2 − 2 = 0，只靠 850 号就能再开，再带充能的礼装补 20 → 说得通
  const reload = longer.map((p) => (p.id === 840 ? { ...p, reload: [{ value: 1, slots: [1, 1, 1] }] } : p));
  expect(some(quest(reload), [800, 840, 850])).toBe(true);
  // 开场要等 5 回合的充能技能，三回合里一次也开不了：860 号只有开场的 20%，细账里也不算那 80%
  const late = A.assess([300, 601, 860]);
  expect(late.energy.find((e) => e.id === 860).before).toBe(20);
  expect(late.energy.find((e) => e.id === 860).used.every((u) => u.by !== 860)).toBe(true);
  expect(some(A, [300, 601, 860])).toBe(false);
  // 档位：一队的档位是三个人里最低的那位；先档位、后分数；只评到指定的档位
  const tierOf = (id) => (id === 840 ? 1 : id >= 100 && id < 112 ? 2 : 0);
  const teams = pickTeams({ reading: easy, roster, codes, rules: { limit: Infinity, tierOf } });
  for (let i = 1; i < teams.length; i++) expect(teams[i - 1].tier).toBeLessThanOrEqual(teams[i].tier);
  expect(teams.find((x) => x.ids.includes(840)).tier).toBeGreaterThanOrEqual(1);
  expect(teams.find((x) => x.ids.join() === '200,300,601').tier).toBe(0);
  const top = pickTeams({ reading: easy, roster, codes, rules: { limit: Infinity, tierOf, maxTier: 0 } });
  expect(top.length).toBeGreaterThan(0);
  expect(top.every((x) => x.tier === 0 && !x.ids.includes(840) && x.ids.every((id) => id >= 112))).toBe(true);
});

it('只有当礼装减冷却使需要的充能赶上出手面时，才优先于增伤礼装',()=>{
  const damage={id:8,name:'增伤',effects:[fx(81,'addState','ptOne','upAtk:[]:[]',200)]};
  const cut=codes.find(c=>c.id===5);
  const ranking=(ally)=>{
    const people=roster.map(p=>p.id===840?{...p,initial:0,self:100,
      effects:[{type:'gainNp',v:10000,skill:1,target:'self'}],refund:[0,0,0]}:
      p.id===300?{...p,initial:100}:p);
    const q=readQuest({waves:[[160000],[32000,31000,30000],[260000]],roster:people});
    const a=teamAssessor({reading:q,roster:people,codes:[damage,cut]}).assessAll([300,840,ally]);
    return a.find(t=>t.ok && member(t,840).np.join()==='0,2' && member(t,300).np.join()==='1')?.mcTry??[];
  };
  expect(ranking(601)[0]).toBe(5);
  const redundant=ranking(850);
  expect(redundant).toContain(5);
  expect(redundant.indexOf(8)).toBeGreaterThanOrEqual(0);
  expect(redundant.indexOf(8)).toBeLessThan(redundant.indexOf(5));
});
